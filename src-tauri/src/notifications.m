// Small in-process bridge to Apple's system scheduler. No helper process or
// background daemon is needed after UNUserNotificationCenter accepts a request.
#import <AppKit/AppKit.h>
#import <UserNotifications/UserNotifications.h>

static void (*eventCallback)(int);
@interface TFNotificationDelegate : NSObject <UNUserNotificationCenterDelegate>
@end
@implementation TFNotificationDelegate
- (void)userNotificationCenter:(UNUserNotificationCenter *)center
       willPresentNotification:(UNNotification *)notification
         withCompletionHandler:(void (^)(UNNotificationPresentationOptions))completion {
    completion(UNNotificationPresentationOptionBanner | UNNotificationPresentationOptionSound | UNNotificationPresentationOptionList);
}
- (void)userNotificationCenter:(UNUserNotificationCenter *)center
 didReceiveNotificationResponse:(UNNotificationResponse *)response
         withCompletionHandler:(void (^)(void))completion {
    if (eventCallback) eventCallback(1);
    completion();
}
@end
static TFNotificationDelegate *delegate;

// Called during Tauri setup on the main thread. The CLI/test executable has no
// application bundle; UNUserNotificationCenter would abort in that environment.
void tf_notifications_init(void (*callback)(int)) {
    eventCallback = callback;
    [[[NSWorkspace sharedWorkspace] notificationCenter]
        addObserverForName:NSWorkspaceDidWakeNotification object:nil queue:[NSOperationQueue mainQueue]
        usingBlock:^(NSNotification *note) { (void)note; if (eventCallback) eventCallback(2); }];
    if (![[NSBundle mainBundle] bundleIdentifier]) return;
    delegate = [TFNotificationDelegate new];
    [UNUserNotificationCenter currentNotificationCenter].delegate = delegate;
}

// Only called on a serialized Rust worker, never on the UI thread. The blocks
// retain their captured storage even if a system callback arrives after timeout.
static BOOL waitFor(dispatch_semaphore_t sem) {
    return dispatch_semaphore_wait(sem, dispatch_time(DISPATCH_TIME_NOW, 15 * NSEC_PER_SEC)) == 0;
}
// The system authorization prompt waits on a person, not on I/O.
static BOOL waitForAuthorization(dispatch_semaphore_t sem) {
    return dispatch_semaphore_wait(sem, dispatch_time(DISPATCH_TIME_NOW, 120 * NSEC_PER_SEC)) == 0;
}
static NSDictionary *perform(NSDictionary *input) {
    if (![[NSBundle mainBundle] bundleIdentifier])
        return @{ @"supported": @NO, @"error": @"系统定时提醒需要安装后的 macOS App" };
    UNUserNotificationCenter *center = [UNUserNotificationCenter currentNotificationCenter];
    NSString *operation = input[@"operation"];
    BOOL authorizationTimedOut = NO;
    if ([operation isEqual:@"authorize"]) {
        dispatch_semaphore_t sem = dispatch_semaphore_create(0);
        __block NSError *error;
        [center requestAuthorizationWithOptions:UNAuthorizationOptionAlert | UNAuthorizationOptionSound
            completionHandler:^(BOOL granted, NSError *e) { (void)granted; error = e; dispatch_semaphore_signal(sem); }];
        if (!waitForAuthorization(sem)) authorizationTimedOut = YES;
        else if (error) return @{ @"error": error.localizedDescription };
    }
    dispatch_semaphore_t settingsSem = dispatch_semaphore_create(0);
    __block UNNotificationSettings *settings;
    [center getNotificationSettingsWithCompletionHandler:^(UNNotificationSettings *s) {
        settings = s; dispatch_semaphore_signal(settingsSem);
    }];
    if (!waitFor(settingsSem)) return @{ @"error": @"读取系统通知设置超时" };
    BOOL authorized = settings.authorizationStatus == UNAuthorizationStatusAuthorized ||
                      settings.authorizationStatus == UNAuthorizationStatusProvisional;
    if ([operation isEqual:@"status"] || [operation isEqual:@"authorize"]) {
        if (authorizationTimedOut && !authorized)
            return @{ @"error": @"等待通知授权超时，请在系统设置中确认后重试" };
        return @{ @"supported": @YES, @"authorized": @(authorized) };
    }

    if ([operation isEqual:@"send"]) {
        if (!authorized) return @{ @"error": @"系统通知权限未开启，请在系统设置中允许 LifeLog 通知" };
        UNMutableNotificationContent *content = [UNMutableNotificationContent new];
        content.title = input[@"title"];
        content.body = input[@"body"];
        content.sound = UNNotificationSound.defaultSound;
        UNNotificationRequest *request = [UNNotificationRequest requestWithIdentifier:NSUUID.UUID.UUIDString content:content trigger:nil];
        dispatch_semaphore_t sem = dispatch_semaphore_create(0);
        __block NSError *error;
        [center addNotificationRequest:request withCompletionHandler:^(NSError *e) { error = e; dispatch_semaphore_signal(sem); }];
        if (!waitFor(sem)) return @{ @"error": @"系统通知提交超时" };
        return error ? @{ @"error": error.localizedDescription } : @{ @"supported": @YES };
    }
    if (![operation isEqual:@"reconcile"]) return @{ @"error": @"未知提醒操作" };
    NSString *prefix = input[@"prefix"];
    NSArray *desired = input[@"items"];
    dispatch_semaphore_t pendingSem = dispatch_semaphore_create(0);
    __block NSArray<UNNotificationRequest *> *pending;
    [center getPendingNotificationRequestsWithCompletionHandler:^(NSArray *requests) {
        pending = requests; dispatch_semaphore_signal(pendingSem);
    }];
    if (!waitFor(pendingSem)) return @{ @"error": @"读取系统提醒队列超时" };
    NSMutableDictionary *existing = [NSMutableDictionary new];
    NSMutableSet *wanted = [NSMutableSet new];
    for (NSDictionary *item in desired) [wanted addObject:item[@"id"]];
    // Keep valid overdue handoffs: macOS may still be presenting them after a
    // wake. A wake must not race to cancel the notification it is recovering.
    for (NSDictionary *item in input[@"retain"]) [wanted addObject:item[@"id"]];
    // Do not keep delivered banners with stale content or a previous privacy
    // level. Limit removal to scheduled notifications of this workspace.
    dispatch_semaphore_t deliveredSem = dispatch_semaphore_create(0);
    __block NSArray<UNNotification *> *delivered;
    [center getDeliveredNotificationsWithCompletionHandler:^(NSArray *notifications) {
        delivered = notifications; dispatch_semaphore_signal(deliveredSem);
    }];
    if (!waitFor(deliveredSem)) return @{ @"error": @"读取系统提醒队列超时" };
    NSMutableArray *expired = [NSMutableArray new];
    for (UNNotification *notification in delivered) {
        NSString *identifier = notification.request.identifier;
        if ([identifier hasPrefix:prefix] && (!authorized || ![wanted containsObject:identifier]))
            [expired addObject:identifier];
    }
    if (expired.count > 0) [center removeDeliveredNotificationsWithIdentifiers:expired];
    NSMutableArray *remove = [NSMutableArray new];
    for (UNNotificationRequest *request in pending) {
        if (![request.identifier hasPrefix:prefix]) continue;
        existing[request.identifier] = request;
        if (![wanted containsObject:request.identifier] || !authorized) [remove addObject:request.identifier];
    }
    [center removePendingNotificationRequestsWithIdentifiers:remove];
    NSMutableArray *accepted = [NSMutableArray new];
    NSString *failure = nil;
    if (authorized) for (NSDictionary *item in desired) {
        NSString *identifier = item[@"id"];
        UNNotificationRequest *old = existing[identifier];
        if (old && [old.content.title isEqual:item[@"title"]] && [old.content.body isEqual:item[@"body"]]) {
            [accepted addObject:item[@"key"]];
            continue;
        }
        double interval = [item[@"due"] doubleValue] / 1000.0 - NSDate.date.timeIntervalSince1970;
        // If it became due during reconciliation, leave it for the runtime
        // catch-up path instead of silently recording a future delivery.
        if (interval <= 0) continue;
        UNMutableNotificationContent *content = [UNMutableNotificationContent new];
        content.title = item[@"title"];
        content.body = item[@"body"];
        content.sound = UNNotificationSound.defaultSound;
        // UTC calendar components preserve the instant across travel and sleep.
        NSCalendar *calendar = [[NSCalendar alloc] initWithCalendarIdentifier:NSCalendarIdentifierGregorian];
        calendar.timeZone = [NSTimeZone timeZoneForSecondsFromGMT:0];
        NSDateComponents *parts = [calendar components:NSCalendarUnitYear | NSCalendarUnitMonth | NSCalendarUnitDay | NSCalendarUnitHour | NSCalendarUnitMinute | NSCalendarUnitSecond
            fromDate:[NSDate dateWithTimeIntervalSince1970:[item[@"due"] doubleValue] / 1000.0]];
        parts.timeZone = calendar.timeZone;
        parts.calendar = calendar;
        UNCalendarNotificationTrigger *trigger = [UNCalendarNotificationTrigger triggerWithDateMatchingComponents:parts repeats:NO];
        UNNotificationRequest *request = [UNNotificationRequest requestWithIdentifier:identifier content:content trigger:trigger];
        dispatch_semaphore_t sem = dispatch_semaphore_create(0);
        __block NSError *error;
        [center addNotificationRequest:request withCompletionHandler:^(NSError *e) { error = e; dispatch_semaphore_signal(sem); }];
        if (!waitFor(sem)) { failure = @"系统提醒排队超时，将重试"; break; }
        if (error) { failure = error.localizedDescription; break; }
        [accepted addObject:item[@"key"]];
    }
    NSMutableDictionary *result = [@{ @"supported": @YES, @"authorized": @(authorized), @"accepted": accepted } mutableCopy];
    if (failure) result[@"error"] = failure;
    return result;
}

char *tf_notifications_perform(const char *json) {
    @autoreleasepool {
        @try {
            NSData *data = [[NSString stringWithUTF8String:json] dataUsingEncoding:NSUTF8StringEncoding];
            NSDictionary *input = [NSJSONSerialization JSONObjectWithData:data options:0 error:nil];
            NSDictionary *result = perform(input);
            NSData *encoded = [NSJSONSerialization dataWithJSONObject:result options:0 error:nil];
            return strdup([[NSString alloc] initWithData:encoded encoding:NSUTF8StringEncoding].UTF8String);
        } @catch (NSException *exception) {
            NSData *encoded = [NSJSONSerialization dataWithJSONObject:@{ @"error": exception.reason ?: @"系统提醒不可用" } options:0 error:nil];
            return strdup([[NSString alloc] initWithData:encoded encoding:NSUTF8StringEncoding].UTF8String);
        }
    }
}

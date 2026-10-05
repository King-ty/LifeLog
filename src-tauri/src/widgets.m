#import <Foundation/Foundation.h>
#include <stdlib.h>
#include <string.h>
#include <dlfcn.h>
#include <notify.h>

// App Groups are supplied by the signed packaging step, never invented at runtime.
char *tf_widgets_configuration(void) {
    @autoreleasepool {
        NSBundle *bundle = NSBundle.mainBundle;
        NSString *group = [bundle objectForInfoDictionaryKey:@"LifeLogWidgetGroup"];
        NSString *scheme = [bundle objectForInfoDictionaryKey:@"LifeLogWidgetScheme"];
        if (!group.length || !scheme.length) return NULL;
        NSURL *container = [NSFileManager.defaultManager containerURLForSecurityApplicationGroupIdentifier:group];
        NSString *bridge = [bundle.privateFrameworksPath stringByAppendingPathComponent:@"LifeLogWidgetBridge.dylib"];
        if (!container || ![NSFileManager.defaultManager fileExistsAtPath:bridge]) return NULL;
        NSDictionary *config = @{ @"path":container.path, @"scheme":scheme };
        NSData *data = [NSJSONSerialization dataWithJSONObject:config options:0 error:NULL];
        return data ? strdup([[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding].UTF8String) : NULL;
    }
}
bool tf_widgets_reload(void) {
    static void (*reload)(void) = NULL;
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        NSString *path = [NSBundle.mainBundle.privateFrameworksPath stringByAppendingPathComponent:@"LifeLogWidgetBridge.dylib"];
        void *library = dlopen(path.fileSystemRepresentation, RTLD_NOW | RTLD_LOCAL);
        if (library) reload = dlsym(library, "lifelog_reload_widgets");
    });
    if (!reload) return false;
    reload();
    return true;
}
void tf_widgets_listen(void (*wake)(void)) {
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        NSString *name = [NSBundle.mainBundle.bundleIdentifier stringByAppendingString:@".widgets.habit-inbox"];
        static int token;
        // A payload-free wake-up only. All data still comes from the validated
        // durable App Group inbox, so spoofing this notification grants no access.
        uint32_t status = notify_register_dispatch(name.UTF8String, &token, dispatch_get_main_queue(), ^(int unused) {
            (void)unused;
            wake();
        });
        if (status != NOTIFY_STATUS_OK) NSLog(@"LifeLog widget wake listener unavailable (%u)", status);
    });
}
char *tf_widgets_timezone(void) { return strdup(NSTimeZone.localTimeZone.name.UTF8String); }
void tf_widgets_free(char *value) { free(value); }

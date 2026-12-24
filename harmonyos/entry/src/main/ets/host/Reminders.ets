import { common, wantAgent } from '@kit.AbilityKit';
import { notificationManager } from '@kit.NotificationKit';
import { reminderAgentManager } from '@kit.BackgroundTasksKit';
import { fileIo as fs } from '@kit.CoreFileKit';
import { util } from '@kit.ArkTS';

export interface SystemReminder { key: string; title: string; body: string; due: number; }
export interface ReminderResult { supported: boolean; authorized: boolean; accepted: string[]; error?: string; nativeCode?: number; }
interface SavedReminder extends SystemReminder { notificationId: number; }
interface QueueState { format: number; nextId: number; items: SavedReminder[]; }
interface NativeError extends Error { code: number; }
const firstId = 1000000;
const lastId = 1999999;
const testNotificationId = 2000001;

// Only scheduling metadata lives here; the workspace and credentials are untouched.
// Persist the intent BEFORE publishing. After a crash, OS notification IDs let us
// recover a successful publish whose Promise/bridge response never reached JS.
export class Reminders {
  private context: common.UIAbilityContext;
  private file: string;
  private serial: Promise<void> = Promise.resolve();
  private lastCounts: string = '';
  constructor(context: common.UIAbilityContext) {
    this.context = context;
    this.file = context.filesDir + '/timeflow-reminders.json';
  }
  async status(authorize: boolean = false): Promise<ReminderResult> {
    if (authorize && !(await notificationManager.isNotificationEnabled())) {
      try { await notificationManager.requestEnableNotification(this.context); }
      catch (_) { throw new Error('notification.denied'); }
    }
    return { supported: true, authorized: await notificationManager.isNotificationEnabled(), accepted: [] };
  }
  async send(title: string, body: string): Promise<void> {
    if (!(await notificationManager.isNotificationEnabled())) throw new Error('notification.denied');
    try {
      const agent = await wantAgent.getWantAgent({
        wants: [{ bundleName: 'app.timeflow.mobile', abilityName: 'EntryAbility',
          parameters: { timeflowOpenReminders: true } }],
        operationType: wantAgent.OperationType.START_ABILITY, requestCode: 2000000,
        wantAgentFlags: [wantAgent.WantAgentFlags.UPDATE_PRESENT_FLAG]
      });
      await notificationManager.publish({ id: 2000000,
        notificationSlotType: notificationManager.SlotType.SERVICE_INFORMATION,
        content: { notificationContentType: notificationManager.ContentType.NOTIFICATION_CONTENT_BASIC_TEXT,
          normal: { title, text: body } }, wantAgent: agent });
      console.info('TimeFlow reminder immediate submitted notificationId=2000000');
    } catch (_) { throw new Error('notification.unavailable'); }
  }
  reconcile(items: SystemReminder[], retain: SystemReminder[], enabled: boolean = true): Promise<ReminderResult> {
    const job = this.serial.then(() => this.update(items, retain, enabled));
    this.serial = job.then(() => {}, () => {});
    return job;
  }
  private async publishVerified(request: reminderAgentManager.ReminderRequestTimer): Promise<void> {
    console.info('TimeFlow reminder publish requested notificationId=' + request.notificationId +
      ',delaySeconds=' + request.triggerTimeInSeconds);
    const reminderId = await reminderAgentManager.publishReminder(request);
    // A resolved Promise alone is not proof of a durable OS registration.
    // Check the returned ID and read the OS queue back before acknowledging.
    console.info('TimeFlow reminder publish id=' + (Number.isFinite(reminderId) ? reminderId : -1) +
      ',notificationId=' + request.notificationId + ',delaySeconds=' + request.triggerTimeInSeconds);
    if (!Number.isInteger(reminderId) || reminderId < 0) throw new Error('notification.unconfirmed');
    const registered = await reminderAgentManager.getAllValidReminders();
    if (!registered.some((info: reminderAgentManager.ReminderInfo) =>
      info.reminderId === reminderId && info.reminderReq.notificationId === request.notificationId))
      throw new Error('notification.unconfirmed');
    console.info('TimeFlow reminder registration verified id=' + reminderId);
  }
  testScheduled(title: string, body: string): Promise<ReminderResult> {
    const job = this.serial.then(() => this.createTest(title, body));
    this.serial = job.then(() => {}, () => {});
    return job;
  }
  private async createTest(title: string, body: string): Promise<ReminderResult> {
    console.info('TimeFlow reminder scheduled test requested');
    const result: ReminderResult = { supported: true, authorized: false, accepted: [] };
    try {
      result.authorized = await notificationManager.isNotificationEnabled();
      if (!result.authorized) { result.error = 'notification.denied'; return result; }
      const existing = await reminderAgentManager.getAllValidReminders();
      for (const info of existing) {
        if (info.reminderReq.notificationId === testNotificationId) {
          try { await reminderAgentManager.cancelReminder(info.reminderId); }
          catch (error) { if ((error as NativeError).code !== 1700003) throw error as Error; }
        }
      }
      // Isolated from workspace records and Git. Repeated tests replace only
      // this test request; ordinary scheduling never removes it while enabled.
      await this.publishVerified({
        reminderType: reminderAgentManager.ReminderType.REMINDER_TYPE_TIMER,
        triggerTimeInSeconds: 60, title, content: body, expiredContent: body,
        ringDuration: 0, notificationId: testNotificationId,
        slotType: notificationManager.SlotType.SERVICE_INFORMATION,
        wantAgent: { pkgName: 'app.timeflow.mobile', abilityName: 'EntryAbility',
          parameters: { timeflowOpenReminders: true } }
      });
      result.accepted.push('test');
    } catch (error) {
      this.failure(result, error as Error);
    }
    return result;
  }
  private failure(result: ReminderResult, error: Error): void {
    const code = (error as NativeError).code;
    if (Number.isFinite(code)) result.nativeCode = code;
    result.error = error.message === 'notification.unconfirmed'
      ? 'notification.unconfirmed' : 'notification.schedule';
    console.warn('TimeFlow reminder reconciliation failed, code=' + String(result.nativeCode || 0) +
      ',reason=' + result.error);
  }
  private valid(item: SystemReminder): boolean {
    return !!item && typeof item.key === 'string' && item.key.length > 0 && item.key.length <= 1024 &&
      typeof item.title === 'string' && typeof item.body === 'string' &&
      Number.isFinite(item.due) && item.due > 0;
  }
  private read(): QueueState {
    if (!fs.accessSync(this.file)) return { format: 1, nextId: firstId, items: [] };
    if (fs.statSync(this.file).size > 1024 * 1024) throw new Error('notification.schedule');
    const state = JSON.parse(fs.readTextSync(this.file)) as QueueState;
    if (state.format !== 1 || !Number.isInteger(state.nextId) || state.nextId < firstId || state.nextId > lastId ||
      !Array.isArray(state.items) || state.items.length > 60 ||
      state.items.some((item: SavedReminder) => !this.valid(item) || !Number.isInteger(item.notificationId) ||
        item.notificationId < firstId || item.notificationId > lastId) ||
      new Set(state.items.map((item: SavedReminder) => item.notificationId)).size !== state.items.length)
      throw new Error('notification.schedule');
    return state;
  }
  private save(state: QueueState): void {
    const temporary = this.file + '.tmp';
    const bytes = new util.TextEncoder().encodeInto(JSON.stringify(state));
    const file = fs.openSync(temporary, fs.OpenMode.CREATE | fs.OpenMode.READ_WRITE | fs.OpenMode.TRUNC);
    try {
      let written = 0;
      while (written < bytes.byteLength) {
        const count = fs.writeSync(file.fd, bytes.buffer.slice(written), { offset: written });
        if (count <= 0) throw new Error('notification.schedule');
        written += count;
      }
      fs.fsyncSync(file.fd);
    } finally { fs.closeSync(file); }
    fs.renameSync(temporary, this.file);
  }
  private async update(items: SystemReminder[], retain: SystemReminder[], enabled: boolean): Promise<ReminderResult> {
    const result: ReminderResult = { supported: true, authorized: false, accepted: [] };
    try {
      if (!Array.isArray(items) || !Array.isArray(retain) || items.length > 60 || retain.length > 10000 ||
        items.some((item: SystemReminder) => !this.valid(item)) ||
        retain.some((item: SystemReminder) => !this.valid(item))) throw new Error('notification.schedule');
      result.authorized = await notificationManager.isNotificationEnabled();
      const state = this.read();
      const before = JSON.stringify(state);
      const existing = await reminderAgentManager.getAllValidReminders();
      const counts = 'requested=' + items.length + ',retained=' + retain.length + ',registered=' + existing.length;
      if (counts !== this.lastCounts) {
        console.info('TimeFlow reminder queue ' + counts);
        this.lastCounts = counts;
      }
      const now = Date.now();
      const testSlots = enabled && existing.some((info: reminderAgentManager.ReminderInfo) =>
        info.reminderReq.notificationId === testNotificationId) ? 1 : 0;
      const capacity = 30 - testSlots;
      const unique = new Set<string>();
      const future = (enabled ? items : []).filter((item: SystemReminder) => {
        if (item.due <= now || unique.has(item.key)) return false;
        unique.add(item.key); return true;
      }).sort((a: SystemReminder, b: SystemReminder) => a.due - b.due || a.key.localeCompare(b.key)).slice(0, capacity);
      // Past notifications still count towards Harmony's 30-reminder limit.
      // Preserve the newest ones only when there is room for upcoming reminders.
      const past = state.items.filter((row: SavedReminder) => enabled && row.due <= now &&
        retain.some((item: SystemReminder) => item.key === row.key && item.due === row.due) &&
        existing.some((info: reminderAgentManager.ReminderInfo) => info.reminderReq.notificationId === row.notificationId))
        .sort((a: SavedReminder, b: SavedReminder) => b.due - a.due).slice(0, capacity - future.length);
      const keep = state.items.filter((row: SavedReminder) => past.includes(row) || future.some((item: SystemReminder) =>
        row.key === item.key && row.due === item.due && row.title === item.title && row.body === item.body));
      if (result.authorized) result.accepted = future.filter((item: SystemReminder) => keep.some((row: SavedReminder) =>
        row.key === item.key && row.due === item.due && existing.some((info: reminderAgentManager.ReminderInfo) =>
          info.reminderReq.notificationId === row.notificationId))).map((item: SystemReminder) => item.key);
      // Do not allocate replacements if cancellation failed: retry with the same
      // durable mapping next time instead of losing track of obsolete requests.
      for (const info of existing) {
        const id = info.reminderReq.notificationId || 0;
        const cancelTest = !enabled && id === testNotificationId;
        if (!cancelTest && (id < firstId || id > lastId || keep.some((row: SavedReminder) => row.notificationId === id))) continue;
        try { await reminderAgentManager.cancelReminder(info.reminderId); }
        catch (error) { if ((error as NativeError).code !== 1700003) throw error as Error; }
      }
      state.items = keep;
      if (JSON.stringify(state) !== before) this.save(state);
      if (!result.authorized) return result;
      for (const item of future) {
        let row = state.items.find((saved: SavedReminder) => saved.key === item.key && saved.due === item.due);
        if (row && existing.some((info: reminderAgentManager.ReminderInfo) => info.reminderReq.notificationId === row!.notificationId)) {
          continue;
        }
        // A slow cancellation may cross the due time. Let the common overdue
        // delivery path handle it; never turn a past event into a new countdown.
        if (item.due <= Date.now()) continue;
        if (!row) {
          while (state.items.some((saved: SavedReminder) => saved.notificationId === state.nextId))
            state.nextId = state.nextId === lastId ? firstId : state.nextId + 1;
          row = { key: item.key, due: item.due, title: item.title, body: item.body, notificationId: state.nextId };
          state.nextId = state.nextId === lastId ? firstId : state.nextId + 1;
          state.items.push(row);
          this.save(state);
        }
        // A countdown represents the already-resolved absolute instant. Unlike
        // a local calendar alarm it does not move from 09:00 Shanghai to 09:00 London.
        const request: reminderAgentManager.ReminderRequestTimer = {
          reminderType: reminderAgentManager.ReminderType.REMINDER_TYPE_TIMER,
          triggerTimeInSeconds: Math.max(1, Math.ceil((item.due - Date.now()) / 1000)),
          title: item.title, content: item.body, expiredContent: item.body, ringDuration: 0,
          notificationId: row.notificationId, slotType: notificationManager.SlotType.SERVICE_INFORMATION,
          wantAgent: { pkgName: 'app.timeflow.mobile', abilityName: 'EntryAbility',
            parameters: { timeflowOpenReminders: true } }
        };
        await this.publishVerified(request);
        result.accepted.push(item.key);
      }
    } catch (error) {
      // Numeric SDK diagnostics only; no titles, workspace content or credentials.
      this.failure(result, error as Error);
    }
    return result;
  }
}

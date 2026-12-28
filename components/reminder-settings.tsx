'use client';
import {
  Bell,
  Clock3,
  BellRing,
  ChevronRight,
  SlidersHorizontal,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/components/i18n-provider';
import { ReminderSetupGuide } from '@/components/reminder-setup-guide';
import { getPlatform } from '@/lib/platform';
import { OvertimeSettings } from './overtime-settings';
import type { OvertimeSettings as Rule } from '@/lib/overtime';
import type { Workspace } from '@/lib/core';
import { localInput } from '@/lib/core';
import {
  channels as availableChannels,
  channelEnabled,
  type ReminderChannel,
  type ReminderChannels,
} from '@/lib/reminder-policy';
import { privacyLevels, type DisplayPrivacy } from '@/lib/display-privacy';
import type { ScheduleStatus } from '@/lib/reminder-scheduler';

export type ReminderSettingsProps = {
  demo: boolean;
  busy: boolean;
  enabled: boolean;
  notificationPrivacy: DisplayPrivacy;
  widgetPrivacy: DisplayPrivacy;
  setNotificationPrivacy: (level: DisplayPrivacy) => Promise<void>;
  setWidgetPrivacy: (level: DisplayPrivacy) => Promise<void>;
  channels?: ReminderChannels;
  overtime?: Rule;
  workspace: Workspace;
  setOvertime: (settings: Rule) => Promise<void>;
  setChannel: (channel: ReminderChannel, value: boolean) => Promise<void>;
  enhanced?: boolean;
  precision?: 'standard' | 'precise';
  scheduleStatus?: ScheduleStatus;
  zone: string;
  run: (fn: () => Promise<unknown>) => Promise<void>;
  toggle: () => Promise<void>;
  testNotification: () => Promise<void>;
  testScheduledNotification: () => Promise<void>;
  setMessage: (message: string) => void;
};
export function ReminderSettings({
  demo,
  busy,
  enabled,
  channels,
  notificationPrivacy,
  widgetPrivacy,
  setNotificationPrivacy,
  setWidgetPrivacy,
  workspace,
  overtime,
  setOvertime,
  setChannel,
  enhanced,
  precision,
  scheduleStatus,
  zone,
  run,
  toggle,
  testNotification,
  testScheduledNotification,
  setMessage,
}: ReminderSettingsProps) {
  const { tr } = useI18n();
  const levels = { full: tr('完整'), compact: tr('简洁'), private: tr('隐私') };
  const labels = {
    schedule: tr('日程'),
    task: tr('待办'),
    habit: tr('习惯'),
    goal: tr('时间目标'),
    review: tr('待确认日程'),
    overtime: tr('超时提醒'),
  };
  const notifications = getPlatform().notifications;
  return (
    <div className="reminder-settings">
      <section className="reminder-setting-card">
        <div className="reminder-setting-row">
          <Bell size={20} />
          <div>
            <strong>{tr('本机系统通知')}</strong>
            <p>{enabled ? tr('已开启') : tr('未开启')}</p>
          </div>
          <Button
            variant="outline"
            disabled={busy || demo}
            aria-pressed={enabled}
            onClick={() => void run(toggle)}
          >
            {enabled ? tr('关闭通知') : tr('开启通知')}
          </Button>
        </div>
        {demo && <p className="muted">{tr('示例模式仅展示应用内提醒')}</p>}
        {notifications.openSettings && (
          <Button
            variant="ghost"
            disabled={busy || demo}
            onClick={() => void run(() => notifications.openSettings!())}
          >
            {tr('系统通知设置')}
            <ChevronRight size={15} />
          </Button>
        )}
      </section>
      <section className="reminder-setting-card privacy-options">
        <strong>{tr('锁屏与桌面隐私')}</strong>
        {(
          [
            [tr('系统通知'), notificationPrivacy, setNotificationPrivacy],
            [tr('小组件'), widgetPrivacy, setWidgetPrivacy],
          ] as const
        ).map(([name, value, save]) => (
          <fieldset key={name} disabled={demo || busy}>
            <legend>{name}</legend>
            <div>
              {privacyLevels.map((level) => (
                <button
                  key={level}
                  type="button"
                  aria-pressed={value === level}
                  onClick={() => {
                    if (value !== level) void run(() => save(level));
                  }}
                >
                  {levels[level]}
                </button>
              ))}
            </div>
          </fieldset>
        ))}
        <p className="muted">
          {tr(
            '简洁隐藏活动和随记正文。隐私仅显示通用提示或计时状态与时长。系统刷新可能有延迟。',
          )}
        </p>
      </section>
      <section className="reminder-setting-card">
        <strong>{tr('本机通知类型')}</strong>
        <p className="muted">
          {tr(
            '系统通知需要打开本机总开关。日程、待办、习惯和目标仍可在提醒中心查看。',
          )}
        </p>
        <div className="reminder-channels">
          {availableChannels.map((channel) => {
            const checked = channelEnabled(channels, channel);
            return (
              <label key={channel}>
                <span>{labels[channel]}</span>
                <input
                  type="checkbox"
                  role="switch"
                  aria-checked={checked}
                  disabled={busy || demo}
                  checked={checked}
                  onChange={(event) => {
                    const value = event.currentTarget.checked;
                    void run(() => setChannel(channel, value));
                  }}
                />
              </label>
            );
          })}
        </div>
        <p className="muted">
          {tr(
            '待确认日程默认关闭。开启后，日程结束时若没有关联记录，可从提醒进入每日回顾。',
          )}
        </p>
      </section>
      {channelEnabled(channels, 'overtime') && (
        <section className="reminder-setting-card">
          <OvertimeSettings
            key={JSON.stringify(overtime)}
            workspace={workspace}
            settings={overtime}
            disabled={busy || demo}
            save={(next) =>
              void run(async () => {
                await setOvertime(next);
                setMessage(tr('超时设置已保存到本机'));
              })
            }
          />
        </section>
      )}
      {notifications.precision && !demo && (
        <section className="reminder-setting-card">
          <div className="reminder-setting-row">
            <Clock3 size={20} />
            <div>
              <strong>{tr('准时优先')}</strong>
              <p>{tr('改善锁屏时的准时性')}</p>
            </div>
            <Button
              variant="outline"
              disabled={busy || precision === undefined}
              aria-pressed={precision === 'precise'}
              aria-label={
                precision === 'precise'
                  ? tr('关闭准时优先')
                  : tr('开启准时优先')
              }
              onClick={() =>
                void run(async () => {
                  await notifications.precision!.set(
                    precision === 'precise' ? 'standard' : 'precise',
                  );
                })
              }
            >
              {precision === 'precise' ? tr('关闭') : tr('开启')}
            </Button>
          </div>
          <p className="muted">
            {tr(
              '准时优先可改善锁屏提醒，系统可能显示闹钟标记并增加唤醒耗电；通知声音和亮屏仍由系统设置决定。只影响本机已开启的提醒。',
            )}
          </p>
        </section>
      )}
      {notifications.enhanced && !demo && (
        <section className="reminder-setting-card">
          <div className="reminder-setting-row">
            <BellRing size={20} />
            <div>
              <strong>{tr('增强提醒')}</strong>
              <p>{tr('到点后短时维持提示')}</p>
            </div>
            <Button
              variant="outline"
              disabled={busy || enhanced === undefined || !enabled}
              aria-pressed={enhanced === true}
              aria-label={enhanced ? tr('关闭增强提醒') : tr('开启增强提醒')}
              onClick={() =>
                void run(async () => {
                  await notifications.enhanced!.set(!enhanced);
                })
              }
            >
              {enhanced ? tr('关闭') : tr('开启')}
            </Button>
          </div>
          <p className="muted">
            {tr(
              '默认关闭。到点后短时维持提示，约一分钟内自动结束；等待期间不常驻。可能增加耗电，需要系统允许通知、精确闹钟和后台运行。通知长期保留仍受系统限制。',
            )}
          </p>
        </section>
      )}
      <ReminderSetupGuide />
      <details className="reminder-advanced">
        <summary>
          <SlidersHorizontal size={17} />
          {tr('测试与诊断')}
          <ChevronRight size={15} />
        </summary>
        <p className="muted">{tr('仅在排查未收到提醒时使用。')}</p>
        <div className="reminder-controls">
          <Button
            variant="outline"
            disabled={busy || demo || !enabled}
            onClick={() => void run(testNotification)}
          >
            {tr('立即发送测试通知')}
          </Button>
          {notifications.testScheduled && (
            <Button
              variant="outline"
              disabled={busy || demo || !enabled}
              onClick={() => void run(testScheduledNotification)}
            >
              {tr('1 分钟后测试提醒')}
            </Button>
          )}
          {notifications.precision && (
            <Button
              variant="ghost"
              disabled={busy || demo}
              onClick={() =>
                void run(async () => {
                  const contents = await notifications.precision!.diagnostics();
                  await getPlatform().exportFile(
                    'lifelog-reminder-diagnostics.json',
                    contents,
                  );
                  setMessage(tr('已导出本机提醒诊断，不含记录正文或令牌。'));
                })
              }
            >
              {tr('导出提醒诊断')}
            </Button>
          )}
        </div>
        {enabled && scheduleStatus?.supported && (
          <p className="muted">
            {tr('已交给系统 ')}
            {scheduleStatus.queued}
            {tr(' 条提醒')}
            {scheduleStatus.through
              ? tr('，最晚至 {{value0}}', {
                  value0: localInput(scheduleStatus.through, zone).replace(
                    'T',
                    ' ',
                  ),
                })
              : ''}
            {scheduleStatus.remaining > 0
              ? tr(
                  '另有 {{value0}} 条尚未排队，请保持应用运行或稍后重新打开。',
                  { value0: scheduleStatus.remaining },
                )
              : ''}
          </p>
        )}
        <p className="muted">
          {scheduleStatus?.supported
            ? getPlatform().kind === 'harmonyos'
              ? tr(
                  '鸿蒙会通过系统发送已排队的提醒。每次打开会补排未来 8 天内最近 30 条；日程修改和稍后提醒会更新队列。关机、重启和勿扰模式可能影响送达，请定期打开 App 检查队列。',
                )
              : tr(
                  '系统会发送已排队的提醒。每次打开会补排未来 8 天内最近 60 条；日程修改和稍后提醒会更新队列。关机、专注模式或系统限制可能延迟展示。',
                )
            : tr(
                '应用运行期间检查提醒；网页关闭或浏览器暂停期间不能保证准时送达。',
              )}
        </p>
        <p className="muted">
          {tr('App 退出后无法获取其他设备上的日程修改；下次打开并同步后更新。')}
          {tr('重新打开或唤醒后会补列最近 30 天内未处理的提醒。')}
        </p>
      </details>
    </div>
  );
}

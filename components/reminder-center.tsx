'use client';
import { useApplicationQuery } from '@/hooks/use-application-query';
import { useI18n } from '@/components/i18n-provider';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bell,
  BellRing,
  BellOff,
  Settings2,
  ArrowLeft,
  Clock3,
  Check,
  CalendarDays,
  ChevronRight,
  CircleCheck,
} from 'lucide-react';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog';
import { deferredPanel } from '@/components/deferred-panel';
import {
  reminderDescription,
  notificationText,
  upcomingReminders,
} from '@/lib/reminder-presentation';
import {
  defaultOvertime,
  overtimeItems,
  type OvertimeSettings,
} from '@/lib/overtime';
import { channelEnabled } from '@/lib/reminder-policy';
import { displayPrivacy, type DisplayPrivacy } from '@/lib/display-privacy';
import { getPlatform } from '@/lib/platform';
import {
  consumeReminderActions,
  type NativeReminderAction,
} from '@/lib/reminder-actions';
import { deliverReminders } from '@/lib/reminder-delivery';
import {
  scheduleReminders,
  serialReminderRunner,
  registerReminderFlush,
  type ScheduleStatus,
} from '@/lib/reminder-scheduler';
import {
  groupPendingReminders,
  pendingReminders,
  loadReminderItems,
  type ReminderLedger,
  type ReminderItem,
} from '@/lib/reminders';
import type { LocalState } from '@/lib/browser-store';
const ReminderSettings = deferredPanel<
  import('@/components/reminder-settings').ReminderSettingsProps
>(() =>
  import('@/components/reminder-settings').then((module) => ({
    default: module.ReminderSettings,
  })),
);
export function ReminderCenter({
  state,
  zone,
  demo,
  openPlan,
  openTask,
  openHabit,
  openReview,
  onTimer,
  setWidgetPrivacy,
  openRequest = 0,
  onPendingChange,
  completeReminder,
}: {
  state: LocalState;
  now: number;
  zone: string;
  demo: boolean;
  openPlan: (id: string) => void;
  openTask: (id: string) => void;
  openHabit: (id: string) => void;
  openReview: (date: string) => void;
  setWidgetPrivacy: (privacy: DisplayPrivacy) => Promise<void>;
  onTimer: (r: ReminderItem, action: 'edit' | 'end' | 'show') => void;
  openRequest?: number;
  onPendingChange?: (count: number) => void;
  completeReminder: (action: NativeReminderAction) => Promise<boolean>;
}) {
  const { tr, locale, dateTime, message: localizeMessage } = useI18n();

  const [settings, setSettings] = useState(false);
  const [tab, setTab] = useState<'pending' | 'upcoming'>('pending');
  const [listLimit, setListLimit] = useState(30);
  const showInbox = () => {
    setSettings(false);
    setTab('pending');
    setListLimit(30);
    setOpen(true);
  };
  const [error, setError] = useState('');
  // An unrelated successful refresh must not erase the last button failure.
  const [backgroundError, setBackgroundError] = useState('');
  const [now, setNow] = useState(Date.now);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let alive = true;
    const check = () => {
      if (alive && getPlatform().lifecycle.active()) {
        setNow(Date.now());
        setRevision((value) => value + 1); // Consume notification actions immediately on resume.
      }
    };
    const timer = setInterval(check, 15000);
    const stopLifecycle = getPlatform().lifecycle.subscribe(check, (e) =>
      setError(String(e)),
    );
    return () => {
      alive = false;
      clearInterval(timer);
      stopLifecycle();
    };
  }, []);
  const [open, setOpen] = useState(
    () =>
      typeof window !== 'undefined' &&
      new URLSearchParams(window.location.search).has('reminders'),
  );
  // A notification may request the inbox before this module finishes loading.
  const [previousRequest, setPreviousRequest] = useState(0);
  const dialogRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // Notifications and view changes should reveal the heading and first item,
    // even when the same dialog was previously scrolled through settings.
    dialogRef.current?.scrollTo({ top: 0, left: 0, behavior: 'instant' });
  }, [open, settings, tab, openRequest]);
  if (previousRequest !== openRequest) {
    setPreviousRequest(openRequest);
    if (openRequest) {
      setOpen(true);
      setSettings(false);
      setTab('pending');
      setListLimit(30);
    }
  }
  const [ledger, setLedger] = useState<ReminderLedger>({
    enabled: false,
    receipts: {},
  });
  const [ready, setReady] = useState(demo);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [scheduleStatus, setScheduleStatus] = useState<ScheduleStatus>();
  const completeRef = useRef(completeReminder);
  useEffect(() => {
    completeRef.current = completeReminder;
  }, [completeReminder]);
  const [enhanced, setEnhanced] = useState<boolean>();
  useEffect(() => {
    const port = getPlatform().notifications.enhanced;
    if (!port || demo || !open) return;
    let active = true;
    void port
      .get()
      .then((value) => {
        if (active) setEnhanced(value);
      })
      .catch((e) => {
        if (active) setError(String(e));
      });
    return () => {
      active = false;
    };
  }, [demo, open, revision]);
  const [precision, setPrecision] = useState<'standard' | 'precise'>();
  useEffect(() => {
    const port = getPlatform().notifications.precision;
    if (!port || demo || !open) return;
    let active = true;
    void port
      .get()
      .then((mode) => {
        if (active) setPrecision(mode);
      })
      .catch((e) => {
        if (active) setError(e instanceof Error ? e.message : String(e));
      });
    return () => {
      active = false;
    };
  }, [demo, open, revision]);
  const serial = useRef(serialReminderRunner());
  const demoLedger = useRef<ReminderLedger>({ enabled: false, receipts: {} });
  const key = state.workspace.manifest.workspaceId;
  const minuteTick = state.workspace.habits?.some((h) => h.progressReminder)
    ? now
    : Math.floor(now / 60000) * 60000;
  const checkTick = Math.floor(now / 15000);
  const includeReview =
    !state.historyRemaining && channelEnabled(ledger.channels, 'review');
  const readItems = useMemo(
    () => () =>
      loadReminderItems(
        state.workspace,
        minuteTick,
        zone,
        state.conflicts,
        undefined,
        includeReview,
      ),
    [state.workspace, minuteTick, zone, state.conflicts, includeReview],
  );
  const query = useApplicationQuery(readItems);
  const baseItems = query?.value;
  const displayError = error || query?.error || backgroundError;
  const failure = displayError ? localizeMessage(displayError) : '';
  const overtimeKey = channelEnabled(ledger.channels, 'overtime')
    ? JSON.stringify(ledger.overtime || defaultOvertime)
    : '';
  const items = useMemo(() => {
    if (!baseItems) return [];
    if (!overtimeKey) return baseItems;
    const alerts = overtimeItems(
      state.workspace,
      state.conflicts,
      JSON.parse(overtimeKey) as OvertimeSettings,
      minuteTick,
    );
    return [
      ...baseItems,
      ...alerts.map((r) => ({ ...r, title: r.title || tr('正在计时') })),
    ].sort((a, b) => a.due - b.due || a.key.localeCompare(b.key));
  }, [
    baseItems,
    overtimeKey,
    state.workspace,
    state.conflicts,
    minuteTick,
    tr,
  ]);
  // Reconciliation of an empty schedule cancels existing notifications. A
  // pending or failed read must therefore never be submitted as an empty list.
  const loaded = !!baseItems;
  const current = useRef({ items, demo, key, loaded });
  useEffect(() => {
    current.current = { items, demo, key, loaded };
  }, [items, demo, key, loaded]);
  const transact = useCallback(
    async <T,>(fn: (l: ReminderLedger) => T) => {
      if (demo) {
        const next = structuredClone(demoLedger.current),
          result = fn(next);
        demoLedger.current = next;
        setLedger(next);
        return result;
      }
      const updated = await getPlatform().reminderTransaction(key, fn);
      if (current.current.key === key && !current.current.demo)
        setLedger(updated.ledger);
      return updated.result;
    },
    [demo, key],
  );
  // Restore device preferences before the first native reconciliation.
  // Starting with defaults could otherwise cancel a scheduled review.
  useEffect(() => {
    if (ready) return;
    let live = true;
    void transact(() => true)
      .then(() => {
        if (live) setReady(true);
      })
      .catch((e) => {
        if (live)
          setBackgroundError(e instanceof Error ? e.message : String(e));
      });
    return () => {
      live = false;
    };
  }, [ready, transact, revision]);
  const send = useCallback(
    async (
      items: ReminderItem[],
      privacy: DisplayPrivacy = displayPrivacy(ledger.privacy),
    ) => {
      const { title, body } = notificationText(items, zone, locale, privacy);
      await getPlatform().notifications.send(title, body, () => {
        setSettings(false);
        setTab('pending');
        setOpen(true);
      });
    },
    [zone, locale, setOpen, ledger.privacy],
  );
  const deliver = useCallback(
    () =>
      serial.current(async () => {
        const active = () =>
          ready &&
          current.current.loaded &&
          !demo &&
          current.current.key === key &&
          !current.current.demo;
        const actions = getPlatform().notifications.actions;
        if (actions && active())
          await consumeReminderActions({
            ...actions,
            workspaceId: key,
            currentItems: () => current.current.items,
            complete: (action) => completeRef.current(action),
            transact,
            active,
          });
        let schedule: ScheduleStatus | undefined;
        if (getPlatform().notifications.scheduling) {
          schedule = await scheduleReminders({
            transact,
            currentItems: () => current.current.items,
            active,
            zone,
            locale,
            reconcile: (items, retain, enabled) =>
              getPlatform().notifications.reconcile(
                items,
                retain,
                enabled,
                key,
              ),
          });
          if (active()) setScheduleStatus(schedule);
          if (schedule?.supported && !schedule.authorized) {
            const enabled = await transact((l) => l.enabled);
            if (enabled)
              throw new Error(
                schedule.error ||
                  tr('系统通知权限未开启，请在系统设置中允许 LifeLog 通知'),
              );
          }
        }
        if (schedule?.pendingActions) return;
        const sent = await deliverReminders({
          transact,
          currentItems: () => current.current.items,
          active,
          send,
        });
        if (schedule?.error) throw new Error(schedule.error);
        return sent || schedule?.supported;
      }),
    [transact, demo, key, send, zone, tr, locale, ready],
  );
  useEffect(() => registerReminderFlush(deliver), [deliver]);
  useEffect(
    () =>
      getPlatform().notifications.onOpen(
        () => {
          setSettings(false);
          setTab('pending');
          setListLimit(30);
          setOpen(true);
          setRevision((value) => value + 1);
        },
        (e) => setError(String(e)),
      ),
    [],
  );
  useEffect(() => {
    if (!loaded) return;
    let alive = true;
    void deliver()
      .then((sent) => {
        if (alive && sent) setBackgroundError('');
      })
      .catch((e) => {
        if (alive) {
          setBackgroundError(e instanceof Error ? e.message : String(e));
        }
      });
    return () => {
      alive = false;
    };
  }, [items, checkTick, deliver, revision, loaded]);
  useEffect(
    () => () => {
      current.current = { items: [], demo: true, key: '', loaded: false };
    },
    [],
  );
  const pending = pendingReminders(items, ledger, now);
  useEffect(() => {
    if (loaded) onPendingChange?.(pending.length);
  }, [pending.length, onPendingChange, loaded]);
  const upcoming = upcomingReminders(items, ledger, now);
  const visibleGroups =
    tab === 'pending'
      ? groupPendingReminders(pending)
      : upcoming.map((item) => ({ item, items: [item] }));
  const formatTime = (time: number) =>
    dateTime(time, zone, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  async function run(fn: () => Promise<unknown>) {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
      setRevision((value) => value + 1);
    }
  }
  async function toggle() {
    if (ledger.enabled) {
      await transact((l) => {
        l.enabled = false;
      });
      return;
    }
    await getPlatform().notifications.authorize();
    await transact((l) => {
      l.enabled = true;
    });
    await deliver();
  }
  async function testNotification() {
    if (demo) return;
    await send([
      {
        key: 'test',
        planId: '',
        title: tr('LifeLog 测试通知'),
        due: Date.now(),
        startsAt: Date.now(),
      },
    ]);
    setMessage(tr('已提交测试通知；若未看到，请检查系统通知设置和勿扰模式。'));
  }
  async function testScheduledNotification() {
    if (demo) return;
    await getPlatform().notifications.testScheduled?.(
      tr('LifeLog 后台测试提醒'),
      tr('这是一条由系统定时触发的测试通知。'),
    );
    setMessage(
      tr(
        '已提交 1 分钟后的测试提醒。现在可返回桌面或划掉 App，观察通知是否出现。',
      ),
    );
  }

  return (
    <>
      <button
        className="pill"
        onClick={showInbox}
        aria-label={
          pending.length
            ? tr('提醒数量', { count: pending.length })
            : tr('提醒')
        }
      >
        <Bell size={15} />
        {tr('提醒')}
        {pending.length > 0 && <b>{pending.length}</b>}
        {failure && <span title={failure}>!</span>}
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent
          ref={dialogRef}
          closeLabel={tr('关闭')}
          className="editor-dialog reminder-dialog"
        >
          <div className="reminder-heading">
            {settings && (
              <Button
                variant="ghost"
                size="icon"
                aria-label={tr('返回提醒')}
                onClick={() => setSettings(false)}
              >
                <ArrowLeft size={20} />
              </Button>
            )}
            <div>
              <DialogTitle>
                {settings ? tr('提醒设置') : tr('提醒中心')}
              </DialogTitle>
              <DialogDescription>
                {settings
                  ? tr('仅影响这台设备，不改变日程、待办和习惯。')
                  : tr('待处理与即将到来的提醒，都在这里。')}
              </DialogDescription>
            </div>
            {!settings && (
              <Button
                variant="ghost"
                size="icon"
                aria-label={tr('提醒设置')}
                onPointerEnter={() =>
                  void ReminderSettings.preload().catch(() => undefined)
                }
                onPointerDown={() =>
                  void ReminderSettings.preload().catch(() => undefined)
                }
                onClick={() => setSettings(true)}
              >
                <Settings2 size={20} />
              </Button>
            )}
          </div>
          {failure && (
            <div className="reminder-alert" role="alert">
              <p>{failure}</p>
              {!settings && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setSettings(true)}
                >
                  {tr('查看设置')}
                  <ChevronRight size={14} />
                </Button>
              )}
            </div>
          )}
          {message && (
            <output className="muted">{localizeMessage(message)}</output>
          )}
          {!settings ? (
            <>
              {!ledger.enabled && !demo && (
                <button
                  className="reminder-status"
                  onClick={() => setSettings(true)}
                >
                  <BellOff size={17} />
                  <span>{tr('本机通知未开启')}</span>
                  <ChevronRight size={16} />
                </button>
              )}
              <Tabs
                value={tab}
                onValueChange={(value) => {
                  setTab(value as 'pending' | 'upcoming');
                  setListLimit(30);
                }}
              >
                <TabsList className="reminder-tabs" aria-label={tr('提醒中心')}>
                  <TabsTrigger value="pending">
                    <BellRing size={16} />
                    {tr('待处理')}
                    <span>{pending.length}</span>
                  </TabsTrigger>
                  <TabsTrigger value="upcoming">
                    <Clock3 size={16} />
                    {tr('即将提醒')}
                    <span>{upcoming.length}</span>
                  </TabsTrigger>
                </TabsList>
                <TabsContent value={tab}>
                  {tab === 'pending' && pending.length > 0 && (
                    <div className="reminder-list-tools">
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={busy}
                        onClick={() =>
                          void run(() =>
                            transact((l) => {
                              for (const r of pending)
                                Object.assign((l.receipts[r.key] ||= {}), {
                                  dismissed: true,
                                  handledAt: Date.now(),
                                });
                            }),
                          )
                        }
                      >
                        <Check size={14} />
                        {tr('全部标为已处理')}
                      </Button>
                    </div>
                  )}
                  <div className="reminder-list">
                    {visibleGroups.slice(0, listLimit).map((group) => {
                      const r = group.item;
                      const snoozedUntil =
                        ledger.receipts[r.key]?.snoozedUntil || 0;
                      const due = snoozedUntil || r.due;
                      return (
                        <article className="reminder-row" key={r.key}>
                          <button
                            className="reminder-item-link"
                            onClick={() => {
                              setOpen(false);
                              if (r.entryId) onTimer(r, 'show');
                              else if (r.reviewDate) openReview(r.reviewDate);
                              else if (r.habitId) openHabit(r.habitId);
                              else if (r.taskId) openTask(r.taskId);
                              else openPlan(r.planId);
                            }}
                          >
                            <span className="reminder-item-icon">
                              {r.entryId ? (
                                <Clock3 size={20} />
                              ) : r.taskId || r.habitId ? (
                                <CircleCheck size={20} />
                              ) : (
                                <CalendarDays size={20} />
                              )}
                            </span>
                            <span className="reminder-item-copy">
                              <strong>{r.title}</strong>
                              <span className="muted">
                                {reminderDescription(r, zone, locale)}
                              </span>
                            </span>
                            <ChevronRight size={17} />
                          </button>
                          <div className="reminder-item-status">
                            <Clock3 size={13} />
                            {snoozedUntil > now
                              ? tr('稍后提醒 {{value0}}', {
                                  value0: formatTime(snoozedUntil),
                                })
                              : tab === 'upcoming'
                                ? tr('将于 {{time}} 提醒', {
                                    time: formatTime(due),
                                  })
                                : tr('提醒时间 {{time}}', {
                                    time: formatTime(due),
                                  })}
                            {group.items.length > 1 && (
                              <span className="reminder-series-count">
                                {tr('同一重复日程共 {{count}} 次待处理', {
                                  count: group.items.length,
                                })}
                              </span>
                            )}
                          </div>
                          {(tab === 'pending' || snoozedUntil > now) && (
                            <div className="reminder-item-actions">
                              <Button
                                variant="outline"
                                size="sm"
                                disabled={busy}
                                onClick={() =>
                                  void run(() =>
                                    transact((l) => {
                                      const receipt = (l.receipts[r.key] ||=
                                        {});
                                      receipt.handledAt = Date.now();
                                      receipt.snoozedUntil =
                                        receipt.handledAt + 10 * 60000;
                                      delete receipt.retryAt;
                                    }),
                                  )
                                }
                              >
                                <Clock3 size={14} />
                                {tr('10 分钟后')}
                              </Button>
                              <Button
                                variant="ghost"
                                size="sm"
                                disabled={busy}
                                onClick={() =>
                                  void run(() =>
                                    transact((l) => {
                                      Object.assign(
                                        (l.receipts[r.key] ||= {}),
                                        {
                                          dismissed: true,
                                          handledAt: Date.now(),
                                        },
                                      );
                                    }),
                                  )
                                }
                              >
                                <Check size={14} />
                                {r.entryId ? tr('继续计时') : tr('已处理')}
                              </Button>
                              {r.entryId && (
                                <>
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    disabled={busy}
                                    onClick={() => {
                                      setOpen(false);
                                      onTimer(r, 'end');
                                    }}
                                  >
                                    {tr('结束计时')}
                                  </Button>
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    disabled={busy}
                                    onClick={() => {
                                      setOpen(false);
                                      onTimer(r, 'edit');
                                    }}
                                  >
                                    {tr('修改结束时间')}
                                  </Button>
                                </>
                              )}
                              {group.items.length > 1 && (
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  disabled={busy}
                                  onClick={() =>
                                    void run(() =>
                                      transact((l) => {
                                        const handledAt = Date.now();
                                        for (const item of group.items)
                                          Object.assign(
                                            (l.receipts[item.key] ||= {}),
                                            { dismissed: true, handledAt },
                                          );
                                      }),
                                    )
                                  }
                                >
                                  <Check size={14} />
                                  {tr('全部 {{count}} 次已处理', {
                                    count: group.items.length,
                                  })}
                                </Button>
                              )}
                            </div>
                          )}
                        </article>
                      );
                    })}
                  </div>
                  {visibleGroups.length > listLimit && (
                    <Button
                      variant="ghost"
                      onClick={() => setListLimit((n) => n + 30)}
                    >
                      {tr('加载更多')}
                    </Button>
                  )}
                  {!visibleGroups.length && (
                    <div className="reminder-empty">
                      <span>
                        <Bell size={30} />
                      </span>
                      <strong>
                        {tab === 'pending'
                          ? tr('暂时没有待处理提醒')
                          : tr('还没有即将到来的提醒')}
                      </strong>
                      <p>
                        {tr('在待办、日程或习惯中设置提醒，到时再来处理。')}
                      </p>
                      {tab === 'pending' && upcoming.length > 0 && (
                        <Button
                          variant="outline"
                          onClick={() => setTab('upcoming')}
                        >
                          {tr('查看即将提醒')}
                        </Button>
                      )}
                    </div>
                  )}
                </TabsContent>
              </Tabs>
              <p className="reminder-footnote">
                {tab === 'pending'
                  ? tr('已处理只关闭提醒，不会完成待办或习惯打卡。')
                  : tr('显示未来 8 天内的提醒，也包括稍后提醒。')}
              </p>
            </>
          ) : (
            <ReminderSettings
              demo={demo}
              busy={busy}
              enabled={ledger.enabled}
              channels={ledger.channels}
              notificationPrivacy={displayPrivacy(ledger.privacy)}
              widgetPrivacy={displayPrivacy(state.widgetSettings?.privacy)}
              setWidgetPrivacy={setWidgetPrivacy}
              setNotificationPrivacy={async (value) => {
                await transact((l) => {
                  l.privacy = value;
                });
                await getPlatform().notifications.clearDelivered?.();
                await deliver();
              }}
              workspace={state.workspace}
              overtime={ledger.overtime}
              setOvertime={(settings) =>
                transact((l) => {
                  l.overtime = settings;
                })
              }
              setChannel={(channel, value) =>
                transact((l) => {
                  (l.channels ||= {})[channel] = value;
                })
              }
              enhanced={enhanced}
              precision={precision}
              scheduleStatus={scheduleStatus}
              zone={zone}
              run={run}
              toggle={toggle}
              testNotification={testNotification}
              testScheduledNotification={testScheduledNotification}
              setMessage={setMessage}
            />
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}

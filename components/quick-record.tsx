'use client';
import { useApplicationQuery } from '@/hooks/use-application-query';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpRight,
  Play,
  Square,
  ArrowRightLeft,
  NotebookPen,
  Pin,
  ChevronRight,
} from 'lucide-react';
import { useI18n } from '@/components/i18n-provider';
import { requestQuickCategory } from '@/lib/quick-category';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Picker, CategoryIcon } from '@/components/timeflow-controls';
import { useUnsavedWarning } from '@/hooks/use-unsaved-warning';
import { LiveClock } from '@/components/live-duration';
import { dateKey, loadReport, timeLabel, uid } from '@/lib/core';
import { entryDeviceName } from '@/lib/device-settings';
import { planTimerStop, runningTimers } from '@/lib/entry-time';
import { ShortTimerDialog } from '@/components/short-timer-dialog';
import type { ShortStopRequest } from '@/hooks/use-running-timer';
import type { LocalState } from '@/lib/local-state';
import type { QuickAction } from '@/lib/quick-actions';
import { getPlatform } from '@/lib/platform';
import { TimeDistribution } from '@/components/time-distribution';

export function QuickRecord({
  state,
  zone,
  now,
  visible,
  compact,
  canCompact,
  save,
  leave,
  openCompact,
  onDirty,
  openStatistics,
  requestKey,
  focusNoteRequest = 0,
}: {
  state: LocalState;
  zone: string;
  now: number;
  visible: boolean;
  compact: boolean;
  canCompact: boolean;
  save: (action: QuickAction) => Promise<unknown>;
  leave: () => Promise<void>;
  openCompact: () => Promise<void>;
  onDirty: (dirty: boolean) => void;
  openStatistics: (category?: string) => Promise<void>;
  requestKey: number;
  focusNoteRequest?: number;
}) {
  const { tr, duration, message } = useI18n();
  const [description, setDescription] = useState('');
  const [viewState, setViewState] = useState({
    key: requestKey,
    value: 'record',
  });
  const view = viewState.key === requestKey ? viewState.value : 'record';
  const setView = (value: string) => setViewState({ key: requestKey, value });
  const [category, setCategory] = useState('none');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<QuickAction | null>(null);
  const [error, setError] = useState('');
  const [target, setTarget] = useState<string>('');
  const [short, setShort] = useState<ShortStopRequest | null>(null);
  const [widgetRequested, setWidgetRequested] = useState(false);
  const focusedNoteRequest = useRef(0);
  useEffect(() => {
    if (
      visible &&
      focusNoteRequest &&
      focusNoteRequest !== focusedNoteRequest.current
    ) {
      focusedNoteRequest.current = focusNoteRequest;
      setViewState({ key: requestKey, value: 'note' });
      const frame = requestAnimationFrame(() =>
        document.getElementById('quick-note')?.focus(),
      );
      return () => cancelAnimationFrame(frame);
    }
  }, [visible, focusNoteRequest, requestKey]);
  const lock = useRef(false);
  const dirty = !!(
    description.trim() ||
    text.trim() ||
    category !== 'none' ||
    pending ||
    busy
  );
  useUnsavedWarning(dirty);
  useEffect(() => {
    onDirty(dirty);
    return () => onDirty(false);
  }, [dirty, onDirty]);
  const running = useMemo(
    () => runningTimers(state.workspace.entries, state.deviceId).all,
    [state.workspace.entries, state.deviceId],
  );
  const active =
    running.length === 1 ? running[0] : running.find((e) => e.id === target);
  const today = dateKey(now, zone);
  const readToday = useMemo(
    () =>
      visible
        ? () =>
            loadReport(state.workspace, today, today, zone, {
              excludedIds: state.conflicts
                .filter((c) => c.collection === 'entries')
                .map((c) => c.entityId),
              endAt: now,
            })
        : null,
    [visible, state.workspace, state.conflicts, today, zone, now],
  );
  const response = useApplicationQuery(readToday);
  const todayReport = response?.value;
  const identity = () => ({
    id: uid(),
    workspaceId: state.workspace.manifest.workspaceId,
  });
  const locked = busy || !!pending;
  async function run(action: QuickAction) {
    if (lock.current) return;
    if (
      (action.kind === 'switch' || action.kind === 'stop') &&
      !action.shortChoice
    ) {
      const id = action.kind === 'stop' ? action.entryId : action.stopId;
      const item = running.find((e) => e.id === id);
      const atMs = Date.parse(
        action.kind === 'stop' ? action.at : action.input.startedAt,
      );
      if (item) {
        const plan = planTimerStop(item, atMs);
        if (plan.kind === 'short') {
          setShort({
            entry: item,
            atMs,
            canSave: !!plan.endedAt,
            commit: async (choice) => {
              setShort(null);
              await run({
                ...action,
                shortChoice: choice,
                expectedStart: item.startedAt,
              });
              return undefined;
            },
          });
          return;
        }
      }
    }
    lock.current = true;
    setBusy(true);
    setError('');
    setPending(action);
    try {
      await save(action);
      setPending(null);
      if (action.kind === 'note') setText('');
      if (action.kind === 'stop') setTarget('');
      if (action.kind === 'start' || action.kind === 'switch') {
        setTarget(action.id);
        setDescription('');
        setCategory('none');
      }
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
      lock.current = false;
    }
  }
  function begin(switching: boolean) {
    void run({
      ...identity(),
      kind: switching ? 'switch' : 'start',
      stopId: switching ? active?.id : undefined,
      expectedStart: switching ? active?.startedAt : undefined,
      expectedIdle: !running.length,
      input: {
        startedAt: new Date().toISOString(),
        endedAt: null,
        timeZone: zone,
        description,
        categoryId: category === 'none' ? null : category,
      },
    });
  }
  return (
    <section className="quick-record" aria-label={tr('快捷记录')}>
      <div className="quick-record-heading">
        <strong>
          LifeLog <span>{tr('快捷记录')}</span>
        </strong>
        {canCompact && !compact && (
          <Button
            variant="ghost"
            size="icon"
            aria-label={tr('打开置顶小窗')}
            onClick={() =>
              void openCompact().catch((e) => setError(message(e)))
            }
          >
            <Pin size={17} />
          </Button>
        )}
        <Button
          variant="ghost"
          size="icon"
          aria-label={tr('返回完整界面')}
          onClick={() => void leave().catch((e) => setError(message(e)))}
        >
          <ArrowUpRight size={19} />
        </Button>
      </div>
      <fieldset
        className="insight-mode quick-view-tabs"
        aria-label={tr('快捷窗口视图')}
      >
        <button
          aria-pressed={view === 'record'}
          onClick={() => setView('record')}
        >
          <Play size={15} /> {tr('计时')}
        </button>
        <button aria-pressed={view === 'note'} onClick={() => setView('note')}>
          <NotebookPen size={15} /> {tr('随手记')}
        </button>
        <button
          aria-pressed={view === 'statistics'}
          onClick={() => setView('statistics')}
        >
          {tr('今日统计')}
        </button>
      </fieldset>
      <div className="quick-record-summary" hidden={view === 'statistics'}>
        <span>{tr('今日已记录')}</span>
        <strong>{todayReport ? duration(todayReport.totalMs) : '…'}</strong>
        {response && 'error' in response && (
          <span role="alert">{message(response.error)}</span>
        )}
      </div>
      {view === 'statistics' && todayReport && (
        <section className="quick-statistics">
          <TimeDistribution
            report={todayReport}
            onSelect={(id) => {
              void openStatistics(id).catch((e) => setError(message(e)));
            }}
            onAll={() => {
              void openStatistics().catch((e) => setError(message(e)));
            }}
          />
          <div className="daily-review-metrics">
            <div>
              <span>{tr('时间覆盖')}</span>
              <strong>{duration(todayReport.coveredMs)}</strong>
            </div>
            <div>
              <span>{tr('重叠增量')}</span>
              <strong>{duration(todayReport.overlapMs)}</strong>
            </div>
          </div>
          <p className="microcopy">{tr('仅统计已结束的记录')}</p>
        </section>
      )}
      <div hidden={view !== 'record'}>
        <ShortTimerDialog
          request={short}
          title={short?.entry.description?.trim() || tr('待补充内容')}
          deviceId={state.deviceId}
          zone={zone}
          busy={busy}
          onKeep={() => setShort(null)}
          onSave={(r) => void r.commit('keep')}
          onDiscard={(r) => void r.commit('discard')}
        />
        {running.length > 1 && (
          <Picker
            label={tr('选择计时器')}
            value={active?.id ?? 'none'}
            onChange={setTarget}
            options={[
              { value: 'none', label: tr('选择计时器') },
              ...running.map((e) => ({
                value: e.id,
                label: [
                  e.description || tr('待补充内容'),
                  timeLabel(e.startedAt, zone),
                  e.createdOnDeviceId === state.deviceId
                    ? tr('本机')
                    : entryDeviceName(e) || tr('其他设备'),
                ].join(' · '),
              })),
            ]}
          />
        )}
        <div className="quick-record-timer">
          <span>{active ? tr('正在计时') : tr('准备记录')}</span>
          <strong className="quick-record-clock">
            {active && visible ? (
              <LiveClock start={active.startedAt} />
            ) : (
              '00:00:00'
            )}
          </strong>
          {active && (
            <p>
              {active.description || tr('待补充内容')}
              {active.createdOnDeviceId !== state.deviceId &&
                ' · ' + (entryDeviceName(active) || tr('其他设备'))}
            </p>
          )}
          {active && (
            <Button
              className="primary"
              disabled={locked}
              onClick={() =>
                void run({
                  ...identity(),
                  kind: 'stop',
                  entryId: active.id,
                  expectedStart: active.startedAt,
                  at: new Date().toISOString(),
                  timeZone: zone,
                })
              }
            >
              <Square size={16} />
              {tr('结束计时')}
            </Button>
          )}
        </div>
        <fieldset disabled={locked} className="quick-record-fields">
          <label htmlFor="quick-activity">
            {active ? tr('下一段做什么？') : tr('正在做什么')}
          </label>
          <Input
            id="quick-activity"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder={tr('可以留空，之后再补充')}
          />
          <Picker
            label={tr('快捷分类')}
            value={category}
            onChange={setCategory}
            onCreate={(initialName) =>
              requestQuickCategory(setCategory, initialName)
            }
            createLabel={tr('新建分类')}
            options={[
              { value: 'none', label: tr('未分类') },
              ...state.workspace.categories
                .filter((c) => !c.archivedAt)
                .map((c) => ({
                  value: c.id,
                  label: c.name,
                  icon: <CategoryIcon category={c} size={16} />,
                })),
            ]}
          />
          <Button
            className="primary"
            disabled={running.length > 1 && !active}
            onClick={() => begin(!!active)}
          >
            {active ? <ArrowRightLeft size={16} /> : <Play size={16} />}{' '}
            {active ? tr('切换活动') : tr('开始计时')}
          </Button>
          {!!running.length && (
            <Button variant="outline" onClick={() => begin(false)}>
              ＋ {tr('同时计时')}
            </Button>
          )}
          {active && (
            <p className="microcopy">
              {tr('结束当前一段，并在同一时刻开始下一段。')}
            </p>
          )}
        </fieldset>
        {!!(running.length - Number(!!active)) && (
          <p className="microcopy">
            {tr('另外还有 {{count}} 条计时，本次操作不改变它们。', {
              count: running.length - Number(!!active),
            })}
          </p>
        )}
      </div>
      <div hidden={view !== 'note'}>
        <fieldset disabled={locked} className="quick-record-note">
          <label htmlFor="quick-note">{tr('随手留一句')}</label>
          <Textarea
            id="quick-note"
            value={text}
            rows={3}
            onChange={(e) => setText(e.target.value)}
            placeholder={tr('写下此刻想记住的事')}
          />
          <Button
            variant="outline"
            disabled={!text.trim()}
            onClick={() =>
              void run({
                ...identity(),
                kind: 'note',
                date: dateKey(Date.now(), zone),
                text,
              })
            }
          >
            <NotebookPen size={16} />
            {tr('保存随手记')}
          </Button>
        </fieldset>
      </div>
      {error && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}
      {pending && error && (
        <div className="quick-record-retry">
          <Button disabled={busy} onClick={() => void run(pending)}>
            {tr('重试刚才的操作')}
          </Button>
          <Button
            variant="ghost"
            disabled={busy}
            onClick={() => {
              if (pending.kind === 'note') setText('');
              else if (pending.kind === 'start' || pending.kind === 'switch') {
                setDescription('');
                setCategory('none');
              }
              setPending(null);
              setError('');
            }}
          >
            {tr('放弃本次输入')}
          </Button>
        </div>
      )}
      {busy && <output>{tr('正在保存…')}</output>}
      <p className="microcopy">
        {compact
          ? tr('小窗已置顶，关闭窗口仍继续计时。')
          : tr('记录先保存在本机，自动同步沿用当前工作区设置。')}
      </p>
      {getPlatform().quickEntry && (
        <details className="quick-record-widget">
          <summary>
            <Pin size={16} />
            {tr('桌面快捷入口')}
            <ChevronRight size={15} />
          </summary>
          {widgetRequested && (
            <output className="microcopy block">
              {tr('已向系统请求添加卡片，请在桌面确认。')}
            </output>
          )}
          {(getPlatform().kind === 'harmonyos'
            ? [{ kind: 'timer' as const, label: tr('添加桌面卡片') }]
            : [
                { kind: 'timer' as const, label: tr('统计与记录卡') },
                { kind: 'agenda' as const, label: tr('日程卡') },
                { kind: 'note' as const, label: tr('随记卡') },
                { kind: 'habits' as const, label: tr('今日习惯') },
                { kind: 'habit' as const, label: tr('单个习惯') },
              ]
          ).map(({ kind, label }) => (
            <Button
              key={kind}
              variant="outline"
              disabled={busy}
              onClick={() => {
                void getPlatform()
                  .quickEntry!.pin(kind)
                  .then((requested) => {
                    setWidgetRequested(requested);
                    setError(
                      requested
                        ? ''
                        : getPlatform().kind === 'harmonyos'
                          ? tr(
                              '长按 LifeLog 图标，在服务卡片中选择记录、日程、随记或习惯卡。',
                            )
                          : getPlatform().kind === 'ios'
                            ? tr(
                                '长按 iPhone 主屏幕空白处，选择编辑与添加小组件，搜索 LifeLog；交互小组件需要 iOS 17 或更新版本。',
                              )
                            : getPlatform().kind === 'desktop'
                              ? tr(
                                  '右键点击 Mac 桌面，选择「编辑小组件」，搜索 LifeLog 并添加。',
                                )
                              : tr(
                                  '没有弹出添加窗口？请长按桌面空白处，在小组件中找到 LifeLog。',
                                ),
                    );
                  })
                  .catch((e) => setError(message(e)));
              }}
            >
              <Pin size={16} />
              {label}
            </Button>
          ))}
          <p className="microcopy">
            {getPlatform().kind === 'harmonyos'
              ? tr(
                  '长按 LifeLog 图标，在服务卡片中选择记录、日程、随记或习惯卡。',
                )
              : getPlatform().kind === 'ios'
                ? tr(
                    '长按 iPhone 主屏幕空白处，选择编辑与添加小组件，搜索 LifeLog；交互小组件需要 iOS 17 或更新版本。',
                  )
                : getPlatform().kind === 'desktop'
                  ? tr(
                      '右键点击 Mac 桌面，选择「编辑小组件」，搜索 LifeLog 并添加。',
                    )
                  : tr(
                      '没有弹出添加窗口？请长按桌面空白处，在小组件中找到 LifeLog。',
                    )}
          </p>
          {getPlatform().kind === 'android' && (
            <details className="quick-widget-guide">
              <summary>
                <Pin size={16} />
                {tr('找不到桌面卡片？')}
                <ChevronRight size={15} />
              </summary>
              <p>
                {tr(
                  'realme 手机若搜索不到：长按桌面空白处，进入「卡片 → 全部卡片 → 插件」，在列表中找到 LifeLog。',
                )}
              </p>
            </details>
          )}
          <p className="microcopy">
            {getPlatform().kind !== 'desktop' &&
              tr('也可长按 App 图标，打开快捷记录或随手记。')}
          </p>
        </details>
      )}
    </section>
  );
}

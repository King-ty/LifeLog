import { runInline, type Operation, run } from './operation.ts';
import { widgetTimers } from './widget-timers.ts';
import { displayPrivacy } from './display-privacy.ts';
import { widgetStatisticsProgram } from './widget-statistics.ts';
import { widgetOverview } from './widget-overview.ts';
import { widgetHabitsProgram } from './widget-habits.ts';
import type { LocalState } from './local-state.ts';
import type { WidgetView } from './platform/quick-entry.ts';
import type { createI18n } from './i18n/index.ts';

export function* widgetSnapshotProgram(
  state: LocalState,
  zone: string,
  minute: number,
  includeOverview: boolean,
  {
    tr,
    duration,
    dateTime,
  }: Pick<ReturnType<typeof createI18n>, 'tr' | 'duration' | 'dateTime'>,
  includeHabits = false,
): Operation<WidgetView> {
  const privacy = displayPrivacy(state.widgetSettings?.privacy);
  const hide = privacy === 'private',
    full = privacy === 'full';
  const statistics = hide
    ? undefined
    : yield* widgetStatisticsProgram(
        state.workspace,
        state.conflicts,
        zone,
        minute,
        { none: tr('未分类'), other: tr('其他分类') },
        {
          title: tr('每日统计'),
          unit: tr('投入（时:分）'),
          shortUnit: tr('累计投入'),
          hint: tr('打开刷新 · 仅统计已结束记录'),
          empty: tr('这一天还没有记录'),
          detail: tr('已排除冲突；重叠记录按投入累加'),
        },
        duration,
      );
  const overview =
    includeOverview && !hide
      ? widgetOverview(state.workspace, state.conflicts, zone, minute, {
          agenda: {
            title: tr('今日日程'),
            empty: tr('今天暂无后续安排'),
            calendar: tr('查看日历'),
            newPlan: tr('新建日程'),
            newTask: tr('新建任务'),
          },
          note: {
            title: tr('随记'),
            empty: tr('记下此刻的想法'),
            write: tr('写一条'),
          },
          allDay: tr('全天'),
          next: tr('下一项'),
          ongoing: tr('进行中'),
          todo: tr('待办'),
          remaining: (count) => tr('还有 {{count}} 项安排', { count }),
          dateTime,
        })
      : undefined;
  if (overview && !full) {
    overview.latestNote.text = '';
    overview.latestNote.timestamp = '';
    overview.latestNote.labels.empty = tr('打开 LifeLog 查看');
    overview.agenda.rows = overview.agenda.rows.map((row) => ({
      ...row,
      title: tr('日程'),
    }));
  }
  const w = state.workspace;
  const timers = widgetTimers(state, zone, tr);
  const active = timers.rows[0];
  const view = {
    timers,
    privacy,
    ...(statistics ? { statistics } : {}),
    ...overview,
    ...(includeHabits && full
      ? { habits: yield* widgetHabitsProgram(state, zone, minute, tr) }
      : {}),
    revision: state.revision,
    workspaceId: w.manifest.workspaceId,
    entryId: active?.id || null,
    startedAt: active?.startedAt || null,
    title:
      active?.title ||
      (timers.start?.title && timers.commands[0]?.templateId
        ? timers.start.title
        : tr('随时开始，记录此刻')),
    subtitle: hide
      ? tr('打开 LifeLog 查看')
      : timers.total > 1
        ? timers.remaining[1]
        : active?.device || tr('点击开始，说明和分类可随后补充'),
    color: active?.color || '#5B5FEF',
    labels: {
      manual: tr('补记'),
      shortStart: tr('开始'),
      shortStop: tr('结束'),
      start: tr('开始计时'),
      stop: tr('结束计时'),
      note: tr('随手记'),
      quick: tr('快捷记录'),
      hint: tr('点击后打开 App 保存 · 联网同步需运行 App'),
    },
  };
  return view;
}

export function widgetSnapshot(
  ...args: Parameters<typeof widgetSnapshotProgram>
) {
  return runInline(widgetSnapshotProgram(...args));
}
export function loadWidgetSnapshot(
  ...args: Parameters<typeof widgetSnapshotProgram>
) {
  return run(widgetSnapshotProgram(...args));
}

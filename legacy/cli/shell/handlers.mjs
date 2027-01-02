import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import {
  COLORS,
  ICONS,
  dateKey,
  periodRange,
  rangeBounds,
  report,
  shiftDate,
  uid,
} from '../../../lib/core.ts';
import {
  addHabit,
  addHabitLog,
  setHabitTotal,
  habitDayVersion,
  habitWeek,
  habitPeriod,
  habitStatistics,
  habitsCsv,
  pauseHabit,
  updateHabit,
  startHabit,
  removeHabitLog,
  assertHabitEditable,
  habitIndex,
} from '../../../lib/habits.ts';
import {
  addProject,
  updateProject,
  setProjectBudget,
  projectReport,
  projectReportCsv,
} from '../../../lib/projects.ts';
import { addNote, updateNote, listNotes, notesText } from '../../../lib/notes.ts';
import {
  addPlan,
  arrangeTask,
  setPlanOutcome,
  planList,
  planStats,
} from '../../../lib/plans.ts';
import {
  createSeries,
  editOccurrence,
  recurrenceNames,
} from '../../../lib/recurrence.ts';
import { planReview, reviewCsv } from '../../../lib/plan-review.ts';
import { reminderItems } from '../../../lib/reminders.ts';
import { taskList, taskStats } from '../../../lib/tasks.ts';
import { runningTimers } from '../../../lib/entry-time.ts';
import { applyQuickAction } from '../../../lib/quick-actions.ts';
import { resolveEntryGroup } from '../../../lib/entry-edit-conflicts.ts';
import {
  repeatEntry,
  organizeEntries,
  undoEntryEdit,
  entryEditPreview,
} from '../../../lib/entry-organizer.ts';
import { clone, ensureTags } from '../../../lib/core.ts';
import {
  boundedRangeView,
  excludedEntryConflicts,
  resolveEntryScope,
  mutateShared,
  streamEntries,
  streamLinkedGroups,
  transactWorkspace,
} from './ops.mjs';

const dayShift = (date, days) => shiftDate(date, days);

export function createHandlers({
  session,
  pos,
  flags,
  zone,
  tr,
  now,
  out,
  d,
  readText,
}) {
  const [, sub, arg] = pos;
  const mutate = (fn, extra = {}) =>
    mutateShared({ session, pos, flags, fn, ...extra });
  const dNow = { dateKey: (t) => dateKey(t, zone) };

  async function habit() {
    const date = String(flags.date || dNow.dateKey(Date.now()));
    if (sub === 'add')
      return mutate((w, m) =>
        addHabit(
          w,
          {
            ...d.habitInput(w),
            name: arg || '',
            kind: String(flags.kind || 'check'),
            unit: String(flags.unit || 'times'),
            startDate: date,
            goal: d.habitGoalInput(),
          },
          m.deviceId,
        ),
      );
    if (sub === 'set') {
      // Entries contribute on their own local day, which can fall on an
      // adjacent UTC file. Select that window inside the guarded write.
      const range = rangeBounds(dayShift(date, -1), dayShift(date, 1), 'UTC');
      return mutate(
        (w, m) => {
          const h = d.habitBy(w, arg);
          assertHabitEditable(w, h.id, m.conflicts || []);
          return setHabitTotal(
            w,
            h.id,
            date,
            zone,
            Number(flags.amount),
            m.deviceId,
            habitDayVersion(w, h.id, date),
            flags.note === undefined ? undefined : String(flags.note),
          );
        },
        { scopeOverride: { range } },
      );
    }
    if (
      [
        'check',
        'skip',
        'start',
        'edit',
        'pause',
        'resume',
        'archive',
        'unarchive',
      ].includes(sub)
    )
      return mutate((w, m) => {
        const h = d.habitBy(w, arg);
        assertHabitEditable(w, h.id, m.conflicts || []);
        if (sub === 'start')
          return d.beginTimer(w, m, (ws, at) =>
            startHabit(ws, h.id, m.deviceId, zone, at),
          );
        if (sub === 'edit')
          return updateHabit(
            w,
            h.id,
            d.habitInput(w),
            [
              'target',
              'frequency',
              'days',
              'weekdays',
              'match',
              'match-id',
              'bound',
              'upper',
            ].some((k) => flags[k] !== undefined)
              ? d.habitGoalInput(h)
              : undefined,
            date,
          );
        if (sub === 'pause' || sub === 'resume')
          return pauseHabit(w, h.id, date, sub === 'pause');
        if (sub === 'archive' || sub === 'unarchive') {
          pauseHabit(w, h.id, date, sub === 'archive');
          return updateHabit(w, h.id, {
            archivedAt: sub === 'archive' ? now() : null,
          });
        }
        return addHabitLog(
          w,
          h.id,
          {
            date,
            timeZone: zone,
            status: sub === 'skip' ? 'skipped' : 'progress',
            amount:
              flags.amount === undefined ? undefined : Number(flags.amount),
            note: String(flags.note || ''),
          },
          m.deviceId,
        );
      });
    if (sub === 'uncheck')
      return mutate((w, m) => {
        const logs = w.habitLogs.filter(
          (l) => l.id === arg || l.id.startsWith(String(arg)),
        );
        if (logs.length !== 1) throw new Error(tr('习惯打卡记录不存在'));
        assertHabitEditable(w, logs[0].habitId, m.conflicts || []);
        return removeHabitLog(w, logs[0].id);
      });
    if (['list', 'show'].includes(sub)) {
      const view = await session.readView();
      if (sub === 'list')
        return view.workspace.habits.filter((h) => !h.deletedAt);
      return d.habitBy(view.workspace, arg);
    }
    if (sub === 'report') {
      const today = dNow.dateKey(Date.now());
      const from = String(flags.from || dayShift(today, -27));
      const to = String(flags.to || today);
      // Habit stats are defined for <= ~1 year; read only overlapping entries (±1d).
      const { workspace: w, meta } = await boundedRangeView(
        session,
        dayShift(from, -1),
        dayShift(to, 1),
        zone,
      );
      const index = habitIndex(
        w,
        habitWeek(from),
        dayShift(habitWeek(to), 6),
        meta.conflicts || [],
      );
      const selected = arg
        ? [d.habitBy(w, arg)]
        : w.habits.filter((h) => !h.deletedAt);
      if (flags.format === 'csv') {
        process.stdout.write(
          habitsCsv({ ...w, habits: selected }, from, to, meta.conflicts || []),
        );
        return undefined;
      }
      return selected.map((h) => ({
        habit: h,
        ...habitStatistics(h, from, to, index, today),
        current: habitPeriod(h, to, index),
        conflict: index.blocked.has(h.id),
      }));
    }
    throw new Error(tr('未知习惯命令，请运行 lifelog help'));
  }

  async function project() {
    if (sub === 'add') {
      if (!arg) throw new Error('请填写长期任务名称');
      return mutate((w, m) =>
        addProject(w, { name: arg, ...d.projectInput() }, m.deviceId),
      );
    }
    if (
      [
        'edit',
        'done',
        'reopen',
        'archive',
        'unarchive',
        'delete',
        'restore',
      ].includes(sub)
    )
      return mutate((w) =>
        updateProject(
          w,
          d.projectBy(w, arg).id,
          sub === 'edit'
            ? d.projectInput()
            : sub === 'done' || sub === 'reopen'
              ? { completedAt: sub === 'done' ? now() : null }
              : sub === 'archive' || sub === 'unarchive'
                ? { archivedAt: sub === 'archive' ? now() : null }
                : { deletedAt: sub === 'delete' ? now() : null },
        ),
      );
    if (sub === 'budget') {
      if (typeof flags.week !== 'string' || flags.minutes === undefined)
        throw new Error('请指定 --week 日期和 --minutes 分钟或 none');
      return mutate((w, m) =>
        setProjectBudget(
          w,
          d.projectBy(w, arg).id,
          flags.week,
          flags.minutes === 'none' ? null : Number(flags.minutes),
          m.deviceId,
        ),
      );
    }
    const view = await session.readView();
    if (sub === 'list')
      return view.workspace.projects.filter((p) =>
        flags.deleted ? !!p.deletedAt : !p.deletedAt,
      );
    if (sub === 'show') return d.projectBy(view.workspace, arg);
    if (sub === 'report') {
      const range = periodRange(flags.month ? 'month' : 'week', zone);
      if (flags.month) {
        const end = new Date(range.from + 'T12:00Z');
        end.setUTCMonth(end.getUTCMonth() + 1);
        end.setUTCDate(0);
        range.to = end.toISOString().slice(0, 10);
      } else range.to = dayShift(range.from, 6);
      const from = String(flags.from || range.from);
      const to = String(flags.to || range.to);
      const { workspace: w, meta } = await boundedRangeView(
        session,
        from,
        to,
        zone,
      );
      const result = projectReport(
        w,
        from,
        to,
        zone,
        Date.now(),
        meta.conflicts || [],
      );
      if (arg) {
        result.rows = result.rows.filter(
          (r) => r.project?.id === d.projectBy(view.workspace, arg).id,
        );
        if (result.rows[0])
          result.total = {
            actualMs: result.rows[0].actualMs,
            plannedMs: result.rows[0].plannedMs,
            runningMs: result.rows[0].runningMs,
            completedInPeriod: result.rows[0].completedInPeriod,
            overdueTasks: result.rows[0].overdueTasks,
          };
      }
      if (flags.format === 'csv') {
        process.stdout.write(projectReportCsv(result));
        return undefined;
      }
      return result;
    }
    throw new Error('未知长期任务命令，请运行 lifelog help');
  }

  async function note() {
    if (sub === 'add') {
      const text = await d.noteInput(readText);
      if (text === undefined) throw new Error('需要 --text 或 --file');
      return mutate((w, m) =>
        addNote(
          w,
          String(flags.date || dNow.dateKey(Date.now())),
          text,
          m.deviceId,
        ),
      );
    }
    if (sub === 'edit' || sub === 'delete' || sub === 'restore') {
      const text = sub === 'edit' ? await d.noteInput(readText) : undefined;
      if (sub === 'edit' && text === undefined && flags.date === undefined)
        throw new Error('需要 --text、--file 或 --date');
      return mutate((w) => {
        const n = d.noteBy(w, arg);
        if (n.deletedAt && sub !== 'restore')
          throw new Error('请先恢复已删除的随手记');
        return updateNote(
          w,
          n.id,
          sub === 'edit'
            ? {
                ...(text !== undefined ? { text } : {}),
                ...(flags.date !== undefined
                  ? { date: String(flags.date) }
                  : {}),
              }
            : { deletedAt: sub === 'delete' ? now() : null },
        );
      });
    }
    const view = await session.readView();
    if (sub === 'show') return d.noteBy(view.workspace, arg);
    if (sub === 'list' || sub === 'export') {
      const notes = listNotes(view.workspace, d.noteFilters());
      if (sub === 'export') {
        if (typeof flags.output !== 'string')
          throw new Error('需要 --output 文本文件路径');
        await writeFile(resolve(flags.output), notesText(notes), 'utf8');
        return {
          status: 'exported',
          notes: notes.length,
          output: resolve(flags.output),
        };
      }
      return notes;
    }
    throw new Error('未知随手记命令，请运行 lifelog help');
  }

  async function plan() {
    if (sub === 'add') {
      if (!arg) throw new Error('请输入日程标题');
      return mutate((w, m) => {
        const p = addPlan(w, { title: arg, ...d.planInput(w) }, m.deviceId);
        if (!flags.repeat || flags.repeat === 'none') return p;
        const series = createSeries(w, p, {
          frequency: String(flags.repeat),
          until: flags.until ? String(flags.until) : null,
        });
        w.plans = w.plans.filter((v) => v.id !== p.id);
        return series;
      });
    }
    if (['done', 'skip', 'reopen'].includes(sub)) {
      if (flags.scope && flags.scope !== 'this')
        throw new Error('完成或跳过只适用于这一次');
      return mutate((w) =>
        setPlanOutcome(
          w,
          d.planBy(w, arg).id,
          sub === 'done' ? 'completed' : sub === 'skip' ? 'skipped' : null,
        ),
      );
    }
    if (['edit', 'delete', 'restore'].includes(sub))
      return mutate((w) => {
        const p = d.planBy(w, arg);
        if (p.deletedAt && sub !== 'restore')
          throw new Error('请先恢复已取消日程');
        const scope = String(flags.scope || 'this');
        if (!['this', 'future', 'all'].includes(scope))
          throw new Error('范围应为 this、future 或 all');
        const series = w.planSeries.find(
          (s) => s.id === p.occurrence?.seriesId,
        );
        const rule =
          flags.repeat || flags.until !== undefined
            ? {
                frequency: String(flags.repeat || series?.recurrence.frequency),
                until:
                  flags.until === 'none'
                    ? null
                    : String(flags.until || series?.recurrence.until || '') ||
                      null,
              }
            : undefined;
        if (
          rule &&
          (!series ||
            scope === 'this' ||
            !Object.hasOwn(recurrenceNames, rule.frequency))
        )
          throw new Error(
            '修改重复规则需指定重复日程、--scope all 或 future 及有效频率',
          );
        return editOccurrence(
          w,
          p.id,
          sub === 'edit'
            ? d.planInput(w, p)
            : { deletedAt: sub === 'delete' ? now() : null },
          scope,
          rule,
        );
      });
    if (sub === 'start')
      return mutate((w, m) =>
        d.beginTimer(w, m, (ws, at) =>
          d.record(
            ws,
            { startedAt: at, endedAt: null, timeZone: zone, source: 'timer' },
            m.deviceId,
            flags.task,
            arg,
          ),
        ),
      );
    const view = await session.readView();
    const excluded = (view.conflicts || [])
      .filter((c) => c.collection === 'entries')
      .map((c) => c.entityId);
    if (sub === 'reminders')
      return reminderItems(
        view.workspace,
        Date.now(),
        zone,
        view.conflicts || [],
      );
    if (sub === 'review') {
      const range = periodRange('week', zone);
      const from = String(flags.from || range.from);
      const to = String(flags.to || range.to);
      const { workspace: w, meta } = await boundedRangeView(
        session,
        from,
        to,
        zone,
      );
      const review = planReview(
        w,
        from,
        to,
        zone,
        Date.now(),
        meta.conflicts || [],
      );
      if (flags.format === 'csv') {
        process.stdout.write(reviewCsv(review));
        return undefined;
      }
      return review;
    }
    if (sub === 'list')
      return planList(
        view.workspace,
        {
          from: flags.from && String(flags.from),
          to: flags.to && String(flags.to),
          deleted: !!flags.deleted,
          search: flags.search && String(flags.search),
        },
        zone,
      );
    if (sub === 'show' || sub === 'report') {
      const p = d.planBy(view.workspace, arg);
      const linked =
        (await streamLinkedGroups(session, 'planId', new Set(excluded))).get(
          p.id,
        ) || [];
      const ws = { ...view.workspace, entries: linked, entryWindow: undefined };
      return { plan: p, ...planStats(ws, p.id, Date.now(), excluded) };
    }
    throw new Error('未知日程命令，请运行 lifelog help');
  }

  async function task() {
    if (sub === 'arrange')
      return mutate((w, m) => {
        const t = d.taskBy(w, arg);
        return arrangeTask(
          w,
          t.id,
          {
            title: t.title,
            categoryId: t.categoryId,
            notes: t.notes,
            tags: t.tagIds.map((id) => w.tags.find((x) => x.id === id).name),
            ...d.planInput(w),
          },
          m.deviceId,
        );
      });
    if (sub === 'add') {
      if (!arg) throw new Error('请输入任务标题');
      return mutate((w, m) => addPlanLikeTask(w, m));
    }
    if (['edit', 'done', 'reopen', 'delete', 'restore'].includes(sub))
      return mutate((w) => {
        const t = d.taskBy(w, arg);
        if (t.deletedAt && sub !== 'restore')
          throw new Error('请先恢复已删除任务');
        if (sub === 'done') return d.completeTask(w, t.id);
        if (
          sub === 'edit' &&
          (flags.repeat !== undefined || flags.until !== undefined)
        ) {
          d.updateTask(w, t.id, {
            ...d.taskInput(w),
            ...(flags.repeat === 'none' ? { recurrence: null } : {}),
          });
          return d.setTaskRepeat(
            w,
            t.id,
            flags.repeat === 'none'
              ? null
              : {
                  frequency: String(
                    flags.repeat || t.recurrence?.frequency || '',
                  ),
                  until:
                    flags.until === 'none'
                      ? null
                      : String(flags.until || t.recurrence?.until || '') ||
                        null,
                },
            zone,
          );
        }
        return d.updateTask(
          w,
          t.id,
          sub === 'edit'
            ? d.taskInput(w)
            : sub === 'done'
              ? { completedAt: now() }
              : sub === 'reopen'
                ? { completedAt: null }
                : { deletedAt: sub === 'delete' ? now() : null },
        );
      });
    if (sub === 'start') {
      if (!arg) throw new Error('请指定任务 ID');
      return mutate((w, m) =>
        d.beginTimer(w, m, (ws, at) =>
          d.record(
            ws,
            { startedAt: at, endedAt: null, timeZone: zone, source: 'timer' },
            m.deviceId,
            arg,
          ),
        ),
      );
    }
    const view = await session.readView();
    const excluded = excludedEntryConflicts(view);
    if (sub === 'list') {
      const viewName = String(flags.view || 'all');
      if (
        !['today', 'inbox', 'upcoming', 'all', 'completed', 'deleted'].includes(
          viewName,
        )
      )
        throw new Error('未知任务视图');
      const byTask = await streamLinkedGroups(session, 'taskId', excluded);
      const listed = taskList(
        view.workspace,
        viewName,
        dNow.dateKey(Date.now()),
        {
          zone,
          search: flags.search && String(flags.search),
          categoryId: flags.category
            ? d.categoryId(view.workspace) || 'none'
            : undefined,
        },
      );
      return listed.map((t) => {
        const ws = {
          ...view.workspace,
          entries: byTask.get(t.id) || [],
          entryWindow: undefined,
        };
        const {
          entries: _entries,
          running,
          ...stats
        } = taskStats(ws, t.id, Date.now(), [...excluded]);
        return { ...t, ...stats, runningCount: running.length };
      });
    }
    if (sub === 'show' || sub === 'report') {
      const t = d.taskBy(view.workspace, arg);
      const linked =
        (await streamLinkedGroups(session, 'taskId', excluded)).get(t.id) || [];
      return {
        task: t,
        ...taskStats(
          { ...view.workspace, entries: linked, entryWindow: undefined },
          t.id,
          Date.now(),
          [...excluded],
        ),
      };
    }
    throw new Error('未知待办命令，请运行 lifelog help');
  }
  function addPlanLikeTask(w, m) {
    return d.addTask(w, { title: arg, ...d.taskInput(w, true) }, m.deviceId);
  }

  async function organizePreview(cmd) {
    const ids = String(sub || '').split(',');
    const resolved = await resolveEntryScope(session, { ids, running: true });
    const scoped = await session.readScope(resolved);
    return runOrganize(cmd, scoped.workspace, scoped, false);
  }
  function runOrganize(cmd, w, m, apply) {
    const ids = String(sub || '')
      .split(',')
      .map((id) => d.entryBy(w, id).id);
    const request =
      cmd === 'split'
        ? {
            kind: 'split',
            ids,
            at: d.inputTime(flags.at || ''),
            timeZone: zone,
          }
        : cmd === 'merge'
          ? { kind: 'merge', ids }
          : {
              kind: 'bulk',
              ids,
              ...(flags.category !== undefined
                ? { categoryId: d.categoryId(w) }
                : {}),
              ...(flags['tag-mode'] !== undefined
                ? {
                    tags: {
                      mode: String(flags['tag-mode']),
                      names: String(flags.tags || '').split(','),
                    },
                  }
                : {}),
            };
    if (apply) return organizeEntries(w, m, request);
    return {
      preview: true,
      ...entryEditPreview(w, request, m.conflicts),
      request,
      requiresClientUpgrade:
        request.kind !== 'bulk' &&
        !w.manifest.requiredFeatures.includes('entry-organization-v1'),
    };
  }

  async function entries(cmd) {
    if (cmd === 'repeat')
      return mutate(
        (w, m) =>
          d.beginTimer(w, m, (ws, at) => {
            const source = d.entryBy(w, sub);
            return repeatEntry(
              { ...ws, entries: [source] },
              source.id,
              m.deviceId,
              zone,
              at,
              m.conflicts,
            );
          }),
        { scopeOverride: { ids: [sub], running: true } },
      );
    if (['split', 'merge', 'bulk-edit'].includes(cmd)) {
      if (flags.apply)
        return mutate((w, m) => runOrganize(cmd, w, m, true), {
          scopeOverride: {
            ids: String(sub || '').split(','),
            running: true,
          },
        });
      return organizePreview(cmd);
    }
    if (cmd === 'undo-entry-edit') {
      const view = await session.readView();
      const ids = view.entryUndo?.after?.map((e) => e.id) ?? [];
      if (view.workspace.entryWindow)
        return mutate(
          (w, m) => {
            undoEntryEdit(w, m);
            return { undone: true };
          },
          { scopeOverride: { ids, running: true } },
        );
      return transactWorkspace(session, (w, m) => {
        undoEntryEdit(w, m);
        return { undone: true };
      });
    }
    if (cmd === 'start')
      return mutate((w, m) =>
        d.beginTimer(w, m, (ws, at) =>
          d.record(
            ws,
            { startedAt: at, endedAt: null, timeZone: zone, source: 'timer' },
            m.deviceId,
          ),
        ),
      );
    if (cmd === 'stop')
      return mutate((w, m) => {
        const running = runningTimers(w.entries, m.deviceId).all;
        if (!flags.id && running.length > 1)
          throw new Error(tr('正在进行多项计时，请用 --id 选择要结束的记录。'));
        const e = flags.id ? d.entryBy(w, flags.id) : running[0];
        if (!e) throw new Error('本机没有正在计时的记录，请用 --id 指定');
        if (e.endedAt || e.deletedAt) throw new Error('记录已结束或已删除');
        const at = now(),
          choice = d.shortChoice(e, at);
        if (choice === 'discard')
          return d.updateEntry(w, e.id, { deletedAt: at });
        applyQuickAction(w, m, {
          id: uid(),
          workspaceId: w.manifest.workspaceId,
          kind: 'stop',
          entryId: e.id,
          at,
          timeZone: zone,
          shortChoice: choice,
        });
        return flags.text !== undefined
          ? d.updateEntry(w, e.id, { description: String(flags.text) })
          : d.entryBy(w, e.id);
      });
    if (cmd === 'add') {
      if (!flags.from || !flags.to) throw new Error('需要 --from 和 --to');
      const from = d.inputTime(flags.from);
      const to = d.inputTime(flags.to);
      return mutate(
        (w, m) => {
          return d.record(
            w,
            { startedAt: from, endedAt: to, timeZone: zone },
            m.deviceId,
          );
        },
        {
          scopeOverride: {
            range: { start: Date.parse(from), end: Date.parse(to) + 1 },
            running: true,
          },
        },
      );
    }
    if (cmd === 'edit')
      return mutate((w) => {
        const e = d.entryBy(w, sub);
        return d.updateEntry(w, e.id, {
          ...(flags.habit !== undefined
            ? {
                habitId:
                  flags.habit === 'none' ? null : d.habitBy(w, flags.habit).id,
              }
            : {}),
          ...(flags.task !== undefined
            ? {
                taskId:
                  flags.task === 'none' ? null : d.taskBy(w, flags.task).id,
              }
            : {}),
          ...(flags.text !== undefined
            ? { description: String(flags.text) }
            : {}),
          ...(flags.plan !== undefined
            ? {
                planId:
                  flags.plan === 'none' ? null : d.planBy(w, flags.plan).id,
              }
            : {}),
          ...(flags.from
            ? { startedAt: d.inputTime(flags.from), startTimeZone: zone }
            : {}),
          ...(flags.to
            ? { endedAt: d.inputTime(flags.to), endTimeZone: zone }
            : {}),
          ...(flags.project !== undefined
            ? { projectId: d.projectReference(w) }
            : {}),
          ...(flags.category ? { categoryId: d.categoryId(w) } : {}),
          ...(flags.tag
            ? { tagIds: ensureTags(w, String(flags.tag).split(',')) }
            : {}),
        });
      });
    if (cmd === 'delete' || cmd === 'restore')
      return mutate((w) => {
        const e = d.entryBy(w, sub);
        return d.updateEntry(w, e.id, {
          deletedAt: cmd === 'delete' ? now() : null,
        });
      });
    if (cmd === 'list') {
      const view = await session.readView();
      const taskId = flags.task
        ? d.taskBy(view.workspace, flags.task).id
        : null;
      const planId = flags.plan
        ? d.planBy(view.workspace, flags.plan).id
        : null;
      let datedIds = null;
      let sourceEntries;
      if (flags.date) {
        const date = String(flags.date);
        const bounded = await boundedRangeView(session, date, date, zone);
        datedIds = new Set(
          report(bounded.workspace, date, date, zone).entries.map((e) => e.id),
        );
        sourceEntries = bounded.workspace.entries.filter((e) =>
          datedIds.has(e.id),
        );
      } else {
        sourceEntries = [];
        for await (const e of streamEntries(session)) sourceEntries.push(e);
      }
      return sourceEntries.filter(
        (e) =>
          (flags.deleted ? !!e.deletedAt : !e.deletedAt) &&
          (!taskId || e.taskId === taskId) &&
          (!planId || e.planId === planId) &&
          (!datedIds || datedIds.has(e.id)),
      );
    }
    if (cmd === 'report') {
      const range =
        flags.from && flags.to
          ? { from: String(flags.from), to: String(flags.to) }
          : flags.date
            ? { from: String(flags.date), to: String(flags.date) }
            : periodRange(
                flags.month ? 'month' : flags.week ? 'week' : 'day',
                zone,
              );
      const bounded = await boundedRangeView(
        session,
        range.from,
        range.to,
        zone,
      );
      const r = report(bounded.workspace, range.from, range.to, zone, {
        categoryId: flags.category
          ? d.categoryId(bounded.workspace)
          : undefined,
        excludedIds: (bounded.meta.conflicts || [])
          .filter((c) => c.collection === 'entries')
          .map((c) => c.entityId),
      });
      return { ...r, entries: undefined };
    }
    throw new Error('未知命令。运行 lifelog help 查看用法');
  }

  function category() {
    if (sub !== 'add') throw new Error('未知命令。运行 lifelog help 查看用法');
    return mutate((w) => {
      if (!arg) throw new Error('请输入分类名称');
      if (w.categories.some((c) => c.name === arg))
        throw new Error('分类名称已存在');
      const c = {
        id: uid(),
        name: arg,
        color: String(flags.color || COLORS[0]),
        icon: String(flags.icon || ICONS[0]),
        style: 'soft',
        parentId: null,
        createdAt: now(),
        updatedAt: now(),
        archivedAt: null,
      };
      w.categories.push(c);
      return c;
    });
  }

  function resolveConflict(w, m) {
    if (!['local', 'remote'].includes(flags.use))
      throw new Error('请指定 --use local 或 --use remote');
    const c = m.conflicts.find((x) => x.id === arg);
    if (!c) throw new Error('冲突不存在');
    if (c.groupId) {
      const result = resolveEntryGroup(w, m.conflicts, c.id, flags.use);
      m.conflicts = result.conflicts;
      return {
        status: result.resolved ? 'resolved' : 'review_required',
        resolved: result.resolved ? arg : null,
      };
    }
    const current =
      c.collection === 'preferences'
        ? w.preferences
        : w[c.collection].find((e) => e.id === c.entityId);
    if (d.canonical(current) !== d.canonical(c.local)) {
      c.previousLocal = [...(c.previousLocal || []), clone(c.local)];
      c.local = clone(current ?? null);
      return {
        status: 'review_required',
        message:
          '当前内容已变化，新的本机候选已保存。请重新查看 conflicts list 后再选择。',
      };
    }
    const value = clone(c[flags.use]);
    if (c.collection === 'preferences') w.preferences = value;
    else {
      const at = w[c.collection].findIndex((e) => e.id === c.entityId);
      if (value) {
        if (at < 0) w[c.collection].push(value);
        else w[c.collection][at] = value;
      } else if (at >= 0) w[c.collection].splice(at, 1);
    }
    m.conflicts = m.conflicts.filter((x) => x.id !== arg);
    return { resolved: arg };
  }
  async function conflictHandler() {
    if (sub === 'list')
      return session.readView().then((s) => s.conflicts || []);
    if (sub === 'resolve')
      return transactWorkspace(session, (w, m) => resolveConflict(w, m));
    throw new Error('未知命令。运行 lifelog help 查看用法');
  }

  return {
    habit,
    project,
    note,
    plan,
    task,
    entries,
    category,
    conflictHandler,
    out: (v) => v !== undefined && out(v),
  };
}

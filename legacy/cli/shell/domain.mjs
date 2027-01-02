import {
  addEntry,
  dateKey,
  ensureTags,
  updateEntry,
  validDate,
  zonedInputToISO,
  canonical,
  uid,
} from '../../../lib/core.ts';
import {
  addTask,
  updateTask,
  completeTask,
  setTaskRepeat,
  recordTask,
} from '../../../lib/tasks.ts';
import { addPlan, planOverlaps, recordPlan } from '../../../lib/plans.ts';
import { getPlan } from '../../../lib/recurrence.ts';
import { ALL_WEEKDAYS } from '../../../lib/habits.ts';
import { planTimerStop, runningTimers } from '../../../lib/entry-time.ts';
import { applyQuickAction } from '../../../lib/quick-actions.ts';
import { AppError } from '../../../lib/errors.ts';

/** Pure domain helpers (ported from the legacy CLI without fs/git/storage deps). */
export function createDomain({ flags, zone, tr, now, readText }) {
  const entryBy = (w, id) => {
    const matches = w.entries.filter((e) => e.id.startsWith(id || ''));
    if (matches.length !== 1) throw new Error('记录 ID 不存在或匹配不唯一');
    return matches[0];
  };
  const noteBy = (w, id) => {
    if (typeof id !== 'string' || !id) throw new Error('请指定随手记 ID');
    const matches = w.notes.filter((n) => n.id.startsWith(id));
    if (matches.length !== 1) throw new Error('随手记 ID 不存在或匹配不唯一');
    return matches[0];
  };
  async function noteInput() {
    if (flags.text !== undefined && flags.file !== undefined)
      throw new Error('--text 和 --file 只能使用一个');
    if (flags.file !== undefined) {
      if (typeof flags.file !== 'string')
        throw new Error('--file 需要文本文件路径');
      return await readText(flags.file);
    }
    if (flags.text !== undefined) {
      if (typeof flags.text !== 'string')
        throw new Error('--text 需要文字内容');
      return flags.text;
    }
    return undefined;
  }
  const noteFilters = () => ({
    date: flags.date && String(flags.date),
    search: flags.search && String(flags.search),
    deleted: !!flags.deleted,
  });
  const taskBy = (w, id) => {
    if (typeof id !== 'string' || !id) throw new Error('请指定任务 ID');
    const matches = w.tasks.filter((t) => t.id.startsWith(id));
    if (matches.length !== 1) throw new Error('任务 ID 不存在或匹配不唯一');
    return matches[0];
  };
  const planBy = (w, id) => {
    if (typeof id !== 'string' || !id) throw new Error('请指定日程 ID');
    const exact = getPlan(w, id);
    if (exact) return exact;
    const matches = w.plans.filter((p) => p.id.startsWith(id));
    if (matches.length !== 1) throw new Error('日程 ID 不存在或匹配不唯一');
    return matches[0];
  };
  const habitBy = (w, id) => {
    const matches = (w.habits || []).filter(
      (h) => h.id === id || h.id.startsWith(String(id)),
    );
    if (matches.length !== 1) throw new Error(tr('习惯不存在'));
    return matches[0];
  };
  function categoryId(w) {
    if (!flags.category || flags.category === 'none') return null;
    const c = w.categories.filter(
      (c) => c.id === flags.category || c.name === flags.category,
    );
    if (c.length !== 1) throw new Error('分类不存在或名称不唯一');
    return c[0].id;
  }
  const inputTime = (value) => zonedInputToISO(String(value), zone);
  const projectBy = (w, id) => {
    if (typeof id !== 'string' || !id) throw new Error('请指定长期任务 ID');
    const matches = w.projects.filter(
      (p) => p.id === id || p.id.startsWith(id),
    );
    if (matches.length !== 1) throw new Error('长期任务 ID 不存在或匹配不唯一');
    return matches[0];
  };
  const projectReference = (w) =>
    flags.project === 'none' ? null : projectBy(w, flags.project).id;
  const projectInput = () => {
    const budget = (value) => (value === 'none' ? null : Number(value));
    return {
      ...(flags.name !== undefined ? { name: String(flags.name) } : {}),
      ...(flags.notes !== undefined ? { notes: String(flags.notes) } : {}),
      ...(flags.color !== undefined ? { color: String(flags.color) } : {}),
      ...(flags.budget !== undefined
        ? { totalBudgetMinutes: budget(flags.budget) }
        : {}),
      ...(flags['weekly-budget'] !== undefined
        ? { defaultWeeklyBudgetMinutes: budget(flags['weekly-budget']) }
        : {}),
    };
  };
  function habitGoalInput(h) {
    const g = h?.goals.at(-1);
    const frequency =
      flags.frequency ||
      (g?.period === 'week'
        ? g.daysPerWeek
          ? 'weekly-days'
          : 'weekly-total'
        : g?.weekdays.length < 7
          ? 'weekdays'
          : 'daily');
    if (
      !['daily', 'weekdays', 'weekly-days', 'weekly-total'].includes(frequency)
    )
      throw new Error(tr('习惯目标或频率无效'));
    const bound = flags.bound ?? g?.bound ?? 'min';
    if (
      !['min', 'max', 'range'].includes(bound) ||
      (bound !== 'range' && flags.upper !== undefined)
    )
      throw new Error(tr('习惯目标或频率无效'));
    const rule = flags.match ?? g?.match?.by ?? 'direct';
    if (
      !['direct', 'category', 'tag'].includes(rule) ||
      (rule === 'direct' && flags['match-id'] !== undefined)
    )
      throw new Error(tr('习惯目标或频率无效'));
    return {
      ...(rule !== 'direct'
        ? {
            match: {
              by: rule,
              id:
                flags['match-id'] ?? (g?.match?.by === rule ? g.match.id : ''),
            },
          }
        : {}),
      ...(bound !== 'min' ? { bound } : {}),
      ...(bound === 'range' ? { upper: Number(flags.upper ?? g?.upper) } : {}),
      target: Number(flags.target ?? g?.target ?? 1),
      period: frequency.startsWith('weekly') ? 'week' : 'day',
      daysPerWeek:
        frequency === 'weekly-days'
          ? Number(flags.days ?? g?.daysPerWeek ?? 3)
          : null,
      weekdays:
        frequency === 'weekdays'
          ? flags.weekdays
            ? String(flags.weekdays).split(',').map(Number)
            : g?.weekdays || [1, 2, 3, 4, 5]
          : ALL_WEEKDAYS,
    };
  }
  const habitInput = (w) => {
    if (
      flags['goal-alert'] !== undefined &&
      !['on', 'off'].includes(flags['goal-alert'])
    )
      throw new Error(tr('习惯目标或频率无效'));
    return {
      ...(flags['goal-alert'] !== undefined
        ? { progressReminder: flags['goal-alert'] === 'on' }
        : {}),
      ...(flags.name !== undefined ? { name: String(flags.name) } : {}),
      ...(flags.notes !== undefined ? { notes: String(flags.notes) } : {}),
      ...(flags.color !== undefined ? { color: String(flags.color) } : {}),
      ...(flags.icon !== undefined ? { icon: String(flags.icon) } : {}),
      ...(flags.step !== undefined ? { step: Number(flags.step) } : {}),
      ...(flags.group !== undefined ? { timeOfDay: String(flags.group) } : {}),
      ...(flags.project !== undefined
        ? { projectId: projectReference(w) }
        : {}),
      ...(flags.category !== undefined ? { categoryId: categoryId(w) } : {}),
      ...(flags.tag !== undefined
        ? { tagIds: ensureTags(w, String(flags.tag).split(',')) }
        : {}),
      ...(flags.remind !== undefined
        ? {
            reminder:
              flags.remind === 'none'
                ? null
                : {
                    time: String(flags.remind),
                    mode: flags['fixed-zone'] ? 'fixed' : 'local',
                    timeZone: zone,
                  },
          }
        : {}),
    };
  };
  function planInput(w, previous) {
    let schedule = previous?.schedule;
    if (flags.date !== undefined) {
      if (flags.from !== undefined || flags.to !== undefined)
        throw new Error('全天日期与具体时间不能同时指定');
      const first = String(flags.date),
        last = String(flags.through || flags.date);
      if (!validDate(first) || !validDate(last) || last < first)
        throw new Error('全天日期范围无效');
      const end = new Date(last + 'T12:00Z');
      end.setUTCDate(end.getUTCDate() + 1);
      schedule = {
        kind: 'all-day',
        startDate: first,
        endDate: end.toISOString().slice(0, 10),
      };
    } else if (flags.from !== undefined || flags.to !== undefined) {
      if (typeof flags.from !== 'string' || typeof flags.to !== 'string')
        throw new Error('请同时指定 --from 和 --to');
      schedule = {
        kind: 'timed',
        start: zonedInputToISO(flags.from, zone),
        end: zonedInputToISO(flags.to, zone),
        timeZone: zone,
      };
    } else if (flags.through !== undefined)
      throw new Error('--through 需要同时指定 --date');
    if (!schedule)
      throw new Error('日程需要 --from 与 --to，或 --date 全天日期');
    if (
      (!previous || canonical(previous.schedule) !== canonical(schedule)) &&
      !flags['allow-overlap'] &&
      planOverlaps(w, schedule, zone, previous?.id).length
    )
      throw new Error('与已有日程重叠，如需继续请加 --allow-overlap');
    return {
      schedule,
      ...(flags.remind !== undefined
        ? {
            reminder:
              flags.remind === 'none'
                ? null
                : { minutesBefore: Number(flags.remind), timeZone: zone },
          }
        : {}),
      ...(flags.title !== undefined ? { title: String(flags.title) } : {}),
      ...(flags.notes !== undefined ? { notes: String(flags.notes) } : {}),
      ...(flags.task !== undefined
        ? { taskId: flags.task === 'none' ? null : taskBy(w, flags.task).id }
        : {}),
      ...(flags.project !== undefined
        ? { projectId: projectReference(w) }
        : {}),
      ...(flags.category !== undefined ? { categoryId: categoryId(w) } : {}),
      ...(flags.tag !== undefined
        ? previous
          ? { tagIds: ensureTags(w, String(flags.tag).split(',')) }
          : { tags: String(flags.tag).split(',') }
        : {}),
    };
  }
  function taskInput(w, creating = false) {
    if (
      ['remind', 'remind-deadline', 'remind-at'].filter(
        (key) => flags[key] !== undefined,
      ).length > 1
    )
      throw new Error('一次只能选择一种待办提醒');
    const timing = (value, field) => {
      if (value === undefined) return {};
      if (String(value).includes('T')) {
        const at = inputTime(value);
        return {
          [field + 'Date']: dateKey(at, zone),
          [field + 'At']: { at, timeZone: zone },
        };
      }
      return {
        [field + 'Date']: value === 'none' ? null : String(value),
        [field + 'At']: null,
      };
    };
    return {
      ...(creating && flags.repeat && flags.repeat !== 'none'
        ? {
            repeat: {
              frequency: String(flags.repeat),
              until: flags.until ? String(flags.until) : null,
            },
            timeZone: zone,
          }
        : {}),
      ...(flags.title !== undefined ? { title: String(flags.title) } : {}),
      ...(flags.notes !== undefined ? { notes: String(flags.notes) } : {}),
      ...timing(flags.plan, 'planned'),
      ...timing(flags.deadline, 'deadline'),
      ...(flags['remind-at'] !== undefined
        ? {
            reminder: {
              basis: 'custom',
              at: inputTime(flags['remind-at']),
              timeZone: zone,
            },
          }
        : flags['remind-deadline'] !== undefined
          ? {
              reminder: {
                basis: 'deadline',
                minutesBefore: Number(flags['remind-deadline']),
              },
            }
          : flags.remind !== undefined
            ? {
                reminder:
                  flags.remind === 'none'
                    ? null
                    : { basis: 'planned', minutesBefore: Number(flags.remind) },
              }
            : {}),
      ...(flags.estimate !== undefined
        ? {
            estimateMinutes:
              flags.estimate === 'none' ? null : Number(flags.estimate),
          }
        : {}),
      ...(flags.project !== undefined
        ? { projectId: projectReference(w) }
        : {}),
      ...(flags.category !== undefined ? { categoryId: categoryId(w) } : {}),
      ...(flags.tag !== undefined
        ? creating
          ? { tags: String(flags.tag).split(',') }
          : { tagIds: ensureTags(w, String(flags.tag).split(',')) }
        : {}),
    };
  }
  const record = (
    w,
    input,
    deviceId,
    taskId = flags.task,
    planId = flags.plan,
  ) => {
    const fields = {
      ...input,
      ...(flags.habit !== undefined
        ? {
            habitId: flags.habit === 'none' ? null : habitBy(w, flags.habit).id,
          }
        : {}),
      ...(flags.text !== undefined ? { description: String(flags.text) } : {}),
      ...(flags.project !== undefined
        ? { projectId: projectReference(w) }
        : {}),
      ...(flags.category !== undefined ? { categoryId: categoryId(w) } : {}),
      ...(flags.tag !== undefined
        ? { tags: String(flags.tag).split(',') }
        : {}),
    };
    if (planId && planId !== 'none')
      return recordPlan(
        w,
        planBy(w, planId).id,
        {
          ...fields,
          ...(taskId
            ? { taskId: taskId === 'none' ? null : taskBy(w, taskId).id }
            : {}),
        },
        deviceId,
      );
    return taskId
      ? recordTask(w, taskBy(w, taskId).id, fields, deviceId)
      : addEntry(w, fields, deviceId);
  };
  function shortChoice(entry, at) {
    if (flags.keep && flags.discard)
      throw new Error(tr('只能选择保留或放弃其中一项'));
    const plan = planTimerStop(entry, Date.parse(at));
    if (plan.kind === 'invalid') throw new AppError('timer.reversed');
    if (plan.kind === 'short' && !flags.keep && !flags.discard)
      throw new Error(
        tr(
          '不足 1 分钟，计时仍在继续。用 --keep 保留实际时长，或用 --discard 放弃。',
        ),
      );
    if (plan.kind !== 'short') return;
    return flags.discard ? 'discard' : flags.keep ? 'keep' : undefined;
  }
  function beginTimer(w, m, create) {
    const at = now(),
      running = runningTimers(w.entries, m.deviceId).all;
    if (flags.switch && flags.parallel)
      throw new Error(tr('只能选择 --parallel 或 --switch ID'));
    if (running.length && !flags.switch && !flags.parallel)
      throw new Error(
        tr('已有计时，请使用 --parallel 并行或 --switch ID 切换。'),
      );
    const target = flags.switch ? entryBy(w, flags.switch) : undefined;
    if (target && (target.deletedAt || target.endedAt))
      throw new AppError('timer.stale');
    const id = uid();
    applyQuickAction(
      w,
      m,
      {
        id,
        workspaceId: w.manifest.workspaceId,
        kind: target ? 'switch' : 'start',
        stopId: target?.id,
        shortChoice: target ? shortChoice(target, at) : undefined,
        input: { startedAt: at, endedAt: null, timeZone: zone },
      },
      create,
    );
    return w.entries.find((e) => e.id === id);
  }
  return {
    entryBy,
    noteBy,
    noteInput,
    noteFilters,
    taskBy,
    planBy,
    habitBy,
    categoryId,
    inputTime,
    projectBy,
    projectReference,
    projectInput,
    habitGoalInput,
    habitInput,
    planInput,
    taskInput,
    record,
    shortChoice,
    beginTimer,
    updateEntry,
    addPlan,
    addTask,
    updateTask,
    completeTask,
    setTaskRepeat,
    canonical,
  };
}

import {
  addEntry,
  clone,
  ensureTags,
  uid,
  updateEntry,
  validDate,
} from '../lib/core.ts';
import { applyQuickAction } from '../lib/quick-actions.ts';
import { planTimerStop, runningTimers, clockAhead } from '../lib/entry-time.ts';
import { addPlan, planOverlaps, recordPlan } from '../lib/plans.ts';
import { getPlan } from '../lib/recurrence.ts';
import { addTask, completeTask, recordTask } from '../lib/tasks.ts';
import { addHabit, addHabitLog, ALL_WEEKDAYS } from '../lib/habits.ts';
import { addNote } from '../lib/notes.ts';
import { addProject } from '../lib/projects.ts';
import {
  RequestError,
  digest,
  fail,
  fields,
  instant,
  text,
} from './agent-protocol.mjs';

const links = {
  categoryId: 'categories',
  projectId: 'projects',
  taskId: 'tasks',
  planId: 'plans',
  habitId: 'habits',
};
const details = ['text', 'tags', ...Object.keys(links)];
const target = ['id', 'version'];
const label = ['text', 'categoryId', 'projectId', 'tags'];
const operations = {
  add: ['from', 'to', ...details],
  edit: [...target, 'startedAt', 'endedAt', 'from', 'to', ...details],
  start: ['parallel', ...details],
  switch: [...target, 'short', ...details],
  stop: [...target, 'short'],
  'note.add': ['text', 'date'],
  'task.add': [...label, 'date', 'deadline'],
  'task.done': target,
  'plan.add': [...label, 'from', 'to', 'taskId'],
  'project.add': ['text'],
  'habit.add': ['text', 'date'],
  'habit.check': [...target, 'date', 'amount'],
};
export const actions = Object.keys(operations);

function period(from, to) {
  const start = Date.parse(from),
    end = Date.parse(to);
  if (!(start < end)) fail('invalid_time');
  return { start, end };
}

export function prepare(items, zone, now) {
  if (!Array.isArray(items) || !items.length) fail();
  const ranges = [];
  const scope = { ranges, basic: true };
  const normalized = items.map((value) => {
    if (
      !actions.includes(value?.op) ||
      (items.length > 1 && value.op !== 'add')
    )
      fail();
    const item = { ...value };
    const { op } = item;
    fields(value, ['op', ...operations[op]]);
    if (item.text !== undefined && typeof item.text !== 'string') fail();
    if (op.includes('.') && op.endsWith('.add')) text(item.text);
    if (
      item.tags !== undefined &&
      (!Array.isArray(item.tags) ||
        item.tags.some((t) => typeof t !== 'string' || !t.trim()))
    )
      fail();
    for (const key of Object.keys(links))
      if (item[key] != null) text(item[key]);
    if (item.parallel !== undefined && typeof item.parallel !== 'boolean')
      fail();
    if (item.short !== undefined && !['keep', 'discard'].includes(item.short))
      fail();
    if (
      item.id !== undefined ||
      item.version !== undefined ||
      ['edit', 'switch', 'task.done', 'habit.check'].includes(op)
    ) {
      text(item.id);
      text(item.version);
    }
    if (
      item.amount !== undefined &&
      !(Number.isFinite(item.amount) && item.amount > 0)
    )
      fail();
    for (const k of ['date', 'deadline'])
      if (item[k] !== undefined && !validDate(item[k])) fail('invalid_time');
    if (
      ['note.add', 'habit.add', 'habit.check'].includes(op) &&
      !validDate(item.date)
    )
      fail('invalid_time');
    if (item.taskId || item.planId || op.includes('.')) scope.basic = false;
    if (op === 'habit.check') scope.profile = 'habit-logs';
    if (['start', 'stop', 'switch'].includes(op)) scope.running = true;
    for (const k of ['from', 'to'])
      if (item[k] !== undefined) item[k] = instant(item[k], zone);
    if (op === 'add' || op === 'plan.add') {
      const range = period(item.from, item.to);
      if (op === 'add') {
        if (clockAhead({ endedAt: item.to }, now)) fail('invalid_time');
        ranges.push(range);
      }
    }
    if (op === 'edit') {
      if (![...details, 'from', 'to'].some((k) => Object.hasOwn(item, k)))
        fail();
      item.startedAt = instant(item.startedAt, zone);
      if (item.endedAt !== null) item.endedAt = instant(item.endedAt, zone);
      const start = Date.parse(item.startedAt);
      ranges.push({ start, end: start + 1 });
      const startedAt = item.from ?? item.startedAt,
        endedAt = item.to ?? item.endedAt;
      if (clockAhead({ startedAt, endedAt }, now)) fail('invalid_time');
      if ((item.from || item.to) && endedAt)
        ranges.push(period(startedAt, endedAt));
    }
    return item;
  });
  return { items: normalized, scope };
}

function checkTimer(timer, short, at) {
  const plan = planTimerStop(timer, Date.parse(at));
  if (plan.kind === 'invalid') fail('invalid_time');
  if (
    plan.kind === 'short' &&
    (!short || (short === 'keep' && !plan.endedAt))
  ) {
    fail('short_timer', {
      id: timer.id,
      choices: plan.endedAt
        ? ['keep', 'discard', 'continue']
        : ['discard', 'continue'],
    });
  }
  if (plan.kind !== 'short' && short === 'discard') fail('stale');
}

function record(w, meta, fields) {
  if (fields.planId) return recordPlan(w, fields.planId, fields, meta.deviceId);
  if (fields.taskId) return recordTask(w, fields.taskId, fields, meta.deviceId);
  return addEntry(w, fields, meta.deviceId);
}

// Use the same domain operations for preview and commit, both on an isolated
// copy. Review depends on existing rows, never on freshly generated UUIDs.
export function simulate(loaded, proposal) {
  const { workspace: source, meta: state } = loaded;
  const w = clone(source),
    meta = clone(state);
  const { timeZone: zone, at, items } = proposal;
  const dependencies = new Map(),
    overlaps = [],
    results = [];
  function depend(collection, row, reference = false) {
    if (!row || (!reference && (row.deletedAt || row.archivedAt)))
      fail('not_found');
    const key = collection + '/' + row.id;
    if (dependencies.has(key)) return row;
    if (
      state.conflicts?.some(
        (c) => c.collection === collection && c.entityId === row.id,
      )
    )
      fail('conflict');
    dependencies.set(key, digest(row));
    // A timer can inherit a category or tags from a task or plan. Their
    // meaning can change without editing the entry itself.
    for (const [field, related] of Object.entries(links)) {
      if (!row[field]) continue;
      const linked = source[related].find((r) => r.id === row[field]);
      if (linked) depend(related, linked, true);
    }
    for (const id of row.tagIds ?? []) {
      const tag = source.tags.find((r) => r.id === id);
      if (tag) depend('tags', tag, true);
    }
    return row;
  }
  function lookup(collection, id) {
    return depend(
      collection,
      collection === 'plans'
        ? getPlan(source, id)
        : source[collection].find((r) => r.id === id),
    );
  }
  function current(collection, item) {
    const row = lookup(collection, item.id);
    if (digest(row) !== item.version) fail('stale');
    return row;
  }
  function inspectInterval(i, from, to, exclude) {
    const { start, end } = period(from, to);
    for (const row of source.entries) {
      if (
        row.deletedAt ||
        row.id === exclude ||
        Date.parse(row.startedAt) >= end ||
        Date.parse(row.endedAt || at) <= start
      )
        continue;
      depend('entries', row);
      overlaps.push({
        item: i,
        id: row.id,
        from: row.startedAt,
        to: row.endedAt,
      });
    }
    for (let j = 0; j < i; j++)
      if (Date.parse(items[j].from) < end && Date.parse(items[j].to) > start)
        overlaps.push({ item: i, otherItem: j });
  }
  function change(item, i) {
    const { op, tags, text: description, date } = item;
    const input = {};
    if (description !== undefined) input.description = description;
    for (const [key, collection] of Object.entries(links)) {
      if (item[key] === undefined) continue;
      if (item[key] !== null) lookup(collection, item[key]);
      input[key] = item[key];
    }
    if (tags) {
      input.tags = tags;
      for (const name of tags) {
        const matches = source.tags.filter((t) => t.name === name.trim());
        if (matches.length > 1) fail('ambiguous');
        if (matches.length === 1) depend('tags', matches[0]);
      }
    }
    if (op === 'add') {
      inspectInterval(i, item.from, item.to);
      return record(w, meta, {
        ...input,
        startedAt: item.from,
        endedAt: item.to,
        timeZone: zone,
      });
    }
    if (op === 'edit') {
      const previous = current('entries', item);
      if (
        Date.parse(previous.startedAt) !== Date.parse(item.startedAt) ||
        (previous.endedAt === null
          ? item.endedAt !== null
          : Date.parse(previous.endedAt) !== Date.parse(item.endedAt))
      )
        fail('stale');
      if (tags) {
        input.tagIds = ensureTags(w, tags);
        delete input.tags;
      }
      const edited = updateEntry(w, item.id, {
        ...input,
        ...(item.from && { startedAt: item.from, startTimeZone: zone }),
        ...(item.to && { endedAt: item.to, endTimeZone: zone }),
      });
      if ((item.from || item.to) && edited.endedAt)
        inspectInterval(i, edited.startedAt, edited.endedAt, edited.id);
      return edited;
    }
    if (op === 'start' || op === 'stop' || op === 'switch') {
      const running = runningTimers(source.entries, state.deviceId).all;
      const stop = op !== 'start';
      let timer;
      if (stop) {
        if (!item.id && running.length > 1)
          fail('ambiguous', { candidates: running.map((r) => r.id) });
        timer = item.id
          ? current('entries', item)
          : depend('entries', running[0]);
        if (timer.endedAt) fail('stale');
        checkTimer(timer, item.short, at);
      }
      if (op === 'start' && running.length && !item.parallel) fail('running');
      if (op !== 'stop') for (const row of running) depend('entries', row);
      const id = uid();
      const identity = {
        id,
        workspaceId: w.manifest.workspaceId,
        shortChoice: item.short,
      };
      const action =
        op === 'stop'
          ? { ...identity, kind: op, entryId: timer.id, at, timeZone: zone }
          : {
              ...identity,
              kind: op,
              stopId: timer?.id,
              expectedIdle: !item.parallel,
              input: { startedAt: at, endedAt: null, timeZone: zone },
            };
      const result = applyQuickAction(w, meta, action, (ws, start) =>
        record(ws, meta, {
          ...input,
          startedAt: start,
          endedAt: null,
          timeZone: zone,
          source: 'timer',
        }),
      );
      return w.entries.find((e) => e.id === result.id);
    }
    const { deviceId } = meta;
    const title = {
      title: description,
      categoryId: item.categoryId,
      projectId: item.projectId,
      tags,
    };
    if (op === 'note.add') return addNote(w, date, description, deviceId);
    if (op === 'project.add')
      return addProject(w, { name: description }, deviceId);
    if (op === 'task.add')
      return addTask(
        w,
        { ...title, plannedDate: date, deadlineDate: item.deadline },
        deviceId,
      );
    if (op === 'task.done') {
      const task = current('tasks', item);
      if (task.completedAt) fail('stale');
      return completeTask(w, item.id, at);
    }
    if (op === 'plan.add') {
      const schedule = {
        kind: 'timed',
        start: item.from,
        end: item.to,
        timeZone: zone,
      };
      for (const row of planOverlaps(source, schedule, zone)) {
        depend('plans', row);
        overlaps.push({
          item: i,
          id: row.id,
          from: row.schedule.start,
          to: row.schedule.end,
        });
      }
      return addPlan(w, { ...title, schedule, taskId: item.taskId }, deviceId);
    }
    if (op === 'habit.add')
      return addHabit(
        w,
        {
          name: description,
          startDate: date,
          kind: 'check',
          goal: {
            period: 'day',
            target: 1,
            weekdays: ALL_WEEKDAYS,
            daysPerWeek: null,
          },
        },
        deviceId,
      );
    if (op === 'habit.check') {
      current('habits', item);
      for (const row of source.habitLogs)
        if (row.habitId === item.id && row.date === date && !row.deletedAt)
          depend('habitLogs', row);
      return addHabitLog(
        w,
        item.id,
        { date, timeZone: zone, amount: item.amount },
        deviceId,
      ).at(-1).after;
    }
    fail();
  }
  for (const [i, item] of items.entries()) {
    try {
      const row = change(item, i);
      const { id, startedAt, endedAt } = row;
      results.push({
        op: item.op,
        id,
        ...(startedAt && { startedAt, endedAt }),
        ...(item.op === 'switch' && { stoppedId: item.id }),
        ...(row.deletedAt && { discarded: true }),
      });
    } catch (error) {
      if (error instanceof RequestError) throw error;
      fail('invalid_request', { item: i });
    }
  }
  const review = digest([
    proposal,
    [...dependencies].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
  ]);
  return { w, meta, review, overlaps, results };
}

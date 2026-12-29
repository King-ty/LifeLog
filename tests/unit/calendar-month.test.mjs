import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addEntry,
  createWorkspace,
  dateKey,
  shiftDate,
} from '../../lib/core.ts';
import {
  addPlan,
  arrangeTask,
  calendarDates,
  calendarItems,
  occursOn,
} from '../../lib/plans.ts';
import { createSeries, expandedPlans } from '../../lib/recurrence.ts';
import {
  calendarMonth,
  dateOnlyCalendarTasks,
} from '../../lib/calendar-month.ts';
import { addTask } from '../../lib/tasks.ts';
import { taskPlan } from '../../lib/task-time.ts';

function entry(w, startedAt, endedAt) {
  return addEntry(w, { startedAt, endedAt, timeZone: 'UTC' }, 'synthetic');
}
function plan(w, schedule) {
  return addPlan(w, { title: 'Event', schedule }, 'synthetic');
}
function task(w, day, time = '') {
  return addTask(
    w,
    {
      title: 'Task',
      plannedDate: day,
      plannedAt: time ? { at: day + 'T' + time + 'Z', timeZone: 'UTC' } : null,
    },
    'synthetic',
  );
}

void test('month keeps point priority, calendar-day spans, ongoing, hidden and excluded records', () => {
  const w = createWorkspace();
  const day = '2024-09-21';
  const dates = calendarDates(day, 'month');
  const next = shiftDate(day, 1);
  const midnight = '2024-09-22T00:00:00Z';
  entry(w, '2024-09-21T23:30:00Z', midnight);
  entry(w, '2024-09-21T23:30:00Z', '2024-09-22T00:00:00.001Z');
  entry(w, '2022-01-01T00:00:00Z', null);
  entry(w, '2024-09-21T10:00:00Z', midnight).deletedAt = midnight;
  const conflict = entry(w, '2024-09-21T10:00:00Z', midnight);
  const dated = task(w, day);
  const point = task(w, day, '12:00');
  point.completedAt = midnight;
  const event = arrangeTask(
    w,
    task(w, day).id,
    {
      title: 'Linked',
      schedule: { kind: 'all-day', startDate: day, endDate: next },
    },
    'synthetic',
  );
  task(w, day).completedAt = midnight;
  task(w, day, '08:00').deletedAt = midnight;
  const options = {
    actual: true,
    excluded: [conflict.id],
    dateOnly: dateOnlyCalendarTasks(w),
  };
  const i = dates.indexOf(day);
  const month = calendarMonth(w, dates, 'UTC', Date.parse(midnight), options);
  assert.deepEqual(month[i], {
    day,
    plans: [event],
    tasks: [point, dated],
    recordCount: 3,
  });
  assert.deepEqual(month[i + 1], {
    day: next,
    plans: [],
    tasks: [],
    recordCount: 1,
  });
  assert.equal(month[0].recordCount, 1);
  const later = calendarMonth(
    w,
    dates,
    'UTC',
    Date.parse(midnight) + 1,
    options,
  );
  assert.equal(later[i + 1].recordCount, 2);
  const hidden = calendarMonth(w, dates, 'UTC', Date.parse(midnight), {
    ...options,
    actual: false,
    dateOnly: [],
  });
  assert.ok(hidden.every((cell) => !cell.recordCount));
  assert.deepEqual(hidden[i].tasks, [point]);
});

void test('month agrees cell by cell with individual date queries across time zones and changes of offset', () => {
  for (const [zone, day] of [
    ['Asia/Shanghai', '2024-09-01'],
    ['America/New_York', '2024-03-10'],
    ['America/New_York', '2024-11-03'],
    ['Australia/Lord_Howe', '2024-10-06'],
    ['Pacific/Kiritimati', '2024-12-31'],
    ['Pacific/Pago_Pago', '2025-01-01'],
    ['Pacific/Apia', '2011-12-30'],
  ]) {
    const w = createWorkspace();
    const dates = calendarDates(day, 'month');
    const now = Date.parse(day + 'T09:00Z');
    for (const d of [
      shiftDate(dates[0], -1),
      dates[0],
      day,
      dates.at(-1),
      shiftDate(dates.at(-1), 1),
    ]) {
      entry(w, d + 'T00:00Z', d + 'T23:59Z');
      entry(w, d + 'T05:30Z', d + 'T06:30Z');
      plan(w, {
        kind: 'timed',
        start: d + 'T16:00Z',
        end: shiftDate(d, 1) + 'T16:00Z',
        timeZone: 'UTC',
      });
      task(w, d);
      task(w, d, '22:00');
    }
    entry(w, shiftDate(dates[0], -30) + 'T00:00Z', null);
    entry(w, dates[0] + 'T00:00Z', shiftDate(dates.at(-1), 90) + 'T00:00Z');
    const template = plan(w, {
      kind: 'all-day',
      startDate: day,
      endDate: shiftDate(day, 2),
    });
    createSeries(w, template, { frequency: 'weekly', until: null });
    template.deletedAt = new Date(now).toISOString();
    const expanded = {
      ...w,
      plans: expandedPlans(w, dates[0], dates.at(-1), zone),
    };
    const cells = calendarMonth(expanded, dates, zone, now, {
      actual: true,
      excluded: [],
      dateOnly: dateOnlyCalendarTasks(w),
    });
    const items = calendarItems(expanded, now, true);
    assert.deepEqual(
      cells.map((c) => c.day),
      dates,
    );
    for (const cell of cells) {
      const d = cell.day;
      const points = w.tasks.filter(
        (t) =>
          !t.deletedAt && t.plannedAt && dateKey(t.plannedAt.at, zone) === d,
      );
      const dated = w.tasks.filter(
        (t) =>
          !t.deletedAt &&
          !t.completedAt &&
          !t.plannedAt &&
          !taskPlan(w, t) &&
          t.plannedDate === d,
      );
      assert.deepEqual(
        cell,
        {
          day: d,
          tasks: [...points, ...dated],
          plans: expanded.plans.filter(
            (p) => !p.deletedAt && occursOn(p.schedule, d, zone),
          ),
          recordCount: items.filter(
            (i) =>
              i.kind === 'entry' &&
              dateKey(i.start, zone) <= d &&
              dateKey(i.end - 1, zone) >= d,
          ).length,
        },
        zone + ' ' + d,
      );
    }
  }
});

void test('distant history does not multiply time zone conversions by 42 visible cells', (t) => {
  const w = createWorkspace();
  const old = entry(w, '2010-01-01T00:00Z', '2010-01-01T01:00Z');
  for (let i = 0; i < 10000; i++)
    w.entries.push({ ...old, id: 'history-' + i });
  entry(w, '2024-03-10T06:30Z', '2024-03-10T07:30Z');
  const dates = calendarDates('2024-03-10', 'month');
  const parts = t.mock.method(Intl.DateTimeFormat.prototype, 'formatToParts');
  const cells = calendarMonth(
    w,
    dates,
    'America/New_York',
    Date.parse('2024-03-11T00:00Z'),
    {
      actual: true,
      excluded: [],
      dateOnly: [],
    },
  );
  assert.equal(
    cells.reduce((sum, c) => sum + c.recordCount, 0),
    1,
  );
  assert.ok(parts.mock.callCount() <= 2 * dates.length);
});

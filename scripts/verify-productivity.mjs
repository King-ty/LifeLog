import * as oldHabits from '../legacy/lib/habits.ts';
import * as currentHabits from '../lib/habits.ts';
// Use the same in-memory catalog in both passes. Stable host time and UUIDs
// make the stored records as well as the derived views comparable.
import { strict as assert } from 'node:assert';
import { readFile } from 'node:fs/promises';
import { mock } from 'node:test';
import { mixedWorkspace, BENCH_NOW } from './fixtures/mixed-workspace.mjs';
import { setActionEngine } from '../lib/action-engine.ts';
import { setCalendarEngine } from '../lib/calendar-engine.ts';
import { wasmActions } from '../lib/action-wasm.ts';
import { wasmCalendar } from '../lib/calendar-wasm.ts';
import { report as referenceReport } from '../legacy/lib/report.ts';
import { clone, report as currentReport, shiftDate } from '../lib/core.ts';
import * as oldRecurrence from '../legacy/lib/recurrence.ts';
import * as recurrence from '../lib/recurrence.ts';
import { initializeApplication } from '../lib/application.ts';
import * as oldTasks from '../legacy/lib/tasks.ts';
import * as tasks from '../lib/tasks.ts';
import * as oldProjects from '../legacy/lib/projects.ts';
import * as currentProjects from '../lib/projects.ts';
import { ALL_WEEKDAYS } from '../lib/habits.ts';
import { goalResult as referenceLevel } from '../legacy/lib/time-goals.ts';
import { goalResult as currentLevel } from '../lib/time-goals.ts';

const base = mixedWorkspace(4096);
base.categories[1].parentId = base.categories[0].id;
base.categories[2].parentId = base.categories[1].id;
for (const [i, entry] of base.entries.entries()) {
  const at = BENCH_NOW - ((i * 997) % (350 * 24)) * 3600000;
  entry.startedAt = new Date(at).toISOString();
  entry.endedAt =
    i % 173 === 0
      ? null
      : new Date(at + ((i % 61) + 1) * 3600000).toISOString();
  if (i % 11 === 0) entry.categoryId = null;
  if (i % 97 === 0) entry.projectId = null;
}
const device = 'synthetic-device';
const source = new URL(
  '../native/core/target/wasm32-unknown-unknown/release/lifelog_core.wasm',
  import.meta.url,
);
const { instance } = await WebAssembly.instantiate(await readFile(source));

function run(
  report,
  { projectReport, setProjectBudget },
  {
    addHabit,
    addHabitLog,
    setHabitTotal,
    habitDayVersion,
    habitIndex,
    habitStatistics,
  },
  goalResult,
  { expandedPlans, matchesRule },
  { nextTaskDate, taskList },
) {
  const w = clone(base);
  let issued = 0;
  const fake = mock.method(
    globalThis.crypto,
    'randomUUID',
    () => '00000000-0000-4000-8000-' + String(++issued).padStart(12, '0'),
  );
  try {
    const dates = [],
      deadlines = [],
      levels = [],
      logs = [],
      budgets = [];
    for (const frequency of ['daily', 'weekdays', 'weekly', 'monthly']) {
      const series = {
        ...w.planSeries[0],
        schedule: {
          kind: 'all-day',
          startDate: '2024-01-31',
          endDate: '2024-02-01',
        },
        recurrence: { frequency, until: '2025-05-01' },
      };
      for (let i = -3; i < 480; i++)
        dates.push(matchesRule(series, shiftDate('2024-01-31', i)));
      const task = {
        ...w.tasks[0],
        plannedDate: '2024-01-31',
        deadlineDate: null,
        plannedAt: null,
        deadlineAt: null,
        reminder: null,
        recurrence: {
          frequency,
          until: '2024-12-31',
          anchorDate: '2024-01-31',
          timeZone: 'UTC',
        },
      };
      for (const d of ['2024-01-01', '2024-02-01', '2024-02-29', '2024-12-31'])
        deadlines.push(nextTaskDate(task, d + 'T12:00:00Z'));
    }
    for (const goal of [
      { target: 1 },
      { target: 1, bound: 'max' },
      { target: 1, bound: 'range', upper: 2 },
    ])
      for (const v of [
        0,
        0.99999,
        1 - 1e-9,
        1,
        1 + 1e-9,
        1.1,
        2,
        2 + 1e-9,
        2.001,
      ])
        levels.push(goalResult(goal, v));
    for (const kind of ['check', 'quantity', 'duration']) {
      const h = addHabit(
        w,
        {
          name: 'Synthetic ' + kind,
          kind,
          startDate: '2026-01-01',
          goal: {
            period: 'day',
            target: kind === 'check' ? 1 : 10,
            weekdays: ALL_WEEKDAYS,
            daysPerWeek: null,
          },
        },
        device,
      );
      const date = '2026-08-27',
        input = { date, timeZone: 'UTC' };
      logs.push(addHabitLog(w, h.id, { ...input, status: 'skipped' }, device));
      logs.push(addHabitLog(w, h.id, { ...input, amount: 2 }, device));
      logs.push(
        setHabitTotal(
          w,
          h.id,
          date,
          'UTC',
          kind === 'check' ? 0 : 5.25,
          device,
          habitDayVersion(w, h.id, date),
        ),
      );
      logs.push(
        habitStatistics(
          h,
          '2026-08-24',
          '2026-08-30',
          habitIndex(w, '2026-08-24', '2026-08-30'),
          '2026-09-01',
        ),
      );
    }
    const project = w.projects.find((p) => !p.deletedAt);
    for (const amount of [null, 0, 90, null, 35]) {
      budgets.push(
        clone(setProjectBudget(w, project.id, '2026-08-26', amount, device)),
      );
    }
    const tasks = [
      'today',
      'inbox',
      'upcoming',
      'all',
      'completed',
      'deleted',
    ].map((view) =>
      taskList(w, view, '2026-08-27', { zone: 'UTC' }).map((t) => t.id),
    );
    const zones = [
      'UTC',
      'America/New_York',
      'Australia/Lord_Howe',
      'Asia/Kathmandu',
    ];
    const reports = zones.map((zone) => {
      const result = report(w, '2025-09-05', '2026-09-01', zone, {
        endAt: BENCH_NOW,
        excludedIds: [w.entries[1].id],
      });
      assert.ok(result.count > 3072);
      return { ...result, entries: result.entries.map((e) => e.id) };
    });
    const projects = projectReport(
      w,
      '2026-08-24',
      '2026-08-30',
      'America/New_York',
      BENCH_NOW,
      [{ collection: 'entries', entityId: w.entries[2].id }],
    );
    const plans = expandedPlans(w, '2026-03-06', '2026-03-11');
    return {
      dates,
      deadlines,
      levels,
      logs,
      budgets,
      tasks,
      reports,
      projects,
      plans,
      issued,
    };
  } finally {
    fake.mock.restore();
  }
}
mock.timers.enable({ apis: ['Date'], now: BENCH_NOW });
try {
  const reference = run(
    referenceReport,
    oldProjects,
    oldHabits,
    referenceLevel,
    oldRecurrence,
    oldTasks,
  );
  setCalendarEngine(wasmCalendar(instance));
  const exchange = wasmActions(instance);
  setActionEngine(exchange);
  await initializeApplication(exchange, 'wasm');
  const actual = run(
    currentReport,
    currentProjects,
    currentHabits,
    currentLevel,
    recurrence,
    tasks,
  );
  for (const key of Object.keys(reference))
    assert.deepEqual(actual[key], reference[key], key);
  console.log(
    'Productivity agrees on 1,932 recurrence dates, six task views, mixed habits, weekly budgets and 4,096 rows in four zones.',
  );
} finally {
  mock.timers.reset();
  setActionEngine();
}

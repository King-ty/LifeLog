// Synthetic data only. Run with node --experimental-strip-types scripts/benchmark.mjs
import './test-core.mjs';
import { createWorkspace, report, uid } from '../lib/core.ts';
import { addTask, taskStats } from '../lib/tasks.ts';
import { addPlan } from '../lib/plans.ts';
import { createSeries } from '../lib/recurrence.ts';
import { effortIndex } from '../lib/effort.ts';
import { planReview } from '../lib/plan-review.ts';
const w = createWorkspace(),
  device = uid();
for (let i = 0; i < 500; i++)
  addTask(w, { title: `Task ${i}`, plannedDate: '2026-09-01' }, device);
for (let i = 0; i < 30; i++) {
  const p = addPlan(
    w,
    {
      title: `Plan ${i}`,
      schedule: {
        kind: 'timed',
        start: '2026-09-01T01:00:00Z',
        end: '2026-09-01T02:00:00Z',
        timeZone: 'Asia/Shanghai',
      },
    },
    device,
  );
  createSeries(w, p, { frequency: 'daily', until: null });
}
for (let i = 0; i < 10000; i++) {
  const at = new Date(
    Date.parse('2026-09-01T00:00:00Z') + (i % 2880) * 900000,
  ).toISOString();
  w.entries.push({
    schemaVersion: 1,
    id: uid(),
    createdAt: at,
    updatedAt: at,
    startedAt: at,
    endedAt: new Date(Date.parse(at) + 1800000).toISOString(),
    startTimeZone: 'Asia/Shanghai',
    endTimeZone: 'Asia/Shanghai',
    description: `Record ${i}`,
    categoryId: w.categories[i % 4].id,
    tagIds: [],
    taskId: w.tasks[i % 500].id,
    planId: w.plans[i % 30].id,
    source: 'manual',
    createdOnDeviceId: device,
    deletedAt: null,
    extensions: {},
  });
}
const operations = {
  monthlyReport: () => report(w, '2026-09-01', '2026-09-30', 'Asia/Shanghai'),
  taskEffort500: () => {
    const index = effortIndex(w.entries, 'taskId');
    return w.tasks.map((t) => taskStats(w, t.id, Date.now(), [], index));
  },
  recurringReview: () =>
    planReview(
      w,
      '2026-09-01',
      '2026-09-30',
      'Asia/Shanghai',
      Date.parse('2026-10-01T00:00Z'),
    ),
};
for (const [name, run] of Object.entries(operations)) {
  const samples = [];
  for (let i = 0; i < 3; i++) {
    const start = performance.now();
    run();
    samples.push(performance.now() - start);
  }
  console.log(
    JSON.stringify({
      name,
      medianMs: Number([...samples].sort((a, b) => a - b)[1].toFixed(2)),
      samples: samples.map((n) => +n.toFixed(2)),
    }),
  );
}

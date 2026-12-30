// Synthetic, deterministic fixtures. No user files, clocks or credentials.
import { clone, report, shiftDate, validateWorkspace } from '../../lib/core.ts';
import assert from 'node:assert/strict';

export const FIXTURE_AT = '2026-09-19T00:00:00.000Z';
export const FIXTURE_ZONE = 'Asia/Shanghai';
export const COLLECTIONS = [
  'entries',
  'tasks',
  'plans',
  'planSeries',
  'projects',
  'projectBudgets',
  'notes',
  'categories',
  'tags',
];

export function deviceFixture(runId, dataset) {
  assert.ok(['D0', 'D1'].includes(dataset));
  const small = dataset === 'D0';
  const id = (kind, i = 0) => `${runId}-${dataset}-${kind}-${i}`;
  const common = (kind, i) => ({
    schemaVersion: 1,
    id: id(kind, i),
    createdAt: FIXTURE_AT,
    updatedAt: FIXTURE_AT,
    createdOnDeviceId: `${runId}-synthetic-device`,
    deletedAt: null,
  });
  const w = {
    manifest: {
      format: 'timelog',
      schemaVersion: 1,
      workspaceId: id('workspace'),
      createdAt: FIXTURE_AT,
      requiredFeatures: [
        'entries-v1',
        'entry-days-v1',
        'taxonomy-v1',
        'tasks-v1',
        'plans-v1',
        'daily-notes-v1',
        'projects-v1',
        'recurring-plans-v1',
      ],
    },
    preferences: {
      timezoneMode: 'fixed',
      fixedTimeZone: FIXTURE_ZONE,
      weekStartsOn: 1,
    },
    categories: [
      ['工作', '#5865ec', 'code'],
      ['学习', '#f5a345', 'book'],
      ['生活', '#2ba99a', 'heart'],
      ['休息', '#b47bc1', 'coffee'],
    ].map(([name, color, icon], i) => ({
      id: id('category', i),
      name,
      color,
      icon,
      style: 'solid',
      parentId: null,
      createdAt: FIXTURE_AT,
      updatedAt: FIXTURE_AT,
      archivedAt: null,
    })),
    tags: ['专注', '阅读', '出行', '复盘', '家务', '运动']
      .slice(0, small ? 2 : 6)
      .map((name, i) => ({
        id: id('tag', i),
        name,
        createdAt: FIXTURE_AT,
        updatedAt: FIXTURE_AT,
      })),
    projects: [],
    projectBudgets: [],
    tasks: [],
    plans: [],
    planSeries: [],
    notes: [],
    entries: [],
  };
  w.projects = Array.from({ length: small ? 1 : 5 }, (_, i) => ({
    ...common('project', i),
    name: `${runId} 长期任务 ${i + 1}`,
    notes: '仅供测试',
    color: w.categories[i % 4].color,
    totalBudgetMinutes: 2400,
    defaultWeeklyBudgetMinutes: 480,
    completedAt: null,
    archivedAt: null,
    extensions: {},
  }));
  w.projectBudgets = w.projects.map((p, i) => ({
    ...common('budget', i),
    id: `${p.id}-week-2026-09-14`,
    projectId: p.id,
    weekStart: '2026-09-14',
    minutes: 360,
  }));
  w.tasks = Array.from({ length: small ? 1 : 20 }, (_, i) => ({
    ...common('task', i),
    title: `${runId} 待办 ${i + 1}`,
    notes: '安排与实际分别统计',
    projectId: w.projects[i % w.projects.length].id,
    categoryId: w.categories[i % 4].id,
    tagIds: [w.tags[i % w.tags.length].id],
    plannedDate: '2026-09-18',
    deadlineDate: '2026-09-20',
    estimateMinutes: 60,
    completedAt: null,
    extensions: {},
  }));
  const schedule = (day, start = '09:00', end = '10:00', endDay = day) => ({
    kind: 'timed',
    start: new Date(`${day}T${start}:00+08:00`).toISOString(),
    end: new Date(`${endDay}T${end}:00+08:00`).toISOString(),
    timeZone: FIXTURE_ZONE,
  });
  w.plans = w.tasks.map((t, i) => ({
    ...common('plan', i),
    title: `${runId} 日程 ${i + 1}`,
    notes: '无系统提醒',
    projectId: t.projectId,
    taskId: t.id,
    categoryId: t.categoryId,
    tagIds: [...t.tagIds],
    schedule:
      !small && i === 1
        ? { kind: 'all-day', startDate: '2026-09-18', endDate: '2026-09-19' }
        : !small && i === 2
          ? schedule('2026-09-18', '23:30', '00:30', '2026-09-19')
          : schedule(shiftDate('2026-09-18', i)),
    extensions: {},
  }));
  if (!small)
    w.planSeries = ['daily', 'weekdays'].map((frequency, i) => ({
      ...clone(w.plans[0]),
      ...common('series', i),
      title: `${runId} 重复日程 ${frequency}`,
      recurrence: { frequency, until: '2026-09-30' },
    }));
  w.notes = Array.from({ length: small ? 1 : 10 }, (_, i) => ({
    ...common('note', i),
    date: shiftDate('2026-09-18', -i),
    text:
      i === 0
        ? `${runId} 恢复测试 A\n中文 English 🙂\n# 这是一行普通文字`
        : `${runId} 随手记 ${i + 1}\n多行文字 English 🙂`,
  }));
  const ranges = [
    ['09:00', '10:00', '2026-09-18'],
    ['10:00', '10:30', '2026-09-18'],
    ['10:15', '10:45', '2026-09-18'],
    ['23:30', '00:30', '2026-09-19'],
  ];
  w.entries = Array.from({ length: small ? 4 : 100 }, (_, i) => {
    const slot = small
      ? schedule('2026-09-18', ...ranges[i])
      : schedule(
          shiftDate('2026-09-18', -Math.floor(i / 4)),
          `${String(9 + (i % 4)).padStart(2, '0')}:00`,
          `${String(10 + (i % 4)).padStart(2, '0')}:00`,
        );
    const linked = !small || i === 0;
    const task = w.tasks[i % w.tasks.length];
    return {
      ...common('entry', i),
      startedAt: slot.start,
      endedAt: slot.end,
      startTimeZone: FIXTURE_ZONE,
      endTimeZone: FIXTURE_ZONE,
      description: `${runId} ${dataset} R${i + 1}`,
      categoryId: w.categories[i % 4].id,
      tagIds: small
        ? i === 0
          ? [w.tags[0].id]
          : i === 1
            ? w.tags.map((t) => t.id)
            : []
        : [w.tags[i % 6].id],
      taskId: linked ? task.id : null,
      planId: linked ? w.plans[i % w.plans.length].id : null,
      projectId: linked ? task.projectId : null,
      source: 'manual',
      extensions: {},
    };
  });
  validateWorkspace(w);
  return w;
}

// Values calculated from the four intervals, not derived from report output.
export const D0_EXPECTED = {
  full: {
    from: '2026-09-18',
    to: '2026-09-19',
    totalMinutes: 180,
    coveredMinutes: 165,
  },
  firstDay: {
    from: '2026-09-18',
    to: '2026-09-18',
    totalMinutes: 150,
    coveredMinutes: 135,
  },
  secondDay: {
    from: '2026-09-19',
    to: '2026-09-19',
    totalMinutes: 30,
    coveredMinutes: 30,
  },
  categories: { 工作: 60, 学习: 30, 生活: 30, 休息: 60 },
  tags: { 专注: 90, 阅读: 30 },
};

export function checkD0(w) {
  for (const range of [
    D0_EXPECTED.full,
    D0_EXPECTED.firstDay,
    D0_EXPECTED.secondDay,
  ]) {
    const r = report(w, range.from, range.to, FIXTURE_ZONE);
    assert.equal(r.totalMs, range.totalMinutes * 60000);
    assert.equal(r.coveredMs, range.coveredMinutes * 60000);
  }
  const r = report(w, '2026-09-18', '2026-09-19', FIXTURE_ZONE);
  assert.deepEqual(
    Object.fromEntries(r.categories.map((c) => [c.name, c.totalMs / 60000])),
    D0_EXPECTED.categories,
  );
  assert.deepEqual(
    Object.fromEntries(r.tags.map((t) => [t.name, t.totalMs / 60000])),
    D0_EXPECTED.tags,
  );
  assert.equal(r.tasks[0].totalMs, 60 * 60000);
}

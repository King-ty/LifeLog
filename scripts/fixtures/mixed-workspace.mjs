// Reproducible synthetic data; never reads a user's workspace or credentials.
import { createWorkspace, clone } from '../../lib/core.ts';
export const BENCH_NOW = Date.parse('2026-09-01T08:00:00Z');
export function mixedWorkspace(count = 10000) {
  if (!Number.isInteger(count) || count < 100 || count > 50000)
    throw Error('Use 100–50000 entries');
  const w = createWorkspace(),
    device = 'bench-device-0001';
  const at = '2022-01-01T00:00:00Z';
  const id = (kind, i) => `bench-${kind}-${String(i).padStart(6, '0')}`;
  const common = {
    schemaVersion: 1,
    createdAt: at,
    updatedAt: at,
    createdOnDeviceId: device,
    deletedAt: null,
    extensions: {},
  };
  w.manifest.workspaceId = 'bench-workspace-0001';
  w.manifest.createdAt = at;
  w.manifest.requiredFeatures = [
    'entries-v1',
    'entry-days-v1',
    'taxonomy-v1',
    'tasks-v1',
    'plans-v1',
    'daily-notes-v1',
    'projects-v1',
    'recurring-plans-v1',
  ];
  w.preferences = {
    timezoneMode: 'fixed',
    fixedTimeZone: 'Asia/Shanghai',
    weekStartsOn: 1,
  };
  w.categories = w.categories.map((c, i) => ({
    ...c,
    id: id('category', i),
    createdAt: at,
    updatedAt: at,
  }));
  w.tags = Array.from({ length: 40 }, (_, i) => ({
    id: id('tag', i),
    name: `标签 ${i}`,
    createdAt: at,
    updatedAt: at,
  }));
  const projects = Math.min(100, Math.max(10, Math.floor(count / 100)));
  const tasks = Math.max(100, Math.floor(count / 10)),
    plans = Math.max(50, Math.floor(count / 20));
  w.projects = Array.from({ length: projects }, (_, i) => ({
    ...clone(common),
    id: id('project', i),
    name: `长期任务 ${i}`,
    notes: 'Synthetic project',
    color: '#5865ec',
    defaultWeeklyBudgetMinutes: 480,
    totalBudgetMinutes: 12000,
    completedAt: null,
    archivedAt: null,
  }));
  w.projectBudgets = w.projects.flatMap((p) =>
    Array.from({ length: 8 }, (_, i) => {
      const week = new Date(Date.parse('2026-07-06T12:00Z') + i * 7 * 86400000)
        .toISOString()
        .slice(0, 10);
      return {
        ...clone(common),
        id: `${p.id}-week-${week}`,
        projectId: p.id,
        weekStart: week,
        minutes: 360,
      };
    }),
  );
  w.tasks = Array.from({ length: tasks }, (_, i) => ({
    ...clone(common),
    id: id('task', i),
    title: `待办 ${i}`,
    notes: 'Synthetic task',
    projectId: w.projects[i % projects].id,
    categoryId: w.categories[i % 4].id,
    tagIds: [w.tags[i % 40].id],
    plannedDate: '2026-08-31',
    deadlineDate: '2026-09-01',
    estimateMinutes: 60,
    completedAt: i % 3 === 0 ? '2026-08-31T08:00:00Z' : null,
    deletedAt: i % 29 === 0 ? at : null,
  }));
  w.plans = Array.from({ length: plans }, (_, i) => ({
    ...clone(common),
    id: id('plan', i),
    title: `日程 ${i}`,
    notes: 'Synthetic event',
    projectId: w.projects[i % projects].id,
    taskId: w.tasks[i % tasks].id,
    categoryId: w.categories[i % 4].id,
    tagIds: [],
    schedule: {
      kind: 'timed',
      start: new Date(BENCH_NOW - (i % 730) * 86400000).toISOString(),
      end: new Date(BENCH_NOW - (i % 730) * 86400000 + 3600000).toISOString(),
      timeZone: 'Asia/Shanghai',
    },
    deletedAt: i % 31 === 0 ? at : null,
  }));
  w.planSeries = w.plans.slice(1, 21).map((p, i) => ({
    ...clone(p),
    id: id('series', i),
    deletedAt: null,
    schedule: {
      kind: 'timed',
      start: '2025-01-01T01:00:00Z',
      end: '2025-01-01T02:00:00Z',
      timeZone: i % 2 ? 'America/New_York' : 'Asia/Shanghai',
    },
    recurrence: { frequency: i % 2 ? 'weekly' : 'daily', until: null },
  }));
  w.notes = Array.from({ length: Math.max(100, count / 50) }, (_, i) => ({
    ...clone(common),
    id: id('note', i),
    date: new Date(BENCH_NOW - (i % 730) * 86400000).toISOString().slice(0, 10),
    text: `每日随手记 ${i}\n${'合成文字用于检索和保存性能测量。'.repeat(12)}`,
    deletedAt: i % 37 === 0 ? at : null,
  }));
  w.entries = Array.from({ length: count }, (_, i) => {
    const end = BENCH_NOW - ((i * 7919) % (1460 * 24)) * 3600000;
    return {
      ...clone(common),
      id: id('entry', i),
      startedAt: new Date(end - ((i % 4) + 1) * 900000).toISOString(),
      endedAt: new Date(end).toISOString(),
      startTimeZone: i % 3 ? 'Asia/Shanghai' : 'America/New_York',
      endTimeZone: 'Asia/Shanghai',
      description: `记录 ${i} · ${i % 2 ? '阅读与整理' : '代码与分析'}`,
      categoryId: i % 17 ? w.categories[i % 4].id : null,
      tagIds: [w.tags[i % 40].id],
      taskId: w.tasks[i % tasks].id,
      planId: i % 3 ? null : w.plans[i % plans].id,
      projectId: w.projects[i % projects].id,
      source: 'manual',
      deletedAt: i % 23 === 0 ? at : null,
    };
  });
  w.entries.push({
    ...clone(w.entries[1]),
    id: 'bench-running-0001',
    startedAt: new Date(BENCH_NOW - 900000).toISOString(),
    endedAt: null,
    endTimeZone: null,
    source: 'timer',
    deletedAt: null,
  });
  return w;
}

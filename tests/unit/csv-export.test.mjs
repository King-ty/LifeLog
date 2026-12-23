import test from 'node:test';
import assert from 'node:assert/strict';
import { csv } from '../../lib/core.ts';
import { mixedWorkspace } from '../../scripts/fixtures/mixed-workspace.mjs';

void test('CSV retains historical linked names, category paths, row order and live rename results', () => {
  const w = mixedWorkspace(100);
  const entry = w.entries[1];
  const category = w.categories[1];
  category.parentId = w.categories[0].id;
  category.name = 'Child';
  w.categories[0].name = 'Parent';
  category.archivedAt = '2026-09-01T00:00:00Z';
  entry.categoryId = category.id;
  entry.taskId = w.tasks[1].id;
  entry.planId = w.plans[1].id;
  entry.projectId = w.projects[1].id;
  w.tasks[1].title = 'Historical task';
  w.tasks[1].deletedAt = '2026-09-01T00:00:00Z';
  w.plans[1].title = 'Historical plan';
  w.plans[1].deletedAt = '2026-09-01T00:00:00Z';
  w.projects[1].name = 'Historical project';
  w.projects[1].archivedAt = '2026-09-01T00:00:00Z';
  entry.tagIds = [w.tags[1].id, w.tags[0].id];
  w.tags[1].name = 'second,tag';
  w.tags[0].name = 'first';
  const text = csv(w, [entry], 'America/New_York');
  assert.ok(text.startsWith('\ufeff"id","开始时间"'));
  assert.ok(text.includes('"America/New_York"'));
  assert.ok(text.includes('"Parent / Child"'));
  assert.ok(text.includes('"[""second,tag"",""first""]"'));
  assert.ok(
    text.endsWith(
      '"bench-task-000001","Historical task","bench-plan-000001","Historical plan","bench-project-000001","Historical project","",""',
    ),
  );
  w.tasks[1].title = 'Renamed task';
  category.name = 'Renamed child';
  const renamed = csv(w, [entry]);
  assert.ok(renamed.includes('"Renamed task"'));
  assert.ok(renamed.includes('"Parent / Renamed child"'));
  const ordered = csv(w, [w.entries[2], entry]);
  assert.ok(ordered.indexOf(w.entries[2].id) < ordered.indexOf(entry.id));
});

void test('CSV keeps running duration empty and supports record-only legacy workspaces', () => {
  const w = mixedWorkspace(100);
  const entry = {
    ...w.entries[1],
    endedAt: null,
    taskId: null,
    planId: null,
    projectId: null,
    categoryId: null,
    tagIds: [],
  };
  delete w.tasks;
  delete w.plans;
  delete w.projects;
  const text = csv(w, [entry], 'UTC');
  assert.ok(text.includes('"UTC","",'));
  assert.ok(text.includes('"未分类","[]","","","","","",""'));
});

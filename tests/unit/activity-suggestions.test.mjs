import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addEntry,
  clone,
  ensureTags,
  uid,
  validateWorkspace,
} from '../../lib/core.ts';
import { initialState } from '../../lib/local-state.ts';
import {
  activityIndex,
  orderedTemplates,
  templateShortcut,
  shortcutSettings,
  suggestionSource,
  updateShortcuts,
  LOOKBACK,
} from '../../lib/activity-suggestions.ts';
import {
  reusableActivity,
  startTemplate,
} from '../../lib/reusable-activity.ts';
import { saveTemplate } from '../../lib/activity-templates.ts';
import { addProject } from '../../lib/projects.ts';
import { addTask } from '../../lib/tasks.ts';
import { addHabit, ALL_WEEKDAYS } from '../../lib/habits.ts';
import { recentEntryRange } from '../../lib/file-entries.ts';
import { applyQuickAction } from '../../lib/quick-actions.ts';
import { backup, restoreBackupState } from '../../lib/browser-store.ts';

const now = Date.parse('2025-03-01T18:00:00Z');
const iso = (ms) => new Date(ms).toISOString();
function sample(s, i, options = {}) {
  return addEntry(
    s.workspace,
    {
      timeZone: 'UTC',
      startedAt: iso(now - i * 3600000),
      endedAt: iso(now - i * 3600000 + 300000),
      description: 'Review',
      categoryId: s.workspace.categories[0].id,
      ...options,
    },
    s.deviceId,
  );
}
function fixture() {
  const s = initialState(),
    w = s.workspace,
    index = activityIndex();
  const suggestions = (at = now) =>
    index(w, s.conflicts, shortcutSettings(s), at);
  return { s, w, suggestions };
}
void test('30-day recommendations include the January boundary after a short February, skip category-only and running rows, and expire without another edit', () => {
  const { s, suggestions } = fixture();
  assert.ok(recentEntryRange(now).start <= now - LOOKBACK);
  for (let i = 1; i <= 5; i++) sample(s, i, { description: ' ' });
  sample(s, 1, { endedAt: null });
  for (const i of [1, 2, 720, 721]) sample(s, i);
  const { suggestions: result } = suggestions();
  assert.equal(result.length, 1);
  assert.equal(result[0].count, 3);
  assert.equal(result[0].latest, now - 3600000);
  assert.equal(suggestions().updates, 0);
  assert.deepEqual(suggestions(now + 1), { updates: 1, suggestions: [] });
});

void test('same description across two projects stays separate, frequency wins, ties use the latest use, and only affected memberships change', () => {
  const { s, w, suggestions } = fixture();
  const p = addProject(w, { name: 'A' }, s.deviceId),
    q = addProject(w, { name: 'B' }, s.deviceId);
  const a = [4, 3, 2].map((i) => sample(s, i, { projectId: p.id }));
  for (const i of [8, 7, 1]) sample(s, i, { projectId: q.id });
  const first = suggestions();
  assert.equal(first.updates, 6);
  assert.deepEqual(
    first.suggestions.map((x) => x.activity.projectId),
    [q.id, p.id],
  );
  const extra = sample(s, 12, { projectId: p.id });
  assert.equal(suggestions().updates, 1);
  assert.equal(suggestions().suggestions[0].activity.projectId, p.id);
  // An ordinary clone on sync should not destroy the existing group counts.
  w.entries = clone(w.entries);
  assert.equal(suggestions().updates, 0);
  const e = w.entries.find((item) => item.id === a[2].id);
  e.tagIds = ensureTags(w, ['updated']);
  assert.equal(suggestions().updates, 1);
  assert.equal(suggestions().suggestions[1].latest, Date.parse(a[1].startedAt));
  const old = clone(suggestions().suggestions[1]);
  w.entries.find((item) => item.id === extra.id).deletedAt = iso(now);
  assert.equal(suggestions().updates, 1);
  assert.equal(suggestions().suggestions.length, 1);
  w.entries.find((item) => item.id === a[1].id).deletedAt = iso(now);
  assert.throws(() => suggestionSource(w, old, [], now), {
    code: 'entryEdit.changed',
  });
  const remote = clone(w.entries.find((item) => item.projectId === q.id));
  remote.id = uid();
  remote.createdOnDeviceId = uid();
  w.entries.push(remote);
  assert.equal(suggestions().suggestions[0].count, 4);
  s.conflicts = [{ collection: 'entries', entityId: remote.id }];
  assert.equal(suggestions().suggestions[0].count, 3);
});

void test('a saved suggestion replaces its automatic duplicate, local ordering and bindings survive reorder without changing template data', () => {
  const { s, w, suggestions } = fixture();
  for (let i = 1; i <= 3; i++) sample(s, i);
  const item = suggestions().suggestions[0];
  updateShortcuts(s, w.manifest.workspaceId, () => ({
    hiddenSuggestions: [item.key],
  }));
  assert.equal(suggestions().suggestions.length, 0);
  updateShortcuts(s, w.manifest.workspaceId, () => ({ hiddenSuggestions: [] }));
  const t = saveTemplate(w, s, { ...item.activity, name: 'Library' });
  assert.equal(suggestions().suggestions.length, 0);
  const other = saveTemplate(w, s, {
    ...item.activity,
    description: 'Second',
    name: 'Study',
  });
  const before = backup(s);
  for (const action of [
    [t, 'pin'],
    [other, 'pin'],
    [other, 'down'],
    [other, 'bind'],
  ])
    templateShortcut(s, ...action);
  assert.deepEqual(
    orderedTemplates(w, shortcutSettings(s)).map((v) => v.id),
    [t.id, other.id],
  );
  assert.equal(shortcutSettings(s).boundTemplateId, other.id);
  assert.deepEqual(backup(s).workspace, before.workspace);
  const another = initialState();
  restoreBackupState(another, backup(s));
  assert.deepEqual(shortcutSettings(another).pinnedTemplates, []);
  assert.equal(shortcutSettings(another).boundTemplateId, null);
  assert.throws(() => updateShortcuts(s, 'other-workspace', () => ({})), {
    code: 'template.changed',
  });
});

void test('a template starts at the requested instant with new identity and live references only, excluding original schedule, metadata and stale or conflicting links', () => {
  const { s, w } = fixture();
  const project = addProject(w, { name: 'Project' }, s.deviceId);
  const task = addTask(w, { title: 'Task', projectId: project.id }, s.deviceId);
  const habit = addHabit(
    w,
    {
      name: 'Habit',
      kind: 'duration',
      startDate: '2025-02-01',
      goal: {
        period: 'day',
        target: 15,
        weekdays: ALL_WEEKDAYS,
        daysPerWeek: null,
      },
    },
    s.deviceId,
  );
  const source = sample(s, 2, {
    projectId: project.id,
    taskId: task.id,
    habitId: habit.id,
    tags: ['Time'],
    extensions: { custom: 'old' },
  });
  const t = saveTemplate(w, s, {
    ...reusableActivity(w, source),
    name: 'Library',
  });
  w.tags.unshift({ ...w.tags[0], id: uid() });
  const first = startTemplate(w, t, uid(), 'Asia/Shanghai', iso(now));
  assert.notEqual(first.id, source.id);
  assert.notEqual(first.id, t.id);
  assert.equal(first.startedAt, iso(now));
  assert.equal(first.source, 'timer');
  assert.equal(first.endedAt, null);
  assert.equal(first.planId, null);
  assert.deepEqual(first.extensions, {});
  assert.deepEqual(first.tagIds, source.tagIds);
  assert.equal(first.habitId, habit.id);
  assert.equal(first.taskId, task.id);
  assert.equal(first.projectId, project.id);
  task.completedAt = project.completedAt = habit.archivedAt = iso(now);
  const next = startTemplate(w, t, s.deviceId, 'UTC', iso(now), [
    { collection: 'categories', entityId: t.categoryId },
  ]);
  assert.equal(next.categoryId, null);
  assert.equal(next.projectId, null);
  assert.equal(next.taskId, null);
  assert.ok(!next.habitId);
  validateWorkspace(w);
  const previous = clone(w);
  assert.throws(
    () =>
      applyQuickAction(
        w,
        s,
        {
          id: uid(),
          kind: 'switch',
          workspaceId: w.manifest.workspaceId,
          stopId: first.id,
          expectedStart: first.startedAt,
          input: {
            startedAt: iso(now + 120000),
            endedAt: null,
            timeZone: 'UTC',
          },
        },
        (next, at) =>
          startTemplate(next, { ...t, name: 'Changed' }, s.deviceId, 'UTC', at),
      ),
    { code: 'template.changed' },
  );
  assert.deepEqual(w, previous);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clone,
  createWorkspace,
  ensureTags,
  fromFiles,
  mergeWorkspaces,
  TEMPLATE_FEATURE,
  toFiles,
  validateWorkspace,
  workspaceFingerprint,
} from '../../lib/core.ts';
import { saveTemplate, deleteTemplate } from '../../lib/activity-templates.ts';
import {
  backup,
  initialState,
  restoreBackupState,
} from '../../lib/browser-store.ts';
import { compactBase, expandBase } from '../../lib/merge-base.ts';
import { dataPath } from '../../lib/git-tree.ts';
import { fileChanges } from '../../lib/github-upload.ts';
import { joinWorkspace } from '../../lib/join-workspace.ts';
import { sameWorkspaceContent } from '../../lib/content-equal.ts';
import {
  encodeDesktopState,
  decodeDesktopState,
} from '../../lib/desktop-state.ts';
import { localShortcuts } from '../../lib/display-privacy.ts';
import { resolveConflict } from '../../lib/conflict-review.ts';
import { restoreDifferences } from '../../lib/restore-review.ts';

function example(s) {
  return saveTemplate(s.workspace, s, {
    name: 'Review',
    description: 'Synthetic reading',
    categoryId: s.workspace.categories[0].id,
    tagIds: ensureTags(s.workspace, ['draft']),
    taskId: null,
    projectId: null,
    habitId: null,
    id: 'older-id',
    planId: 'plan-one',
    startedAt: '2025-01-01T10:00:00Z',
    pinned: true,
    extensions: { 'timeflow.entryEdit': {} },
  });
}

void test('an old workspace keeps its checksum and features until the first template, then uses a single stable JSON path', () => {
  const s = initialState(),
    w = s.workspace;
  const legacy = clone(w);
  delete legacy.templates;
  const delta = compactBase(legacy, legacy);
  assert.deepEqual(expandBase(w, delta), w);
  assert.equal(workspaceFingerprint(legacy), workspaceFingerprint(w));
  assert.ok(sameWorkspaceContent(legacy, w));
  assert.deepEqual(validateWorkspace(legacy), w);
  assert.ok(!w.manifest.requiredFeatures.includes(TEMPLATE_FEATURE));
  const t = example(s);
  assert.ok(w.manifest.requiredFeatures.includes(TEMPLATE_FEATURE));
  for (const key of ['planId', 'startedAt', 'pinned']) assert.ok(!(key in t));
  assert.deepEqual(t.extensions, {});
  assert.notEqual(t.id, 'older-id');
  const path = 'templates/' + t.id + '.json';
  const files = toFiles(w);
  assert.ok(dataPath(path));
  assert.deepEqual(fromFiles(files), w);
  const wrong = { ...files, 'templates/different-id.json': files[path] };
  delete wrong[path];
  assert.throws(() => fromFiles(wrong), { code: 'template.invalid' });
  assert.equal(expandBase(w, compactBase(w, legacy)).templates.length, 0);
  const other = clone(w);
  const updated = saveTemplate(w, s, { ...t, name: 'Rewrite' }, t);
  assert.equal(updated.id, t.id);
  assert.deepEqual(
    fileChanges(other, w).map((c) => c.path),
    [path],
  );
  assert.throws(() => saveTemplate(w, s, t, t), { code: 'template.changed' });
  assert.throws(() => deleteTemplate(w, s, t), { code: 'template.changed' });
  deleteTemplate(w, s, updated);
  assert.ok(JSON.parse(toFiles(w)[path]).deletedAt);
  assert.throws(() => saveTemplate(w, s, t, updated), {
    code: 'template.changed',
  });
  assert.deepEqual(expandBase(w, compactBase(w, other)), other);
  assert.deepEqual(restoreDifferences(other, w).counts, {
    added: 0,
    changed: 0,
    removed: 1,
  });
  w.manifest.requiredFeatures = w.manifest.requiredFeatures.filter(
    (f) => f !== TEMPLATE_FEATURE,
  );
  assert.throws(() => validateWorkspace(w), { code: 'template.feature' });
  w.manifest.requiredFeatures.push('activity-templates-v200');
  assert.throws(() => validateWorkspace(w), /升级/);
});

void test('malformed references, repeated IDs, presentation fields or attempts to write stale candidates fail closed', () => {
  const s = initialState(),
    w = s.workspace,
    t = example(s);
  for (const patch of [
    { name: ' ' },
    { taskId: 'unknown-id' },
    { tagIds: [...t.tagIds, ...t.tagIds] },
    { habitId: 'unknown-id' },
    { projectId: 'unknown-id' },
    { categoryId: 'unknown-id' },
    { tagIds: ['unknown-id'] },
    { startedAt: t.createdAt },
    { planId: 'other-plan' },
    { boundTemplateId: t.id },
    { deletedAt: 'invalid' },
    { extensions: [] },
  ])
    assert.throws(
      () => validateWorkspace({ ...w, templates: [{ ...t, ...patch }] }),
      { code: 'template.invalid' },
    );
  assert.throws(() => validateWorkspace({ ...w, templates: [t, t] }), /重复/);
  s.conflicts = [{ collection: 'templates', entityId: t.id }];
  assert.throws(() => deleteTemplate(w, s, t), { code: 'template.changed' });
  assert.equal(w.templates[0].deletedAt, null);
  assert.throws(() => saveTemplate(w, s, { ...t, name: '' }), {
    code: 'template.invalid',
  });
  assert.deepEqual(w.templates, [t]);
});

void test('two clients merge separate edits, preserve competing edits and require review for delete versus edit across backup', () => {
  const s = initialState(),
    w = s.workspace,
    t = example(s);
  const local = clone(w),
    remote = clone(w);
  saveTemplate(local, s, { ...t, name: 'Follow up' }, t);
  saveTemplate(remote, s, { ...t, description: 'Read again' }, t);
  const merged = mergeWorkspaces(w, local, remote);
  assert.deepEqual(merged.conflicts, []);
  assert.equal(merged.workspace.templates[0].name, 'Follow up');
  assert.equal(merged.workspace.templates[0].description, 'Read again');
  remote.templates[0].name = 'Finish';
  assert.equal(
    mergeWorkspaces(w, local, remote).conflicts[0].id,
    'templates:' + t.id,
  );
  deleteTemplate(remote, s, remote.templates[0]);
  const result = mergeWorkspaces(w, local, remote);
  assert.equal(result.conflicts.length, 1);
  const portable = backup({
    ...s,
    ...result,
    baseline: w,
    baselineHead: 'synthetic',
  });
  const restored = initialState();
  restoreBackupState(restored, portable);
  assert.equal(restored.conflicts.length, 1);
  assert.equal(resolveConflict(restored, 'templates:' + t.id, 'remote'), true);
  assert.ok(restored.workspace.templates[0].deletedAt);
  assert.ok(!local.templates[0].deletedAt);
  const missing = clone(remote);
  missing.templates = [];
  assert.throws(() => mergeWorkspaces(w, local, missing), /删除标记/);
});

void test('same-content collections ignore order, join remaps references, shortcut settings never travel in Git files or portable backups', () => {
  const s = initialState(),
    w = s.workspace,
    t = example(s);
  const second = saveTemplate(w, s, { ...t, name: 'Second' });
  const other = clone(w);
  other.templates.reverse();
  assert.ok(sameWorkspaceContent(w, other));
  assert.equal(workspaceFingerprint(w), workspaceFingerprint(other));
  const settings = (s.widgetSettings = {
    privacy: 'private',
    shortcuts: {
      workspaceId: w.manifest.workspaceId,
      pinnedTemplates: [second.id, t.id],
      hiddenSuggestions: ['suggestion-only'],
      pinnedTimers: ['timer-only'],
      boundTemplateId: t.id,
    },
  });
  const encoded = encodeDesktopState(s, null);
  const decoded = decodeDesktopState(encoded, initialState);
  assert.deepEqual(decoded.widgetSettings, settings);
  for (const payload of [encoded.files, backup(s)]) {
    assert.doesNotMatch(
      JSON.stringify(payload),
      /pinnedTemplates|boundTemplateId|widgetSettings|suggestion-only|timer-only/,
    );
  }
  const remote = createWorkspace();
  remote.categories[0] = { ...w.categories[0], id: 'another-category' };
  remote.tags = [{ ...w.tags[0], id: 'another-tag' }];
  const joined = joinWorkspace(w, remote).workspace;
  assert.equal(joined.templates[0].categoryId, 'another-category');
  assert.deepEqual(joined.templates[0].tagIds, ['another-tag']);
  assert.equal(
    localShortcuts(settings, joined.manifest.workspaceId).boundTemplateId,
    null,
  );
  const clean = initialState();
  restoreBackupState(clean, backup(s));
  assert.deepEqual(clean.workspace.templates, w.templates);
  assert.equal(clean.widgetSettings, undefined);
});

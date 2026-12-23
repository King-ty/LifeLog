import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorkspace, addEntry, clone, uid } from '../../lib/core.ts';
import { joinWorkspace } from '../../lib/join-workspace.ts';
void test('identical taxonomy maps references while different styles remain separate', () => {
  const l = createWorkspace(),
    r = createWorkspace();
  l.categories[1].style = 'solid';
  const e = addEntry(
    l,
    {
      startedAt: '2025-01-01T00:00Z',
      endedAt: '2025-01-01T01:00Z',
      timeZone: 'UTC',
      categoryId: l.categories[0].id,
    },
    uid(),
  );
  const result = joinWorkspace(l, r);
  assert.equal(result.workspace.categories.length, 5);
  assert.equal(result.workspace.entries[0].id, e.id);
  assert.equal(result.workspace.entries[0].categoryId, r.categories[0].id);
  assert.equal(result.conflicts.length, 0);
});
void test('category mapping follows parents, and an archived category is never unarchived', () => {
  const l = createWorkspace(),
    r = createWorkspace();
  l.categories[1].parentId = l.categories[0].id;
  r.categories[1].parentId = r.categories[0].id;
  r.categories[2].archivedAt = '2025-01-01T00:00Z';
  const result = joinWorkspace(l, r);
  assert.equal(result.categoryIds[l.categories[1].id], r.categories[1].id);
  assert.equal(result.workspace.categories.length, 5);
  assert.equal(
    result.workspace.categories.find((c) => c.id === r.categories[2].id)
      .archivedAt,
    '2025-01-01T00:00Z',
  );
});
void test('matching times/text do not collapse independent records', () => {
  const l = createWorkspace(),
    r = createWorkspace();
  for (const w of [l, r])
    addEntry(
      w,
      {
        startedAt: '2025-01-01T00:00Z',
        endedAt: '2025-01-01T01:00Z',
        timeZone: 'UTC',
        description: 'same',
      },
      uid(),
    );
  assert.equal(joinWorkspace(l, r).workspace.entries.length, 2);
});
void test('taxonomy aliases cannot overwrite another local ID and hide its conflict', () => {
  for (const reverse of [false, true]) {
    const r = createWorkspace(),
      l = clone(r);
    l.manifest.workspaceId = uid();
    const original = clone(r.categories[0]);
    l.categories[0].color = '#ff0000';
    l.categories.push({ ...original, id: uid() });
    const tag = {
      id: uid(),
      name: 'old',
      createdAt: '2025-01-01T00:00Z',
      updatedAt: '2025-01-01T00:00Z',
    };
    r.tags = [tag];
    l.tags = [
      { ...tag, name: 'renamed' },
      { ...tag, id: uid() },
    ];
    if (reverse) {
      l.categories.reverse();
      l.tags.reverse();
    }
    const result = joinWorkspace(l, r);
    assert.equal(
      result.conflicts.find((c) => c.entityId === original.id).local.color,
      '#ff0000',
    );
    assert.equal(
      result.conflicts.find((c) => c.entityId === tag.id).local.name,
      'renamed',
    );
    assert.equal(result.workspace.tags.length, 2);
  }
});

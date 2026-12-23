import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addEntry,
  categoryIncludes,
  COLORS,
  createWorkspace,
  ensureTags,
  uid,
  validateWorkspace,
} from '../lib/core.ts';
import { addQuickCategory, taxonomyCounts } from '../lib/taxonomy.ts';

void test('taxonomyCounts matches per-category and per-tag scans including descendants and excluding deleted entries', () => {
  const w = createWorkspace(),
    device = uid(),
    parent = w.categories[0],
    child = {
      ...w.categories[1],
      id: uid(),
      name: '子分类',
      parentId: parent.id,
    };
  w.categories.push(child);
  const tags = ensureTags(w, ['阅读', '专注']);
  const add = (categoryId, tagIds, at, deleted = false) => {
    const e = addEntry(
      w,
      {
        categoryId,
        tags: [],
        startedAt: at,
        endedAt: new Date(Date.parse(at) + 60000).toISOString(),
        timeZone: 'UTC',
      },
      device,
    );
    e.tagIds = tagIds;
    if (deleted) e.deletedAt = new Date().toISOString();
  };
  add(parent.id, [tags[0]], '2026-09-01T01:00:00Z');
  add(child.id, [tags[0], tags[1]], '2026-09-01T02:00:00Z');
  add(child.id, [tags[1], tags[1]], '2026-09-01T03:00:00Z');
  add(parent.id, [tags[0]], '2026-09-01T04:00:00Z', true);
  add(null, [], '2026-09-01T05:00:00Z');

  const counts = taxonomyCounts(w);
  for (const c of w.categories) {
    const expected = w.entries.filter(
      (e) => categoryIncludes(w, c.id, e.categoryId) && !e.deletedAt,
    ).length;
    assert.equal(counts.categories.get(c.id) || 0, expected, c.name);
  }
  assert.equal(counts.categories.get(parent.id), 3);
  assert.equal(counts.categories.get(child.id), 2);
  for (const t of w.tags) {
    const expected = w.entries.filter(
      (e) => !e.deletedAt && e.tagIds.includes(t.id),
    ).length;
    assert.equal(counts.tags.get(t.id) || 0, expected, t.name);
  }
  assert.equal(counts.tags.get(tags[0]), 2);
  assert.equal(counts.tags.get(tags[1]), 2);
});

void test('taxonomyCounts terminates on cyclic category parents without double counting', () => {
  const w = createWorkspace(),
    a = w.categories[0],
    b = w.categories[1];
  a.parentId = b.id;
  b.parentId = a.id;
  const e = addEntry(
    w,
    {
      categoryId: a.id,
      startedAt: '2026-09-01T01:00:00Z',
      endedAt: '2026-09-01T02:00:00Z',
      timeZone: 'UTC',
    },
    uid(),
  );
  e.categoryId = a.id;
  const counts = taxonomyCounts(w);
  assert.equal(counts.categories.get(a.id), 1);
  assert.equal(counts.categories.get(b.id), 1);
});

void test('addQuickCategory trims names, rotates colors, reuses active matches and rejects archived duplicates', () => {
  const w = createWorkspace();
  const before = w.categories.length;
  const first = addQuickCategory(w, '  阅读  ', '2026-09-01T00:00:00.000Z');
  assert.equal(first.created, true);
  assert.equal(first.category.name, '阅读');
  assert.equal(first.category.parentId, null);
  assert.equal(first.category.color, COLORS[before % COLORS.length]);
  assert.equal(w.categories.length, before + 1);
  assert.doesNotThrow(() => validateWorkspace(w));

  const again = addQuickCategory(w, '阅读');
  assert.equal(again.created, false);
  assert.equal(again.category.id, first.category.id);
  assert.equal(w.categories.length, before + 1);

  const child = {
    ...w.categories[0],
    id: uid(),
    name: '子项',
    parentId: w.categories[0].id,
  };
  w.categories.push(child);
  const topLevel = addQuickCategory(w, '子项');
  assert.equal(topLevel.created, true);
  assert.equal(topLevel.category.parentId, null);

  assert.throws(() => addQuickCategory(w, '   '), /请填写分类名称/);
  const archived = addQuickCategory(w, '旧分类').category;
  archived.archivedAt = '2026-09-02T00:00:00.000Z';
  assert.throws(() => addQuickCategory(w, '旧分类'), /该层级已经有同名分类/);
});

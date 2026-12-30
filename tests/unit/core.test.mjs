import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createWorkspace,
  addEntry,
  updateEntry,
  uid,
  clone,
  report,
  toFiles,
  fromFiles,
  mergeWorkspaces,
  zonedInputToISO,
  rangeBounds,
  csv,
  dateKey,
} from '../../lib/core.ts';
const input = (from, to, rest = {}) => ({
  startedAt: from,
  endedAt: to,
  timeZone: 'UTC',
  description: '研究',
  ...rest,
});
void test('two recording modes and content can be supplied at every stage', () => {
  const w = createWorkspace(),
    device = uid();
  const e = addEntry(
    w,
    input('2025-09-14T09:00:00Z', null, {
      description: '开始前已填写',
      source: 'timer',
    }),
    device,
  );
  const other = addEntry(w, input('2025-09-14T09:01:00Z', null), device);
  assert.notEqual(other.id, e.id);
  assert.equal(w.entries.filter((row) => !row.endedAt).length, 2);
  updateEntry(w, e.id, { description: '计时中更新' });
  updateEntry(w, e.id, { endedAt: '2025-09-14T10:30:00Z', endTimeZone: 'UTC' });
  assert.equal(w.entries[0].description, '计时中更新');
  updateEntry(w, e.id, { description: '结束后更新' });
  assert.equal(w.entries[0].description, '结束后更新');
});
void test('cross-device timers require no global lock', () => {
  const w = createWorkspace();
  addEntry(w, input('2025-09-14T09:00:00Z', null), uid());
  addEntry(w, input('2025-09-14T09:01:00Z', null), uid());
  assert.equal(w.entries.length, 2);
});
void test('overlap, midnight clipping, and multi-tag attribution', () => {
  const w = createWorkspace(),
    device = uid();
  addEntry(
    w,
    input('2025-09-13T23:30:00Z', '2025-09-14T01:00:00Z', {
      tags: ['阅读', '研究'],
    }),
    device,
  );
  addEntry(
    w,
    input('2025-09-14T00:30:00Z', '2025-09-14T02:00:00Z', { tags: ['研究'] }),
    device,
  );
  const r = report(w, '2025-09-14', '2025-09-14', 'UTC');
  assert.equal(r.totalMs, 150 * 60000);
  assert.equal(r.coveredMs, 120 * 60000);
  assert.equal(r.overlapMs, 30 * 60000);
  assert.equal(r.tags.find((t) => t.name === '研究').totalMs, 150 * 60000);
});
void test('timezone conversion preserves instants and DST day length', () => {
  assert.equal(
    zonedInputToISO('2025-01-01T09:00', 'Asia/Shanghai'),
    '2025-01-01T01:00:00.000Z',
  );
  const b = rangeBounds('2025-03-09', '2025-03-09', 'America/New_York');
  assert.equal(b.end - b.start, 23 * 3600000);
  assert.throws(
    () => zonedInputToISO('2025-03-09T02:30', 'America/New_York'),
    /不存在/,
  );
  assert.throws(
    () => zonedInputToISO('2025-11-02T01:30', 'America/New_York'),
    /重叠/,
  );
  assert.equal(
    dateKey('2025-01-01T01:00:00Z', 'America/Los_Angeles'),
    '2024-12-31',
  );
});
void test('open format round trip retains appearance, tags, tombstones', () => {
  const w = createWorkspace();
  w.categories[0].icon = 'plane';
  w.categories[0].style = 'outline';
  const e = addEntry(
    w,
    input('2025-01-01T00:00Z', '2025-01-01T01:00Z', {
      categoryId: w.categories[0].id,
      tags: ['旅行'],
    }),
    uid(),
  );
  updateEntry(w, e.id, { deletedAt: new Date().toISOString() });
  assert.deepEqual(fromFiles(toFiles(w)), w);
});

void test('portable files ignore object key order but retain timestamps and ordered values', () => {
  const workspace = createWorkspace();
  const item = addEntry(
    workspace,
    input('2025-01-01T09:00:00Z', '2025-01-01T10:00:00Z'),
    uid(),
  );
  item.extensions = { nested: { z: 1, a: null }, order: ['z', 'a'] };
  const reordered = JSON.parse(
    JSON.stringify(workspace, (_key, value) =>
      value && typeof value === 'object' && !Array.isArray(value)
        ? Object.fromEntries(Object.entries(value).reverse())
        : value,
    ),
  );
  assert.deepEqual(toFiles(workspace), toFiles(reordered));
  assert.deepEqual(fromFiles(toFiles(workspace)), workspace);
  reordered.entries[0].updatedAt = '2026-01-01T00:00:00Z';
  assert.notDeepEqual(toFiles(workspace), toFiles(reordered));
  reordered.entries[0].updatedAt = item.updatedAt;
  reordered.entries[0].extensions.order.reverse();
  assert.notDeepEqual(toFiles(workspace), toFiles(reordered));
});
void test('merge independent changes ignores audit timestamp competition', () => {
  const b = createWorkspace();
  const _e = addEntry(
    b,
    input('2025-01-01T00:00Z', '2025-01-01T01:00Z'),
    uid(),
  );
  const l = clone(b),
    r = clone(b);
  l.entries[0].description = '本机内容';
  l.entries[0].updatedAt = '2025-02-01T00:00Z';
  r.entries[0].categoryId = b.categories[0].id;
  r.entries[0].updatedAt = '2025-03-01T00:00Z';
  const result = mergeWorkspaces(b, l, r);
  assert.equal(result.conflicts.length, 0);
  assert.equal(result.workspace.entries[0].description, '本机内容');
  assert.equal(result.workspace.entries[0].categoryId, b.categories[0].id);
});
void test('same-field and delete/edit conflicts retain both candidates', () => {
  const b = createWorkspace();
  addEntry(b, input('2025-01-01T00:00Z', '2025-01-01T01:00Z'), uid());
  const l = clone(b),
    r = clone(b);
  l.entries[0].description = 'L';
  r.entries[0].description = 'R';
  let m = mergeWorkspaces(b, l, r);
  assert.equal(m.conflicts.length, 1);
  assert.equal(m.conflicts[0].local.description, 'L');
  assert.equal(m.conflicts[0].remote.description, 'R');
  l.entries[0].deletedAt = '2025-02-01T00:00Z';
  m = mergeWorkspaces(b, l, r);
  assert.equal(m.conflicts.length, 1);
});
void test('unknown baseline never treats missing data as deletion', () => {
  const l = createWorkspace(),
    r = clone(l);
  addEntry(l, input('2025-01-01T00:00Z', '2025-01-01T01:00Z'), uid());
  let m = mergeWorkspaces(null, l, r);
  assert.equal(m.workspace.entries.length, 1);
  r.entries = clone(l.entries);
  r.entries[0].description = '不同';
  m = mergeWorkspaces(null, l, r);
  assert.equal(m.conflicts.length, 1);
});
void test('in-flight later changes are retained when integrating captured snapshot', () => {
  const b = createWorkspace();
  addEntry(b, input('2025-01-01T00:00Z', '2025-01-01T01:00Z'), uid());
  const current = clone(b),
    remote = clone(b);
  current.entries[0].description = '同步期间的新修改';
  addEntry(remote, input('2025-01-02T00:00Z', '2025-01-02T01:00Z'), uid());
  const m = mergeWorkspaces(b, current, remote);
  assert.equal(m.workspace.entries.length, 2);
  assert.equal(m.workspace.entries[0].description, '同步期间的新修改');
});
void test('CSV quotes multiline content and guards formula interpretation', () => {
  const w = createWorkspace();
  addEntry(
    w,
    input('2025-01-01T00:00Z', '2025-01-01T01:00Z', {
      description: '=HYPERLINK("x")\n说明',
      tags: ['a,b'],
    }),
    uid(),
  );
  const text = csv(w);
  assert.ok(text.includes("'=HYPERLINK"));
  assert.ok(text.includes('""x""'));
  assert.ok(text.includes('标签'));
});

void test('cross-client category reparenting cannot publish a cycle', () => {
  const b = createWorkspace(),
    l = clone(b),
    r = clone(b);
  l.categories[0].parentId = b.categories[1].id;
  r.categories[1].parentId = b.categories[0].id;
  assert.throws(() => mergeWorkspaces(b, l, r), /合并后的/);
});
void test('physical file deletion with a known baseline stops without resurrecting data', () => {
  const b = createWorkspace();
  addEntry(b, input('2025-01-01T00:00Z', '2025-01-01T01:00Z'), uid());
  const r = clone(b);
  r.entries = [];
  assert.throws(() => mergeWorkspaces(b, clone(b), r), /移除|删除/);
});
void test('parent category analysis includes nested entries', () => {
  const w = createWorkspace();
  w.categories[1].parentId = w.categories[0].id;
  addEntry(
    w,
    input('2025-01-01T00:00Z', '2025-01-01T01:00Z', {
      categoryId: w.categories[1].id,
    }),
    uid(),
  );
  const r = report(w, '2025-01-01', '2025-01-01', 'UTC', {
    categoryId: w.categories[0].id,
  });
  assert.equal(r.totalMs, 3600000);
  assert.equal(
    r.categories.find((c) => c.id === w.categories[0].id).totalMs,
    3600000,
  );
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createWorkspace,
  addEntry,
  clone,
  uid,
  toFiles,
} from '../../lib/core.ts';
import { addTask } from '../../lib/tasks.ts';
import { addNote } from '../../lib/notes.ts';
import { addPlan } from '../../lib/plans.ts';
import { createSeries, editOccurrence, getPlan } from '../../lib/recurrence.ts';
import {
  buildSearchIndex,
  progressiveIndex,
  searchWorkspace,
  searchSnippet,
} from '../../lib/workspace-search.ts';

function fixture() {
  const w = createWorkspace();
  const task = addTask(
    w,
    {
      title: '发布 TimeFlow',
      notes: 'review release checklist',
      categoryId: w.categories[0].id,
      tags: ['重要'],
    },
    uid(),
  );
  const entry = addEntry(
    w,
    {
      description: '优化同步',
      startedAt: '2026-09-17T01:00:00Z',
      endedAt: '2026-09-17T02:00:00Z',
      timeZone: 'Asia/Shanghai',
      taskId: task.id,
      categoryId: task.categoryId,
      tags: ['重要'],
    },
    uid(),
  );
  const plan = addPlan(
    w,
    {
      title: 'TimeFlow 评审',
      notes: '检查发布包',
      schedule: {
        kind: 'all-day',
        startDate: '2026-09-18',
        endDate: '2026-09-19',
      },
    },
    uid(),
  );
  const note = addNote(
    w,
    '2026-09-17',
    '随手记\n讨论 TIMEFLOW 的 release 安排。',
    uid(),
  );
  return { w, task, entry, plan, note };
}
void test('global search spans all entity types, taxonomy and task links without modifying data', () => {
  const { w, entry } = fixture();
  const original = clone(w);
  const index = buildSearchIndex(w);
  assert.deepEqual(
    new Set(searchWorkspace(index, 'timeflow').items.map((r) => r.kind)),
    new Set(['entry', 'task', 'plan', 'note']),
  );
  assert.equal(
    searchWorkspace(index, 'TIMEFLOW 重要', { kind: 'entry' }).items[0].id,
    entry.id,
  );
  assert.equal(
    searchWorkspace(index, 'ｔｉｍｅｆｌｏｗ', { kind: 'task' }).total,
    1,
  );
  assert.equal(searchWorkspace(index, 'release 不存在').total, 0);
  assert.equal(searchWorkspace(index, '  \n ').total, 0);
  assert.equal(
    searchWorkspace(index, w.categories[0].name, { kind: 'entry' }).total,
    1,
  );
  assert.deepEqual(w, original);
});
void test('trash, conflict markers, sorting and pagination do not hide candidates or leak other workspaces', () => {
  const { w, task, note } = fixture();
  note.deletedAt = new Date().toISOString();
  const index = buildSearchIndex(w, [
    { collection: 'tasks', entityId: task.id },
  ]);
  assert.equal(searchWorkspace(index, 'timeflow').total, 3);
  assert.equal(
    searchWorkspace(index, 'timeflow', { includeDeleted: true }).total,
    4,
  );
  const all = searchWorkspace(index, 'timeflow', {
    includeDeleted: true,
  }).items;
  assert.equal(all.find((r) => r.id === task.id).conflict, true);
  assert.equal(all.find((r) => r.id === note.id).deleted, true);
  assert.equal(all[0].kind === 'plan' || all[0].kind === 'task', true);
  assert.deepEqual(
    searchWorkspace(index, 'timeflow', {
      includeDeleted: true,
      limit: 1,
      offset: 1,
    }).items,
    [all[1]],
  );
  assert.equal(
    searchWorkspace(buildSearchIndex(createWorkspace()), 'timeflow').total,
    0,
  );
});
void test('repeating rules stay finite, resolve month-end and skip cancelled occurrences without materializing', () => {
  const { w, plan } = fixture();
  plan.schedule = {
    kind: 'all-day',
    startDate: '2026-01-31',
    endDate: '2026-02-01',
  };
  const series = createSeries(w, plan, { frequency: 'monthly', until: null });
  w.plans = [];
  editOccurrence(w, `${series.id}-on-2026-03-31`, {
    deletedAt: '2026-02-01T00:00:00Z',
  });
  const before = toFiles(w);
  const index = buildSearchIndex(w, [], Date.parse('2026-02-01T12:00:00Z'));
  const results = searchWorkspace(index, '评审', { kind: 'plan' });
  assert.equal(results.total, 1);
  assert.equal(results.items[0].id, series.id);
  assert.equal(
    getPlan(w, results.items[0].targetId).occurrence.date,
    '2026-05-31',
  );
  assert.deepEqual(toFiles(w), before);
  assert.equal(
    searchWorkspace(index, '评审', { kind: 'plan', includeDeleted: true })
      .total,
    2,
  );
  series.recurrence.until = '2026-01-31';
  const ended = searchWorkspace(
    buildSearchIndex(w, [], Date.parse('2026-09-17T12:00:00Z')),
    '评审',
    { kind: 'plan' },
  );
  assert.equal(
    getPlan(w, ended.items[0].targetId).occurrence.date,
    '2026-01-31',
  );
});
void test('parent-series deletion and conflicts apply to stored occurrence search results', () => {
  const { w, plan } = fixture();
  const series = createSeries(w, plan, { frequency: 'daily', until: null });
  w.plans = [];
  editOccurrence(w, `${series.id}-on-2026-09-18`, { title: '单次例外' });
  series.deletedAt = '2026-09-17T00:00:00Z';
  const index = buildSearchIndex(w, [
    { collection: 'planSeries', entityId: series.id },
  ]);
  assert.equal(searchWorkspace(index, '单次例外').total, 0);
  const result = searchWorkspace(index, '单次例外', { includeDeleted: true })
    .items[0];
  assert.equal(result.deleted, true);
  assert.equal(result.conflict, true);
});
void test('snippet reveals matches late in long plain-text notes without treating them as markup', () => {
  const text =
    '开头'.repeat(500) +
    '<script>literal keyword</script>' +
    '结尾'.repeat(500);
  const snippet = searchSnippet(text, 'keyword');
  assert.match(snippet, /<script>literal keyword<\/script>/);
  assert.ok(snippet.length <= 162);
  assert.ok(snippet.startsWith('…') && snippet.endsWith('…'));
});
void test('10,000 entries are indexed once and queries remain paginated', (t) => {
  const { w, entry } = fixture();
  w.entries = Array.from({ length: 10000 }, (_, i) => ({
    ...entry,
    id: `synthetic-${i}`,
    description: `TimeFlow performance ${i}`,
  }));
  const start = performance.now(),
    index = buildSearchIndex(w),
    built = performance.now();
  let result;
  for (let i = 0; i < 20; i++)
    result = searchWorkspace(index, 'performance', { kind: 'entry' });
  assert.equal(result.total, 10000);
  assert.equal(result.items.length, 50);
  t.diagnostic(
    `10k entries: index ${(built - start).toFixed(1)}ms, query mean ${((performance.now() - built) / 20).toFixed(1)}ms`,
  );
});

void test('query pages show recent matches first, cancel old work, and reuse unaffected entries after reference changes', async () => {
  const { w, entry, note } = fixture();
  const past = {
    ...entry,
    id: uid(),
    startedAt: '2024-02-01T09:00:00.000Z',
    endedAt: '2024-02-01T10:00:00.000Z',
    description: '优化历史',
  };
  w.entries.unshift(past);
  const cache = new Map();
  const now = Date.parse('2026-09-22T10:00Z');
  const controller = new AbortController();
  const cancelled = progressiveIndex(w, [], now, {
    cache,
    signal: controller.signal,
    batchSize: 1,
  });
  const first = (await cancelled.next()).value;
  assert.equal(first.complete, false);
  assert.deepEqual(
    searchWorkspace(first.index, '优化').items.map((i) => i.id),
    [entry.id],
  );
  controller.abort();
  assert.equal((await cancelled.next()).done, true);
  async function run(conflicts = []) {
    let last;
    for await (const page of progressiveIndex(w, conflicts, now, {
      cache,
      signal: new AbortController().signal,
      batchSize: 1,
    }))
      last = page;
    assert.ok(last.complete);
    for (const q of ['优化', '重要', '新标签', '新分类', 'TIMEFLOW']) {
      const options = { includeDeleted: true };
      assert.deepEqual(
        searchWorkspace(last.index, q, options),
        searchWorkspace(buildSearchIndex(w, conflicts, now), q, options),
      );
    }
    return last.index;
  }
  await run();
  const unchanged = cache.get('note:' + note.id);
  const before = cache.get('entry:' + entry.id);
  await run();
  assert.equal(cache.get('entry:' + entry.id), before);
  w.categories[0].name = '新分类';
  w.tags[0].name = '新标签';
  past.deletedAt = atNow();
  function atNow() {
    return new Date(now).toISOString();
  }
  const changed = await run([{ collection: 'entries', entityId: entry.id }]);
  assert.notEqual(cache.get('entry:' + entry.id), before);
  assert.equal(cache.get('note:' + note.id), unchanged);
  assert.equal(searchWorkspace(changed, '新分类 优化').total, 1);
  assert.ok(searchWorkspace(changed, '新标签 优化').items[0].conflict);
  past.deletedAt = null;
  assert.equal(searchWorkspace(await run(), '优化').total, 2);
  cache.clear();
  assert.equal(searchWorkspace(await run(), '优化').total, 2);
  w.entries.shift();
  await run();
  assert.equal(cache.has('entry:' + past.id), false);
});

void test('duplicate history pages never create duplicate rows, incomplete pages are distinct from a miss', async () => {
  const { w, entry } = fixture();
  const old = { ...entry, id: uid(), description: 'needle' };
  w.entryWindow = { from: Date.now(), total: 3 };
  async function* history() {
    yield [entry, old];
    yield [old];
  }
  const pages = [];
  for await (const p of progressiveIndex(w, [], Date.now(), {
    cache: new Map(),
    signal: new AbortController().signal,
    history: history(),
  }))
    pages.push(p);
  const tail = pages.at(-1);
  assert.equal(tail.incomplete, true);
  assert.equal(tail.complete, false);
  assert.equal(searchWorkspace(tail.index, 'needle').total, 1);
});

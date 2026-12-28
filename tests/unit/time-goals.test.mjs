import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createWorkspace,
  addEntry,
  ensureTags,
  clone,
  toFiles,
  fromFiles,
  validateWorkspace,
  mergeWorkspaces,
} from '../../lib/core.ts';
import {
  addHabit,
  updateHabit,
  habitDay,
  habitDayVersion,
  habitIndex,
  startHabit,
  ALL_WEEKDAYS,
} from '../../lib/habits.ts';
import { backup, initialState, parseBackup } from '../../lib/browser-store.ts';
import { joinWorkspace } from '../../lib/join-workspace.ts';

const day = '2026-02-16',
  tomorrow = '2026-02-17';
const defaults = {
  period: 'day',
  target: 30,
  weekdays: ALL_WEEKDAYS,
  daysPerWeek: null,
};
function goal(w, rule = {}) {
  return addHabit(
    w,
    {
      kind: 'duration',
      name: 'Reading',
      startDate: day,
      goal: { ...defaults, ...rule },
    },
    'alpha',
  );
}
function record(w, fields = {}) {
  return addEntry(
    w,
    {
      startedAt: day + 'T10:00:00Z',
      endedAt: day + 'T10:30:00Z',
      timeZone: 'UTC',
      ...fields,
    },
    'alpha',
  );
}

void test('a record counts once per effective source even with a direct link, child classification and a matching tag', () => {
  const w = createWorkspace(),
    [parent, child] = w.categories;
  child.parentId = parent.id;
  const tag = ensureTags(w, ['book'])[0];
  const category = goal(w, { match: { by: 'category', id: parent.id } });
  const tagged = goal(w, { match: { by: 'tag', id: tag } });
  const direct = goal(w);
  const before = habitDayVersion(w, category.id, day);
  const entry = record(w, {
    categoryId: child.id,
    tags: ['book'],
    habitId: category.id,
  });
  assert.notEqual(before, habitDayVersion(w, category.id, day));
  let index = habitIndex(w, day, day);
  for (const h of [category, tagged]) {
    const d = habitDay(h, day, index);
    assert.equal(d.recorded, 30);
    assert.equal(d.entries.length, 1);
    assert.ok(d.complete);
  }
  assert.equal(habitDay(direct, day, index).recorded, 0);
  record(w, { habitId: direct.id });
  const conflict = {
    collection: 'entries',
    entityId: entry.id,
    local: entry,
    remote: null,
    base: null,
  };
  index = habitIndex(w, day, day, [conflict]);
  assert.equal(habitDay(direct, day, index).recorded, 30);
  for (const h of [category, tagged]) {
    assert.ok(index.blocked.has(h.id));
    assert.equal(habitDay(h, day, index).recorded, 0);
  }
  entry.deletedAt = tomorrow + 'T00:00Z';
  assert.equal(habitDay(tagged, day, habitIndex(w, day, day)).recorded, 0);
});

void test('a category goal changing to a tag keeps prior days and splits a crossing entry at local midnight', () => {
  const w = createWorkspace();
  const category = w.categories[0].id,
    tag = ensureTags(w, ['book'])[0];
  const h = goal(w, { match: { by: 'category', id: category } });
  const updated = updateHabit(
    w,
    h.id,
    {},
    { ...defaults, match: { by: 'tag', id: tag } },
    day,
  );
  record(w, {
    startedAt: day + 'T15:30Z',
    endedAt: day + 'T16:10Z',
    timeZone: 'Asia/Shanghai',
    categoryId: category,
  });
  record(w, {
    startedAt: day + 'T16:10Z',
    endedAt: day + 'T16:25Z',
    timeZone: 'Asia/Shanghai',
    tags: ['book'],
  });
  const index = habitIndex(w, day, tomorrow);
  assert.equal(habitDay(updated, day, index).recorded, 30);
  assert.equal(habitDay(updated, tomorrow, index).recorded, 15);
  const running = startHabit(
    w,
    h.id,
    'alpha',
    'Asia/Shanghai',
    day + 'T17:10Z',
  );
  assert.deepEqual(running.tagIds, [tag]);
  assert.equal(
    habitDay(updated, tomorrow, habitIndex(w, tomorrow, tomorrow)).recorded,
    15,
  );
});

void test('legacy goals stay compatible, new sources survive joining, conflict merge, portable export and backup', () => {
  const w = createWorkspace();
  goal(w);
  assert.ok(!w.manifest.requiredFeatures.includes('time-goals-v1'));
  const cat = w.categories[0].id;
  const h = goal(w, { match: { by: 'category', id: cat } });
  const id = ensureTags(w, ['topic'])[0];
  const tagged = goal(w, { match: { by: 'tag', id } });
  assert.deepEqual(
    fromFiles(toFiles(w)).habits.find((x) => x.id === h.id).goals,
    h.goals,
  );
  const state = initialState();
  state.workspace = w;
  assert.deepEqual(
    parseBackup(backup(state)).workspace.habits.find((x) => x.id === h.id)
      .goals,
    h.goals,
  );
  const missing = clone(w);
  missing.manifest.requiredFeatures = missing.manifest.requiredFeatures.filter(
    (f) => f !== 'time-goals-v1',
  );
  assert.throws(() => validateWorkspace(missing), /time-goals-v1/);
  const other = createWorkspace(),
    otherTag = ensureTags(other, ['topic'])[0];
  const joined = joinWorkspace(w, other).workspace;
  assert.equal(
    joined.habits.find((x) => x.id === h.id).goals[0].match.id,
    other.categories[0].id,
  );
  assert.equal(
    joined.habits.find((x) => x.id === tagged.id).goals[0].match.id,
    otherTag,
  );
  const local = clone(w),
    remote = clone(w);
  local.habits[1].goals[0].match.id = w.categories[1].id;
  remote.habits[1].goals[0].match.id = w.categories[2].id;
  assert.equal(mergeWorkspaces(w, local, remote).conflicts[0].entityId, h.id);
  assert.throws(() => goal(w, { match: { by: 'tag', id: 'nonexistent' } }));
  assert.throws(() => goal(w, { match: { by: 'invalid', id: cat } }));
  assert.equal(
    startHabit(w, h.id, 'alpha', 'UTC', day + 'T12:00Z').categoryId,
    cat,
  );
});

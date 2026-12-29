import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addEntry,
  createWorkspace,
  clone,
  validateWorkspace,
  uid,
} from '../../lib/core.ts';
import { addPlan, setPlanOutcome, updatePlan } from '../../lib/plans.ts';
import { addTask } from '../../lib/tasks.ts';
import { createSeries } from '../../lib/recurrence.ts';
import {
  confirmPlan,
  linkEntry,
  planSuggestions,
} from '../../lib/plan-links.ts';

const start = '2026-09-21T01:00:00Z',
  end = '2026-09-21T02:00:00Z';
const schedule = { kind: 'timed', start, end, timeZone: 'UTC' };
function setup() {
  const w = createWorkspace(),
    device = uid(),
    categoryId = w.categories[0].id;
  const plan = (title, input = {}) =>
    addPlan(w, { title, schedule, categoryId, ...input }, device);
  const query = {
    start: Date.parse(start),
    end: Date.parse(end),
    categoryId,
    taskId: null,
    projectId: null,
    planId: null,
  };
  const entry = () =>
    addEntry(
      w,
      {
        description: '原始描述',
        categoryId,
        startedAt: start,
        endedAt: end,
        timeZone: 'UTC',
        tags: ['保留'],
      },
      device,
    );
  return { w, device, query, plan, entry };
}

void test('only overlapping, live and unlinked matches are suggested, with exact task first', () => {
  const { w, device, query, plan, entry } = setup();
  const task = addTask(w, { title: '阅读' }, device);
  const similar = plan('分类匹配'),
    exact = plan('待办匹配', { categoryId: null, taskId: task.id });
  plan('另一分类', { categoryId: w.categories[1].id });
  const cancelled = plan('取消');
  updatePlan(w, cancelled.id, { deletedAt: end });
  for (const status of ['skipped', 'completed'])
    setPlanOutcome(w, plan(status).id, status);
  plan('相邻', {
    schedule: { ...schedule, start: end, end: '2026-09-21T03:00:00Z' },
  });
  const conflict = plan('待解决');
  const options = {
    conflicts: [{ collection: 'plans', entityId: conflict.id }],
  };
  const lookup = (props = {}) =>
    planSuggestions(w, { ...query, taskId: task.id, ...props }, 'UTC', options);
  const initial = clone(w);
  assert.deepEqual(lookup(), [exact, similar]);
  assert.deepEqual(lookup({ planId: exact.id }), []);
  assert.deepEqual(lookup({ end: query.start }), []);
  assert.deepEqual(w, initial);
  const row = entry(),
    before = clone(row);
  const linked = linkEntry(w, row, exact, []);
  assert.deepEqual(linked, {
    ...before,
    planId: exact.id,
    updatedAt: linked.updatedAt,
  });
  assert.deepEqual(lookup(), [similar]);
  assert.throws(() => linkEntry(w, before, similar, []));
  const unlinked = linkEntry(w, linked, null, []);
  assert.deepEqual(unlinked, {
    ...before,
    planId: null,
    updatedAt: unlinked.updatedAt,
  });
  assert.deepEqual(lookup(), [exact, similar]);
  validateWorkspace(w);
});

void test('adjacent day and all-day matching uses display zone, including midnight exclusion', () => {
  const { w, plan, query } = setup();
  const day = plan('次日', {
    schedule: {
      kind: 'all-day',
      startDate: '2026-09-22',
      endDate: '2026-09-23',
    },
  });
  const crossing = {
    ...query,
    start: Date.parse('2026-09-21T15:55:00Z'),
    end: Date.parse('2026-09-21T16:01:00Z'),
  };
  assert.deepEqual(planSuggestions(w, crossing, 'UTC'), []);
  assert.deepEqual(
    planSuggestions(
      w,
      { ...crossing, end: crossing.end - 60000 },
      'Asia/Shanghai',
    ),
    [],
  );
  assert.deepEqual(
    planSuggestions(w, crossing, 'Asia/Shanghai', {
      day: '2026-09-21',
      plans: [],
    }),
    [day],
  );
});
void test('suggestion is read-only and only the chosen occurrence is materialized', () => {
  const { w, plan, query } = setup();
  const series = createSeries(w, plan('每日'), {
    frequency: 'daily',
    until: null,
  });
  w.plans.pop();
  const next = {
    ...query,
    start: query.start + 86400000,
    end: query.end + 86400000,
  };
  const [option] = planSuggestions(w, next, 'UTC');
  assert.equal(option.occurrence.seriesId, series.id);
  assert.equal(w.plans.length, 0);
  assert.throws(() =>
    confirmPlan(w, option, [{ collection: 'planSeries', entityId: series.id }]),
  );
  assert.equal(w.plans.length, 0);
  confirmPlan(w, option, []);
  assert.deepEqual(
    w.plans.map((p) => p.id),
    [option.id],
  );
  assert.notEqual(planSuggestions(w, query, 'UTC')[0].id, option.id);
  validateWorkspace(w);
});
void test('plan edits, skips and entry conflicts require a fresh choice before linking', () => {
  const { w, plan, entry } = setup();
  const expected = clone(plan('选项')),
    row = entry();
  const updated = updatePlan(w, expected.id, { title: '改名' });
  assert.throws(() => linkEntry(w, row, expected, []));
  assert.throws(() =>
    linkEntry(w, row, updated, [{ collection: 'entries', entityId: row.id }]),
  );
  setPlanOutcome(w, updated.id, 'skipped');
  assert.throws(() => linkEntry(w, row, updated, []));
  assert.equal(w.entries[0].planId, null);
});

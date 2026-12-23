import test from 'node:test';
import assert from 'node:assert/strict';
import { initialState } from '../../lib/local-state.ts';
import { addPlan, arrangeTask } from '../../lib/plans.ts';
import { addTask } from '../../lib/tasks.ts';
import { addNote } from '../../lib/notes.ts';
import { createSeries, expandedPlans } from '../../lib/recurrence.ts';
import { widgetOverview } from '../../lib/widget-overview.ts';
import { applyWidgetRequest } from '../../lib/widget-actions.ts';
const copy = {
  agenda: {
    title: 'Today',
    empty: 'Empty',
    calendar: 'Calendar',
    newPlan: 'New event',
    newTask: 'New to-do',
  },
  note: { title: 'Notes', empty: 'Empty', write: 'Write' },
  allDay: 'All day',
  next: 'Next',
  ongoing: 'Now',
  todo: 'To-do',
  remaining: (n) => `${n} more`,
  dateTime: (v, z, o) =>
    new Intl.DateTimeFormat('en-GB', {
      ...o,
      timeZone: z,
      hourCycle: 'h23',
    }).format(new Date(v)),
};
const overview = (s, now = '2026-09-24T04:00:00Z', zone = 'Asia/Shanghai') =>
  widgetOverview(s.workspace, s.conflicts, zone, Date.parse(now), copy);
const plan = (s, title, start, end, extra = {}) =>
  addPlan(
    s.workspace,
    {
      title,
      schedule: { kind: 'timed', start, end, timeZone: 'Asia/Shanghai' },
      ...extra,
    },
    s.deviceId,
  );
void test('agenda keeps current and future plans, bounds rows, filters outcomes/deletions/conflicts, and never mutates', () => {
  const s = initialState();
  plan(s, 'Past', '2026-09-24T01:00Z', '2026-09-24T02:00Z');
  const active = plan(s, 'Ongoing', '2026-09-24T03:00Z', '2026-09-24T05:00Z');
  plan(s, 'Next', '2026-09-24T06:00Z', '2026-09-24T07:00Z');
  plan(s, 'Later', '2026-09-24T08:00Z', '2026-09-24T09:00Z');
  plan(s, 'Deleted', '2026-09-24T04:00Z', '2026-09-24T05:00Z').deletedAt =
    '2026-09-24T01:00Z';
  plan(s, 'Done', '2026-09-24T04:00Z', '2026-09-24T05:00Z').outcome = {
    status: 'completed',
    at: '2026-09-24T04:00Z',
  };
  const conflict = plan(
    s,
    'Conflict',
    '2026-09-24T04:00Z',
    '2026-09-24T05:00Z',
  );
  s.conflicts = [{ collection: 'plans', entityId: conflict.id }];
  const before = JSON.stringify(s),
    r = overview(s).agenda;
  assert.deepEqual(
    r.rows.map((r) => r.title),
    ['Ongoing', 'Next'],
  );
  assert.equal(r.rows[0].id, active.id);
  assert.equal(r.rows[0].badge, 'Now');
  assert.equal(r.rows[1].badge, 'Next');
  assert.equal(r.remaining, '1 more');
  assert.equal(r.rows[0].time, '11:00–13:00');
  assert.equal(JSON.stringify(s), before);
});
void test('only precise unfinished todos appear; scheduled todos never duplicate their plan', () => {
  const s = initialState();
  addTask(
    s.workspace,
    { title: 'Date only', plannedDate: '2026-09-24' },
    s.deviceId,
  );
  const point = addTask(
    s.workspace,
    {
      title: 'Point',
      plannedDate: '2026-09-24',
      plannedAt: { at: '2026-09-24T06:00Z', timeZone: 'UTC' },
    },
    s.deviceId,
  );
  const done = addTask(
    s.workspace,
    {
      title: 'Done',
      plannedDate: '2026-09-24',
      plannedAt: { at: '2026-09-24T05:00Z', timeZone: 'UTC' },
    },
    s.deviceId,
  );
  done.completedAt = '2026-09-24T03:00Z';
  assert.deepEqual(
    overview(s).agenda.rows.map((r) => r.id),
    [point.id],
  );
  arrangeTask(
    s.workspace,
    point.id,
    {
      title: 'Point',
      schedule: {
        kind: 'timed',
        start: '2026-09-24T06:00Z',
        end: '2026-09-24T07:00Z',
        timeZone: 'UTC',
      },
    },
    s.deviceId,
  );
  const r = overview(s).agenda;
  assert.equal(r.rows.length, 1);
  assert.equal(r.rows[0].title, 'Point');
  assert.notEqual(r.rows[0].id, point.id);
});
void test('recurrences use creation timezone through DST; deleted exceptions and conflicted series stay out', () => {
  const s = initialState();
  const template = addPlan(
    s.workspace,
    {
      title: 'Daily',
      schedule: {
        kind: 'timed',
        start: '2026-03-07T14:00Z',
        end: '2026-03-07T15:00Z',
        timeZone: 'America/New_York',
      },
    },
    s.deviceId,
  );
  const series = createSeries(s.workspace, template, {
    frequency: 'daily',
    until: null,
  });
  s.workspace.plans = [];
  const r = overview(s, '2026-03-08T12:00Z', 'UTC').agenda;
  assert.equal(r.rows.length, 1);
  assert.equal(r.rows[0].time, '13:00–14:00');
  const occurrence = expandedPlans(
    s.workspace,
    '2026-03-08',
    '2026-03-08',
    'UTC',
  ).find((p) => p.occurrence.date === '2026-03-08');
  s.workspace.plans.push({ ...occurrence, deletedAt: '2026-03-08T01:00Z' });
  assert.equal(overview(s, '2026-03-08T12:00Z', 'UTC').agenda.rows.length, 0);
  s.workspace.plans = [];
  s.conflicts = [{ collection: 'planSeries', entityId: series.id }];
  assert.equal(overview(s, '2026-03-08T12:00Z', 'UTC').agenda.rows.length, 0);
});
void test('cross-midnight and all-day ranges use exclusive end; travel changes the shown date', () => {
  const s = initialState();
  plan(s, 'Overnight', '2026-09-23T23:00Z', '2026-09-24T01:00Z');
  addPlan(
    s.workspace,
    {
      title: 'All day',
      schedule: {
        kind: 'all-day',
        startDate: '2026-09-23',
        endDate: '2026-09-24',
      },
    },
    s.deviceId,
  );
  const r = overview(s, '2026-09-24T00:00Z', 'UTC').agenda;
  assert.equal(r.date, '2026-09-24');
  assert.equal(r.rows.length, 1);
  assert.match(r.rows[0].time, /23\/09/);
  assert.equal(
    overview(s, '2026-09-24T00:00Z', 'America/Los_Angeles').agenda.date,
    '2026-09-23',
  );
});
void test('note uses list order, caps Unicode excerpt, excludes tombstones/conflicts and clears on empty workspace', () => {
  const s = initialState();
  addNote(s.workspace, '2026-09-22', 'Older', s.deviceId);
  const recent = addNote(
    s.workspace,
    '2026-09-23',
    '🌟'.repeat(200),
    s.deviceId,
  );
  const bad = addNote(
    s.workspace,
    '2026-09-24',
    'Conflicted secret',
    s.deviceId,
  );
  s.conflicts = [{ collection: 'notes', entityId: bad.id }];
  addNote(s.workspace, '2026-09-25', 'Deleted secret', s.deviceId).deletedAt =
    '2026-09-24T00:00Z';
  const r = overview(s);
  assert.equal(Array.from(r.latestNote.text).length, 161);
  assert.equal(r.latestNote.timestamp, '2026.09.23');
  assert.equal(JSON.stringify(r).includes('secret'), false);
  assert.equal('notes' in r, false);
  recent.deletedAt = '2026-09-24T00:00Z';
  assert.equal(overview(s).latestNote.text, 'Older');
  assert.equal(overview(initialState()).latestNote.text, '');
});
void test('every navigation action opens a form or page without creating or changing data', () => {
  const s = initialState(),
    before = JSON.stringify(s);
  for (const kind of [
    'manual',
    'calendar',
    'new-plan',
    'new-task',
    'notes',
    'note',
    'quick',
    'statistics',
  ])
    applyWidgetRequest(s, {
      id: kind,
      kind,
      at: '2026-09-24T04:00Z',
      timeZone: 'UTC',
    });
  assert.equal(JSON.stringify(s), before);
});

void test('localized three-card snapshots share bounded agenda and notes across native hosts', async () => {
  const { widgetSnapshot } = await import('../../lib/widget-snapshot.ts');
  const { createI18n, provideEnglishCatalog } =
    await import('../../lib/i18n/index.ts');
  const { en } = await import('../../locales/en.ts');
  provideEnglishCatalog(en);
  const s = initialState();
  addNote(s.workspace, '2026-09-24', 'Synthetic note', s.deviceId);
  const now = Date.parse('2026-09-24T04:00Z');
  const english = widgetSnapshot(s, 'UTC', now, true, createI18n('en'));
  assert.equal(english.agenda.labels.newTask, 'New to-do');
  assert.equal(english.latestNote.text, 'Synthetic note');
  const chinese = widgetSnapshot(s, 'UTC', now, true, createI18n('zh-CN'));
  assert.equal(chinese.agenda.labels.newTask, '新建待办');
  assert.equal(chinese.labels.manual, '补记');
  const android = widgetSnapshot(s, 'UTC', now, true, createI18n('en'));
  assert.equal(android.agenda.labels.newTask, 'New to-do');
  assert.equal(android.latestNote.text, 'Synthetic note');
  assert.equal(android.labels.start, 'Start timer');
  assert.equal(android.entryId, null);
});

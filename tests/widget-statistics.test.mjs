import test from 'node:test';
import assert from 'node:assert/strict';
import { initialState } from '../lib/local-state.ts';
import { addEntry, uid, rangeBounds } from '../lib/core.ts';
import { widgetDuration, widgetStatistics } from '../lib/widget-statistics.ts';
import { applyWidgetRequest } from '../lib/widget-actions.ts';
const labels = {
  title: 'Daily statistics',
  unit: 'Effort (h:mm)',
  shortUnit: 'Total time',
  hint: 'Open to refresh',
  empty: 'No records',
  detail: 'Finished only',
};
const stats = (s, zone = 'UTC', now = '2026-09-20T12:00:00Z') =>
  widgetStatistics(
    s.workspace,
    s.conflicts,
    zone,
    Date.parse(now),
    { none: 'Uncategorized', other: 'Other categories' },
    labels,
  );
const add = (s, start, end, categoryId = null) =>
  addEntry(
    s.workspace,
    {
      startedAt: start,
      endedAt: end,
      timeZone: 'UTC',
      categoryId,
      description: 'private entry text',
    },
    s.deviceId,
  );
void test('widget clips cross-midnight, excludes running/conflicts/deleted and shows overlap effort', () => {
  const s = initialState();
  add(s, '2026-09-19T23:00Z', '2026-09-20T01:00Z');
  add(s, '2026-09-20T00:30Z', '2026-09-20T01:30Z');
  add(s, '2026-09-20T02:00Z', null);
  const conflict = add(s, '2026-09-20T03:00Z', '2026-09-20T04:00Z');
  s.conflicts = [{ collection: 'entries', entityId: conflict.id }];
  add(s, '2026-09-20T04:00Z', '2026-09-20T05:00Z').deletedAt =
    '2026-09-20T06:00Z';
  const r = stats(s);
  assert.equal(r.totalMs, 7200000);
  assert.equal(r.overlapMs, 1800000);
  assert.equal(r.totalText, '2:00');
  assert.equal(r.count, 2);
  assert.equal(r.runningCount, 1);
  assert.equal(r.excludedCount, 1);
  assert.equal(r.rows[0].name, 'Uncategorized');
  assert.equal(JSON.stringify(r).includes('private entry text'), false);
});
void test('widget uses reporting timezone across travel and 23/25 hour DST dates; snapshot keeps absolute date', () => {
  const s = initialState();
  add(s, '2026-09-19T20:00Z', '2026-09-19T21:00Z');
  assert.equal(stats(s).totalMs, 0);
  assert.equal(stats(s, 'Asia/Shanghai').totalMs, 3600000);
  for (const date of ['2025-03-09', '2025-11-02']) {
    const ss = initialState(),
      b = rangeBounds(date, date, 'America/New_York');
    add(ss, new Date(b.start).toISOString(), new Date(b.end).toISOString());
    const r = stats(ss, 'America/New_York', new Date(b.end - 1).toISOString());
    assert.equal(r.date, date);
    assert.equal(r.totalMs, b.end - b.start - 1);
    assert.equal(r.timeZone, 'America/New_York');
    assert.ok(r.updated.startsWith(date));
  }
});
void test('category colors and shares stay aligned; summary bounded to four and empty has no sectors', () => {
  const s = initialState();
  const template = s.workspace.categories[0];
  for (let i = 0; i < 6; i++) {
    const c = {
      ...template,
      id: uid(),
      parentId: null,
      name: 'cat ' + i,
      color: '#' + String(i + 1).repeat(6),
    };
    s.workspace.categories.push(c);
    add(s, `2026-09-20T0${i}:00Z`, `2026-09-20T0${i}:30Z`, c.id);
  }
  const r = stats(s);
  assert.equal(r.rows.length, 4);
  assert.equal(r.rows[3].id, 'other');
  assert.equal(r.rows[3].totalMs, 5400000);
  assert.ok(Math.abs(r.rows.reduce((n, c) => n + c.fraction, 0) - 1) < 1e-10);
  for (const row of r.rows.slice(0, 3))
    assert.equal(
      row.color,
      s.workspace.categories.find((c) => c.id === row.id).color,
    );
  assert.deepEqual(stats(initialState()).rows, []);
});
void test('statistics deep link is navigation only and never changes records', () => {
  const s = initialState(),
    before = JSON.stringify(s);
  applyWidgetRequest(s, {
    id: uid(),
    kind: 'statistics',
    at: '2026-09-20T12:00Z',
    timeZone: 'UTC',
  });
  assert.equal(JSON.stringify(s), before);
});

void test('short widget totals and categories show seconds, including nonzero subsecond records', () => {
  assert.equal(widgetDuration(0), '0 sec');
  assert.equal(widgetDuration(250), '1 sec');
  assert.equal(widgetDuration(59999), '59 sec');
  assert.equal(widgetDuration(60000), '0:01');
  assert.equal(
    widgetDuration(4250, (ms) => `${Math.floor(ms / 1000)} 秒`),
    '4 秒',
  );
  const s = initialState();
  add(s, '2026-09-20T10:00:00Z', '2026-09-20T10:00:04Z');
  const r = stats(s);
  assert.equal(r.totalText, '4 sec');
  assert.equal(r.rows[0].duration, '4 sec');
  assert.equal(r.labels.unit, 'Total time');
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  linkScheduleTime,
  scheduleTimeRange,
  validScheduleDuration,
} from '../../lib/schedule-time-form.ts';
import { createWorkspace, fromFiles, toFiles } from '../../lib/core.ts';
import { addPlan } from '../../lib/plans.ts';

const initial = () => ({
  fields: {
    start: '2026-09-25T09:00',
    end: '2026-09-25T10:00',
    timeZone: 'Asia/Shanghai',
    durationMinutes: '60',
  },
  anchor: null,
});
const edit = (state, field, value) =>
  linkScheduleTime(state.fields, field, value, state.anchor);

void test('moving start retains duration, changing duration moves end, changing end recalculates duration', () => {
  let s = edit(initial(), 'start', '2026-09-25T14:00');
  assert.equal(s.fields.end, '2026-09-25T15:00');
  assert.equal(s.fields.durationMinutes, '60');
  s = edit(s, 'durationMinutes', '90');
  assert.equal(s.fields.end, '2026-09-25T15:30');
  s = edit(s, 'end', '2026-09-25T16:00');
  assert.equal(s.fields.durationMinutes, '120');
  s = edit(s, 'start', '2026-09-25T18:00');
  assert.equal(s.fields.end, '2026-09-25T20:00');
});

void test('duration crosses midnight and persists using the existing schedule format', () => {
  let s = edit(initial(), 'start', '2026-09-25T23:30');
  assert.equal(s.fields.end, '2026-09-26T00:30');
  s = edit(s, 'durationMinutes', '90');
  assert.equal(s.fields.end, '2026-09-26T01:00');
  const r = scheduleTimeRange(s.fields, s.anchor);
  const w = createWorkspace();
  const plan = addPlan(
    w,
    {
      title: 'Linked time QA',
      schedule: {
        kind: 'timed',
        start: new Date(r.start).toISOString(),
        end: new Date(r.end).toISOString(),
        timeZone: r.zone,
      },
    },
    'test',
  );
  const saved = fromFiles(toFiles(w)).plans.find((p) => p.id === plan.id);
  assert.equal(
    Date.parse(saved.schedule.end) - Date.parse(saved.schedule.start),
    90 * 60000,
  );
  assert.equal(saved.schedule.start, '2026-09-25T15:30:00.000Z');
  assert.equal(saved.schedule.end, '2026-09-25T17:00:00.000Z');
  assert.equal('durationMinutes' in saved.schedule, false);
});

void test('partial date and invalid duration drafts retain input and recover without overwriting a valid duration', () => {
  const blank = edit(initial(), 'start', '');
  assert.equal(blank.fields.start, '');
  assert.equal(blank.fields.durationMinutes, '60');
  assert.equal(
    edit(blank, 'start', '2026-09-26T12:00').fields.end,
    '2026-09-26T13:00',
  );
  for (const duration of ['', '0', '-30', 'Infinity', 'not a number']) {
    const s = edit(initial(), 'durationMinutes', duration);
    assert.equal(s.fields.durationMinutes, duration);
    assert.equal(s.fields.end, '2026-09-25T10:00');
    assert.equal(validScheduleDuration(duration), false);
    assert.equal(
      edit(s, 'durationMinutes', '30').fields.end,
      '2026-09-25T09:30',
    );
  }
  const reverse = edit(initial(), 'end', '2026-09-25T08:00');
  assert.equal(reverse.fields.durationMinutes, '');
  assert.equal(
    edit(reverse, 'end', '2026-09-25T11:00').fields.durationMinutes,
    '120',
  );
});

void test('spring DST adds real elapsed time and rejects a nonexistent starting hour', () => {
  const s = {
    fields: {
      start: '2026-03-08T01:30',
      end: '2026-03-08T03:30',
      timeZone: 'America/New_York',
      durationMinutes: '60',
    },
    anchor: null,
  };
  const linked = edit(s, 'durationMinutes', '60');
  assert.equal(linked.fields.end, '2026-03-08T03:30');
  const r = scheduleTimeRange(linked.fields, linked.anchor);
  assert.equal(r.end - r.start, 3600000);
  const gap = edit(s, 'start', '2026-03-08T02:30');
  assert.equal(gap.fields.start, '2026-03-08T02:30');
  assert.throws(() => scheduleTimeRange(gap.fields, gap.anchor));
});

void test('fall DST retains computed second occurrence even when start and end display the same wall clock', () => {
  const s = {
    fields: {
      start: '2026-11-01T01:30',
      end: '2026-11-01T02:30',
      timeZone: 'America/New_York',
      durationMinutes: '120',
    },
    anchor: {
      start: Date.parse('2026-11-01T05:30:00.000Z'),
      end: Date.parse('2026-11-01T07:30:00.000Z'),
      zone: 'America/New_York',
    },
  };
  const linked = edit(s, 'durationMinutes', '60');
  assert.equal(linked.fields.end, '2026-11-01T01:30');
  const r = scheduleTimeRange(linked.fields, linked.anchor);
  assert.equal(new Date(r.start).toISOString(), '2026-11-01T05:30:00.000Z');
  assert.equal(new Date(r.end).toISOString(), '2026-11-01T06:30:00.000Z');
  assert.equal(
    edit(linked, 'end', linked.fields.end).fields.durationMinutes,
    '60',
  );
});

void test('editing an existing repeated hour retains its saved occurrence and sub-minute precision', () => {
  const anchor = {
    start: Date.parse('2026-11-01T06:30:12.345Z'),
    end: Date.parse('2026-11-01T07:00:12.345Z'),
    zone: 'America/New_York',
  };
  const s = {
    fields: {
      start: '2026-11-01T01:30',
      end: '2026-11-01T02:00',
      timeZone: anchor.zone,
      durationMinutes: '30',
    },
    anchor,
  };
  assert.deepEqual(scheduleTimeRange(s.fields, anchor), anchor);
  const linked = edit(s, 'durationMinutes', '45');
  assert.equal(
    new Date(linked.anchor.end).toISOString(),
    '2026-11-01T07:15:12.345Z',
  );
  assert.equal(linked.fields.end, '2026-11-01T02:15');
});

void test('changing the schedule timezone preserves entered wall clocks and recalculates elapsed duration', () => {
  const s = {
    fields: {
      start: '2026-03-08T01:30',
      end: '2026-03-08T03:30',
      timeZone: 'UTC',
      durationMinutes: '120',
    },
    anchor: null,
  };
  const partial = edit(s, 'timeZone', 'America/');
  assert.equal(partial.fields.durationMinutes, '');
  const linked = edit(partial, 'timeZone', 'America/New_York');
  assert.equal(linked.fields.start, s.fields.start);
  assert.equal(linked.fields.end, s.fields.end);
  assert.equal(linked.fields.durationMinutes, '60');
});

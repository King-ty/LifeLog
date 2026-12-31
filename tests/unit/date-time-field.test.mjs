import test from 'node:test';
import assert from 'node:assert/strict';
import { replaceDateTimePart } from '../../lib/date-time-field.ts';
import {
  newTaskTimes,
  changeTaskTimeFields,
} from '../../lib/task-time-form.ts';
import { linkScheduleTime } from '../../lib/schedule-time-form.ts';

const options = { reference: '2026-09-21T09:37', optionalTime: true };

void test('separate controls preserve the other value and date-only tasks stay untimed', () => {
  assert.equal(
    replaceDateTimePart('', 'date', '2026-09-22', options),
    '2026-09-22',
  );
  assert.equal(
    replaceDateTimePart('2026-09-22', 'time', '17:43', options),
    '2026-09-22T17:43',
  );
  assert.equal(
    replaceDateTimePart('2026-09-22T17:43', 'date', '2026-09-25', options),
    '2026-09-25T17:43',
  );
  assert.equal(
    replaceDateTimePart('2026-09-22T17:43', 'time', '', options),
    '2026-09-22',
  );
  assert.equal(
    replaceDateTimePart('2026-09-22T17:43', 'date', '', options),
    '',
  );
  assert.equal(
    replaceDateTimePart('', 'time', '00:00', options),
    '2026-09-21T00:00',
  );
  assert.equal(
    replaceDateTimePart('', 'date', '2026-09-22', {
      ...options,
      optionalTime: false,
    }),
    '2026-09-22T09:37',
  );
  assert.equal(
    replaceDateTimePart('2026-09-22T17:43', 'date', '2026-09-25', {
      ...options,
      dateOnly: true,
    }),
    '2026-09-25',
  );
});

void test('split inputs retain deadline defaults without enabling reminders', () => {
  let form = newTaskTimes('2026-09-21');
  const value = replaceDateTimePart(form.plannedDate, 'time', '17:43', options);
  form = changeTaskTimeFields(form, 'planned', value);
  assert.equal(form.deadlineTime, '17:43');
  assert.equal(form.remind, 'none');
  form = changeTaskTimeFields(
    form,
    'deadline',
    replaceDateTimePart(value, 'date', '2026-09-24', options),
  );
  form = changeTaskTimeFields(
    form,
    'planned',
    replaceDateTimePart(value, 'time', '', options),
  );
  assert.equal(form.plannedTime, '');
  assert.equal(form.deadlineDate, '2026-09-24');
  assert.equal(form.deadlineTime, '17:43');
});

void test('event time selection keeps elapsed duration across midnight and DST', () => {
  const fields = {
    start: '2026-03-08T01:30',
    end: '2026-03-08T03:30',
    durationMinutes: '60',
    timeZone: 'America/New_York',
  };
  const value = replaceDateTimePart(fields.start, 'time', '23:30', options);
  const changed = linkScheduleTime(fields, 'start', value, null);
  assert.equal(changed.fields.start, '2026-03-08T23:30');
  assert.equal(changed.fields.end, '2026-03-09T00:30');
  assert.equal(changed.fields.durationMinutes, '60');
});

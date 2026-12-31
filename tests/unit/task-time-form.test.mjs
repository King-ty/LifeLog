import test from 'node:test';
import assert from 'node:assert/strict';
import {
  newTaskTimes,
  changeTaskTimeFields,
} from '../../lib/task-time-form.ts';
import { taskTimeInput, taskReminderTime } from '../../lib/task-time.ts';
import { addTask } from '../../lib/tasks.ts';
import { createWorkspace, fromFiles, toFiles } from '../../lib/core.ts';

const change = changeTaskTimeFields;

void test('a new to-do defaults its deadline to the planned date and follows time and date changes without reminders', () => {
  let form = newTaskTimes('2026-09-21');
  assert.equal(form.deadlineDate, '2026-09-21');
  assert.equal(form.deadlineTime, '');
  form = change(form, 'planned', '2026-09-21T09:30');
  assert.equal(form.deadlineDate, '2026-09-21');
  assert.equal(form.deadlineTime, '09:30');
  assert.equal(form.remind, 'none');
  form = change(form, 'planned', '2026-09-22T23:30');
  assert.equal(form.deadlineDate, '2026-09-22');
  assert.equal(form.deadlineTime, '23:30');
  assert.equal(form.remind, 'none');
});

void test('editing or clearing the deadline makes it independent, including an explicitly equal time', () => {
  for (const value of ['2026-09-22T17:00', '2026-09-21T09:30', '']) {
    let form = change(newTaskTimes(), 'planned', '2026-09-21T09:30');
    form = change(form, 'deadline', value);
    const expected = [form.deadlineDate, form.deadlineTime];
    form = change(form, 'planned', '2026-09-23T11:00');
    assert.deepEqual([form.deadlineDate, form.deadlineTime], expected);
    assert.equal(form.deadlineFollowsPlan, false);
    assert.equal(form.remind, 'none');
  }
});

void test('date-only and unplanned choices clear both times only while the deadline follows', () => {
  let form = change(newTaskTimes(), 'planned', '2026-09-21T09:30');
  form = change(form, 'planned', '2026-09-21');
  assert.deepEqual(
    [form.plannedDate, form.deadlineDate, form.plannedTime, form.deadlineTime],
    ['2026-09-21', '2026-09-21', '', ''],
  );
  form = change(form, 'planned', '');
  assert.equal(form.deadlineDate, '');
  form = change(form, 'deadline', '2026-09-22T17:00');
  form = change(form, 'planned', '');
  assert.equal(form.deadlineDate, '2026-09-22');
  assert.equal(form.deadlineTime, '17:00');
});

void test('explicit reminders survive rescheduling, and only lose reminders whose anchor was removed', () => {
  let form = change(newTaskTimes(), 'planned', '2026-09-21T09:30');
  for (const remind of ['planned:10', 'deadline:60', 'custom']) {
    const moved = change({ ...form, remind }, 'planned', '2026-09-22T11:00');
    assert.equal(moved.remind, remind);
    const dateOnly = change(moved, 'planned', '2026-09-22');
    assert.equal(dateOnly.remind, remind === 'custom' ? 'custom' : 'none');
  }
  form = change(form, 'deadline', '2026-09-23T17:00');
  form = change({ ...form, remind: 'deadline:60' }, 'planned', '');
  assert.equal(form.remind, 'deadline:60');
  form = change(form, 'deadline', '2026-09-23');
  assert.equal(form.remind, 'none');
});

void test('editing an existing to-do does not silently copy its deadline or alter its reminder', () => {
  for (const deadline of ['', '2026-09-21', '2026-09-23']) {
    const existing = {
      ...newTaskTimes('2026-09-21'),
      plannedTime: '09:30',
      deadlineDate: deadline,
      deadlineFollowsPlan: false,
      remind: 'planned:10',
    };
    const form = change(existing, 'planned', '2026-09-22T11:00');
    assert.equal(form.deadlineDate, deadline);
    assert.equal(form.deadlineTime, '');
    assert.equal(form.remind, 'planned:10');
  }
});

void test('equal planned and deadline instants persist without adding a reminder or changing the data format', () => {
  const form = change(newTaskTimes(), 'planned', '2026-09-21T09:30');
  const w = createWorkspace();
  const task = addTask(
    w,
    {
      title: 'No implicit notification',
      plannedDate: form.plannedDate,
      deadlineDate: form.deadlineDate,
      plannedAt: taskTimeInput(
        form.plannedDate,
        form.plannedTime,
        'Asia/Shanghai',
      ),
      deadlineAt: taskTimeInput(
        form.deadlineDate,
        form.deadlineTime,
        'Asia/Shanghai',
      ),
    },
    'test',
  );
  const saved = fromFiles(toFiles(w)).tasks.find((t) => t.id === task.id);
  assert.equal(saved.plannedAt.at, '2026-09-21T01:30:00.000Z');
  assert.deepEqual(saved.deadlineAt, saved.plannedAt);
  assert.equal(taskReminderTime(saved), null);
  assert.equal(Object.hasOwn(saved, 'deadlineFollowsPlan'), false);
});

// Exercise links, recurrence and dates against the same application readers.
import assert from 'node:assert/strict';
import { nativeWorkspace } from './fixtures/native-workspace.mjs';
import { taskList, taskStats } from '../lib/tasks.ts';
import { planList, planStats } from '../lib/plans.ts';
import { dateKey } from '../lib/core.ts';
const { call, rejected, portable, close } = await nativeWorkspace();
try {
  call('init');
  const project = call('project', 'add', 'Studio');
  const task = call(
    'task',
    'add',
    'Design',
    '--notes',
    'sample',
    '--tag',
    'UI',
    '--project',
    project.id,
    '--plan',
    '2092-01-31T10:00',
    '--deadline',
    '2092-02-01T14:00',
    '--estimate',
    '80',
    '--repeat',
    'monthly',
    '--remind',
    '5',
  );
  assert.equal(task.plannedAt.at, '2092-01-31T10:00:00.000Z');
  const prefix = task.id.slice(0, 12);
  const scheduled = call(
    'task',
    'arrange',
    prefix,
    '--from',
    '2092-01-31T11:00',
    '--to',
    '2092-01-31T12:00',
  );
  assert.equal(scheduled.id, 'task-slot-' + task.id);
  assert.equal(scheduled.projectId, project.id);
  assert.equal(scheduled.reminder.minutesBefore, 5);
  await rejected('task', 'arrange', prefix, '--date', '2092-02-01');
  await rejected('task', 'edit', prefix, '--plan', '2092-02-03');
  const edit = call('plan', 'edit', scheduled.id, '--notes', 'new');
  assert.equal(edit.taskId, task.id);
  const timer = call('plan', 'start', edit.id);
  assert.equal(timer.taskId, task.id);
  const done = call('task', 'done', prefix);
  const next = call('task', 'show', done.nextTaskId).task;
  assert.equal(next.id, task.recurrence.seriesId + '-n-1');
  assert.equal(next.plannedAt.at, '2092-03-31T11:00:00.000Z');
  assert.equal(next.deadlineDate, '2092-04-01');
  assert.equal(next.reminder.minutesBefore, 5);
  assert.equal(call('task', 'show', prefix).running[0].id, timer.id);
  call('stop', '--id', timer.id, '--keep');
  call('task', 'reopen', prefix);
  assert.equal(call('task', 'done', prefix).nextTaskId, next.id);
  call(
    'task',
    'edit',
    next.id,
    '--repeat',
    'none',
    '--plan',
    '2092-05-01',
    '--estimate',
    'none',
  );
  call('task', 'delete', next.id);
  assert.equal(call('task', 'list', '--view', 'deleted')[0].id, next.id);
  call('task', 'restore', next.id);
  const block = call(
    'plan',
    'add',
    'Weekly',
    '--from',
    '2024-01-02T10:00',
    '--to',
    '2024-01-02T11:00',
    '--repeat',
    'weekly',
    '--until',
    '2024-02-01',
    '--remind',
    '0',
  );
  const a = block.id + '-on-2024-01-02',
    b = block.id + '-on-2024-01-09',
    d = block.id + '-on-2024-01-16';
  const range = ['--from', '2024-01-01', '--to', '2024-01-31'];
  assert.equal(call('plan', 'list', ...range).length, 5);
  await rejected(
    'plan',
    'add',
    'Clash',
    '--from',
    '2024-01-09T10:30',
    '--to',
    '2024-01-09T11:01',
  );
  const recorded = call(
    'add',
    '--plan',
    b,
    '--from',
    '2024-01-09T10:00',
    '--to',
    '2024-01-09T10:27',
  );
  assert.equal(recorded.planId, b);
  call('plan', 'edit', a, '--scope', 'this', '--title', 'Exception');
  call('plan', 'skip', b);
  call('plan', 'reopen', b);
  call('plan', 'done', b);
  const changed = call(
    'plan',
    'edit',
    d,
    '--scope',
    'all',
    '--title',
    'Updated',
  );
  assert.equal(changed.title, 'Updated');
  assert.equal(call('plan', 'show', a).plan.title, 'Exception');
  assert.equal(call('plan', 'show', b).plan.outcome.status, 'completed');
  const moved = call(
    'plan',
    'edit',
    b,
    '--scope',
    'future',
    '--title',
    'Moved',
    '--repeat',
    'daily',
  );
  const parent = moved.occurrence.seriesId;
  assert.notEqual(parent, block.id);
  assert.equal(call('plan', 'show', b).plan.occurrence.seriesId, parent);
  assert.equal(call('plan', 'show', b).entries[0].id, recorded.id);
  call('plan', 'delete', parent + '-on-2024-01-17', '--scope', 'future');
  call('plan', 'delete', a, '--scope', 'all');
  call('plan', 'restore', a, '--scope', 'all');
  const banner = call(
    'plan',
    'add',
    'All day',
    '--date',
    '2024-01-18',
    '--through',
    '2024-01-20',
  );
  assert.equal(banner.schedule.endDate, '2024-01-21');
  const w = await portable();
  for (const view of [
    'today',
    'upcoming',
    'all',
    'inbox',
    'completed',
    'deleted',
  ]) {
    const expected = taskList(w, view, dateKey(Date.now(), 'UTC'), {
      zone: 'UTC',
    }).map((t) => {
      const { actualMs, runningMs, sessions, running } = taskStats(w, t.id);
      return {
        ...t,
        actualMs,
        runningMs,
        sessions,
        runningCount: running.length,
      };
    });
    assert.deepEqual(call('task', 'list', '--view', view), expected);
  }
  assert.deepEqual(call('task', 'report', prefix), {
    task: w.tasks.find((t) => t.id === task.id),
    ...taskStats(w, task.id),
  });
  assert.deepEqual(call('plan', 'report', b), {
    plan: w.plans.find((p) => p.id === b),
    ...planStats(w, b),
  });
  assert.deepEqual(
    call('plan', 'list', ...range),
    planList(w, { from: '2024-01-01', to: '2024-01-31' }, 'UTC'),
  );
  assert.equal(call('doctor').valid, true);
} finally {
  await close();
}
const dst = await nativeWorkspace(process.argv[2], 'America/New_York');
try {
  dst.call('init');
  dst.call(
    'plan',
    'add',
    'Local',
    '--from',
    '2024-03-09T02:30',
    '--to',
    '2024-03-09T03:30',
    '--repeat',
    'daily',
    '--until',
    '2024-03-11',
  );
  const items = dst.call(
    'plan',
    'list',
    '--from',
    '2024-03-09',
    '--to',
    '2024-03-11',
  );
  assert.deepEqual(
    items.map((p) => p.schedule.start),
    ['2024-03-09T07:30:00.000Z', '2024-03-11T06:30:00.000Z'],
  );
  const once = dst.call(
    'task',
    'add',
    'Reminder',
    '--plan',
    '2024-11-03T06:30Z',
    '--remind-at',
    '2024-11-02T17:00',
  );
  assert.equal(once.plannedAt.at, '2024-11-03T06:30:00.000Z');
  assert.equal(once.reminder.basis, 'custom');
  await dst.portable();
  console.log(
    'Native agenda, linked effort, recurrence, stable slots and DST passed',
  );
} finally {
  await dst.close();
}

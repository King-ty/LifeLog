// Compare real CLI aggregate values, portable links, CSV bytes and reminder
// keys against the application on one isolated workspace.
import assert from 'node:assert/strict';
import { nativeWorkspace } from './fixtures/native-workspace.mjs';
import { dateKey, shiftDate } from '../lib/core.ts';
import { projectReport, projectReportCsv } from '../lib/projects.ts';
import { planReview, reviewCsv } from '../lib/plan-review.ts';
import {
  habitIndex,
  habitPeriod,
  habitStatistics,
  habitsCsv,
} from '../lib/habit-progress.ts';
import { reminderItems } from '../lib/reminders.ts';
const { call, state, portable, close } = await nativeWorkspace();
try {
  call('init');
  const from = '2024-02-26',
    to = '2024-03-03';
  const range = ['--from', from, '--to', to];
  const day = '2024-02-29';
  const csv = ['--format', 'csv'];
  const pr = call(
    'project',
    'add',
    '=Test, "Design"',
    '--budget',
    '800',
    '--weekly-budget',
    '50',
  );
  call('project', 'budget', pr.id, '--week', from, '--minutes', '30');
  const task = call(
    'task',
    'add',
    'Check',
    '--project',
    pr.id,
    '--deadline',
    '2024-02-27',
    '--estimate',
    '90',
  );
  const cat = call('category', 'add', 'Study');
  const goal = call(
    'habit',
    'add',
    '@Read',
    '--kind',
    'duration',
    '--date',
    from,
    '--target',
    '10',
    '--match',
    'category',
    '--match-id',
    cat.id,
    '--bound',
    'range',
    '--upper',
    '40',
  );
  const weekly = call(
    'habit',
    'add',
    'Cups',
    '--kind',
    'quantity',
    '--unit',
    'cup',
    '--step',
    '0.5',
    '--target',
    '1',
    '--frequency',
    'weekly-days',
    '--days',
    '2',
    '--date',
    from,
  );
  call(
    'habit',
    'check',
    weekly.id,
    '--date',
    day,
    '--amount',
    '2.5',
    '--note',
    '=1, "2"',
  );
  call('habit', 'check', weekly.id, '--date', from, '--amount', '1');
  call('habit', 'skip', weekly.id, '--date', '2024-03-01');
  call('habit', 'pause', weekly.id, '--date', '2024-03-02');
  call('habit', 'resume', weekly.id, '--date', '2024-03-03');
  const span = call(
    'plan',
    'add',
    '+Plan',
    '--task',
    task.id,
    '--category',
    'Study',
    '--from',
    day + 'T23:40',
    '--to',
    day + 'T23:55',
  );
  call(
    'plan',
    'add',
    'Several days',
    '--date',
    '2024-02-28',
    '--through',
    '2024-03-02',
    '--project',
    pr.id,
  );
  const skip = call(
    'plan',
    'add',
    'Later',
    '--date',
    '2024-03-02',
    '--project',
    pr.id,
  );
  call('plan', 'skip', skip.id);
  call(
    'add',
    '--plan',
    span.id,
    '--from',
    day + 'T23:40Z',
    '--to',
    '2024-03-01T00:05Z',
  );
  call(
    'add',
    '--project',
    pr.id,
    '--from',
    '2024-02-25T23:30Z',
    '--to',
    '2024-02-26T00:15Z',
  );
  const w = await portable();
  const before = await state();
  const today = dateKey(Date.now(), 'UTC');
  const report = projectReport(w, from, to, 'UTC');
  assert.deepEqual(call('project', 'report', ...range), report);
  assert.equal(
    call('project', 'report', ...range, ...csv),
    projectReportCsv(report),
  );
  assert.equal(call('project', 'report', pr.id, ...range).rows.length, 1);
  assert.equal(
    report.rows.find((r) => r.project?.id === pr.id).weeklyBudgetMinutes,
    30,
  );
  const review = planReview(w, from, to, 'UTC');
  assert.deepEqual(call('plan', 'review', ...range), review);
  assert.equal(call('plan', 'review', ...range, ...csv), reviewCsv(review));
  const index = habitIndex(w, from, to);
  const total = (h) => ({
    habit: h,
    ...habitStatistics(h, from, to, index, today),
    current: habitPeriod(h, to, index),
    conflict: false,
  });
  assert.deepEqual(call('habit', 'report', ...range), w.habits.map(total));
  assert.deepEqual(call('habit', 'report', goal.id, ...range), [total(goal)]);
  assert.equal(
    call('habit', 'report', ...range, ...csv),
    habitsCsv(w, from, to),
  );
  assert.equal(await state(), before);
  const tomorrow = shiftDate(today, 1);
  const due = call(
    'task',
    'add',
    'Reminder',
    '--plan',
    tomorrow + 'T12:00',
    '--remind',
    '5',
  );
  call(
    'plan',
    'add',
    'Same reminder',
    '--task',
    due.id,
    '--from',
    tomorrow + 'T12:00',
    '--to',
    tomorrow + 'T13:00',
    '--remind',
    '5',
  );
  call('plan', 'add', 'Morning', '--date', tomorrow, '--remind', '10');
  call(
    'habit',
    'add',
    'Stretch',
    '--date',
    today,
    '--remind',
    '08:30',
    '--fixed-zone',
  );
  const target = call(
    'habit',
    'add',
    'Focus',
    '--date',
    today,
    '--kind',
    'duration',
    '--target',
    '3',
    '--bound',
    'range',
    '--upper',
    '7',
    '--goal-alert',
    'on',
  );
  call('habit', 'check', target.id, '--date', today, '--amount', '12');
  const updated = await portable();
  const reference = reminderItems(updated, Date.now(), 'UTC');
  const items = call('plan', 'reminders');
  assert.deepEqual(items, reference);
  assert.ok(items.some((r) => r.basis === 'goal'));
  assert.ok(items.some((r) => r.basis === 'limit'));
  assert.ok(items.some((r) => r.sharedSchedule === true));
  assert.equal(call('doctor').valid, true);
  console.log(
    'Native project, plan and habit reports, CSV and reminders agree with the application',
  );
} finally {
  await close();
}

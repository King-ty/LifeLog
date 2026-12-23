import { test } from 'node:test';
import assert from 'node:assert/strict';
import { provideEnglishCatalog } from '../../lib/i18n/index.ts';
import { en as englishCatalog } from '../../locales/en.ts';
import {
  reminderDescription,
  upcomingReminders,
} from '../../lib/reminder-presentation.ts';

provideEnglishCatalog(englishCatalog);
import { reminderItems } from '../../lib/reminders.ts';
import { initialState } from '../../lib/browser-store.ts';
import { addTask } from '../../lib/tasks.ts';
const now = Date.parse('2026-09-23T06:00:00Z');
const item = {
  key: 'one',
  planId: '',
  taskId: 'task',
  title: 'Personal title',
  due: now,
  startsAt: now,
};
void test('reminder labels describe the selected task time and preserve source title', () => {
  const s = initialState();
  addTask(
    s.workspace,
    {
      title: item.title,
      deadlineDate: '2026-09-23',
      deadlineAt: {
        at: new Date(now).toISOString(),
        timeZone: 'Asia/Shanghai',
      },
      reminder: { basis: 'deadline', minutesBefore: 10 },
    },
    s.deviceId,
  );
  const [r] = reminderItems(s.workspace, now, 'Asia/Shanghai');
  assert.equal(r.basis, 'deadline');
  assert.equal(r.title, item.title);
  assert.match(reminderDescription(r, 'Asia/Shanghai'), /^截止 · .*14:00/);
  assert.match(
    reminderDescription(r, 'Europe/London', 'en'),
    /^Deadline · .*07:00/,
  );
  assert.match(
    reminderDescription({ ...r, basis: 'planned' }, 'Asia/Shanghai'),
    /^计划/,
  );
  assert.match(
    reminderDescription({ ...r, basis: 'custom' }, 'Asia/Shanghai'),
    /^提醒/,
  );
  assert.doesNotMatch(
    reminderDescription(r, 'Asia/Shanghai'),
    /LifeLog|Asia\/Shanghai/,
  );
});
void test('all-day reminders retain the calendar date when the display zone changes', () => {
  const r = { ...item, basis: 'schedule', allDayDate: '2026-09-23' };
  const body = reminderDescription(r, 'America/Los_Angeles', 'en');
  assert.match(body, /Sep 23/);
  assert.match(body, /All day/i);
  assert.doesNotMatch(body, /09:00/);
});
void test('upcoming reminders include snoozed past items once, ordered by actual next notification', () => {
  const rows = [
    { ...item, key: 'future', due: now + 900000 },
    { ...item, key: 'snooze', due: now - 60000 },
    { ...item, key: 'dismissed', due: now + 60000 },
    { ...item, key: 'pending', due: now },
  ];
  const ledger = {
    enabled: true,
    receipts: {
      snooze: { snoozedUntil: now + 600000 },
      dismissed: { dismissed: true },
    },
  };
  assert.deepEqual(
    upcomingReminders(rows, ledger, now).map((r) => r.key),
    ['snooze', 'future'],
  );
  assert.deepEqual(
    rows.map((r) => r.key),
    ['future', 'snooze', 'dismissed', 'pending'],
  );
});

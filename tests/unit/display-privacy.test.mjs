import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createI18n, provideEnglishCatalog } from '../../lib/i18n/index.ts';
import { en } from '../../locales/en.ts';
import { initialState } from '../../lib/local-state.ts';
import {
  encodeDesktopState,
  decodeDesktopState,
} from '../../lib/desktop-state.ts';
import { dateKey, addEntry, clone, uid } from '../../lib/core.ts';
import { addPlan } from '../../lib/plans.ts';
import { addNote } from '../../lib/notes.ts';
import { addHabit, ALL_WEEKDAYS } from '../../lib/habits.ts';
import { backup } from '../../lib/browser-store.ts';
import { widgetSnapshot } from '../../lib/widget-snapshot.ts';
import { backgroundWidgetView } from '../../lib/widget-background.ts';
import { notificationText } from '../../lib/reminder-presentation.ts';
import {
  scheduleReminders,
  scheduledCandidates,
} from '../../lib/reminder-scheduler.ts';
import { deliverReminders } from '../../lib/reminder-delivery.ts';
provideEnglishCatalog(en);

const zone = 'UTC',
  now = Date.parse('2026-09-21T10:00:00Z');
function setup() {
  const s = initialState(),
    w = s.workspace,
    d = s.deviceId;
  const date = dateKey(now, zone);
  addEntry(
    w,
    {
      startedAt: date + 'T09:00:00Z',
      endedAt: null,
      timeZone: zone,
      description: 'Synthetic A',
      categoryId: w.categories[0].id,
    },
    d,
  );
  addPlan(
    w,
    {
      title: 'Synthetic B',
      schedule: { kind: 'all-day', startDate: date, endDate: '2026-09-22' },
    },
    d,
  );
  addNote(w, date, 'Synthetic C', d);
  addHabit(
    w,
    {
      name: 'Synthetic D',
      kind: 'quantity',
      startDate: date,
      step: 1,
      unit: 'Synthetic E',
      goal: {
        period: 'day',
        target: 5,
        weekdays: ALL_WEEKDAYS,
        daysPerWeek: null,
      },
    },
    d,
  );
  return s;
}
void test('widget disclosure is applied before both foreground publication and background regeneration', () => {
  const s = setup(),
    full = widgetSnapshot(s, zone, now, true, createI18n('en'), true);
  assert.equal(full.title, 'Synthetic A');
  assert.equal(full.agenda.rows[0].title, 'Synthetic B');
  assert.equal(full.latestNote.text, 'Synthetic C');
  assert.equal(full.habits.rows[0].name, 'Synthetic D');
  const before = clone(s.workspace);
  for (const privacy of ['compact', 'private']) {
    s.widgetSettings = { privacy };
    const snap = {
      ...encodeDesktopState(s, null),
      path: '/synthetic',
      version: 'v1',
    };
    const reloaded = decodeDesktopState(snap, initialState);
    assert.equal(reloaded.widgetSettings.privacy, privacy);
    assert.ok(!JSON.stringify(snap.files).includes('widgetSettings'));
    assert.ok(!JSON.stringify(backup(s)).includes('widgetSettings'));
    for (const view of [
      widgetSnapshot(reloaded, zone, now, true, createI18n('en'), true),
      backgroundWidgetView(snap, 'en', zone),
    ]) {
      assert.doesNotMatch(JSON.stringify(view), /Synthetic [A-E]/);
      assert.equal(view.entryId, full.entryId);
      assert.equal(view.startedAt, full.startedAt);
      if (privacy === 'private') {
        assert.equal(view.statistics, undefined);
        assert.equal(view.agenda, undefined);
        assert.equal(view.latestNote, undefined);
        assert.doesNotMatch(JSON.stringify(view), /工作/);
      } else {
        assert.equal(view.latestNote.text, '');
        assert.ok(view.statistics);
      }
    }
  }
  assert.deepEqual(s.workspace, before);
});
void test('notification payloads respect three levels across discovery, OS accept, wake and grouped delivery', async () => {
  const item = {
    key: uid(),
    planId: '',
    taskId: uid(),
    title: 'Synthetic alert',
    due: now + 60000,
    startsAt: now + 60000,
    basis: 'custom',
  };
  const ledger = { enabled: true, receipts: {} };
  const candidates = () => scheduledCandidates([item], ledger, now, zone, 'en');
  assert.equal(candidates()[0].title, item.title);
  const compact = notificationText([item], zone, 'en', 'compact');
  assert.equal(compact.title, 'LifeLog');
  assert.match(compact.body, /10:01/);
  const hidden = notificationText([item], zone, 'en', 'private');
  assert.deepEqual(
    notificationText([item, item], zone, 'en', 'private'),
    hidden,
  );
  assert.doesNotMatch(JSON.stringify(hidden), /10:01|Synthetic alert/);
  const calls = [];
  let at = now;
  const options = {
    transact: async (fn) => fn(ledger),
    active: () => true,
    currentItems: () => [item],
    zone,
    now: () => at,
    locale: 'en',
    reconcile: async (items, retain) => {
      calls.push({ items, retain });
      return {
        supported: true,
        authorized: true,
        accepted: items.map((r) => r.key),
      };
    },
  };
  await scheduleReminders(options);
  ledger.privacy = 'compact';
  await scheduleReminders(options);
  assert.deepEqual(calls[1].items[0], {
    key: item.key,
    taskId: item.taskId,
    due: item.due,
    ...compact,
  });
  ledger.privacy = 'private';
  await scheduleReminders(options);
  assert.deepEqual(calls[2].items[0], {
    key: item.key,
    due: item.due,
    ...hidden,
  });
  at = item.due + 1;
  ledger.privacy = 'full';
  await scheduleReminders(options);
  assert.deepEqual(calls[3].retain, []);
  assert.equal(ledger.receipts[item.key].scheduledFor, item.due);
  ledger.privacy = 'private';
  ledger.receipts = {};
  let sent;
  await deliverReminders({
    ...options,
    send: async (items, privacy) => {
      sent = notificationText(items, zone, 'en', privacy);
    },
  });
  assert.deepEqual(sent, hidden);
});

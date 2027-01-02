import test from 'node:test';
import assert from 'node:assert/strict';
import {
  uid,
  clone,
  canonical,
  validateWorkspace,
  mergeWorkspaces,
} from '../../lib/core.ts';
import { initialState } from '../../lib/local-state.ts';
import {
  addHabit,
  ALL_WEEKDAYS,
  addHabitLog,
  habitDay,
  habitIndex,
} from '../../lib/habits.ts';
import {
  applyHabitWidgetRequest,
  widgetHabits,
} from '../../lib/widget-habits.ts';
import {
  encodeDesktopState,
  decodeDesktopState,
} from '../../lib/desktop-state.ts';
import { createI18n } from '../../lib/i18n/index.ts';
const at = '2026-09-30T01:00:00.000Z',
  now = Date.parse(at),
  zone = 'Asia/Shanghai';
function setup(kind = 'quantity', extra = {}) {
  const s = initialState();
  const h = addHabit(
    s.workspace,
    {
      name: 'Widget habit',
      kind,
      startDate: '2026-09-01',
      step: kind === 'quantity' ? 250 : 1,
      unit: kind === 'quantity' ? 'ml' : 'times',
      goal: {
        period: 'day',
        target: kind === 'check' ? 1 : kind === 'duration' ? 30 : 2000,
        weekdays: ALL_WEEKDAYS,
        daysPerWeek: null,
      },
      ...extra,
    },
    s.deviceId,
  );
  const request = (kind, extra = {}) => ({
    id: uid(),
    at,
    timeZone: zone,
    workspaceId: s.workspace.manifest.workspaceId,
    habitId: h.id,
    habitUpdatedAt: h.updatedAt,
    kind,
    ...extra,
  });
  return { s, h, request };
}
const rows = (s) => widgetHabits(s, zone, now, createI18n('zh-CN').tr).rows;
void test('quantity check-in and receipt survive restart; replay after undo cannot add it back', () => {
  const { s, request } = setup(),
    r = request('habit-increment');
  applyHabitWidgetRequest(s, r, now);
  assert.equal(rows(s)[0].value, 250);
  assert.equal(rows(s)[0].undoId, r.id);
  const encoded = encodeDesktopState(s, null);
  assert.ok(!JSON.stringify(encoded.files).includes('habitWidgetReceipts'));
  const reopened = decodeDesktopState(
    { ...encoded, version: 'v', path: 'qa' },
    initialState,
  );
  applyHabitWidgetRequest(reopened, r, now);
  assert.equal(rows(reopened)[0].value, 250);
  applyHabitWidgetRequest(
    reopened,
    request('habit-undo', { undoId: r.id }),
    now,
  );
  assert.equal(rows(reopened)[0].value, 0);
  applyHabitWidgetRequest(reopened, r, now);
  assert.equal(rows(reopened)[0].value, 0);
  assert.equal(reopened.workspace.habitLogs.length, 1);
  validateWorkspace(reopened.workspace);
});
void test('separate quantity clicks and offline device additions merge without losing increments', () => {
  const { s, h, request } = setup(),
    base = clone(s.workspace),
    other = clone(base);
  const first = request('habit-increment'),
    second = request('habit-increment');
  applyHabitWidgetRequest(s, first, now);
  applyHabitWidgetRequest(s, second, now);
  addHabitLog(
    other,
    h.id,
    { date: '2026-09-30', timeZone: zone, amount: 250 },
    'other-device',
  );
  const merged = mergeWorkspaces(base, s.workspace, other);
  assert.equal(merged.conflicts.length, 0);
  assert.equal(
    habitDay(
      h,
      '2026-09-30',
      habitIndex(merged.workspace, '2026-09-30', '2026-09-30'),
    ).amount,
    750,
  );
  applyHabitWidgetRequest(s, request('habit-undo', { undoId: second.id }), now);
  assert.equal(rows(s)[0].value, 250);
});
void test('completion has one daily check-in even with distinct requests; undo restores availability', () => {
  const { s, request } = setup('check'),
    r = request('habit-check');
  applyHabitWidgetRequest(s, r, now);
  applyHabitWidgetRequest(s, request('habit-check'), now);
  assert.equal(s.workspace.habitLogs.filter((l) => !l.deletedAt).length, 1);
  assert.equal(rows(s)[0].blocked, true);
  applyHabitWidgetRequest(s, request('habit-undo', { undoId: r.id }), now);
  assert.equal(rows(s)[0].blocked, false);
  applyHabitWidgetRequest(s, request('habit-check'), now);
  assert.equal(rows(s)[0].complete, true);
});
void test('timer buttons create real habit records and preserve edits; old stop cannot stop a newer timer', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: now + 7200000 });
  const { s, h, request } = setup('duration'),
    r = request('habit-start');
  applyHabitWidgetRequest(s, r, now);
  applyHabitWidgetRequest(s, request('habit-start'), now);
  assert.equal(s.workspace.entries.length, 1);
  assert.equal(s.workspace.entries[0].habitId, h.id);
  s.workspace.entries[0].description = 'Edited in main app';
  const stop = request('habit-stop', {
    entryId: r.id,
    at: '2026-09-30T01:30:00.000Z',
  });
  applyHabitWidgetRequest(s, stop, now + 1800000);
  assert.equal(s.workspace.entries[0].description, 'Edited in main app');
  assert.equal(rows(s)[0].value, 30);
  const next = request('habit-start', { at: '2026-09-30T01:31:00.000Z' });
  applyHabitWidgetRequest(s, next, now + 1860000);
  applyHabitWidgetRequest(s, stop, now + 1860000);
  assert.equal(s.workspace.entries[1].endedAt, null);
});
void test('reject changed workspace, habit, invalid or expired requests without a partial edit', () => {
  for (const edit of [
    (r) => ({ ...r, workspaceId: uid() }),
    (r) => ({ ...r, habitUpdatedAt: 'old' }),
    (r) => ({ ...r, id: 'x' }),
    (r) => ({ ...r, timeZone: 'invalid' }),
    (r) => ({ ...r, at: '2026-09-28T00:00:00Z' }),
    (r) => ({ ...r, kind: 'habit-start' }),
  ]) {
    const { s, request } = setup(),
      before = canonical(s);
    assert.throws(() =>
      applyHabitWidgetRequest(s, edit(request('habit-increment')), now),
    );
    assert.equal(canonical(s), before);
  }
});
void test('conflicts and edits after check-in prevent unsafe undo', () => {
  const { s, h, request } = setup(),
    r = request('habit-increment');
  applyHabitWidgetRequest(s, r, now);
  s.workspace.habitLogs[0].note = 'Changed elsewhere';
  const before = canonical(s);
  assert.throws(() =>
    applyHabitWidgetRequest(s, request('habit-undo', { undoId: r.id }), now),
  );
  assert.equal(canonical(s), before);
  assert.equal(rows(s)[0].undoId, null);
  s.conflicts = [
    {
      collection: 'habitLogs',
      entityId: r.id,
      local: clone(s.workspace.habitLogs[0]),
      remote: null,
      base: null,
    },
  ];
  assert.throws(
    () => applyHabitWidgetRequest(s, request('habit-increment'), now),
    /冲突/,
  );
  assert.equal(rows(s)[0].blocked, true);
  s.conflicts = [{ collection: 'habits', entityId: h.id }];
  assert.throws(
    () => applyHabitWidgetRequest(s, request('habit-increment'), now),
    /冲突/,
  );
});
void test('calendar timezone, week goals, paused and archived habits stay consistent with the app', () => {
  const { s, request } = setup('check', {
    goal: { period: 'week', target: 1, daysPerWeek: 3, weekdays: ALL_WEEKDAYS },
  });
  const time = '2026-09-29T16:30:00Z';
  applyHabitWidgetRequest(
    s,
    request('habit-check', { at: time }),
    Date.parse(time),
  );
  assert.equal(s.workspace.habitLogs[0].date, '2026-09-30');
  assert.equal(rows(s)[0].period, 'week');
  assert.equal(rows(s)[0].progress, '1 / 3 天');
  s.workspace.habits[0].pauses = [{ from: '2026-09-30', to: null }];
  assert.equal(rows(s)[0].status, '已暂停');
  assert.throws(() => applyHabitWidgetRequest(s, request('habit-check'), now));
  s.workspace.habits[0].archivedAt = at;
  assert.equal(rows(s).length, 0);
  assert.throws(() => applyHabitWidgetRequest(s, request('habit-check'), now));
});
void test('native handler drains rejected edits and acknowledges successful saves even when display refresh fails', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now });
  const { handleHabitWidgetAction } =
    await import('../../lib/platform/habit-widget-actions.ts');
  const { s, request } = setup();
  const acks = [];
  const options = {
    blocked: true,
    flush: async () => {},
    save: async (apply) => {
      await apply(s);
      return s;
    },
    zone,
    i18n: createI18n('zh-CN'),
    port: {
      acknowledge: async (...args) => acks.push(args),
      publish: async () => {
        throw new Error('test display failure');
      },
    },
  };
  assert.equal(
    await handleHabitWidgetAction(request('habit-increment'), options),
    true,
  );
  assert.equal(s.workspace.habitLogs.length, 0);
  assert.match(acks[0][1], /保存或关闭/);
  options.blocked = false;
  assert.equal(
    await handleHabitWidgetAction(request('habit-increment'), options),
    true,
  );
  assert.equal(rows(s)[0].value, 250);
  assert.equal(acks.length, 1);
});

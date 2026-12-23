import test from 'node:test';
import assert from 'node:assert/strict';
import { uid, clone, canonical, addEntry } from '../../lib/core.ts';
import { initialState } from '../../lib/local-state.ts';
import { applyWidgetRequest } from '../../lib/widget-actions.ts';
import { createQuickEntry } from '../../lib/platform/quick-entry.ts';

const at = '2026-09-20T01:00:00.000Z';
const request = (s, kind = 'start', entryId) => ({
  id: uid(),
  workspaceId: s.workspace.manifest.workspaceId,
  kind,
  entryId,
  at,
  timeZone: 'Asia/Shanghai',
});
void test('widget replay is idempotent after commit-before-ack, finish, and deletion', () => {
  const s = initialState(),
    r = request(s);
  applyWidgetRequest(s, r);
  applyWidgetRequest(s, r);
  assert.equal(s.workspace.entries.length, 1);
  const stop = { ...request(s, 'stop', r.id), at: '2026-09-20T01:10:00.000Z' };
  applyWidgetRequest(s, stop);
  s.workspace.entries[0].deletedAt = '2026-09-20T01:20:00.000Z';
  const reopened = clone(s),
    before = canonical(reopened);
  applyWidgetRequest(reopened, r);
  applyWidgetRequest(reopened, { ...stop, at: '2026-09-20T01:30:00.000Z' });
  assert.equal(canonical(reopened), before);
});
void test('stale idle card does not create a parallel local timer; other devices are untouched', () => {
  const s = initialState();
  const other = addEntry(
    s.workspace,
    { startedAt: at, endedAt: null, timeZone: 'UTC' },
    uid(),
  );
  const first = request(s),
    stale = request(s);
  applyWidgetRequest(s, first);
  applyWidgetRequest(s, stale);
  assert.equal(s.workspace.entries.length, 2);
  assert.equal(other.endedAt, null);
  assert.throws(
    () => applyWidgetRequest(s, request(s, 'stop', other.id)),
    /计时已变化/,
  );
});
void test('stale stop targets its original entry, preserving a newer timer and latest description', () => {
  const s = initialState(),
    first = request(s);
  applyWidgetRequest(s, first);
  s.workspace.entries[0].description = 'updated in the app';
  const stop = {
    ...request(s, 'stop', first.id),
    at: '2026-09-20T01:10:00.000Z',
  };
  applyWidgetRequest(s, stop);
  const next = { ...request(s), at: '2026-09-20T01:11:00.000Z' };
  applyWidgetRequest(s, next);
  applyWidgetRequest(s, stop);
  assert.equal(s.workspace.entries[0].description, 'updated in the app');
  assert.equal(s.workspace.entries[0].endedAt, stop.at);
  assert.equal(s.workspace.entries[1].endedAt, null);
});
void test('restored workspace, conflict, and invalid stop time cannot be overwritten by widget requests', () => {
  const s = initialState(),
    first = request(s);
  assert.throws(
    () => applyWidgetRequest(s, { ...first, workspaceId: uid() }),
    /工作区已变化/,
  );
  applyWidgetRequest(s, first);
  const stop = request(s, 'stop', first.id);
  s.conflicts = [{ collection: 'entries', entityId: first.id }];
  const before = canonical(s);
  assert.throws(() => applyWidgetRequest(s, stop), /冲突/);
  assert.equal(canonical(s), before);
  s.conflicts = [];
  const clean = canonical(s);
  assert.throws(() =>
    applyWidgetRequest(s, { ...stop, at: '2026-09-19T01:00:00.000Z' }),
  );
  assert.equal(canonical(s), clean);
});
void test('widget projections publish in order, and a failed publication does not block the next', async () => {
  const events = [],
    port = createQuickEntry(async (operation, payload) => {
      assert.equal(operation, 'widgetPublish');
      events.push(payload.view.workspaceId);
      if (payload.view.workspaceId === 'first') throw new Error('test failure');
    });
  const first = port.publish({ workspaceId: 'first' }),
    second = port.publish({ workspaceId: 'second' });
  await assert.rejects(first);
  await second;
  assert.deepEqual(events, ['first', 'second']);
});

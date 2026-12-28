import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  addEntry,
  createWorkspace,
  updateEntry,
  validateWorkspace,
  uid,
} from '../../lib/core.ts';
import { planTimerStop, runningTimers } from '../../lib/entry-time.ts';
import { applyWidgetRequest } from '../../lib/widget-actions.ts';
import { initialState } from '../../lib/local-state.ts';

const device = 'device-test-1';
const startTimer = (w, startedAt) =>
  addEntry(
    w,
    { startedAt, endedAt: null, timeZone: 'UTC', source: 'timer' },
    device,
  );

void test('new timers and manual entries preserve the exact instant', () => {
  const w = createWorkspace();
  const timer = startTimer(w, '2026-09-01T09:00:37.482Z');
  assert.equal(timer.startedAt, '2026-09-01T09:00:37.482Z');
  const manual = addEntry(
    w,
    {
      startedAt: '2026-09-01T08:00:12.000Z',
      endedAt: '2026-09-01T08:00:45.000Z',
      timeZone: 'UTC',
      source: 'manual',
    },
    device,
  );
  assert.equal(manual.startedAt, '2026-09-01T08:00:12.000Z');
  assert.equal(manual.endedAt, '2026-09-01T08:00:45.000Z');
  assert.doesNotThrow(() => validateWorkspace(w));
});

void test('legacy sub-minute entries still load, validate and sync', () => {
  const w = createWorkspace();
  const legacy = addEntry(
    w,
    {
      startedAt: '2026-09-01T08:00:00.000Z',
      endedAt: '2026-09-01T08:00:15.000Z',
      timeZone: 'UTC',
      source: 'timer',
    },
    device,
  );
  assert.equal(legacy.startedAt, '2026-09-01T08:00:00.000Z');
  assert.doesNotThrow(() => validateWorkspace(w));
});

void test('finished timers preserve the click and the gap between consecutive actions', () => {
  const w = createWorkspace();
  const first = startTimer(w, '2026-09-01T09:00:40.000Z');
  const stop = planTimerStop(first, Date.parse('2026-09-01T09:02:50.000Z'));
  assert.deepEqual(stop, { kind: 'stop', endedAt: '2026-09-01T09:02:50.000Z' });
  const ended = updateEntry(w, first.id, {
    endedAt: stop.endedAt,
    endTimeZone: 'UTC',
  });
  const second = startTimer(w, '2026-09-01T09:02:55.000Z');
  assert.equal(Date.parse(second.startedAt) - Date.parse(ended.endedAt), 5000);
});

void test('a five-second timer across minutes asks before saving the real stop instant', () => {
  const entry = { startedAt: '2026-09-01T10:15:58.000Z' };
  const at = Date.parse(entry.startedAt);
  assert.deepEqual(planTimerStop(entry, at + 5000), {
    kind: 'short',
    elapsedMs: 5000,
    endedAt: '2026-09-01T10:16:03.000Z',
  });
  assert.deepEqual(planTimerStop(entry, at), {
    kind: 'short',
    elapsedMs: 0,
    endedAt: null,
  });
  assert.equal(planTimerStop(entry, at + 59999).kind, 'short');
  assert.equal(planTimerStop(entry, at + 60000).kind, 'stop');
  assert.equal(
    planTimerStop(entry, at + 65022).endedAt,
    '2026-09-01T10:17:03.022Z',
  );
});
void test('stop earlier than start stays invalid instead of rounding into a valid entry', () => {
  const legacy = { startedAt: '2026-09-20T01:00:00.000Z' };
  assert.deepEqual(planTimerStop(legacy, Date.parse('2026-09-19T01:00:00Z')), {
    kind: 'invalid',
  });
  const s = initialState();
  const req = {
    id: uid(),
    workspaceId: s.workspace.manifest.workspaceId,
    kind: 'start',
    at: '2026-09-20T01:00:40.000Z',
    timeZone: 'UTC',
  };
  applyWidgetRequest(s, req);
  assert.equal(s.workspace.entries[0].startedAt, req.at);
  assert.throws(() =>
    applyWidgetRequest(s, {
      ...req,
      id: uid(),
      kind: 'stop',
      entryId: req.id,
      at: '2026-09-19T01:00:00.000Z',
    }),
  );
});

void test('runningTimers separates this device from synced timers, newest remote first', () => {
  const w = createWorkspace(),
    otherA = uid(),
    otherB = uid();
  const mine = startTimer(w, '2026-09-01T09:00:00Z');
  const older = addEntry(
    w,
    { startedAt: '2026-09-01T08:00:00Z', endedAt: null, timeZone: 'UTC' },
    otherA,
  );
  const newer = addEntry(
    w,
    { startedAt: '2026-09-01T08:30:00Z', endedAt: null, timeZone: 'UTC' },
    otherB,
  );
  const finished = addEntry(
    w,
    {
      startedAt: '2026-09-01T07:00:00Z',
      endedAt: '2026-09-01T07:30:00Z',
      timeZone: 'UTC',
    },
    otherA,
  );
  const removed = addEntry(
    w,
    { startedAt: '2026-09-01T07:40:00Z', endedAt: null, timeZone: 'UTC' },
    uid(),
  );
  removed.deletedAt = '2026-09-01T07:50:00Z';
  const split = runningTimers(w.entries, device);
  assert.equal(split.local[0]?.id, mine.id);
  assert.deepEqual(
    split.remote.map((e) => e.id),
    [newer.id, older.id],
  );
  assert.ok(!split.remote.some((e) => e.id === finished.id));
  assert.equal(runningTimers(w.entries).all.length, 3);
});

void test('CLI requires an explicit decision on short intervals and targets only the selected timer', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'timeflow-timer-cli-'));
  const run = (args) =>
    spawnSync(
      process.execPath,
      [
        '--experimental-strip-types',
        resolve('cli/timeflow.mjs'),
        '--path',
        dir,
        '--timezone',
        'UTC',
        ...args,
        '--json',
      ],
      { encoding: 'utf8' },
    );
  try {
    assert.equal(run(['init']).status, 0);
    const started = JSON.parse(run(['start', '--text', 'short']).stdout);
    assert.ok(Math.abs(Date.now() - Date.parse(started.startedAt)) < 10000);
    const refused = run(['stop']);
    assert.equal(refused.status, 2);
    assert.match(refused.stderr, /--keep/);
    const running = JSON.parse(run(['status']).stdout);
    assert.ok(JSON.stringify(running).includes(started.id));
    const rounded = JSON.parse(run(['stop', '--keep']).stdout);
    const elapsed = Date.parse(rounded.endedAt) - Date.parse(rounded.startedAt);
    assert.ok(elapsed > 0 && elapsed < 60000);
    const second = JSON.parse(run(['start']).stdout);
    assert.equal(run(['start']).status, 2);
    const parallel = JSON.parse(run(['start', '--parallel']).stdout);
    assert.equal(run(['stop', '--keep']).status, 2);
    const third = JSON.parse(
      run(['start', '--switch', parallel.id, '--keep']).stdout,
    );
    const runningAfter = JSON.parse(run(['status']).stdout).running;
    assert.deepEqual(
      new Set(runningAfter.map((e) => e.id)),
      new Set([second.id, third.id]),
    );
    assert.equal(run(['stop', '--id', third.id, '--keep']).status, 0);
    const discarded = JSON.parse(run(['stop', '--discard']).stdout);
    assert.equal(discarded.id, second.id);
    assert.ok(discarded.deletedAt);
    assert.equal(discarded.endedAt, null);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

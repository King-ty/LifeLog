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
import {
  alignTimerStart,
  autoTimerStop,
  floorMinute,
  planTimerStop,
  runningTimers,
  timerDisplayStart,
} from '../../lib/entry-time.ts';
import { applyWidgetRequest } from '../../lib/widget-actions.ts';
import { initialState } from '../../lib/local-state.ts';

const device = 'device-test-1';
const startTimer = (w, startedAt) =>
  addEntry(
    w,
    { startedAt, endedAt: null, timeZone: 'UTC', source: 'timer' },
    device,
  );

void test('new timers start on a whole minute while manual and finished entries keep exact instants', () => {
  const w = createWorkspace();
  const timer = startTimer(w, '2026-09-01T09:00:37.482Z');
  assert.equal(timer.startedAt, '2026-09-01T09:00:00.000Z');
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

void test('finished timers end on a whole minute so consecutive timers meet without gaps or overlaps', () => {
  const w = createWorkspace();
  const first = startTimer(w, '2026-09-01T09:00:40.000Z');
  const stop = planTimerStop(first, Date.parse('2026-09-01T09:02:50.000Z'));
  assert.deepEqual(stop, { kind: 'stop', endedAt: '2026-09-01T09:02:00.000Z' });
  const ended = updateEntry(w, first.id, {
    endedAt: stop.endedAt,
    endTimeZone: 'UTC',
  });
  const second = startTimer(w, '2026-09-01T09:02:55.000Z');
  assert.equal(second.startedAt, ended.endedAt);
});

void test('stopping under one minute asks for a choice and rounding up stays within the future tolerance', () => {
  const w = createWorkspace();
  // Real-time boundary: aligned start is the current minute, stop a moment later.
  const minuteStart = floorMinute(Date.now());
  const timer = startTimer(w, new Date(minuteStart + 500).toISOString());
  assert.equal(timer.startedAt, new Date(minuteStart).toISOString());
  const plan = planTimerStop(timer, minuteStart + 2000);
  assert.equal(plan.kind, 'short');
  assert.equal(plan.roundUpAt, new Date(minuteStart + 60000).toISOString());
  assert.equal(plan.elapsedMs, 2000);
  assert.doesNotThrow(() =>
    updateEntry(w, timer.id, { endedAt: plan.roundUpAt, endTimeZone: 'UTC' }),
  );
  // Starting another timer right away begins when the rounded-up entry ends.
  const next = startTimer(w, new Date(minuteStart + 3000).toISOString());
  assert.equal(next.startedAt, plan.roundUpAt);
});

void test('alignTimerStart only clamps to whole-minute ends inside the same minute', () => {
  const base = Date.parse('2026-09-01T09:00:00.000Z');
  const entry = (endedAt, extra = {}) => ({
    id: uid(),
    endedAt,
    deletedAt: null,
    ...extra,
  });
  assert.equal(
    alignTimerStart([entry('2026-09-01T09:05:00.000Z')], base + 10000),
    '2026-09-01T09:00:00.000Z',
  );
  assert.equal(
    alignTimerStart(
      [
        entry('2026-09-01T09:01:00.000Z', {
          deletedAt: '2026-09-01T09:00:30Z',
        }),
      ],
      base + 10000,
    ),
    '2026-09-01T09:00:00.000Z',
  );
  assert.equal(
    alignTimerStart([entry('2026-09-01T09:00:30.000Z')], base + 40000),
    '2026-09-01T09:00:00.000Z',
  );
  assert.equal(
    alignTimerStart([entry('2026-09-01T09:01:00.000Z')], base + 40000),
    '2026-09-01T09:01:00.000Z',
  );
});

void test('stop earlier than start stays invalid instead of rounding into a valid entry', () => {
  const legacy = { startedAt: '2026-09-20T01:00:00.000Z' };
  assert.deepEqual(planTimerStop(legacy, Date.parse('2026-09-19T01:00:00Z')), {
    kind: 'invalid',
  });
  assert.equal(
    autoTimerStop(
      legacy,
      Date.parse('2026-09-19T01:00:00Z'),
      '2026-09-19T01:00:00Z',
    ),
    '2026-09-19T01:00:00Z',
  );
  const s = initialState();
  const req = {
    id: uid(),
    workspaceId: s.workspace.manifest.workspaceId,
    kind: 'start',
    at: '2026-09-20T01:00:40.000Z',
    timeZone: 'UTC',
  };
  applyWidgetRequest(s, req);
  assert.equal(s.workspace.entries[0].startedAt, '2026-09-20T01:00:00.000Z');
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

void test('stopping a timer clamped to a just-rounded-up end is treated as too short without round-up', () => {
  const w = createWorkspace();
  const first = startTimer(w, '2026-09-01T09:00:40.000Z');
  updateEntry(w, first.id, {
    endedAt: '2026-09-01T09:01:00.000Z',
    endTimeZone: 'UTC',
  });
  const second = startTimer(w, '2026-09-01T09:00:50.000Z');
  assert.equal(second.startedAt, '2026-09-01T09:01:00.000Z');
  assert.deepEqual(
    planTimerStop(second, Date.parse('2026-09-01T09:00:55.000Z')),
    {
      kind: 'short',
      roundUpAt: null,
      elapsedMs: 0,
    },
  );
  assert.equal(
    autoTimerStop(second, Date.parse('2026-09-01T09:00:55.000Z'), 'raw'),
    'raw',
  );
  // Stale stops from an earlier day remain invalid.
  assert.deepEqual(
    planTimerStop(second, Date.parse('2026-09-01T08:59:00.000Z')),
    {
      kind: 'invalid',
    },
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
  assert.equal(split.local?.id, mine.id);
  assert.deepEqual(
    split.remote.map((e) => e.id),
    [newer.id, older.id],
  );
  assert.ok(!split.remote.some((e) => e.id === finished.id));
  assert.deepEqual(runningTimers(w.entries, undefined), {
    local: undefined,
    remote: [],
  });
});

void test('CLI refuses to stop under one minute unless --round-up or --discard is given', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'timeflow-minute-cli-'));
  // Start well before the next minute boundary: start() floors startedAt to the
  // whole minute, so starting at :59 would make stop() see a full 60s elapsed.
  const waitForEarlyMinute = async () => {
    while (new Date().getSeconds() >= 40)
      await new Promise((r) => setTimeout(r, 250));
  };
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
    await waitForEarlyMinute();
    const started = JSON.parse(run(['start', '--text', 'short']).stdout);
    assert.equal(Date.parse(started.startedAt) % 60000, 0);
    const refused = run(['stop']);
    assert.equal(refused.status, 2);
    assert.match(refused.stderr, /--round-up/);
    const running = JSON.parse(run(['status']).stdout);
    assert.ok(JSON.stringify(running).includes(started.id));
    const rounded = JSON.parse(run(['stop', '--round-up']).stdout);
    assert.equal(
      Date.parse(rounded.endedAt) - Date.parse(rounded.startedAt),
      60000,
    );
    await waitForEarlyMinute();
    const second = JSON.parse(run(['start']).stdout);
    const discarded = JSON.parse(run(['stop', '--discard']).stdout);
    assert.equal(discarded.id, second.id);
    assert.ok(discarded.deletedAt);
    assert.equal(discarded.endedAt, null);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

void test('live clock counts from the local click without changing the stored whole-minute start', () => {
  const w = createWorkspace();
  const clickMs = Date.parse('2026-09-01T09:00:37.482Z');
  const timer = startTimer(w, new Date(clickMs).toISOString());
  assert.equal(timer.startedAt, '2026-09-01T09:00:00.000Z');
  assert.equal(
    timerDisplayStart(timer, { id: timer.id, atMs: clickMs }),
    '2026-09-01T09:00:37.482Z',
  );
  assert.equal(
    timerDisplayStart(timer, { id: 'other-entry', atMs: clickMs }),
    timer.startedAt,
  );
  assert.equal(timerDisplayStart(timer, null), timer.startedAt);
  assert.equal(
    timerDisplayStart(timer, { id: timer.id, atMs: Number.NaN }),
    timer.startedAt,
  );
  assert.equal(
    timerDisplayStart(timer, {
      id: timer.id,
      atMs: Date.parse('2026-09-01T08:59:50.000Z'),
    }),
    timer.startedAt,
  );
  assert.equal(
    w.entries.find((e) => e.id === timer.id).startedAt,
    timer.startedAt,
  );
});

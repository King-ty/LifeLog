import { addEntry as referenceAdd } from '../legacy/lib/entry-commands.ts';
// Compare the same user actions with the original engine and a real Wasm
// instance. No user workspace, system clock or randomly issued ID is needed.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { mock } from 'node:test';
import { setActionEngine, actionRule } from '../lib/action-engine.ts';
import { wasmActions } from '../lib/action-wasm.ts';
import { setCalendarEngine } from '../lib/calendar-engine.ts';
import { wasmCalendar } from '../lib/calendar-wasm.ts';
import { encodeDesktopState } from '../lib/desktop-state.ts';
import { timerBridge } from '../lib/widget-recording.ts';
import { initialState } from '../lib/local-state.ts';
import { addEntry, toFiles, uid } from '../lib/core.ts';
import {
  applyQuickAction as original,
  referenceTransition,
} from '../legacy/lib/quick-actions.ts';
import { applyQuickAction } from '../lib/quick-actions.ts';
import { planTimerStop } from '../lib/entry-time.ts';
import * as files from '../lib/file-entries.ts';
import * as oldFiles from '../legacy/lib/file-entries.ts';
import { planTimerStop as previousStop } from '../legacy/lib/entry-time.ts';
import { monthWindow, chooseStop } from '../lib/time-policy.ts';
import * as oldOrganizer from '../legacy/lib/entry-organizer.ts';
import * as organizer from '../lib/entry-organizer.ts';
import { initializeApplication } from '../lib/application.ts';

const source = new URL(
  '../native/core/target/wasm32-unknown-unknown/release/lifelog_core.wasm',
  import.meta.url,
);
const { instance } = await WebAssembly.instantiate(await readFile(source));
const exchange = wasmActions(instance);
const clock = wasmCalendar(instance);
const effectCases = [];
for (const action of ['start', 'stop', 'switch']) {
  for (let flags = 0; flags < 256; flags++) {
    for (const elapsed of [null, -1, 0, 1, 59999, 60000, 60001]) {
      for (const shortChoice of [undefined, 'keep', 'discard']) {
        const input = {
          action,
          elapsed,
          shortChoice,
          replay: !!(flags & 1),
          expectedIdle: !!(flags & 2),
          running: !!(flags & 4),
          hasTarget: !!(flags & 8),
          conflict: !!(flags & 16),
          present: !!(flags & 32),
          finished: !!(flags & 64),
          startChanged: !!(flags & 128),
        };
        effectCases.push([input, referenceTransition(input)]);
      }
    }
  }
}

const instant = Date.parse('2025-01-31T23:59:59.500Z');
async function example(
  addEntry,
  applyQuickAction,
  { entryEditPreview, organizeEntries, undoEntryEdit },
  { buildFileCatalog, selectFiles },
  planTimerStop,
) {
  let issued = 0;
  const fake = mock.method(globalThis.crypto, 'randomUUID', () => {
    issued += 1;
    return '00000000-0000-4000-8000-' + String(issued).padStart(12, '0');
  });
  try {
    const s = initialState(),
      w = s.workspace;
    const iso = (offset) => new Date(instant + offset).toISOString();
    const add = (a, b) =>
      addEntry(
        w,
        {
          startedAt: iso(a),
          endedAt: b === null ? null : iso(b),
          timeZone: 'UTC',
          description: '合成记录',
          tags: ['b', 'a'],
          extensions: { extra: { key: 'keep' } },
        },
        s.deviceId,
      );
    const early = add(-5000, 500);
    add(100, 501);
    const open = add(-900000000, null);
    const deleted = add(-900000100, null);
    deleted.deletedAt = iso(1);
    const catalog = buildFileCatalog(w);
    const windows = [];
    for (const start of [
      -900000000,
      -1,
      0,
      499,
      500,
      501,
      86400000,
      31 * 86400000,
    ]) {
      for (const duration of [1, 2, 60000, 86400000, 60 * 86400000]) {
        windows.push(
          selectFiles(catalog, {
            range: { start: instant + start, end: instant + start + duration },
            running: start < 0,
          }),
        );
      }
    }
    const actual = [];
    const preview = async (request) => {
      try {
        return await entryEditPreview(w, request);
      } catch (error) {
        assert.ok(error.code);
        return error.code;
      }
    };
    for (const at of [early.startedAt, early.endedAt, iso(0), 'bad']) {
      actual.push(
        await preview({ kind: 'split', ids: [early.id], at, timeZone: 'UTC' }),
      );
    }
    for (const tags of [
      undefined,
      { mode: 'add', names: [' '] },
      { mode: 'replace', names: [] },
    ]) {
      actual.push(await preview({ kind: 'bulk', ids: [early.id], tags }));
    }
    const parts = await organizeEntries(w, s, {
      kind: 'split',
      ids: [early.id],
      at: iso(0),
      timeZone: 'UTC',
    });
    const ids = parts.map((e) => e.id).reverse();
    for (const mode of ['add', 'replace', 'remove']) {
      actual.push(
        await organizeEntries(w, s, {
          kind: 'bulk',
          ids,
          tags: { mode, names: ['c', 'b'] },
        }),
      );
    }
    actual.push(await organizeEntries(w, s, { kind: 'merge', ids }));
    await undoEntryEdit(w, s);
    const request = {
      kind: 'switch',
      id: uid(),
      workspaceId: w.manifest.workspaceId,
      stopId: open.id,
      expectedStart: open.startedAt,
      input: {
        startedAt: iso(0),
        endedAt: null,
        timeZone: 'UTC',
        description: 'switch',
      },
    };
    actual.push(applyQuickAction(w, s, request));
    actual.push(applyQuickAction(w, s, request));
    const stop = {
      kind: 'stop',
      id: uid(),
      workspaceId: w.manifest.workspaceId,
      entryId: request.id,
      at: iso(1000),
      timeZone: 'UTC',
      shortChoice: 'keep',
    };
    actual.push(applyQuickAction(w, s, stop));
    actual.push(applyQuickAction(w, s, stop));
    for (const offset of [-1, 0, 1, 59999, 60000, 60001])
      actual.push(planTimerStop({ startedAt: iso(0) }, instant + offset));
    return {
      windows,
      catalog,
      actual,
      files: toFiles(w),
      undo: s.entryUndo,
      issued,
    };
  } finally {
    fake.mock.restore();
  }
}
function background() {
  const state = initialState();
  const w = state.workspace;
  const target = addEntry(
    w,
    {
      startedAt: new Date(instant - 65000).toISOString(),
      endedAt: null,
      timeZone: 'UTC',
      description: 'Never sent to the action planner',
    },
    state.deviceId,
  );
  const request = JSON.stringify({
    kind: 'stop',
    id: uid(),
    workspaceId: w.manifest.workspaceId,
    entryId: target.id,
    expectedStart: target.startedAt,
    at: new Date(instant).toISOString(),
    timeZone: 'UTC',
  });
  const catalog = JSON.stringify(files.buildFileCatalog(w));
  const snapshot = encodeDesktopState(state, null);
  let attempts = 0,
    planned = 0,
    summaries = 0,
    writes = 0,
    fail = false;
  const call = (raw) => {
    const req = JSON.parse(raw);
    const result = (value) => JSON.stringify({ value });
    if (req.operation === 'catalog')
      return result({ stamp: 's' + attempts, body: catalog });
    if (req.operation === 'select')
      return result({
        files: snapshot.files,
        meta: snapshot.meta,
        version: 'v' + attempts,
      });
    if (req.operation === 'rule') {
      const { op } = JSON.parse(req.message);
      if (op === 'timer') planned++;
      else {
        assert.ok(['coverage', 'breakdown'].includes(op));
        assert.equal(writes, 1);
        summaries++;
      }
      assert.ok(!req.message.includes(target.description));
      assert.ok(!req.message.includes(target.id));
      if (fail) throw new Error('Should not be exposed by the adapter');
      return result(exchange(req.message));
    }
    assert.equal(req.operation, 'record');
    assert.equal(req.patch.expected, 'v' + attempts);
    if (attempts++ === 0) return result(null);
    writes++;
    return result('saved');
  };
  const result = JSON.parse(timerBridge(call, request, 'en', 'UTC'));
  assert.equal(result.view.timers.total, 0);
  assert.equal(planned, 2);
  assert.ok(summaries > 0);
  assert.equal(attempts, 2);
  assert.equal(writes, 1);
  fail = true;
  const rejected = timerBridge(call, request, 'en', 'UTC');
  assert.equal(JSON.parse(rejected).code, 'storage.busy');
  assert.doesNotMatch(rejected, /Should not be exposed/);
  assert.equal(writes, 1);
  assert.deepEqual(actionRule('links', { selection: {} }), { projectId: null });
}

mock.timers.enable({ apis: ['Date'], now: instant + 86400000 });
try {
  const expected = await example(
    referenceAdd,
    original,
    oldOrganizer,
    oldFiles,
    previousStop,
  );
  await initializeApplication(exchange, 'wasm');
  setCalendarEngine(clock);
  setActionEngine(exchange);
  assert.deepEqual(
    await example(addEntry, applyQuickAction, organizer, files, planTimerStop),
    expected,
  );
  background();
  for (const [input, effect] of effectCases)
    assert.equal(actionRule('transition', input), effect);
  assert.equal(exchange('{"op":"unexpected"}'), null);
  assert.equal(exchange('x'.repeat(1024 * 1024 + 1)), null);
  // Force Wasm memory growth, then use the cached timestamp adapter again.
  const tags = Array.from({ length: 4096 }, (_, i) =>
    String(i).padStart(36, '0'),
  );
  assert.deepEqual(
    actionRule('tags', { mode: 'add', current: tags, selected: tags }),
    tags,
  );
  assert.equal(clock.parse('2025-01-31T23:59:59.500Z'), instant);
  assert.equal(monthWindow(202401, 20240131, 20240201), 1 << 30);
  assert.equal(monthWindow(202402, 20240131, 20240301), -1);
  assert.equal(monthWindow(202403, 20240131, 20240301), 1);
  assert.equal(monthWindow(202404, 20240131, 20240301), 0);
  assert.equal(chooseStop(60001, true), 0);
  assert.equal(chooseStop(-60000, false), -1);
  assert.equal(chooseStop(0, true), -1);
  assert.equal(chooseStop(0, false), 1);
  console.log(
    'Recording agrees on ' +
      effectCases.length +
      ' transitions, 40 ranges, replay, organized rows, undo and exact files.',
  );
} finally {
  mock.timers.reset();
  setActionEngine();
}

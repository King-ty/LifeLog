// The exact generated ArkJS bundle runs without browser globals. SDK compiler
// and P70 tests separately establish the native runtime and launcher behavior.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { build } from 'esbuild';
import { initialState } from '../../lib/local-state.ts';
import { addHabit, ALL_WEEKDAYS } from '../../lib/habits.ts';
import { exchange } from '../../scripts/test-core.mjs';
import { dateKey, uid } from '../../lib/core.ts';
import {
  encodeDesktopState,
  decodeDesktopState,
} from '../../lib/desktop-state.ts';

void test('Harmony native bundle shares mutations without WebView globals and preserves sync metadata', async () => {
  const result = await build({
    entryPoints: ['lib/harmony-widget-runtime.ts'],
    inject: ['lib/harmony-widget-shims.ts'],
    bundle: true,
    write: false,
    format: 'iife',
    globalName: 'worker',
    platform: 'neutral',
    target: 'es2021',
  });
  const context = vm.createContext({ Intl, Date });
  const worker = vm.runInContext(
    result.outputFiles[0].text + '\nworker;',
    context,
  );
  worker.initialize(uid, (text) => {
    const u = new URL(text);
    return JSON.stringify(
      Object.fromEntries(
        [
          'hostname',
          'pathname',
          'search',
          'hash',
          'username',
          'password',
          'protocol',
          'port',
        ].map((k) => [k, u[k]]),
      ),
    );
  });
  const state = initialState();
  state.remote = {
    provider: 'github',
    owner: 'qa',
    repo: 'synthetic',
    branch: 'test',
  };
  state.linkedRemoteKey = 'github:qa/synthetic:test';
  const h = addHabit(
    state.workspace,
    {
      name: 'Water',
      kind: 'quantity',
      startDate: dateKey(Date.now(), 'Asia/Shanghai'),
      step: 250,
      unit: 'ml',
      goal: {
        period: 'day',
        target: 2000,
        weekdays: ALL_WEEKDAYS,
        daysPerWeek: null,
      },
    },
    state.deviceId,
  );
  let snapshot = {
    ...encodeDesktopState(state, null),
    version: '1',
    path: '/synthetic',
  };
  snapshot.meta.unknownFutureField = { preserved: true };
  const request = {
    id: uid(),
    workspaceId: state.workspace.manifest.workspaceId,
    habitId: h.id,
    habitUpdatedAt: h.updatedAt,
    kind: 'habit-increment',
    at: new Date().toISOString(),
    timeZone: 'Asia/Shanghai',
  };
  assert.throws(
    () => worker.prepare(JSON.stringify(snapshot), JSON.stringify(request)),
    /storage.busy/,
  );
  assert.throws(
    () => worker.view(JSON.stringify(snapshot), 'en', 'Asia/Shanghai'),
    /storage.busy/,
  );
  const apply = (r) => {
    snapshot = {
      ...snapshot,
      ...JSON.parse(
        worker.prepare(JSON.stringify(snapshot), JSON.stringify(r), exchange),
      ),
    };
  };
  apply(request);
  apply(request);
  const saved = decodeDesktopState(snapshot, initialState);
  assert.equal(saved.workspace.habitLogs.length, 1);
  assert.equal(saved.localRevision, 1);
  assert.deepEqual(saved.remote, state.remote);
  assert.equal(saved.linkedRemoteKey, state.linkedRemoteKey);
  assert.deepEqual(snapshot.meta.unknownFutureField, { preserved: true });
  assert.equal(
    JSON.parse(
      worker.view(JSON.stringify(snapshot), 'en', 'Asia/Shanghai', exchange),
    ).habits.rows[0].value,
    250,
  );
  apply({ ...request, id: uid(), kind: 'habit-undo', undoId: request.id });
  assert.equal(
    JSON.parse(
      worker.view(JSON.stringify(snapshot), 'zh-CN', 'Asia/Shanghai', exchange),
    ).habits.rows[0].value,
    0,
  );
  apply({
    ...request,
    id: uid(),
    kind: 'start',
    at: new Date(Date.now() - 90000).toISOString(),
  });
  const timer = decodeDesktopState(
    snapshot,
    initialState,
  ).workspace.entries.find((e) => !e.endedAt);
  assert.ok(timer);
  apply({
    ...request,
    id: uid(),
    kind: 'stop',
    entryId: timer.id,
    at: new Date(Date.now() + 1000).toISOString(),
  });
  assert.ok(
    decodeDesktopState(snapshot, initialState).workspace.entries.find(
      (e) => e.id === timer.id,
    ).endedAt,
  );
  assert.throws(() => apply({ ...request, id: uid(), workspaceId: uid() }));
});

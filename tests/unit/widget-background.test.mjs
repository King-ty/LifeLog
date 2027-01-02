import { exchange } from '../../scripts/test-core.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { initialState } from '../../lib/local-state.ts';
import { addHabit, ALL_WEEKDAYS } from '../../lib/habits.ts';
import { dateKey, uid } from '../../lib/core.ts';
import {
  encodeDesktopState,
  decodeDesktopState,
} from '../../lib/desktop-state.ts';
import { runBackgroundWidget } from '../../lib/widget-background.ts';
import { provideEnglishCatalog } from '../../lib/i18n/index.ts';
import { en } from '../../locales/en.ts';

provideEnglishCatalog(en);

function fixture() {
  const state = initialState();
  addHabit(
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
  const h = state.workspace.habits[0];
  let snapshot = {
    ...encodeDesktopState(state, null),
    version: '1',
    path: '/fixture',
  };
  const request = {
    id: uid(),
    workspaceId: state.workspace.manifest.workspaceId,
    habitId: h.id,
    habitUpdatedAt: h.updatedAt,
    kind: 'habit-increment',
    timeZone: 'Asia/Shanghai',
    at: new Date().toISOString(),
  };
  const port = {
    read: async () => structuredClone(snapshot),
    commit: async (expected, next) => {
      if (expected !== snapshot.version) return null;
      snapshot = {
        ...next,
        version: String(Number(expected) + 1),
        path: '/fixture',
      };
      return structuredClone(snapshot);
    },
  };
  return {
    port,
    request,
    read: () => decodeDesktopState(snapshot, initialState),
    set: (next) => {
      snapshot = next;
    },
  };
}
void test('background commit persists receipts, dirties sync once and replay/undo preserve other data', async () => {
  const f = fixture();
  const initial = f.read();
  const first = await runBackgroundWidget(
    f.request,
    f.port,
    'en',
    'Asia/Shanghai',
  );
  assert.equal(first.habits.rows[0].value, 250);
  assert.equal(f.read().localRevision, 1);
  assert.deepEqual(f.read().workspace.categories, initial.workspace.categories);
  await runBackgroundWidget(f.request, f.port, 'en', 'Asia/Shanghai');
  assert.equal(f.read().workspace.habitLogs.length, 1);
  assert.equal(f.read().localRevision, 1);
  const undo = {
    ...f.request,
    id: uid(),
    kind: 'habit-undo',
    undoId: f.request.id,
  };
  const view = await runBackgroundWidget(undo, f.port, 'en', 'Asia/Shanghai');
  assert.equal(view.habits.rows[0].value, 0);
  await runBackgroundWidget(f.request, f.port, 'en', 'Asia/Shanghai');
  assert.equal(
    f.read().workspace.habitLogs.filter((x) => !x.deletedAt).length,
    0,
  );
});
void test('background CAS retries from latest state and retains a concurrent edit', async () => {
  const f = fixture();
  let collided = false;
  const port = {
    ...f.port,
    commit: async (expected, next) => {
      if (!collided) {
        collided = true;
        const prior = await f.port.read();
        const changed = decodeDesktopState(prior, initialState);
        changed.workspace.categories[0].name = 'Concurrent edit';
        await f.port.commit(expected, encodeDesktopState(changed, prior.meta));
        return null;
      }
      return f.port.commit(expected, next);
    },
  };
  await runBackgroundWidget(f.request, port, 'zh-CN', 'Asia/Shanghai');
  assert.equal(f.read().workspace.categories[0].name, 'Concurrent edit');
  assert.equal(f.read().workspace.habitLogs.length, 1);
});
void test('background worker rejects navigation, wrong workspace and missing storage without writes', async () => {
  const f = fixture();
  const before = await f.port.read();
  await assert.rejects(
    runBackgroundWidget(
      { ...f.request, kind: 'new-task' },
      f.port,
      'en',
      'UTC',
    ),
  );
  await assert.rejects(
    runBackgroundWidget(
      { ...f.request, workspaceId: uid() },
      f.port,
      'en',
      'UTC',
    ),
  );
  assert.deepEqual(await f.port.read(), before);
  f.set({ files: {}, meta: null, version: 'empty', path: '/fixture' });
  await assert.rejects(runBackgroundWidget(f.request, f.port, 'en', 'UTC'));
  assert.deepEqual((await f.port.read()).files, {});
});

void test('repeated CAS contention stays retryable without overwriting storage', async () => {
  const f = fixture();
  const before = await f.port.read();
  let attempts = 0;
  await assert.rejects(
    runBackgroundWidget(
      f.request,
      {
        ...f.port,
        commit: async () => {
          attempts++;
          return null;
        },
      },
      'en',
      'UTC',
    ),
    { code: 'storage.busy' },
  );
  assert.equal(attempts, 8);
  assert.deepEqual(await f.port.read(), before);
});

void test('native habit planning replays a stale read and restores the previous engine before commit', async () => {
  const { setActionEngine } = await import('../../lib/action-engine.ts');
  const f = fixture();
  const guard = () => {
    throw Error('unexpected rule');
  };
  const previous = setActionEngine(guard);
  let planned = 0;
  let committed = 0;
  try {
    const view = await runBackgroundWidget(
      f.request,
      {
        read: f.port.read,
        plan(input) {
          const message = JSON.parse(input);
          if (message.op === 'habitProgress') {
            assert.equal(message.series.length, 1);
            assert.equal(message.series[0].days.length, 7);
            return exchange(input);
          }
          if (['coverage', 'breakdown'].includes(message.op)) {
            assert.equal(committed, 2);
            return exchange(input);
          }
          assert.equal(message.op, 'habitLog');
          assert.equal(message.habit, f.request.habitId);
          assert.equal(message.amount, 250);
          ++planned;
          return exchange(input);
        },
        async commit(expected, next) {
          assert.equal(setActionEngine(guard), guard);
          if (++committed === 1) return null;
          return f.port.commit(expected, next);
        },
      },
      'en',
      'Asia/Shanghai',
    );
    assert.equal(planned, 2);
    assert.equal(committed, 2);
    assert.equal(view.habits.rows[0].value, 250);
    assert.equal(f.read().workspace.habitLogs.length, 1);
  } finally {
    setActionEngine(previous);
  }
});
void test('a failed widget rule leaves the queue retryable and never saves partial changes', async () => {
  const f = fixture();
  const before = f.read();
  for (const plan of [
    () => {
      throw Error('private fixture data');
    },
    () => null,
    () => '{',
    () => '{}',
  ]) {
    await assert.rejects(
      runBackgroundWidget(f.request, { ...f.port, plan }, 'en', 'UTC'),
      (error) =>
        error.code === 'storage.busy' && !error.message.includes('private'),
    );
    assert.deepEqual(f.read(), before);
  }
  await runBackgroundWidget(f.request, f.port, 'en', 'UTC');
  assert.equal(f.read().workspace.habitLogs.length, 1);
});

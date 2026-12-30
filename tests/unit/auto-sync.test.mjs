import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AutoSyncQueue,
  syncActivity,
  queueEdits,
} from '../../lib/auto-sync.ts';
import { SyncError } from '../../lib/sync-error.ts';
import {
  readCredential,
  writeCredential,
  credentialIsCurrent,
} from '../../lib/github-credential.ts';

function setup(run, allowed = () => true) {
  let time = 0,
    id = 0;
  const tasks = new Map(),
    states = [];
  const clock = {
    now: () => time,
    set: (fn, ms) => {
      const key = ++id;
      tasks.set(key, { at: time + ms, fn });
      return key;
    },
    clear: (key) => tasks.delete(key),
  };
  const queue = new AutoSyncQueue(run, allowed, (s) => states.push(s), clock);
  const flush = async () => {
    for (let i = 0; i < 12; i++) await Promise.resolve();
  };
  const advance = async (ms) => {
    const end = time + ms;
    while (true) {
      const next = [...tasks]
        .filter(([, v]) => v.at <= end)
        .sort((a, b) => a[1].at - b[1].at)[0];
      if (!next) break;
      time = next[1].at;
      tasks.delete(next[0]);
      next[1].fn();
      await flush();
    }
    time = end;
    await flush();
  };
  return { queue, states, advance, flush };
}
void test('opening or saving a batch schedules once and does not loop after success', async () => {
  let calls = 0;
  const t = setup(async () => {
    calls++;
    return false;
  });
  t.queue.request();
  await t.advance(500);
  t.queue.request();
  t.queue.request();
  await t.advance(1000);
  assert.equal(calls, 1);
  await t.advance(120000);
  assert.equal(calls, 1);
  t.queue.dispose();
});
void test('edits during an active sync get their own debounce window', async () => {
  let calls = 0,
    release;
  const gate = new Promise((r) => (release = r));
  const t = setup(async () => {
    calls++;
    if (calls === 1) await gate;
    return false;
  });
  t.queue.request();
  await t.advance(1000);
  t.queue.request();
  release();
  await t.flush();
  await t.advance(999);
  assert.equal(calls, 1);
  await t.advance(1);
  assert.equal(calls, 2);
  t.queue.dispose();
});
void test('unsent data discovered after integration schedules another batch', async () => {
  let calls = 0;
  const t = setup(async () => ++calls === 1);
  t.queue.request();
  await t.advance(6000);
  assert.equal(calls, 2);
  t.queue.dispose();
});
void test('offline work waits and resumes on a wake signal', async () => {
  let online = false,
    calls = 0;
  const t = setup(
    async () => {
      calls++;
      return false;
    },
    () => online,
  );
  t.queue.request();
  await t.advance(60000);
  assert.equal(calls, 0);
  online = true;
  t.queue.request();
  await t.advance(1000);
  assert.equal(calls, 1);
  t.queue.dispose();
});
void test('network retries respect backoff despite additional edit events', async () => {
  let calls = 0;
  const t = setup(async () => {
    if (++calls === 1) throw new SyncError('offline', 'retry', 15000);
    return false;
  });
  t.queue.request();
  await t.advance(1000);
  t.queue.request();
  await t.advance(14999);
  assert.equal(calls, 1);
  await t.advance(1);
  assert.equal(calls, 2);
  t.queue.dispose();
});
void test('auth errors stay paused through wakes/edits until credentials are reset', async () => {
  let calls = 0;
  const t = setup(async () => {
    if (++calls === 1) throw new SyncError('auth', 'blocked');
    return false;
  });
  t.queue.request();
  await t.advance(1000);
  t.queue.request();
  await t.advance(60000);
  assert.equal(calls, 1);
  t.queue.reset();
  t.queue.request();
  await t.advance(1000);
  assert.equal(calls, 2);
  t.queue.dispose();
});
void test('disposing cancels scheduled work and an active result cannot reschedule', async () => {
  let calls = 0;
  const t = setup(async () => {
    calls++;
    return true;
  });
  t.queue.request();
  t.queue.dispose();
  await t.advance(60000);
  assert.equal(calls, 0);
});
void test('remembered credentials are repository-scoped and can be cleared', () => {
  const map = new Map();
  const storage = {
    getItem: (k) => map.get(k) || null,
    setItem: (k, v) => map.set(k, v),
    removeItem: (k) => map.delete(k),
  };
  assert.equal(readCredential('a', storage).remembered, true);
  writeCredential(
    { key: 'a', token: 'test-secret', remembered: true },
    storage,
  );
  assert.equal(readCredential('a', storage).token, 'test-secret');
  assert.equal(readCredential('b', storage).token, '');
  writeCredential(
    { key: 'a', token: 'test-secret', remembered: false },
    storage,
  );
  assert.equal(readCredential('a', storage).token, '');
});
void test('revocation invalidates a cached credential before its tab receives a storage event', () => {
  const map = new Map(),
    storage = {
      getItem: (k) => map.get(k) || null,
      setItem: (k, v) => map.set(k, v),
    };
  writeCredential({ key: 'a', token: 'old-token', remembered: true }, storage);
  const cached = readCredential('a', storage);
  assert.equal(credentialIsCurrent(cached, storage), true);
  const session = writeCredential(
    { key: 'a', token: 'new-token', remembered: false },
    storage,
  );
  assert.equal(credentialIsCurrent(cached, storage), false);
  assert.equal(credentialIsCurrent(session, storage), true);
  assert.ok(![...map.values()].some((v) => v.includes('new-token')));
  writeCredential({ key: '', token: '', remembered: false }, storage);
  assert.equal(credentialIsCurrent(session, storage), false);
});
void test('a revoked in-flight attempt cannot block newly installed credentials', async () => {
  let calls = 0,
    reject;
  const gate = new Promise((_, r) => (reject = r));
  const t = setup(async () => {
    if (++calls === 1) await gate;
    return false;
  });
  t.queue.request();
  await t.advance(1000);
  t.queue.reset();
  t.queue.request();
  reject(new SyncError('revoked', 'blocked'));
  await t.flush();
  await t.advance(1000);
  assert.equal(calls, 2);
  t.queue.dispose();
});
void test('a reset during a failing run (such as newly recorded conflicts) still leaves the running phase', async () => {
  let reject;
  const gate = new Promise((_, r) => (reject = r));
  const t = setup(
    async () => {
      await gate;
      return false;
    },
    () => false,
  );
  const done = t.queue.syncNow().catch((error) => error);
  await t.flush();
  assert.equal(t.states.at(-1).phase, 'running');
  // Mirrors use-github-sync calling queue.reset() when conflicts.length changes mid-sync.
  t.queue.reset();
  reject(new SyncError('sync.conflicts', 'blocked'));
  await done;
  await t.flush();
  assert.equal(t.states.at(-1).phase, 'idle');
  t.queue.dispose();
});

void test('committed start, switch, stop and discard bypass debounce without racing the current upload', async () => {
  const sent = [];
  let release;
  const gate = new Promise((r) => {
    release = r;
  });
  const t = setup(async (_, at) => {
    sent.push(at);
    if (sent.length === 1) await gate;
    return false;
  });
  const view = (revision, entries) =>
    syncActivity({
      localRevision: revision,
      workspace: { manifest: { workspaceId: 'test' }, entries },
    });
  let previous = view(0, []);
  const save = (revision, ...entries) => {
    const next = view(revision, entries);
    queueEdits(t.queue, previous, next);
    previous = next;
  };
  save(1, { id: 'a' });
  await t.advance(0);
  assert.deepEqual(sent, [0]);
  await t.advance(20);
  save(2, { id: 'a', endedAt: 'done' }, { id: 'b' });
  await t.advance(3000);
  assert.equal(sent.length, 1);
  release();
  await t.flush();
  await t.advance(0);
  assert.deepEqual(sent, [0, 20]);
  save(3, { id: 'b', endedAt: 'done' });
  await t.advance(0);
  assert.equal(sent.length, 3);
  save(3, { id: 'c' }); // Remote timer appears without an edit.
  await t.advance(2000);
  assert.equal(sent.length, 3);
  save(4, { id: 'c', description: 'edit' });
  await t.advance(999);
  assert.equal(sent.length, 3);
  save(5, { id: 'c', deletedAt: 'discarded' });
  await t.advance(0);
  assert.equal(sent.length, 4);
  await t.advance(6000);
  assert.equal(sent.length, 4);
  t.queue.dispose();
});
void test('a stream of edits cannot postpone the first attempt past ten seconds', async () => {
  let count = 0;
  const t = setup(async () => {
    count++;
    return false;
  });
  for (let i = 0; i < 20; i++) {
    t.queue.request();
    await t.advance(499);
  }
  assert.equal(count, 0);
  await t.advance(20);
  assert.equal(count, 1);
  t.queue.dispose();
});
void test('an urgent edit never bypasses rate limits or credential failures', async () => {
  let count = 0;
  const t = setup(async () => {
    if (++count === 1) throw new SyncError('rate', 'retry', 12000);
    throw new SyncError('access', 'blocked');
  });
  t.queue.request(true);
  await t.advance(0);
  t.queue.request(true);
  await t.advance(11999);
  assert.equal(count, 1);
  await t.advance(1);
  assert.equal(count, 2);
  t.queue.request(true);
  await t.advance(12000);
  assert.equal(count, 2);
  t.queue.dispose();
});

void test('opening, reconnection and foreground checks coalesce, poll every minute for running timers and five while idle', async () => {
  let checks = 0,
    allowed = true;
  const t = setup(
    async () => {
      checks++;
      return false;
    },
    () => allowed,
  );
  t.queue.watch(false, true);
  t.queue.watch(false, true);
  await t.advance(0);
  assert.equal(checks, 1);
  await t.advance(299999);
  t.queue.watch(false);
  assert.equal(checks, 1);
  await t.advance(1);
  assert.equal(checks, 2);
  t.queue.watch(true);
  await t.advance(59999);
  assert.equal(checks, 2);
  await t.advance(1);
  assert.equal(checks, 3);
  allowed = false;
  t.queue.watch(true, true);
  t.queue.request(true);
  await t.advance(600000);
  assert.equal(checks, 3);
  allowed = true;
  t.queue.watch(true, true);
  await t.advance(0);
  assert.equal(checks, 4);
  t.queue.watch(false);
  await t.advance(299999);
  assert.equal(checks, 4);
  await t.advance(1);
  assert.equal(checks, 5);
  t.queue.dispose();
  await t.advance(600000);
  assert.equal(checks, 5);
});
void test('wake storms and poll ticks during an upload never start concurrent or redundant sync', async () => {
  let count = 0,
    release;
  const gate = new Promise((r) => {
    release = r;
  });
  const t = setup(async () => {
    count++;
    await gate;
    return false;
  });
  t.queue.watch(true, true);
  await t.advance(120000);
  t.queue.watch(true, true);
  release();
  await t.flush();
  await t.advance(59999);
  assert.equal(count, 1);
  await t.advance(1);
  assert.equal(count, 2);
  t.queue.dispose();
});

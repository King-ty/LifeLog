import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SKIP_WAITING_MESSAGE,
  watchServiceWorkerUpdates,
} from '../../lib/platform/web-updates.ts';

function fakeWorker(state) {
  const events = new EventTarget();
  return {
    state,
    messages: [],
    postMessage(message) {
      this.messages.push(message);
    },
    addEventListener: events.addEventListener.bind(events),
    removeEventListener: events.removeEventListener.bind(events),
    transition(next) {
      this.state = next;
      events.dispatchEvent(new Event('statechange'));
    },
  };
}

function harness({
  controlled = true,
  waiting = false,
  failRegister = false,
} = {}) {
  const containerEvents = new EventTarget();
  const registrationEvents = new EventTarget();
  const registration = {
    active: controlled ? fakeWorker('activated') : null,
    waiting: waiting ? fakeWorker('installed') : null,
    installing: null,
    updates: 0,
    async update() {
      this.updates++;
    },
    addEventListener:
      registrationEvents.addEventListener.bind(registrationEvents),
    removeEventListener:
      registrationEvents.removeEventListener.bind(registrationEvents),
    findUpdate(worker) {
      this.installing = worker;
      registrationEvents.dispatchEvent(new Event('updatefound'));
    },
  };
  const container = {
    controller: controlled ? {} : null,
    urls: [],
    async register(url, options) {
      this.urls.push([url, options]);
      if (failRegister) throw new Error('blocked');
      return registration;
    },
    addEventListener: containerEvents.addEventListener.bind(containerEvents),
    removeEventListener:
      containerEvents.removeEventListener.bind(containerEvents),
    changeController() {
      this.controller = {};
      containerEvents.dispatchEvent(new Event('controllerchange'));
    },
  };
  const timers = new Map();
  let nextTimer = 1;
  let visibleListener = null;
  let visibleStops = 0;
  let clock = 1000;
  const state = {
    ready: [],
    reloads: 0,
    dirty: false,
    autoApply: false,
  };
  const watcher = watchServiceWorkerUpdates({
    container,
    url: 'https://example.test/app/sw.js',
    reload: () => state.reloads++,
    canReload: () => !state.dirty,
    onChange: (value) => state.ready.push(value),
    shouldAutoApply: () => state.autoApply,
    subscribeVisible: (listener) => {
      visibleListener = listener;
      return () => visibleStops++;
    },
    minCheckIntervalMs: 60_000,
    activationTimeoutMs: 4000,
    now: () => clock,
    setTimer: (fn, ms) => {
      const id = nextTimer++;
      timers.set(id, { fn, ms });
      return id;
    },
    clearTimer: (id) => timers.delete(id),
  });
  return {
    container,
    registration,
    state,
    watcher,
    timers,
    tick: (ms) => (clock += ms),
    becomeVisible: () => visibleListener?.(),
    visibleStops: () => visibleStops,
  };
}

const flush = () => new Promise((done) => setTimeout(done, 0));

void test('the very first install never prompts or reloads when the worker first claims the page', async () => {
  const h = harness({ controlled: false });
  await flush();
  const worker = fakeWorker('installing');
  h.registration.findUpdate(worker);
  // Even if clients.claim() sets controller before statechange is observed,
  // a first install has no active worker and must not prompt.
  h.container.controller = {};
  worker.transition('installed');
  h.container.changeController();
  assert.deepEqual(h.state.ready, []);
  assert.equal(h.state.reloads, 0);
  // A later controller change is a real update and follows the normal rule.
  h.container.changeController();
  assert.equal(h.state.reloads, 1);
  h.watcher.dispose();
});

void test('an update installed over an active controller reports ready once', async () => {
  const h = harness();
  await flush();
  assert.deepEqual(h.container.urls, [
    ['https://example.test/app/sw.js', { scope: './' }],
  ]);
  const worker = fakeWorker('installing');
  h.registration.findUpdate(worker);
  worker.transition('installing');
  worker.transition('installed');
  h.registration.findUpdate(fakeWorker('installed'));
  assert.deepEqual(h.state.ready, [true]);
  h.watcher.dispose();
});

void test('a worker already waiting at page load reports ready immediately', async () => {
  const h = harness({ waiting: true });
  await flush();
  assert.deepEqual(h.state.ready, [true]);
  h.watcher.apply();
  assert.deepEqual(h.registration.waiting.messages, [
    { type: SKIP_WAITING_MESSAGE },
  ]);
  h.container.changeController();
  h.container.changeController();
  assert.equal(h.state.reloads, 1);
  assert.equal(h.timers.size, 0, 'fallback timer cleared after reload');
});

void test('apply reloads via fallback if controllerchange never arrives, and respects unsaved drafts', async () => {
  const h = harness({ waiting: true });
  await flush();
  h.state.dirty = true;
  h.watcher.apply();
  assert.deepEqual(h.registration.waiting.messages, []);
  assert.equal(h.state.reloads, 0);
  h.state.dirty = false;
  h.watcher.apply();
  h.watcher.apply();
  assert.equal(h.registration.waiting.messages.length, 1);
  const [timer] = [...h.timers.values()];
  assert.equal(timer.ms, 4000);
  timer.fn();
  assert.equal(h.state.reloads, 1);
});

void test('a controller change from another tab reloads only when this tab has no drafts', async () => {
  const idle = harness();
  await flush();
  idle.container.changeController();
  assert.equal(idle.state.reloads, 1);

  const dirty = harness();
  await flush();
  dirty.state.dirty = true;
  dirty.container.changeController();
  assert.equal(dirty.state.reloads, 0);
  assert.deepEqual(dirty.state.ready, [true]);
  dirty.state.dirty = false;
  dirty.watcher.apply();
  assert.equal(
    dirty.state.reloads,
    1,
    'no waiting worker left, reload directly',
  );
});

void test('returning to a long-lived tab checks for updates at most once per interval', async () => {
  const h = harness();
  await flush();
  h.becomeVisible();
  assert.equal(h.registration.updates, 0);
  h.tick(60_000);
  h.becomeVisible();
  h.becomeVisible();
  assert.equal(h.registration.updates, 1);
  h.tick(60_000);
  h.becomeVisible();
  assert.equal(h.registration.updates, 2);
});

void test('after a manual reload, a ready update activates automatically unless drafts are unsaved', async () => {
  const waiting = harness({ waiting: true });
  waiting.state.autoApply = true;
  await flush();
  assert.deepEqual(waiting.state.ready, [], 'no prompt needed after reload');
  assert.deepEqual(waiting.registration.waiting.messages, [
    { type: SKIP_WAITING_MESSAGE },
  ]);
  waiting.container.changeController();
  assert.equal(waiting.state.reloads, 1);

  const installing = harness();
  installing.state.autoApply = true;
  await flush();
  const worker = fakeWorker('installing');
  installing.registration.findUpdate(worker);
  worker.transition('installed');
  assert.deepEqual(installing.state.ready, []);
  assert.deepEqual(worker.messages, [{ type: SKIP_WAITING_MESSAGE }]);
  installing.container.changeController();
  assert.equal(installing.state.reloads, 1);

  const dirty = harness({ waiting: true });
  dirty.state.autoApply = true;
  dirty.state.dirty = true;
  await flush();
  assert.deepEqual(dirty.state.ready, [true], 'unsaved drafts still prompt');
  assert.deepEqual(dirty.registration.waiting.messages, []);
});

void test('registration failures stay silent and dispose stops later callbacks', async () => {
  const failed = harness({ failRegister: true });
  await flush();
  assert.deepEqual(failed.state.ready, []);
  failed.watcher.dispose();

  const h = harness({ waiting: true });
  h.watcher.dispose();
  await flush();
  assert.deepEqual(h.state.ready, []);
  h.watcher.apply();
  h.container.changeController();
  assert.equal(h.state.reloads, 0);
  assert.equal(h.visibleStops(), 1);
});

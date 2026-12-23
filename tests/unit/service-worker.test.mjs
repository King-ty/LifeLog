import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const template = await readFile(
  new URL('../../public/sw.js', import.meta.url),
  'utf8',
);
const origin = 'https://lifelog-qa.invalid';
function fixture(basePath = '/') {
  const workerUrl = new URL(basePath + 'sw.js', origin).href;
  const stores = new Map(),
    listeners = new Map(),
    calls = [];
  let online = true,
    rejectPath = '',
    claims = 0;
  const key = (request) =>
    new URL(typeof request === 'string' ? request : request.url, origin).href;
  const fetchResource = async (request) => {
    const url = key(request);
    calls.push(url);
    if (!online || new URL(url).pathname === rejectPath)
      throw Error('Synthetic unavailable resource');
    return new Response(
      url.endsWith('/calendar.js') ? 'calendar-module' : 'shell-or-asset',
    );
  };
  const caches = {
    async open(name) {
      if (!stores.has(name)) stores.set(name, new Map());
      const files = stores.get(name);
      return {
        async match(request) {
          return files.get(key(request))?.clone();
        },
        async addAll(requests) {
          const responses = await Promise.all(requests.map(fetchResource));
          requests.forEach((request, index) =>
            files.set(key(request), responses[index]),
          );
        },
      };
    },
    async keys() {
      return [...stores.keys()];
    },
    async delete(name) {
      return stores.delete(name);
    },
  };
  vm.runInNewContext(
    template
      .replace('__LIFELOG_BUILD__', 'qa')
      .replace(
        '/* LIFELOG_PRECACHE */ []',
        '["assets/calendar.js", "assets/notes.js"]',
      ),
    {
      self: {
        location: new URL(workerUrl),
        clients: {
          async claim() {
            claims++;
          },
        },
        addEventListener: (name, listener) => listeners.set(name, listener),
      },
      caches,
      fetch: fetchResource,
      URL,
      Response,
      Request: class extends Request {
        constructor(url, options) {
          super(new URL(url, origin), options);
        }
      },
    },
  );
  async function lifecycle(name) {
    const pending = [];
    listeners.get(name)({ waitUntil: (promise) => pending.push(promise) });
    await Promise.all(pending);
  }
  function request(path, options = {}) {
    /** @type {Promise<Response> | undefined} */
    let response;
    listeners.get('fetch')({
      request: {
        url: new URL(
          basePath.replace(/\/$/, '') + '/' + path.replace(/^\//, ''),
          origin,
        ).href,
        method: 'GET',
        mode: 'cors',
        headers: new Headers(),
        ...options,
      },
      respondWith: (promise) => {
        response = promise;
      },
    });
    return response;
  }
  return {
    stores,
    calls,
    lifecycle,
    request,
    claims: () => claims,
    offline: () => {
      online = false;
    },
    reject: (path) => {
      rejectPath = new URL(path, origin).pathname;
    },
  };
}

for (const base of ['/', '/LifeLog/']) {
  void test(`offline first visits can open all lazy panels and the shell under ${base}`, async () => {
    const f = fixture(base);
    await f.lifecycle('install');
    f.offline();
    assert.equal(
      await (await f.request('assets/calendar.js')).text(),
      'calendar-module',
    );
    assert.equal((await f.request('assets/notes.js')).status, 200);
    assert.equal(
      (await f.request('?reminders=1', { mode: 'navigate' })).status,
      200,
    );
    assert.equal((await f.request('favicon.svg?v=e1')).status, 200);
    assert.equal(
      f.calls.filter((url) => url.endsWith('/assets/calendar.js')).length,
      1,
    );
    assert.ok(
      f.calls.every((url) => new URL(url).pathname.startsWith(base)),
      'precache stays inside the worker scope',
    );
  });
}
void test('a failed precache never deletes or activates over the previous app cache', async () => {
  const f = fixture();
  f.stores.set('timeflow-app-old', new Map([['old', new Response('old app')]]));
  f.reject('/assets/notes.js');
  await assert.rejects(f.lifecycle('install'), /unavailable/);
  assert.ok(f.stores.has('timeflow-app-old'));
  assert.equal(f.claims(), 0);
});
void test('activation only removes obsolete LifeLog shell caches', async () => {
  const f = fixture();
  f.stores.set('unrelated-user-cache', new Map());
  f.stores.set('timeflow-app-old', new Map());
  await f.lifecycle('install');
  await f.lifecycle('activate');
  assert.ok(f.stores.has('unrelated-user-cache'));
  assert.ok(!f.stores.has('timeflow-app-old'));
  assert.ok(f.stores.has('timeflow-app-v5-qa'));
  assert.equal(f.claims(), 1);
});
void test('API, authenticated, foreign-origin, out-of-scope and non-public data requests bypass shell caching', async () => {
  const f = fixture('/LifeLog/');
  for (const path of [
    'api/records',
    'oauth',
    'personal.json',
    'https://api.github.com/repos/example/data',
    origin + '/other-repo/assets/calendar.js',
  ])
    assert.equal(f.request(path), undefined);
  assert.equal(
    f.request('assets/calendar.js', {
      headers: new Headers({ Authorization: 'synthetic-not-a-credential' }),
    }),
    undefined,
  );
  assert.equal(f.request('assets/calendar.js', { method: 'POST' }), undefined);
  assert.equal(f.calls.length, 0);
});

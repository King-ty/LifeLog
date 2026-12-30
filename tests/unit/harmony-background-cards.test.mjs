// Native coordinator behavior with explicit host failures; device execution is separate.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
const source = fs.readFileSync(
  new URL(
    '../../harmonyos/entry/src/main/ets/host/BackgroundCards.ets',
    import.meta.url,
  ),
  'utf8',
);
const compiled = ts.transpileModule(
  source.replace(/^import .*;\n/gm, '').replaceAll('export ', ''),
  {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
    },
  },
).outputText;
function fixture() {
  const state = {
    pending: { id: 'synthetic' },
    commits: 0,
    ack: 0,
    publishes: 0,
    failure: '',
    error: '',
    meta: {},
    nextId: 0,
  };
  class Cards {
    accept() {
      return true;
    }
    mutation() {
      return state.pending;
    }
    acknowledge() {
      if (state.failure === 'ack') throw Error('storage.busy');
      state.ack++;
      state.pending = null;
    }
    awaitingReview() {
      return false;
    }
    locale() {
      return 'en';
    }
    setError(s) {
      state.error = s;
    }
    refresh() {
      return Promise.resolve();
    }
    publish() {
      state.publishes++;
      return Promise.resolve();
    }
  }
  class Store {
    read() {
      return { meta: state.meta, version: 'generation' };
    }
    commit() {
      if (state.failure === 'write') throw Error('storage.write');
      state.commits++;
      return { version: 'saved' };
    }
  }
  const Coordinator = vm.runInNewContext(compiled + '\nBackgroundCards;', {
    WorkspaceFiles: Store,
    QuickCards: Cards,
    util: { generateRandomUUID: () => String(++state.nextId) },
    url: { URL },
    i18n: { getTimeZone: () => ({ getID: () => 'UTC' }) },
    hilog: { info() {}, error() {} },
    runtime: {
      initialize() {},
      prepare() {
        if (state.failure === 'invalid') throw Error('invalid target');
        return '{}';
      },
      timerBridge() {
        return JSON.stringify({ view: {} });
      },
    },
    Date,
    JSON,
    Error,
    setTimeout: (callback) => setImmediate(() => callback()),
  });
  return { state, run: () => new Coordinator('/synthetic').run('action') };
}
void test('Harmony coordinator retains requests on failed disk writes, then saves before acknowledging', async () => {
  const f = fixture();
  f.state.failure = 'write';
  await f.run();
  assert.ok(f.state.pending);
  assert.equal(f.state.ack, 0);
  assert.equal(f.state.commits, 0);
  assert.ok(f.state.error);
  f.state.failure = '';
  await f.run();
  assert.equal(f.state.pending, null);
  assert.equal(f.state.commits, 1);
  assert.equal(f.state.ack, 1);
  assert.equal(f.state.error, '');
});
void test('Harmony coordinator drops invalid business targets but retains requests when ack is busy', async () => {
  const f = fixture();
  f.state.failure = 'invalid';
  await f.run();
  assert.equal(f.state.pending, null);
  assert.equal(f.state.commits, 0);
  assert.ok(f.state.error);
  const g = fixture();
  g.state.failure = 'ack';
  await g.run();
  assert.ok(g.state.pending);
  assert.equal(g.state.ack, 0);
  assert.equal(g.state.commits, 8);
  assert.ok(g.state.error);
});

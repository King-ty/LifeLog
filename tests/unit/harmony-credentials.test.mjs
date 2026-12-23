// Execute the host credential code, with the SDK permission rule modeled by
// an Asset Store mock. Device encryption/permissions still require P70 QA.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

const source = fs.readFileSync(
  new URL(
    '../../harmonyos/entry/src/main/ets/host/Credentials.ets',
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
const value = {
  key: 'github:qa/repo:qa',
  token: 'synthetic-only',
  generation: 'first',
  remembered: true,
};
function fixture() {
  let stored,
    deny = false;
  const logs = [];
  const fail = (code) => {
    throw Object.assign(new Error('sensitive SDK detail'), { code });
  };
  const Tag = Object.fromEntries(
    [
      'ALIAS',
      'SECRET',
      'ACCESSIBILITY',
      'SYNC_TYPE',
      'IS_PERSISTENT',
      'CONFLICT_RESOLUTION',
      'RETURN_TYPE',
    ].map((key) => [key, key]),
  );
  const asset = {
    Tag,
    ReturnType: { ALL: 0 },
    Accessibility: { DEVICE_UNLOCKED: 2 },
    SyncType: { NEVER: 0 },
    ConflictResolution: { OVERWRITE: 1 },
    ErrorCode: { NOT_FOUND: 24000002 },
    addSync(attrs) {
      if (deny || attrs.has(Tag.IS_PERSISTENT)) fail(201);
      assert.equal(attrs.get(Tag.ACCESSIBILITY), 2);
      assert.equal(attrs.get(Tag.SYNC_TYPE), 0);
      assert.equal(attrs.get(Tag.CONFLICT_RESOLUTION), 1);
      stored = new Map(attrs);
    },
    querySync(query) {
      assert.equal(query.get(Tag.RETURN_TYPE), 0);
      if (deny) fail(24000005);
      if (!stored) fail(24000002);
      assert.deepEqual(query.get(Tag.ALIAS), stored.get(Tag.ALIAS));
      return [new Map(stored)];
    },
    removeSync(query) {
      if (deny) fail(201);
      if (!stored) fail(24000002);
      assert.deepEqual(query.get(Tag.ALIAS), stored.get(Tag.ALIAS));
      stored = undefined;
    },
  };
  const NativeCredentials = vm.runInNewContext(compiled + '\nCredentials;', {
    asset,
    Map,
    Uint8Array,
    JSON,
    util: {
      TextEncoder: class {
        encodeInto(text) {
          return new TextEncoder().encode(text);
        }
      },
      TextDecoder: {
        create: () => ({
          decodeToString: (bytes) => new TextDecoder().decode(bytes),
        }),
      },
    },
    hilog: { error: (...args) => logs.push(args) },
  });
  return {
    credentials: new NativeCredentials(),
    reopen: () => new NativeCredentials(),
    logs,
    deny: (value) => {
      deny = value;
    },
    corrupt: () => {
      stored.set(Tag.SECRET, new TextEncoder().encode('{bad json'));
    },
  };
}
void test('Harmony credentials save without privileged persistence, survive reopen, overwrite and clear', () => {
  const f = fixture();
  assert.equal(f.credentials.read(), null);
  f.credentials.write(value);
  assert.deepEqual(f.reopen().read(), value);
  const changed = {
    ...value,
    token: 'synthetic-replacement',
    generation: 'second',
  };
  f.credentials.write(changed);
  assert.deepEqual(f.reopen().read(), changed);
  f.credentials.write({ ...changed, remembered: false });
  assert.equal(f.reopen().read(), null);
  f.credentials.write({ ...changed, token: '' });
  assert.deepEqual(f.logs, []);
});
void test('Harmony permission and locked-store errors preserve the old credential and only log numeric codes', () => {
  const f = fixture();
  f.credentials.write(value);
  f.deny(true);
  assert.throws(
    () => f.credentials.write({ ...value, token: 'replacement' }),
    /mobile.credential/,
  );
  assert.throws(
    () => f.credentials.write({ ...value, token: '' }),
    /mobile.credential/,
  );
  assert.throws(() => f.credentials.read(), /mobile.credential/);
  f.deny(false);
  assert.deepEqual(f.reopen().read(), value);
  assert.deepEqual(
    f.logs.map((entry) => entry.slice(-2)),
    [
      ['write', 201],
      ['write', 201],
      ['read', 24000005],
    ],
  );
  assert.ok(!JSON.stringify(f.logs).includes('sensitive SDK detail'));
  assert.ok(!JSON.stringify(f.logs).includes(value.token));
});
void test('Harmony oversized writes and corrupted reads fail without replacing or clearing the asset', () => {
  const f = fixture();
  f.credentials.write(value);
  assert.throws(
    () => f.credentials.write({ ...value, token: 'x'.repeat(1024) }),
    /mobile.credential/,
  );
  assert.deepEqual(f.reopen().read(), value);
  f.corrupt();
  assert.throws(() => f.reopen().read(), /mobile.credential/);
  assert.equal(f.logs.at(-1).at(-1), 0);
});

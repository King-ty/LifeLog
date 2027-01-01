// Connection metadata must not require history, a network request or actual
// credentials. The test fixture uses the ephemeral in-process vault.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { nativeWorkspace } from './fixtures/native-workspace.mjs';
const { root, call, run, state, portable, close } = await nativeWorkspace();
const marker = 'synthetic-only-value';
function remote(...args) {
  const r = run('remote', ...args);
  assert.match(r.stderr, /\[lifelog-cli\] native/);
  assert.doesNotMatch(
    r.stderr,
    /workspace_(?:commit|record|read|select|entry_sync)\b|git_cache/,
  );
  assert.ok(!r.stderr.includes(marker) && !r.stdout.includes(marker));
  return r;
}
function ok(git, ...args) {
  const r = remote(...args);
  assert.equal(r.status, 0, r.stderr);
  if (git) assert.doesNotMatch(r.stderr, /credential_/);
  return JSON.parse(r.stdout);
}
async function fail(code, ...args) {
  const initial = await state();
  const r = remote(...args);
  assert.equal(r.status, 2, r.stderr);
  assert.ok(r.stderr.includes(code));
  assert.equal(await state(), initial);
}
try {
  call('init');
  call(
    'add',
    '--from',
    '2026-01-01T00:01',
    '--to',
    '2026-01-01T00:02',
    '--text',
    'Synthetic',
  );
  const original = await portable();
  assert.equal(ok(true, 'show').credentials, 'none');
  const path = join(root, '临时.git');
  const folder = ok(
    true,
    'set',
    path,
    '--branch',
    'logs/日记',
    '--token',
    marker,
  );
  assert.deepEqual(folder, {
    remote: path + '#logs/日记',
    kind: 'path',
    branch: 'logs/日记',
    credentials: 'git-transport',
  });
  assert.equal(ok(true).remote, folder.remote);
  const first = JSON.parse(await state());
  ok(true, 'set', path, '--branch', 'logs/日记');
  assert.equal(
    JSON.parse(await state()).connectionRevision,
    first.connectionRevision,
  );
  const ssh = 'git@git.example.invalid:journal.git';
  assert.equal(ok(true, 'set', ssh).remote, ssh + '#main');
  assert.equal(ok(true, 'forget-token').credentials, 'cleared');
  assert.equal(ok(true, 'show').kind, 'url');
  const https = 'https://git.example.invalid/workspace.git';
  assert.equal(ok(true, 'set', https).kind, 'url');
  for (const bad of [
    'https://' + marker + '@git.example.invalid/a.git',
    'ssh://u:' + marker + '@git.example.invalid/a.git',
    'https://example.invalid/a?token=' + marker,
    'file:///example',
  ]) {
    await fail('sync.invalidConnection', 'set', bad);
  }
  await fail(
    'sync.invalidConnection',
    'set',
    'Example/Journal',
    '--branch',
    'bad..ref',
  );
  await fail('sync.tokenRequired', 'set', 'Example/Journal');
  const hosted = ok(
    false,
    'set',
    'Example/Journal',
    '--remember',
    'false',
    '--token',
    marker,
  );
  assert.match(hosted.credentials, /^unremembered/);
  assert.equal(hosted.remote, 'github:example/journal#main');
  const show = ok(false, 'show');
  assert.equal(show.credentialKey, 'github:example/journal:main');
  assert.equal(show.credentials, 'token-required');
  assert.equal(
    ok(false, 'set', 'git@gitee.com:Example_one/Data.git', '--token', marker)
      .credentials,
    'stored',
  );
  assert.equal(ok(false, 'show').remote, 'gitee:example_one/data#main');
  assert.equal(ok(false, 'forget-token').credentials, 'cleared');
  const withArgs = ok(
    false,
    'set',
    'selected',
    '--provider',
    'github',
    '--owner',
    'Team',
    '--repo',
    'Book',
    '--remember',
    'false',
  );
  assert.equal(withArgs.remote, 'github:team/book#main');
  assert.ok(!(await state()).includes(marker));
  assert.deepEqual(await portable(), original);
  console.log(
    'Native connection settings validated file, SSH and hosted targets, vault boundaries and revision changes',
  );
} finally {
  await close();
}

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, utimes, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  hostBinaryCandidates,
  resolveHostBinary,
  hostBinaryName,
} from '../../legacy/cli/shared/host-resolver.ts';

void test('host binary candidates honour explicit/env, adjacent installs and repo builds in order', () => {
  for (const [arch, target] of [
    ['arm64', 'macos-arm64'],
    ['x64', 'macos-x64'],
  ]) {
    const list = hostBinaryCandidates({
      explicit: '/opt/x/lifelog-host',
      env: { LIFELOG_HOST_BIN: '/opt/env/lifelog-host' },
      execPath: '/opt/lifelog/bin/lifelog',
      resourcesDir: '/opt/lifelog/res',
      repoRoot: '/src/LifeLog',
      platform: 'darwin',
      arch,
      realpath: (p) => p,
    });
    assert.deepEqual(list, [
      '/opt/x/lifelog-host',
      '/opt/env/lifelog-host',
      '/opt/lifelog/bin/lifelog-host',
      `/opt/lifelog/bin/lifelog-host-${target}`,
      '/opt/lifelog/bin/cli/lifelog-host',
      `/opt/lifelog/bin/cli/lifelog-host-${target}`,
      '/opt/lifelog/res/lifelog-host',
      `/opt/lifelog/res/lifelog-host-${target}`,
      '/opt/lifelog/res/cli/lifelog-host',
      `/opt/lifelog/res/cli/lifelog-host-${target}`,
      '/Applications/LifeLog.app/Contents/Resources/cli/lifelog-host',
      '/Applications/LifeLog.app/Contents/Resources/lifelog-host',
      '/src/LifeLog/native/cli-host/target/release/lifelog-host',
      '/src/LifeLog/native/cli-host/target/debug/lifelog-host',
    ]);
  }
  assert.ok(
    hostBinaryCandidates({
      platform: 'win32',
      env: {},
      repoRoot: '/r',
      execPath: 'C:/tools/lifelog.exe',
      realpath: () => {
        throw new Error('missing');
      },
    }).every((p) => p.endsWith('.exe')),
  );
});

void test('symlinked CLI executables resolve the host inside the GUI bundle', () => {
  const list = hostBinaryCandidates({
    env: {},
    execPath: '/Users/example/.local/bin/lifelog',
    repoRoot: '/nonexistent',
    platform: 'darwin',
    arch: 'arm64',
    realpath: (p) =>
      p === '/Users/example/.local/bin/lifelog'
        ? '/Applications/QA/LifeLog.app/Contents/Resources/cli/lifelog'
        : p,
  });
  const idx = list.indexOf(
    '/Applications/QA/LifeLog.app/Contents/Resources/cli/lifelog-host',
  );
  assert.ok(idx > -1);
  assert.ok(
    idx <
      list.indexOf(
        '/Applications/LifeLog.app/Contents/Resources/cli/lifelog-host',
      ),
  );
});

void test('source commands use the newest host in their checkout and preserve explicit overrides', async (t) => {
  const repoRoot = await mkdtemp(join(tmpdir(), 'lifelog-host-test-'));
  t.after(() => rm(repoRoot, { recursive: true, force: true }));
  const project = join(repoRoot, 'native/cli-host');
  const name = hostBinaryName();
  const debug = join(project, 'target/debug', name),
    release = join(project, 'target/release', name);
  const adjacent = join(repoRoot, name);
  const opts = { repoRoot, execDir: repoRoot, env: {} };
  for (const profile of ['debug', 'release'])
    await mkdir(join(project, 'target', profile), { recursive: true });
  for (const file of [adjacent, debug, release])
    await writeFile(file, 'fixture');
  assert.equal(resolveHostBinary(opts), adjacent);
  await writeFile(join(project, 'Cargo.toml'), '');
  await utimes(release, 100, 100);
  await utimes(debug, 200, 200);
  assert.equal(resolveHostBinary(opts), debug);
  await utimes(release, 300, 300);
  assert.equal(resolveHostBinary(opts), release);
  assert.equal(
    resolveHostBinary({ ...opts, env: { LIFELOG_HOST_BIN: debug } }),
    debug,
  );
  assert.equal(resolveHostBinary({ ...opts, explicit: adjacent }), adjacent);
  assert.equal(
    resolveHostBinary({ ...opts, explicit: join(repoRoot, 'missing') }),
    null,
  );
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { hostBinaryCandidates } from '../../cli/shared/host-resolver.ts';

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

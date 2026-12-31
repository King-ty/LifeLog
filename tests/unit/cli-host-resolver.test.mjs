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
      execDir: '/opt/lifelog/bin',
      resourcesDir: '/opt/lifelog/res',
      repoRoot: '/src/LifeLog',
      platform: 'darwin',
      arch,
    });
    assert.deepEqual(list, [
      '/opt/x/lifelog-host',
      '/opt/env/lifelog-host',
      '/opt/lifelog/bin/lifelog-host',
      `/opt/lifelog/bin/lifelog-host-${target}`,
      '/opt/lifelog/res/lifelog-host',
      `/opt/lifelog/res/lifelog-host-${target}`,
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
      execDir: '/b',
    }).every((p) => !p.endsWith('lifelog-host')),
  );
});

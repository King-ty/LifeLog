import test from 'node:test';
import assert from 'node:assert/strict';
import { hostBinaryCandidates } from '../../cli/shared/host-resolver.ts';

void test('host binary candidates honour explicit/env, adjacent installs and repo builds in order', () => {
  const list = hostBinaryCandidates({
    explicit: '/opt/x/lifelog-host',
    env: { LIFELOG_HOST_BIN: '/opt/env/lifelog-host' },
    execDir: '/opt/lifelog/bin',
    resourcesDir: '/opt/lifelog/res',
    repoRoot: '/src/LifeLog',
    platform: 'darwin',
    arch: process.arch,
  });
  assert.deepEqual(list, [
    '/opt/x/lifelog-host',
    '/opt/env/lifelog-host',
    '/opt/lifelog/bin/lifelog-host',
    ...(process.arch === 'arm64'
      ? ['/opt/lifelog/bin/lifelog-host-macos-arm64']
      : []),
    '/opt/lifelog/res/lifelog-host',
    ...(process.arch === 'arm64'
      ? ['/opt/lifelog/res/lifelog-host-macos-arm64']
      : []),
    '/Applications/LifeLog.app/Contents/Resources/lifelog-host',
    '/src/LifeLog/native/cli-host/target/release/lifelog-host',
    '/src/LifeLog/native/cli-host/target/debug/lifelog-host',
  ]);
  assert.ok(
    hostBinaryCandidates({
      platform: 'win32',
      env: {},
      repoRoot: '/r',
      execDir: '/b',
    }).every((p) => !p.endsWith('lifelog-host')),
  );
});

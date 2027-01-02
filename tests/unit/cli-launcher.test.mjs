import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  copyFile,
  mkdir,
  mkdtemp,
  readdir,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

void test('checkout CLI fails closed when its own Rust executable is missing', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'lifelog-launcher-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const dir = join(root, 'cli');
  await mkdir(dir);
  const script = join(dir, 'lifelog.mjs');
  await copyFile(new URL('../../cli/lifelog.mjs', import.meta.url), script);
  await writeFile(
    join(dir, 'main.mjs'),
    'export const main = () => process.exit(77);',
  );
  const workspace = join(root, 'workspace');
  // Execute from the real checkout. A CWD search could find an unrelated CLI.
  const result = spawnSync(
    process.execPath,
    [script, '--path', workspace, 'init'],
    {
      encoding: 'utf8',
      env: { ...process.env, LIFELOG_HOST_EPHEMERAL_VAULT: '1' },
    },
  );
  assert.equal(result.status, 1);
  assert.equal(result.stdout, '');
  assert.match(result.stderr, /npm run cli:dev-build/);
  assert.ok(!result.stderr.includes(root));
  assert.deepEqual(await readdir(root), ['cli']);
});

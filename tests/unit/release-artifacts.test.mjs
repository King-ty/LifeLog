import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  expectedFiles,
  verifyAssets,
} from '../../scripts/check-release-assets.mjs';

void test('only versioned packages and checked standalone artifacts enter the release manifest', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'lifelog-assets-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const version = '1.0.2';
  const verify = () => verifyAssets(dir, version);
  const names = expectedFiles(version);
  const write = (name, data) => writeFile(join(dir, name), data);
  const sha = (s) => createHash('sha256').update(s).digest('hex');
  for (const name of names) {
    const base = name.replace(/\.sha256$/, '');
    await write(name, base === name ? base : sha(base) + '  ' + base + '\n');
  }
  await assert.rejects(verifyAssets(dir, '1.0.3'), /missing package/);
  await write('upgrade-release.json', '{}');
  await assert.rejects(verify, /Unexpected/);
  await rm(join(dir, 'upgrade-release.json'));
  await write('lifelog-linux-x64', 'wrong');
  await assert.rejects(verify, /Incorrect checksum/);
  await write('lifelog-linux-x64', 'lifelog-linux-x64');
  await verify();
  const sums = (await readFile(join(dir, 'SHA256SUMS.txt'), 'utf8'))
    .trim()
    .split('\n');
  assert.equal(sums.length, 15);
  assert.deepEqual(
    sums.map((s) => s.split('  ')[1]),
    names,
  );
  assert.ok(sums.every((line) => /^[a-f0-9]{64}  /.test(line)));
  assert.doesNotMatch(sums.join('\n'), /host-|node|\.json/);
});

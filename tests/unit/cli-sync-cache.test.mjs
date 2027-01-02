import test from 'node:test';
import assert from 'node:assert/strict';
import { appendFile, mkdtemp, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createFileSyncCache } from '../../legacy/cli/shared/sync-cache-file.ts';

void test('file sync cache dedups checkpoints, resumes across instances, tolerates torn tails and clears bodies', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'lifelog-cache-test-'));
  const a = createFileSyncCache(dir);
  assert.equal(
    await a.stage('scope', [
      ['b', '2'],
      ['a', '1'],
    ]),
    true,
  );
  assert.equal(
    await a.stage('scope', [
      ['a', '1'],
      ['c', '3'],
    ]),
    true,
  );
  assert.deepEqual(await a.download('scope'), [
    ['a', '1'],
    ['b', '2'],
    ['c', '3'],
  ]);
  // Simulate a CLI restart; a torn trailing line from an interrupted write is ignored.
  await appendFile(join(dir, (await readdir(dir))[0]), '{"broken');
  const b = createFileSyncCache(dir);
  assert.equal((await b.download('scope')).length, 3);
  await b.saveVersions({ body: '{}', checksum: 'x' });
  assert.deepEqual(await createFileSyncCache(dir).versions(), {
    body: '{}',
    checksum: 'x',
  });
  const kept = await b.write({
    key: 'k',
    blobs: [
      ['s1', 'x'.repeat(32)],
      ['s2', 'y'.repeat(32)],
    ],
  });
  assert.equal(kept.length, 2);
  assert.equal((await b.read()).key, 'k');
  assert.equal(await b.bodyBytes(), 64);
  await b.clearBodies();
  assert.equal(await b.read(), null);
  await b.finishDownload('scope');
  assert.deepEqual(await a.download('scope'), []);
});

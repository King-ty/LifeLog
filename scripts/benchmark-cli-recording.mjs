// Run with node --experimental-strip-types scripts/benchmark-cli-recording.mjs
// Fresh synthetic directories only. Results contain no file names or records.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { measureRecordingFiles } from './fixtures/recording-files.mjs';

const sizes = (process.argv[2] || '1000,10000,50000').split(',').map(Number);
const samples = Number(process.argv[3] || 5);
assert.ok(sizes.every((n) => Number.isInteger(n) && n >= 1000 && n <= 50000));
assert.ok(Number.isInteger(samples) && samples >= 1 && samples <= 25);
for (const count of sizes) {
  const row = await measureRecordingFiles(
    count,
    samples,
    async ({ root, run }) => {
      const start = [],
        stop = [];
      for (let i = 0; i < samples; i++) {
        const a = run(['start']);
        const b = run(['stop', '--keep']);
        start.push(a.ms);
        stop.push(b.ms);
        assert.equal(a.value.id, b.value.id);
        assert.ok(Date.parse(b.value.endedAt) > Date.parse(b.value.startedAt));
        const at = b.value.startedAt;
        const path = join(
          root,
          'entries',
          at.slice(0, 4),
          at.slice(5, 7),
          at.slice(8, 10) + '.json',
        );
        assert.deepEqual(
          JSON.parse(await readFile(path, 'utf8')).find(
            (e) => e.id === b.value.id,
          ),
          b.value,
        );
      }
      return { start, stop };
    },
  );
  console.log(JSON.stringify(row));
}

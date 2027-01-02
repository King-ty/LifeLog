// Synthetic long-term backup rehearsal. Nothing is read from a user's store.
import './test-core.mjs';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile, open } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { strict as assert } from 'node:assert';
import { Writable } from 'node:stream';
import { createWriteStream } from 'node:fs';
import { initialState } from '../lib/local-state.ts';
import { addEntry, uid } from '../lib/core.ts';
import { writeArchive, readArchive } from '../lib/archive-backup.ts';

const count = 330000;
const scratch = await mkdtemp(join(tmpdir(), 'lifelog-roundtrip-'));
const file = join(scratch, 'backup.zip');
const begin = performance.now();
const stamp = () => Math.round(performance.now() - begin);
const state = initialState();
const prototype = addEntry(
  state.workspace,
  {
    startedAt: '1995-01-01T00:00:00Z',
    endedAt: '1995-01-01T00:40:00Z',
    description: '合成阅读',
    timeZone: 'UTC',
  },
  uid(),
);
const text = '合成记录 '.repeat(6);
function checksum(entries) {
  const h = createHash('sha256');
  for (const entry of entries) h.update(JSON.stringify(entry)).update('\n');
  return h.digest('hex');
}
try {
  state.workspace.entries = Array.from({ length: count }, (_, i) => {
    const start = Date.UTC(1995, 0, 1) + i * 48 * 60000;
    return {
      ...prototype,
      id: 'synthetic-' + String(i).padStart(8, '0'),
      description: text + (i % 19),
      startedAt: new Date(start).toISOString(),
      endedAt: new Date(start + 40 * 60000).toISOString(),
      deletedAt: i % 101 === 0 ? '2026-01-01T00:00:00Z' : null,
    };
  });
  const hash = checksum(state.workspace.entries);
  const started = stamp();
  const manifest = await writeArchive(
    state,
    Writable.toWeb(createWriteStream(file)),
  );
  const created = stamp();
  const raw = manifest.parts.reduce((s, p) => s + p.bytes, 0);
  assert.ok(raw > 64 * 1024 * 1024);
  const handle = await open(file, 'r');
  const size = (await handle.stat()).size;
  const candidate = await readArchive(
    {
      size,
      async read(offset, length) {
        const buffer = Buffer.alloc(length);
        const { bytesRead } = await handle.read(buffer, 0, length, offset);
        assert.equal(bytesRead, length);
        return buffer;
      },
    },
    {
      put: (i, bytes) => writeFile(join(scratch, String(i)), bytes),
      get: (i) => readFile(join(scratch, String(i))),
      dispose: () => handle.close(),
    },
  );
  const restored = stamp();
  assert.equal(candidate.workspace.entries.length, count);
  assert.equal(checksum(candidate.workspace.entries), hash);
  assert.deepEqual(
    { ...candidate.workspace, entries: [] },
    { ...state.workspace, entries: [] },
  );
  console.log(
    JSON.stringify({
      count,
      raw,
      zipBytes: size,
      parts: manifest.parts.length,
      largestPart: Math.max(...manifest.parts.map((p) => p.bytes)),
      exportMs: created - started,
      restoreMs: restored - created,
      totalMs: stamp(),
      peakRSSKiB: process.resourceUsage().maxRSS,
      verified: true,
    }),
  );
  if (process.argv.includes('--browser')) {
    const { verifyBrowserArchive } =
      await import('./verify-browser-archive.mjs');
    await verifyBrowserArchive({ file, count, hash, checksum });
  }
} finally {
  await rm(scratch, { recursive: true, force: true });
}

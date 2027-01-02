import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { checkBuild } from '../../scripts/check-build.mjs';

void test('candidate gate rejects stale versions, missing lazy chunks, damaged bytes and oversized bundles', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'lifelog-build-gate-'));
  const code = 'export const value = 1;';
  const asset = (text) => ({
    path: 'entry.js',
    bytes: Buffer.byteLength(text),
    gzipBytes: gzipSync(text).length,
    sha256: createHash('sha256').update(text).digest('hex'),
    imports: [],
    dynamicImports: [],
    entry: true,
  });
  const write = (file, version = 'candidate') =>
    writeFile(
      join(dir, 'lifelog-build.json'),
      JSON.stringify({
        version,
        target: 'desktop',
        buildId: 'test',
        files: [file],
      }),
    );
  try {
    await writeFile(join(dir, 'entry.js'), code);
    await write(asset(code));
    // Even a copied public asset outside the Vite graph would ship to users.
    const accidental = join(dir, 'unused.wasm');
    await writeFile(accidental, new Uint8Array([0, 97, 115, 109]));
    await assert.rejects(
      checkBuild(dir, 'candidate'),
      /native frontend.*WebAssembly/i,
    );
    await rm(accidental);
    assert.equal((await checkBuild(dir, 'candidate')).chunks, 1);
    await assert.rejects(checkBuild(dir, 'new-version'), /version must match/);
    await write({ ...asset(code), dynamicImports: ['missing.js'] });
    await assert.rejects(
      checkBuild(dir, 'candidate'),
      /Missing imported chunk/,
    );
    await write(asset(code));
    await writeFile(join(dir, 'entry.js'), code.replace('1', '2'));
    await assert.rejects(checkBuild(dir, 'candidate'), /Hash mismatch/);
    const oversized = 'x'.repeat(500001);
    await writeFile(join(dir, 'entry.js'), oversized);
    await write(asset(oversized));
    await assert.rejects(checkBuild(dir, 'candidate'), /Chunk budget/);
    const eagerEnglish = `${code}\n// Export full JSON backup`;
    await writeFile(join(dir, 'entry.js'), eagerEnglish);
    await write(asset(eagerEnglish));
    await assert.rejects(
      checkBuild(dir, 'candidate'),
      /English catalog must load on demand/,
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

void test('native hosts do not grant script access to WebAssembly', () => {
  for (const name of ['src-tauri/tauri.conf.json', 'mobile/index.html']) {
    const source = readFileSync(
      new URL('../../' + name, import.meta.url),
      'utf8',
    );
    assert.match(source, /script-src 'self';/);
    assert.doesNotMatch(source, /'(?:wasm-)?unsafe-eval'/);
  }
});

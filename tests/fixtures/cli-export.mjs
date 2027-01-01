import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readArchive } from '../../lib/archive-backup.ts';

/** Export through the shared ZIP format and parse into a portable v1 backup
 * document (mirrors the shape the GUI restore path builds explicitly). */
export async function exportDoc(runFn, args = []) {
  const dir = await mkdtemp(join(tmpdir(), 'lifelog-cli-export-'));
  try {
    const output = join(dir, 'backup.zip');
    const result = await runFn([
      'export',
      '--format',
      'zip',
      '--output',
      output,
      ...args,
    ]);
    assert.equal(result?.status ?? 0, 0, result?.stderr);
    const parsed = await readArchive(new Blob([await readFile(output)]));
    return { format: 'timeflow-backup', version: 1, ...parsed };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

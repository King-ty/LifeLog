import test from 'node:test';
import assert from 'node:assert/strict';
import { readBackupImport, MAX_IMPORT_BYTES } from '../../lib/backup-import.ts';
import { mixedWorkspace } from '../../scripts/fixtures/mixed-workspace.mjs';
import { localBackup } from '../../lib/local-backup.ts';
import { workspaceFingerprint } from '../../lib/core.ts';

void test('the formatted 50,000-record backup exported by the UI can be imported intact', async () => {
  const w = mixedWorkspace(50000);
  const raw = JSON.stringify(localBackup(w, {}), null, 2);
  const file = new Blob([raw]);
  assert.ok(
    file.size > 20 * 1024 * 1024,
    'must exercise the previous rejection',
  );
  assert.ok(file.size < MAX_IMPORT_BYTES);
  const parsed = await readBackupImport(file);
  assert.equal(workspaceFingerprint(parsed.workspace), workspaceFingerprint(w));
  assert.equal(parsed.workspace.entries.length, 50001);
});

void test('oversized imports fail before reading, while the inclusive limit still validates contents', async () => {
  let reads = 0;
  const text = async () => {
    reads++;
    return '{}';
  };
  await assert.rejects(readBackupImport({ size: MAX_IMPORT_BYTES + 1, text }), {
    code: 'file.importTooLarge',
  });
  assert.equal(reads, 0);
  await assert.rejects(readBackupImport({ size: MAX_IMPORT_BYTES, text }));
  assert.equal(
    reads,
    1,
    'boundary input must still pass full backup validation',
  );
  await assert.rejects(readBackupImport(new Blob(['{"workspace":'])), {
    code: 'file.invalidJson',
  });
});

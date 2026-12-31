import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  scanLegacyBackup,
  scanLegacyBackupText,
  spoolRows,
} from '../../cli/shared/legacy-json.ts';

const sample = {
  format: 'timeflow-backup',
  version: 1,
  exportedAt: '2026-01-01T00:00:00.000Z',
  workspace: {
    name: '中文 "quoted" \\ backslash\nline 🍅',
    count: -1.25e2,
    flag: true,
    none: null,
    entries: Array.from({ length: 1000 }, (_, i) => ({
      id: `e${i}`,
      text: `n=${i}`,
    })),
    tags: ['a', 'b'],
  },
  recovery: { baseline: { entries: [{ id: 'b0' }, { id: 'b1' }] } },
};
const collect = async (it) => {
  const out = [];
  for await (const rows of it) out.push(...rows);
  return out;
};

void test('legacy scanner streams every entries array to spools (string and 1-byte chunks) preserving order and skeleton', async () => {
  for (const text of [
    JSON.stringify(sample),
    '\uFEFF' + JSON.stringify(sample, null, 2),
  ]) {
    const scan = await scanLegacyBackupText(text);
    try {
      assert.deepEqual(scan.skeleton.workspace.entries, []);
      assert.equal(scan.skeleton.workspace.name, sample.workspace.name);
      assert.equal(scan.skeleton.workspace.count, -125);
      assert.deepEqual(scan.skeleton.workspace.tags, ['a', 'b']);
      const rows = await collect(spoolRows(scan.spools['workspace.entries']));
      assert.equal(rows.length, 1000);
      assert.deepEqual(rows[999], [999, { id: 'e999', text: 'n=999' }]);
      const base = await collect(
        spoolRows(scan.spools['recovery.baseline.entries']),
      );
      assert.deepEqual(
        base.map((r) => r[1].id),
        ['b0', 'b1'],
      );
    } finally {
      await scan.dispose();
    }
  }
  const dir = await mkdtemp(join(tmpdir(), 'legacy-json-test-'));
  const file = join(dir, 'backup.json');
  await writeFile(file, JSON.stringify(sample, null, 2));
  const scan = await scanLegacyBackup(file);
  try {
    assert.equal(scan.spools['workspace.entries'].count, 1000);
  } finally {
    await scan.dispose();
  }
  const empty = await scanLegacyBackupText('{"workspace":{"entries":[]}}');
  try {
    assert.equal(empty.spools['workspace.entries'].count, 0);
  } finally {
    await empty.dispose();
  }
});

void test('legacy scanner rejects malformed JSON and trailing data', async () => {
  for (const bad of [
    '{"a": [1,]}',
    '{"a": 1, "b": 2} trailing',
    '{"a": 1',
    '{"a": 01}',
    '{"entries": [}',
  ])
    await assert.rejects(
      scanLegacyBackupText(bad),
      (e) => e.code === 'file.backupInvalid',
    );
});

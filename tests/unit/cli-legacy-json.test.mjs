import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  scanLegacyBackup,
  scanLegacyBackupText,
  spoolRows,
} from '../../legacy/cli/shared/legacy-json.ts';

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

void test('streaming scan keeps alignment across chunk boundaries, escaped quotes and long keys', async () => {
  const { scanLegacyBackupSource } =
    await import('../../legacy/cli/shared/legacy-json.ts');
  const longKey = 'k'.repeat(9000);
  const doc = {
    [longKey]: 'v'.repeat(12000) + ' " \\ 🍅 end',
    workspace: {
      entries: Array.from({ length: 40 }, (_, i) => ({
        id: `id-${i}`,
        text: 'a"b\\c\n ' + 'x'.repeat(300 + i * 7),
        n: -1.5e-3,
        ok: i % 2 === 0,
        nil: null,
      })),
      pad: 'z'.repeat(100000),
    },
  };
  const raw = JSON.stringify(doc);
  const bytes = Buffer.from(raw);
  for (const size of [3, 17, 1024, 65536]) {
    const chunks = (async function* () {
      for (let i = 0; i < bytes.length; i += size)
        yield bytes.subarray(i, i + size);
    })();
    const scan = await scanLegacyBackupSource(chunks);
    const rows = [];
    for await (const batch of spoolRows(scan.spools['workspace.entries']))
      rows.push(...batch);
    assert.equal(rows.length, 40);
    assert.deepEqual(rows[39][1], doc.workspace.entries[39]);
    assert.equal(scan.skeleton[longKey], doc[longKey]);
    assert.equal(scan.skeleton.workspace.pad.length, 100000);
    await scan.dispose();
  }
});

void test('a UTF-8 codepoint split at a spool page boundary survives conversion', async (t) => {
  const prefix = '[0,{"text":"';
  const text =
    'a'.repeat((1 << 20) - Buffer.byteLength(prefix) - 1) + '📖 中文';
  const scan = await scanLegacyBackupText(
    JSON.stringify({ entries: [{ text }] }),
  );
  t.after(() => scan.dispose());
  const rows = await collect(spoolRows(scan.spools.entries));
  assert.equal(rows[0][1].text.length, text.length);
  assert.ok(rows[0][1].text.endsWith('📖 中文'));
});
void test('ambiguous v1 entry sources are rejected', async () => {
  for (const raw of [
    '{"entries":[],"entries":[]}',
    '{"recovery.baseline":{"entries":[]},"recovery":{"baseline":{"entries":[]}}}',
    '{"__proto__":{"entries":[]}}',
  ])
    await assert.rejects(
      scanLegacyBackupText(raw),
      (e) => e.code === 'file.backupInvalid',
    );
});

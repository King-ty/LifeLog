import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { readArchive } from '../../lib/archive-backup.ts';
import { DAY_FEATURE } from '../../lib/entry-path.ts';
import { parseBackup } from '../../lib/backup-format.ts';

// Synthetic output from the tagged versions' own CLI export and browser-store
// backup(). IDs and creation times were replaced with stable fixture values.
// Never generate these inputs from the current workspace schema.
const fixture = (name) => resolve('tests/fixtures/legacy', name + '.json');
async function client(t) {
  const root = await mkdtemp(join(tmpdir(), 'lifelog-v1-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const ws = join(root, 'restored');
  function run(args, ok = true) {
    const bin = process.env.LIFELOG_TEST_CLI;
    const result = spawnSync(
      bin || process.execPath,
      [
        ...(bin
          ? []
          : ['--experimental-strip-types', resolve('cli/lifelog.mjs')]),
        '--path',
        ws,
        ...args,
        '--json',
      ],
      {
        encoding: 'utf8',
        env: { ...process.env, LIFELOG_HOST_EPHEMERAL_VAULT: '1' },
      },
    );
    assert.equal(result.status, ok ? 0 : 2, result.stderr || result.stdout);
    return ok && result.stdout.trim() ? JSON.parse(result.stdout) : null;
  }
  return { root, ws, run, zip: join(root, 'converted.zip') };
}
const read = async (file) => readArchive(new Blob([await readFile(file)]));
void test('large CLI ZIP members round-trip through the app reader and the CLI', async (t) => {
  const { root, zip, run } = await client(t);
  const doc = JSON.parse(await readFile(fixture('v0.4.1-cli'), 'utf8'));
  const body = 'Synthetic 🌎 中文 e\u0301\n'.repeat(28000) + 'last line';
  assert.ok(Buffer.byteLength(body) > 512 * 1024);
  doc.workspace.entries[0].description = body;
  const source = join(root, 'large.json');
  await writeFile(source, JSON.stringify(doc));
  run(['convert-backup', source, '--output', zip]);
  assert.equal((await read(zip)).workspace.entries[0].description, body);
  run(['init']);
  const restore = ['import', zip, '--replace'];
  const preview = run([...restore, '--preview']);
  run([...restore, '--expect-review', preview.version]);
  const output = join(root, 'again.zip');
  run(['export', '--format', 'zip', '--output', output]);
  assert.equal((await read(output)).workspace.entries[0].description, body);
});

void test('legacy conversion keeps UTF-8 characters split across read buffers', async (t) => {
  const { root, zip, run } = await client(t);
  const old = JSON.parse(await readFile(fixture('v0.4.1-cli'), 'utf8'));
  const text = '🙂中文 e\u0301';
  old.workspace.entries[0].description = text;
  const body = JSON.stringify(old);
  const offset = Buffer.byteLength(body.slice(0, body.indexOf(text)));
  const src = join(root, 'multi.json');
  await writeFile(src, ' '.repeat(256 * 1024 - 2 - offset) + body);
  run(['init']);
  run(['convert-backup', src, '--output', zip]);
  assert.equal((await read(zip)).workspace.entries[0].description, text);
});
for (const name of ['v0.3.0-cli', 'v0.4.1-cli', 'v0.4.1-gui']) {
  void test(
    name +
      ' converts and restores without changing IDs, instants or deletion markers',
    async (t) => {
      const { ws, zip, run } = await client(t);
      const src = fixture(name);
      const before = await readFile(src, 'utf8');
      const old = JSON.parse(before);
      assert.throws(
        () => parseBackup(old),
        (e) => e.code === 'storage.entryDay',
      );
      run(['init']);
      run(['import', src, '--replace', '--preview'], false);
      const result = run(['convert-backup', src, '--output', zip]);
      assert.equal(result.entries, old.workspace.entries.length);
      assert.equal(await readFile(src, 'utf8'), before);
      const data = await read(zip);
      assert.ok(data.workspace.manifest.requiredFeatures.includes(DAY_FEATURE));
      assert.equal(
        data.workspace.manifest.workspaceId,
        old.workspace.manifest.workspaceId,
      );
      assert.deepEqual(data.workspace.entries, old.workspace.entries);
      assert.deepEqual(data.workspace.notes, old.workspace.notes);
      if (old.recovery.baseline) {
        assert.equal(data.recovery.baselineHead, old.recovery.baselineHead);
        assert.deepEqual(
          data.recovery.baseline.entries,
          old.recovery.baseline.entries,
        );
      }
      const cmd = ['import', zip, '--replace'];
      const review = run([...cmd, '--preview']);
      assert.equal(review.preview, true);
      assert.deepEqual(run(['list']), []);
      const restored = run([...cmd, '--expect-review', review.version]);
      assert.equal(restored.version, review.version);
      assert.ok(run(['doctor']).valid);
      const exported = join(ws, '..', 'after.zip');
      run(['export', '--format', 'zip', '--output', exported]);
      const after = await read(exported);
      assert.deepEqual(after.workspace.entries, old.workspace.entries);
      assert.deepEqual(after.workspace.notes, old.workspace.notes);
      assert.equal(
        after.workspace.manifest.workspaceId,
        old.workspace.manifest.workspaceId,
      );
      if (name !== 'v0.4.1-gui')
        assert.equal(
          JSON.parse(
            await readFile(join(ws, 'entries/2025/01/31.json'), 'utf8'),
          )[0].id,
          old.workspace.entries[0].id,
        );
    },
  );
}
void test('all v1 recovery snapshots convert independently without retaining transient upload plans', async (t) => {
  const { root, zip, run } = await client(t);
  const doc = JSON.parse(await readFile(fixture('v0.4.1-gui'), 'utf8'));
  const { workspace, recovery } = doc;
  recovery.joinBackups = [
    {
      id: 'fixture-copy',
      workspace,
      baseline: recovery.baseline,
      createdAt: doc.exportedAt,
    },
  ];
  recovery.flight = {
    captured: workspace,
    sent: recovery.baseline,
    batchId: 'example-batch',
    expectedHead: 'head',
    upload: { stale: true },
  };
  const path = join(root, 'old.json');
  await writeFile(path, JSON.stringify(doc));
  run(['convert-backup', path, '--output', zip]);
  const restored = (await read(zip)).recovery;
  for (const [actual, expected] of [
    [restored.flight.captured, workspace],
    [restored.flight.sent, recovery.baseline],
    [restored.joinBackups[0].workspace, workspace],
    [restored.joinBackups[0].baseline, recovery.baseline],
  ]) {
    assert.ok(actual.manifest.requiredFeatures.includes(DAY_FEATURE));
    assert.deepEqual(actual.entries, expected.entries);
  }
  assert.equal(restored.flight.upload, undefined);
});
void test('the converter refuses invalid metadata or streamed rows and never publishes a partial output', async (t) => {
  const { root, zip, run } = await client(t);
  const input = join(root, 'invalid.json');
  const src = await readFile(fixture('v0.4.1-gui'), 'utf8');
  for (const invalidate of [
    (d) => {
      delete d.workspace.entries;
    },
    (d) => {
      d.workspace.manifest.requiredFeatures.push('unknown-feature');
    },
    (d) => {
      d.workspace.entries.push(d.workspace.entries[0]);
    },
    (d) => {
      d.recovery.baseline.entries[0].startTimeZone = 'invalid/zone';
    },
    (d) => {
      d.workspace.entries[0].categoryId = 'missing-category';
    },
    (d) => {
      d.recovery.baseline.manifest.workspaceId = 'wrong-id';
    },
  ]) {
    const value = JSON.parse(src);
    invalidate(value);
    await writeFile(input, JSON.stringify(value));
    run(['convert-backup', input, '--output', zip], false);
    assert.ok(
      !(await readdir(root)).some((f) => f.startsWith('converted.zip')),
    );
  }
});

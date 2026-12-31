import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { readBackupImport } from '../../lib/backup-import.ts';
import { toFiles } from '../../lib/core.ts';
import {
  checkD0,
  deviceFixture,
} from '../../scripts/fixtures/device-acceptance.mjs';

function prepare(cwd, id, ...versions) {
  return spawnSync(
    process.execPath,
    [
      '--experimental-strip-types',
      resolve('scripts/prepare-device-acceptance.mjs'),
      id,
      ...versions,
    ],
    { cwd, encoding: 'utf8' },
  );
}

void test('Device checklist generates restorable ZIP fixtures and an untested per-platform ledger without installers', async (t) => {
  const cwd = mkdtempSync(join(tmpdir(), 'lifelog QA '));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const id = 'QA-AW-20261231-01';
  const run = prepare(cwd, id);
  assert.equal(run.status, 0, run.stderr);
  const dir = join(cwd, 'outputs/device-acceptance', id);
  const read = (name) => readFileSync(join(dir, name));
  const file = (name) => new Blob([read(name)]);
  for (const key of ['D0', 'D1']) {
    const { workspace } = await readBackupImport(file(key + '.zip'));
    assert.deepEqual(workspace, deviceFixture(id, key));
    if (key === 'D0') {
      checkD0(workspace);
      const paths = Object.keys(toFiles(workspace)).filter((p) =>
        p.startsWith('entries/'),
      );
      assert.deepEqual(paths, ['entries/2026/09/18.json']);
    }
  }
  for (const name of [
    'invalid-truncated.zip',
    'invalid-content.zip',
    'invalid-legacy.json',
  ])
    await assert.rejects(readBackupImport(file(name)));
  const { cases } = JSON.parse(read('results.json'));
  assert.equal(cases.length, 156);
  assert.equal(
    new Set(cases.map((r) => r.id + '/' + r.platform)).size,
    cases.length,
  );
  const platforms = (id) =>
    cases
      .filter((r) => r.id === id)
      .map((r) => r.platform)
      .sort();
  const all = ['Android', 'HarmonyOS', 'Mac', 'Web', 'Windows', 'iOS'];
  for (const id of [
    'BULK-01',
    'BULK-02',
    'BULK-03',
    'BULK-04',
    'DAY-01',
    'DAY-02',
    'DAY-03',
    'SYN-09',
    'BAK-04',
    'AGT-04',
  ])
    assert.deepEqual(platforms(id), all);
  assert.deepEqual(platforms('AGT-02'), ['Linux', 'Mac', 'Windows']);
  assert.deepEqual(platforms('AGT-03'), ['Mac', 'Windows']);
  assert.deepEqual(platforms('SYN-01'), ['Android', 'Web', 'Windows']);
  assert.ok(cases.every((r) => r.status === '未测'));
  assert.deepEqual(JSON.parse(read('packages.json')), []);
  const checksums = read('SHA256SUMS').toString().trim().split('\n');
  assert.notEqual(prepare(cwd, id).status, 0);
  for (const line of checksums) {
    const [sha, name] = line.split('  ');
    assert.equal(createHash('sha256').update(read(name)).digest('hex'), sha);
  }
});

void test('Optional release check reads SHA256SUMS.txt and rejects changes and path components', (t) => {
  const cwd = mkdtempSync(join(tmpdir(), 'lifelog QA builds '));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const version = '0.0.1-preview.9';
  const dir = join(cwd, 'outputs/releases', version);
  mkdirSync(dir, { recursive: true });
  const file = 'QA sample.txt';
  const payload = Buffer.from('Synthetic file');
  const sha256 = createHash('sha256').update(payload).digest('hex');
  const sums = join(dir, 'SHA256SUMS.txt');
  writeFileSync(join(dir, file), payload);
  writeFileSync(sums, `${sha256}  ${file}\r\n`);
  const id = 'QA-AW-20261231-02';
  const run = prepare(cwd, id, version);
  assert.equal(run.status, 0, run.stderr);
  const saved = readFileSync(
    join(cwd, 'outputs/device-acceptance', id, 'packages.json'),
    'utf8',
  );
  assert.deepEqual(JSON.parse(saved), [
    { file, bytes: payload.length, sha256, version },
  ]);
  writeFileSync(join(dir, file), 'changed');
  const changed = prepare(cwd, 'QA-AW-20261231-03', version);
  assert.notEqual(changed.status, 0);
  assert.match(changed.stderr, /Package hash mismatch/);
  writeFileSync(sums, `${sha256}  ../${file}\n`);
  const invalid = prepare(cwd, 'QA-AW-20261231-04', version);
  assert.notEqual(invalid.status, 0);
  assert.match(invalid.stderr, /Expected SHA256SUMS/);
});

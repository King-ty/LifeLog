import assert from 'node:assert/strict';
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  rmSync,
  symlinkSync,
  existsSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import {
  git,
  scanSourceEntry,
  workingSource,
} from '../../scripts/source-privacy.mjs';
import { exportPublicSource } from '../../scripts/export-public-source.mjs';

const entry = (path, text, mode = '100644') => ({
  path,
  mode,
  bytes: Buffer.from(text),
});
const secret = ['github', 'pat', 'synthetic'.repeat(10)].join('_');

function repo(t) {
  const base = mkdtempSync(join(tmpdir(), 'lifelog-source-'));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const root = join(base, 'repo');
  mkdirSync(root);
  git(root, ['init', '-q']);
  git(root, ['config', 'user.name', 'Synthetic QA']);
  git(root, ['config', 'user.email', 'qa@example.invalid']);
  git(root, ['config', 'commit.gpgsign', 'false']);
  git(root, ['config', 'core.autocrlf', 'false']);
  return { base, root };
}

function commit(root) {
  git(root, ['add', '--all']);
  git(root, ['commit', '-qm', 'Synthetic fixture']);
}

await test('README screenshots require reviewed content outside app assets', () => {
  const path = 'docs/screenshots/time-dial.png';
  const image = readFileSync(new URL('../../' + path, import.meta.url));
  assert.deepEqual(scanSourceEntry(entry(path, image)), []);
  for (const file of [
    entry('public/screenshots/time-dial.png', image),
    entry('docs/screenshots/unreviewed.png', image),
    entry(path, Buffer.concat([image, Buffer.from([0])])),
  ]) {
    assert.ok(
      scanSourceEntry(file).some(({ rule }) => rule === 'unreviewed-binary'),
    );
  }
});

await test('source gate detects credentials even in binary data, and exposes no matched value', () => {
  const findings = scanSourceEntry(entry('fixture.bin', '\0' + secret));
  assert.ok(findings.some((finding) => finding.rule === 'github-token'));
  assert.ok(findings.some((finding) => finding.rule === 'unreviewed-binary'));
  assert.equal(JSON.stringify(findings).includes(secret), false);
  for (const text of [
    ['-----BEGIN', 'PRIVATE KEY-----'].join(' '),
    ['https://', 'synthetic:password', '@example.invalid'].join(''),
    '/' + ['Users', 'private-person', 'src'].join('/'),
    ['appgprj', 'a'.repeat(32)].join('_'),
    ['private-person', 'timeflow-data'].join('/'),
  ])
    assert.ok(scanSourceEntry(entry('example.txt', text)).length);
  assert.deepEqual(
    scanSourceEntry(
      entry('README.md', 'https://github.com/your-name/timeflow-data'),
    ),
    [],
  );
});

await test('source gate rejects signing data, local state, path traversal, symlinks and submodules', () => {
  for (const path of [
    'cert.p12',
    'profile.p7b',
    '.env.local',
    '.openai/hosting.json',
    'work/backup.json',
    '../escape',
    '/absolute',
    'x\\y',
  ])
    assert.ok(scanSourceEntry(entry(path, '{}')).length, path);
  for (const mode of ['120000', '160000'])
    assert.ok(scanSourceEntry(entry('linked', 'synthetic', mode)).length);
});

await test('working scan includes untracked files and refuses to follow external symlinks', (t) => {
  const { base, root } = repo(t);
  writeFileSync(join(root, 'untracked.txt'), secret);
  assert.ok(
    workingSource(root)
      .flatMap(scanSourceEntry)
      .some((finding) => finding.rule === 'github-token'),
  );
  if (process.platform !== 'win32') {
    writeFileSync(join(base, 'private.txt'), secret);
    symlinkSync(join(base, 'private.txt'), join(root, 'link'));
    const linked = workingSource(root).find((item) => item.path === 'link');
    assert.equal(linked.mode, '120000');
    assert.equal(linked.bytes.length, 0);
  }
});

await test('export takes only the clean current tree, leaving private history, ignored files and Git metadata behind', (t) => {
  const { base, root } = repo(t);
  writeFileSync(join(root, '.gitignore'), 'work/\n');
  writeFileSync(join(root, 'README.md'), secret);
  commit(root);
  writeFileSync(join(root, 'README.md'), 'Clean current code\n');
  commit(root);
  mkdirSync(join(root, 'work'));
  writeFileSync(join(root, 'work', 'profile.p7b'), secret);
  const destination = join(base, 'export');
  const report = exportPublicSource(root, destination);
  assert.equal(report.fileCount, 2);
  assert.equal(existsSync(join(destination, 'LifeLog-source', '.git')), false);
  assert.equal(existsSync(join(destination, 'LifeLog-source', 'work')), false);
  assert.equal(
    readFileSync(join(destination, 'LifeLog-source', 'README.md'), 'utf8'),
    'Clean current code\n',
  );
  assert.equal(
    readFileSync(join(destination, 'manifest.json'), 'utf8').includes(
      'qa@example.invalid',
    ),
    false,
  );
  const zip = readFileSync(join(destination, 'LifeLog-source.zip'));
  // The tree archive has no commit-ID comment (EOCD is last 22 bytes).
  assert.equal(zip.readUInt32LE(zip.length - 22), 0x06054b50);
  assert.equal(zip.readUInt16LE(zip.length - 2), 0);
  assert.throws(() => exportPublicSource(root, destination));
  writeFileSync(join(root, 'README.md'), 'Uncommitted change');
  assert.throws(() => exportPublicSource(root, join(base, 'dirty')));
  assert.equal(existsSync(join(base, 'dirty')), false);
});

await test('committed secrets stop export before creating an output directory', (t) => {
  const { base, root } = repo(t);
  writeFileSync(join(root, 'README.md'), secret);
  commit(root);
  const result = spawnSync(
    process.execPath,
    [
      fileURLToPath(
        new URL('../../scripts/export-public-source.mjs', import.meta.url),
      ),
      join(base, 'unsafe'),
    ],
    { cwd: root, encoding: 'utf8' },
  );
  assert.equal(result.status, 1);
  assert.equal(result.stderr.includes(secret), false);
  assert.match(result.stderr, /github-token/);
  assert.equal(existsSync(join(base, 'unsafe')), false);
});

await test('export refuses a symlink or archive transformations instead of leaking or silently dropping files', (t) => {
  const { base, root } = repo(t);
  writeFileSync(join(root, 'README.md'), 'Source');
  writeFileSync(join(root, '.gitattributes'), 'README.md export-ignore\n');
  commit(root);
  assert.throws(() => exportPublicSource(root, join(base, 'attributes')));
  assert.equal(
    existsSync(join(base, 'attributes', 'LifeLog-source.zip')),
    false,
  );
  if (process.platform !== 'win32') {
    symlinkSync('../outside', join(root, 'linked'));
    commit(root);
    assert.throws(() => exportPublicSource(root, join(base, 'links')));
    assert.equal(existsSync(join(base, 'links')), false);
  }
});

// The Release job consumes only this verified artifact. Never include build
// reports, runner outputs, debug symbols or stale installers from another run.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { stat, readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const digest = async (file) => {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
};

export function expectedFiles(version) {
  assert.match(version, /^\d+\.\d+\.\d+$/);
  const standalone = [
    'lifelog-cli-install.sh',
    'lifelog-cli-install.ps1',
    'lifelog-linux-x64',
    'lifelog-macos-arm64',
    'lifelog-macos-x64',
    'lifelog-windows-x64.exe',
  ];
  return [
    'LifeLog_' + version + '_universal.dmg',
    'LifeLog_' + version + '_x64-setup.exe',
    'LifeLog_' + version + '_notices.zip',
    ...standalone.flatMap((name) => [name, name + '.sha256']),
  ].sort();
}

export async function verifyAssets(directory, version) {
  const expected = expectedFiles(version);
  const entries = await readdir(directory, { withFileTypes: true });
  if (
    entries.some((e) => !e.isFile()) ||
    entries.length !== expected.length ||
    entries.some((e) => !expected.includes(e.name))
  ) {
    throw new Error('Unexpected or missing package files');
  }
  const lines = [];
  for (const name of expected) {
    const file = join(directory, name);
    const { size } = await stat(file);
    assert.ok(size > 0, 'Empty package ' + name);
    const line = (await digest(file)) + '  ' + name;
    if (expected.includes(name + '.sha256')) {
      const check = (await readFile(file + '.sha256', 'utf8')).trim();
      assert.equal(check, line, 'Incorrect checksum for ' + name);
    }
    lines.push(line);
  }
  await writeFile(join(directory, 'SHA256SUMS.txt'), lines.join('\n') + '\n', {
    flag: 'wx',
  });
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const { version } = JSON.parse(await readFile('package.json', 'utf8'));
  if (process.env.GITHUB_REF_TYPE === 'tag')
    assert.equal(process.env.GITHUB_REF_NAME, 'v' + version);
  await verifyAssets('dist-release', version);
}

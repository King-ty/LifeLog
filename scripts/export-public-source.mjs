import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  committedSource,
  git,
  printFindings,
  scanSource,
} from './source-privacy.mjs';

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

export function exportPublicSource(root, destination) {
  // Refuse ambiguous snapshots. Ignored private files never enter the tree.
  if (git(root, ['status', '--porcelain', '--untracked-files=normal']).length)
    throw new Error('Commit or preserve pending changes before exporting.');
  const { tree, entries } = committedSource(root);
  const findings = scanSource(entries);
  if (findings.length) {
    printFindings(findings);
    throw new Error('Committed source did not pass the privacy gate.');
  }
  // This directory must be new: never overwrite a prior review or user's files.
  mkdirSync(destination, { mode: 0o700 });
  const source = join(destination, 'LifeLog-source');
  mkdirSync(source, { mode: 0o700 });
  const files = [];
  for (const entry of entries) {
    const output = join(source, entry.path);
    mkdirSync(dirname(output), { recursive: true });
    writeFileSync(output, entry.bytes, {
      flag: 'wx',
      mode: entry.mode === '100755' ? 0o755 : 0o644,
    });
    files.push({
      path: entry.path,
      bytes: entry.bytes.length,
      sha256: sha256(entry.bytes),
    });
  }
  // Archive a TREE, not a commit: Git won't put the private commit ID in the ZIP comment.
  // Disable user attributes; refuse archive-transforming repository attributes so
  // the reviewed folder and archive contain exactly the same bytes and paths.
  for (const entry of entries) {
    if (
      entry.path.split('/').at(-1) === '.gitattributes' &&
      /export-(?:ignore|subst)/.test(entry.bytes.toString())
    )
      throw new Error('Archive-transforming attributes require manual review.');
  }
  const infoAttributes = git(root, [
    'rev-parse',
    '--git-path',
    'info/attributes',
  ])
    .toString()
    .trim();
  let localAttributes;
  try {
    localAttributes = readFileSync(resolve(root, infoAttributes), 'utf8');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  if (localAttributes?.trim())
    throw new Error('Local archive attributes require manual review.');
  const archive = join(destination, 'LifeLog-source.zip');
  git(
    root,
    [
      '-c',
      'core.attributesFile=/dev/null',
      'archive',
      '--format=zip',
      '--prefix=LifeLog-source/',
      '-o',
      archive,
      tree,
    ],
    {
      env: { ...process.env, GIT_ATTR_NOSYSTEM: '1' },
    },
  );
  const digest = sha256(readFileSync(archive));
  const manifest = {
    format: 'lifelog-public-source-v1',
    fileCount: files.length,
    archiveSha256: digest,
    files,
  };
  writeFileSync(
    join(destination, 'manifest.json'),
    JSON.stringify(manifest, null, 2) + '\n',
    { flag: 'wx' },
  );
  writeFileSync(
    join(destination, 'SHA256SUMS'),
    `${digest}  LifeLog-source.zip\n`,
    { flag: 'wx' },
  );
  return manifest;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  try {
    const [destination, ...extra] = process.argv.slice(2);
    if (!destination || extra.length)
      throw new Error('Choose a new output directory.');
    const manifest = exportPublicSource(process.cwd(), resolve(destination));
    console.log(
      `Prepared ${manifest.fileCount} source files and SHA-256 manifest. No Git history, new repository, network action or publication.`,
    );
  } catch {
    console.error(
      'Source export stopped. Require a clean Git tree, passing privacy gate and new destination with an existing parent. Remove no files automatically; inspect any incomplete output locally.',
    );
    process.exitCode = 1;
  }
}

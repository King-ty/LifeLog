import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { posix } from 'node:path';

function paths(...args) {
  return execFileSync('git', args, { encoding: 'utf8' })
    .split('\0')
    .filter(Boolean);
}

// Only files a reader can reach in this revision are valid link targets.
const tracked = new Set(
  paths('ls-files', '-z').filter((path) => existsSync(path)),
);
const files = [...tracked].filter(
  (path) => path.endsWith('.md') && !path.startsWith('third-party/'),
);
const texts = new Map(
  files.map((file) => [
    file,
    readFileSync(file, 'utf8').replace(/```[\s\S]*?```/g, ''),
  ]),
);
const failures = [];
const pairs = new Map(
  ['README', 'CHANGELOG', 'CONTRIBUTING', 'SECURITY'].map((name) => [
    name + '.md',
    name + '.zh-CN.md',
  ]),
);
for (const path of files) {
  const match = /^docs\/(?:en|zh-CN)\/(.+\.md)$/.exec(path);
  if (match) pairs.set('docs/en/' + match[1], 'docs/zh-CN/' + match[1]);
}

const pr =
  process.env.GITHUB_EVENT_NAME === 'pull_request'
    ? JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'))
        .pull_request
    : null;
const base = pr ? pr.base.sha : process.env.DOCS_BASE;
const reviewed = /^Docs-translation-reviewed:[ \t]*\S.+$/m.test(pr?.body ?? '');
const changed = new Set();
if (base || pr) {
  if (!/^[a-f0-9]{40}$/.test(base))
    throw new Error('Expected a full base commit SHA');
  // Check the event's base explicitly. Retargeting can change it before the merge ref refreshes.
  for (const path of paths(
    'diff',
    '--no-renames',
    '--name-only',
    '-z',
    base,
    ...(pr ? ['HEAD'] : []),
    '--',
  ))
    changed.add(path);
}
for (const [en, zh] of pairs) {
  for (const [file, other, label] of [
    [en, zh, '简体中文'],
    [zh, en, 'English'],
  ]) {
    const target = posix.relative(posix.dirname(file), other);
    if (!texts.get(file)?.startsWith('**[' + label + '](' + target + ')**'))
      failures.push({ file, expectedLanguageLink: target });
  }
  if (!reviewed && changed.has(en) !== changed.has(zh))
    failures.push({
      en,
      zh,
      error:
        'Update both languages or document a spelling-only review in the PR.',
    });
}

function headings(text) {
  const ids = new Set();
  for (const [, title] of text.matchAll(/^#{1,6}[ \t]+(.+)$/gm)) {
    const stem = title
      .trim()
      .toLowerCase()
      .replace(/[^\p{Letter}\p{Mark}\p{Number} _-]/gu, '')
      .replaceAll(' ', '-');
    let id = stem;
    for (let i = 1; ids.has(id); i++) id = stem + '-' + i;
    ids.add(id);
  }
  return ids;
}
const anchors = new Map(
  [...texts].map(([file, text]) => [file, headings(text)]),
);
let links = 0;
for (const [file, text] of texts) {
  for (const match of [
    ...text.matchAll(/\]\(([^)]+)\)/g),
    ...text.matchAll(
      /<(?:a|img)\b[^>]*?\s(?:href|src)\s*=\s*["']([^"']+)["']/gi,
    ),
  ]) {
    const href = match[1].replace(/^<|>$/g, '').split(/\s+["']/)[0];
    if (/^(?:[a-z]+:|\/\/)/i.test(href)) continue;
    const [path, fragment] = href.split('#');
    const target = path
      ? posix.join(posix.dirname(file), decodeURIComponent(path))
      : file;
    links++;
    if (
      !tracked.has(target) &&
      ![...tracked].some((p) => p.startsWith(target.replace(/\/$/, '') + '/'))
    )
      failures.push({ file, target });
    else if (
      fragment &&
      anchors.has(target) &&
      !anchors.get(target).has(decodeURIComponent(fragment))
    )
      failures.push({ file, target, fragment });
  }
}
if (failures.length) {
  for (const failure of failures) console.error(JSON.stringify(failure));
  process.exitCode = 1;
} else
  console.log(
    'Documentation links passed: ' +
      files.length +
      ' files, ' +
      pairs.size +
      ' pairs, ' +
      links +
      ' local links.',
  );

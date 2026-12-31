import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

const files = execFileSync(
  'git',
  ['ls-files', '-z', '--cached', '--others', '--exclude-standard'],
  { encoding: 'utf8' },
)
  .split('\0')
  .filter((path) => path.endsWith('.md') && !path.startsWith('third-party/'));
let links = 0;
const failures = [];
for (const file of files) {
  const text = readFileSync(file, 'utf8').replace(/```[\s\S]*?```/g, '');
  for (const match of [
    ...text.matchAll(/\]\(([^)]+)\)/g),
    ...text.matchAll(
      /<(?:a|img)\b[^>]*?\s(?:href|src)\s*=\s*["']([^"']+)["']/gi,
    ),
  ]) {
    const href = match[1].replace(/^<|>$/g, '').split(/\s+["']/)[0];
    if (/^(?:[a-z]+:|#|\/\/)/i.test(href)) continue;
    const target = decodeURIComponent(href.split('#')[0]);
    links++;
    if (target && !existsSync(resolve(dirname(file), target)))
      failures.push({ file, target });
  }
}
if (failures.length) {
  for (const failure of failures) console.error(JSON.stringify(failure));
  process.exitCode = 1;
} else
  console.log(
    `Documentation links passed: ${files.length} files, ${links} local links.`,
  );

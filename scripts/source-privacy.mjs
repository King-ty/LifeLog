import { execFileSync } from 'node:child_process';
import { lstatSync, readFileSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';

// This is a source gate, not a claim to detect every secret or private sentence.
// Never put matched values into errors, reports or CI logs.
const rules = [
  [
    'github-token',
    /\b(?:github_pat_[A-Za-z0-9_]{20,}|gh[pousr]_[A-Za-z0-9]{20,})\b/g,
  ],
  ['gitlab-token', /\bglpat-[A-Za-z0-9_-]{20,}\b/g],
  ['aws-access-key', /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g],
  ['private-key', /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----/g],
  ['credential-url', /https?:\/\/[^\s/:@]+:[^\s/@]+@/g],
  ['jwt', /\beyJ[A-Za-z0-9_-]{12,}\.[A-Za-z0-9_-]{12,}\.[A-Za-z0-9_-]{12,}\b/g],
  ['deployment-id', /\bappgprj_[a-z0-9]{16,}\b/g],
  [
    'personal-home-path',
    /(?:\/(?:Users|home)\/|[A-Za-z]:[\\/]Users[\\/])(?!<|YOUR_|your-name\b|example\b|runner\b|Public\b)[\w.-]+[\\/]/g,
  ],
  [
    'private-data-repository',
    /(?<![\w.-])(?!YOUR_NAME\b|your-name\b|example\b)[\w.-]+\/timeflow-data\b/g,
  ],
];

const privatePaths =
  /(?:^|\/)(?:\.git|work|outputs|node_modules|\.timeflow-local|\.wrangler)(?:\/|$)|(?:^|\/)\.env(?:\.|$)|\.(?:pem|key|p12|pfx|jks|keystore|mobileprovision|provisionprofile|p7b|cer|sqlite3?|db|log|apk|aab|ipa|hap|dmg|zip|tar|gz)$/i;
const maxFileBytes = 8 * 1024 * 1024;
const maxTotalBytes = 128 * 1024 * 1024;

export function git(root, args, options = {}) {
  return execFileSync('git', ['-C', root, ...args], {
    maxBuffer: maxTotalBytes + 1024 * 1024,
    stdio: ['pipe', 'pipe', 'pipe'],
    ...options,
  });
}

export function safeSourcePath(path) {
  return (
    Boolean(path) &&
    !isAbsolute(path) &&
    !path.includes('\\') &&
    ![...path].some(
      (char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127,
    ) &&
    !path.split('/').some((part) => !part || part === '.' || part === '..')
  );
}

export function scanSourceEntry({ path, mode, bytes }) {
  const findings = [];
  if (
    !safeSourcePath(path) ||
    privatePaths.test(path) ||
    path === '.openai/hosting.json'
  )
    findings.push({ path, rule: 'private-or-unsafe-path' });
  if (!['100644', '100755'].includes(mode))
    findings.push({ path, rule: 'symlink-submodule-or-unsupported-mode' });
  if (bytes.length > maxFileBytes) {
    findings.push({ path, rule: 'file-exceeds-review-limit' });
    return findings;
  }
  // Scan binary payloads too: a NUL byte must not bypass token detection.
  const text = bytes.toString('utf8');
  if (
    bytes.includes(0) &&
    !/^(?:public|src-tauri\/icons)\/.*\.(?:png|ico|icns)$/.test(path)
  )
    findings.push({ path, rule: 'unreviewed-binary' });
  for (const [rule, pattern] of rules) {
    for (const match of text.matchAll(pattern)) {
      findings.push({
        path,
        rule,
        line: text.slice(0, match.index).split('\n').length,
      });
    }
  }
  return findings;
}

export function scanSource(entries) {
  const total = entries.reduce((sum, entry) => sum + entry.bytes.length, 0);
  if (total > maxTotalBytes)
    throw new Error('Source exceeds the review size limit.');
  return entries.flatMap(scanSourceEntry);
}

export function workingSource(root) {
  // Include new non-ignored files so a forgotten git add cannot hide a finding.
  const paths = git(root, [
    'ls-files',
    '-z',
    '--cached',
    '--others',
    '--exclude-standard',
  ])
    .toString('utf8')
    .split('\0')
    .filter(Boolean);
  return [...new Set(paths)].map((path) => {
    if (!safeSourcePath(path))
      return { path, mode: 'invalid', bytes: Buffer.alloc(0) };
    let current = root;
    for (const part of path.split('/')) {
      current = resolve(current, part);
      if (lstatSync(current).isSymbolicLink())
        return { path, mode: '120000', bytes: Buffer.alloc(0) };
    }
    const stat = lstatSync(current);
    if (!stat.isFile())
      return { path, mode: 'invalid', bytes: Buffer.alloc(0) };
    if (stat.size > maxFileBytes)
      return { path, mode: '100644', bytes: Buffer.alloc(maxFileBytes + 1) };
    return { path, mode: '100644', bytes: readFileSync(current) };
  });
}

export function committedSource(root) {
  // Only HEAD's file tree; no history, reflogs, authors, refs, remotes or ignored files.
  const tree = git(root, ['rev-parse', '--verify', 'HEAD^{tree}'])
    .toString()
    .trim();
  const entries = git(root, ['ls-tree', '-r', '-z', '--full-tree', tree])
    .toString()
    .split('\0')
    .filter(Boolean)
    .map((row) => {
      const tab = row.indexOf('\t');
      const [mode, type, oid] = row.slice(0, tab).split(' ');
      return { path: row.slice(tab + 1), mode, type, oid };
    });
  if (entries.some((entry) => entry.type !== 'blob'))
    throw new Error('Source export refuses submodules and non-blob entries.');
  const batch = git(root, ['cat-file', '--batch'], {
    input: entries.map((entry) => entry.oid).join('\n') + '\n',
  });
  let offset = 0;
  for (const entry of entries) {
    const newline = batch.indexOf(10, offset);
    const [oid, type, rawSize] = batch
      .subarray(offset, newline)
      .toString()
      .split(' ');
    const size = Number(rawSize);
    if (
      newline < offset ||
      oid !== entry.oid ||
      type !== 'blob' ||
      !Number.isSafeInteger(size) ||
      size < 0
    )
      throw new Error('Cannot read committed source.');
    offset = newline + 1;
    if (offset + size >= batch.length || batch[offset + size] !== 10)
      throw new Error('Incomplete committed source.');
    entry.bytes = batch.subarray(offset, offset + size);
    offset += size + 1;
  }
  return { tree, entries };
}

export function printFindings(findings) {
  for (const finding of findings) console.error(JSON.stringify(finding));
  console.error(
    `Source privacy check failed: ${findings.length} finding(s). Matched values are hidden.`,
  );
}

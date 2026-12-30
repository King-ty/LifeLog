import {
  encodeDataFile,
  toFiles,
  workspaceFingerprint,
  type Workspace,
} from '../core.ts';
import { entryDays } from '../entry-path.ts';
import type { Originals } from '../merge-base.ts';

// Local storage consistency only. Provider object IDs and expected HEAD
// remain authoritative. The full verifier can recompute this same summary
// from scratch regardless of the order in which entries were edited.
const prefix = 'web-days-v1:';
const encoder = new TextEncoder();
function check(text: string) {
  let n = 2166136261;
  for (let i = 0; i < text.length; i++)
    n = Math.imul(n ^ text.charCodeAt(i), 16777619);
  return n >>> 0;
}
export function originalMark(name: string, value: Originals[string]) {
  return check(name + '\n' + encodeDataFile(value));
}

type Summary = {
  catalog: number;
  entries: number;
  files: number;
  bytes: number;
  sum: number;
  xor: number;
};

export function adjustDay(
  s: Summary,
  entries: Workspace['entries'],
  direction: 1 | -1,
) {
  const body = encodeDataFile(entries);
  const value = check(body);
  s.entries += direction * entries.length;
  s.files += direction;
  s.bytes += direction * encoder.encode(body).byteLength;
  s.sum = (s.sum + direction * value) >>> 0;
  s.xor = (s.xor ^ value) >>> 0;
}

export function baseVersion(s: Summary) {
  const data = [s.catalog, s.entries, s.files, s.bytes, s.sum, s.xor].join(':');
  return prefix + data + ':' + check(data);
}

export function baseSummary(version: string): Summary | null {
  if (typeof version !== 'string' || !version.startsWith(prefix)) return null;
  const fields = version.slice(prefix.length).split(':').map(Number);
  if (
    fields.length !== 7 ||
    !fields.every((n) => Number.isSafeInteger(n) && n >= 0)
  )
    return null;
  const [catalog, entries, files, bytes, sum, xor] = fields;
  const s = { catalog, entries, files, bytes, sum, xor };
  return files >= 2 && baseVersion(s) === version ? s : null;
}

export function catalogMark(catalog: Omit<Workspace, 'entries'>) {
  return check(workspaceFingerprint({ ...catalog, entries: [] }));
}

export function entryBaseVersion(w: Workspace) {
  const files = Object.values(toFiles({ ...w, entries: [] }));
  const summary: Summary = {
    catalog: catalogMark(w),
    entries: 0,
    files: files.length,
    bytes: files.reduce((n, v) => n + encoder.encode(v).byteLength, 0),
    sum: 0,
    xor: 0,
  };
  for (const entries of entryDays(w.entries).values())
    adjustDay(summary, entries, 1);
  return baseVersion(summary);
}

// Earlier Web installations, native files and portable recovery data keep
// their existing checksum until a complete base is confirmed on this device.
export function checkEntryBase(base: Workspace, expected: string) {
  return typeof expected === 'string' && expected.startsWith(prefix)
    ? entryBaseVersion(base)
    : undefined;
}

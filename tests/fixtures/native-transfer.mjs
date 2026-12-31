import { createHash } from 'node:crypto';

// In-memory mirror of native/store/src/transfer.rs for desktop host doubles.
// Rust measures UTF-8 bytes, and IPC drops undefined object members, so this
// double reproduces both to keep sync safety tests faithful to the real host.
const measure = (body) =>
  `${Buffer.byteLength(body, 'utf8')}:${createHash('sha256').update(body, 'utf8').digest('hex')}`;
const dayPath = (path) => /^entries\/\d{4}\/\d{2}\/\d{2}\.json$/.test(path);
const INVALID = 'storage.journal';
const STATUS_FIELDS = [
  'syncOwner',
  'autoBlocked',
  'autoBlockedError',
  'autoFailures',
  'nextAutoAttemptAt',
  'approvedTarget',
];
const ipc = (value) =>
  value === undefined ? undefined : JSON.parse(JSON.stringify(value));
// serde_json sorts map keys; reproduce that so version hashes are stable.
const sorted = (value) =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(
        Object.keys(value)
          .sort()
          .map((key) => [key, sorted(value[key])]),
      )
    : value;
// Rust hashes (files, meta) where `files` excludes entries/* for header and
// status, and includes them for inspect, check and commit.
const versionOf = (files, meta, withDays) =>
  createHash('sha256')
    .update(
      JSON.stringify([
        sorted(
          withDays
            ? files
            : Object.fromEntries(
                Object.entries(files).filter(
                  ([p]) => !p.startsWith('entries/'),
                ),
              ),
        ),
        sorted(meta ?? null),
      ]),
    )
    .digest('hex');

/**
 * @param {{
 *   read: () => { files: Record<string, string>, meta: object | null },
 *   writeMeta: (meta: object) => void,
 *   replace: (files: Record<string, string>, meta: object) => void,
 *   beforeCommit?: () => Promise<void> | void,
 * }} host
 */
export function createNativeTransfer(host) {
  const staged = new Map();
  const inventory = (withDays) => {
    const { files, meta } = host.read();
    const catalog = {};
    const days = {};
    for (const [path, body] of Object.entries(files)) {
      if (path.startsWith('entries/')) {
        if (withDays) days[path] = measure(body);
      } else {
        catalog[path] = body;
      }
    }
    return {
      version: versionOf(files, meta, withDays),
      files: catalog,
      meta: ipc(meta),
      days,
    };
  };
  return async function transfer(rawStep) {
    const step = ipc(rawStep);
    const { id, op } = step;
    if (typeof id !== 'string' || typeof op !== 'string')
      throw new Error(INVALID);
    if (op === 'put' || op === 'get') {
      if (!Number.isSafeInteger(step.slot) || step.slot < 0)
        throw new Error(INVALID);
      let slots = staged.get(id);
      if (op === 'get') {
        const body = slots?.get(step.slot);
        if (body === undefined) throw new Error(INVALID);
        return body;
      }
      if (typeof step.body !== 'string') throw new Error(INVALID);
      if (!slots) staged.set(id, (slots = new Map()));
      if (slots.has(step.slot)) throw new Error(INVALID);
      slots.set(step.slot, step.body);
      return measure(step.body);
    }
    if (op === 'read') {
      const { files } = host.read();
      const result = {};
      for (const [path, hash] of Object.entries(step.days)) {
        if (!dayPath(path)) throw new Error(INVALID);
        const text = files[path];
        if (text === undefined || measure(text) !== hash) return null;
        result[path] = text;
      }
      return result;
    }
    if (op === 'dispose') {
      staged.delete(id);
      return null;
    }
    if (op === 'header' || op === 'inspect') return inventory(op === 'inspect');
    const current = host.read();
    if (
      step.expected !== versionOf(current.files, current.meta, op !== 'status')
    )
      return null;
    if (op === 'check') return true;
    if (op === 'status') {
      const meta = ipc(current.meta ?? {});
      const patch = step.status;
      if (!patch || typeof patch !== 'object') throw new Error(INVALID);
      for (const field of STATUS_FIELDS) {
        if (Object.hasOwn(patch, field)) meta[field] = patch[field];
        else delete meta[field];
      }
      host.writeMeta(meta);
      return true;
    }
    if (op !== 'commit') throw new Error(INVALID);
    if (host.beforeCommit) await host.beforeCommit();
    const after = host.read();
    if (step.expected !== versionOf(after.files, after.meta, true)) return null;
    const files = {};
    for (const [path, body] of Object.entries(step.files)) {
      if (path.startsWith('entries/')) throw new Error(INVALID);
      files[path] = body;
    }
    const slots = staged.get(id);
    for (const [slot, hash] of Object.entries(step.parts ?? {})) {
      const body = slots?.get(Number(slot));
      if (body === undefined || measure(body) !== hash)
        throw new Error(INVALID);
      for (const [path, text] of Object.entries(JSON.parse(body))) {
        if (!dayPath(path) || Object.hasOwn(files, path))
          throw new Error(INVALID);
        files[path] = text;
      }
    }
    host.replace(files, step.meta);
    return true;
  };
}

// Compatible with src-tauri/src/transfer.rs. Validate every destination
// before replay and recheck the private pages on the second pass.
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { AppError } from '../lib/errors.ts';
import { readEntryDay } from '../lib/entry-path.ts';

const object = (v) => v && typeof v === 'object' && !Array.isArray(v);
const invalid = () => new AppError('storage.journal');
const measure = (text) =>
  Buffer.byteLength(text) +
  ':' +
  createHash('sha256').update(text).digest('hex');

export async function prepareTransfer(tx, dir, local, read, dataPath) {
  if (
    typeof tx.transfer !== 'string' ||
    !/^[a-zA-Z0-9-]{8,80}$/.test(tx.transfer) ||
    !object(tx.parts) ||
    !object(tx.before) ||
    !object(tx.catalog) ||
    !object(tx.meta) ||
    !Array.isArray(tx.removed) ||
    Object.hasOwn(tx, 'files') ||
    Object.hasOwn(tx, 'migration') ||
    !Object.hasOwn(tx.catalog, 'manifest.json') ||
    !Object.hasOwn(tx.catalog, 'preferences.json')
  )
    throw invalid();
  const metadata = await read(join(local, 'state.json'));
  if (
    metadata === null ||
    (measure(metadata) !== tx.state &&
      !isDeepStrictEqual(JSON.parse(metadata), tx.meta))
  )
    throw new AppError('migration.interrupted');
  const folder = join(local, 'transfer-' + tx.transfer);
  const slots = Object.entries(tx.parts);
  async function* pages() {
    yield Object.entries(tx.catalog);
    for (const [slot, expected] of slots) {
      if (!/^(0|[1-9]\d{0,9})$/.test(slot) || Number(slot) > 0xffffffff)
        throw invalid();
      const text = await read(join(folder, slot + '.json'));
      if (text === null || measure(text) !== expected) throw invalid();
      const files = JSON.parse(text);
      if (!object(files)) throw invalid();
      const rows = Object.entries(files);
      for (const [name, body] of rows) {
        if (
          !dataPath(name) ||
          !name.startsWith('entries/') ||
          typeof body !== 'string'
        )
          throw invalid();
        readEntryDay(name, body);
      }
      yield rows;
    }
  }
  const seen = new Set();
  async function verify(name, body) {
    if (!dataPath(name) || seen.has(name)) throw invalid();
    seen.add(name);
    const current = await read(join(dir, name));
    if (
      current !== body &&
      (current === null
        ? Object.hasOwn(tx.before, name)
        : measure(current) !== tx.before[name])
    )
      throw new AppError('migration.interrupted');
  }
  for (const [name, body] of Object.entries(tx.catalog)) {
    if (name.startsWith('entries/') || typeof body !== 'string')
      throw invalid();
    JSON.parse(body);
  }
  for await (const page of pages())
    for (const [name, body] of page) await verify(name, body);
  for (const name of tx.removed) {
    if (!Object.hasOwn(tx.before, name)) throw invalid();
    await verify(name, null);
  }
  if (Object.keys(tx.before).some((name) => !seen.has(name))) throw invalid();
  return { pages, folder };
}

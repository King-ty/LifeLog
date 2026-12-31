import {
  fromFiles,
  encodeDataFile,
  type Entry,
  type Workspace,
} from './core.ts';
import {
  DAY_FEATURE,
  entryPath,
  entryDays,
  legacyEntryPath,
} from './entry-path.ts';
import { AppError } from './errors.ts';

// This explicit converter is the only reader of one-record files. Normal
// load, sync and journal paths never infer a layout or mix the two schemes.
export { legacyEntryPath } from './entry-path.ts';
export function inspectEntryLayout(files: Record<string, string>) {
  const manifest = JSON.parse(files['manifest.json']) as Workspace['manifest'];
  if (!Array.isArray(manifest?.requiredFeatures))
    throw new AppError('migration.invalid');
  const current = manifest.requiredFeatures.includes(DAY_FEATURE);
  if (current)
    return {
      workspace: fromFiles(files),
      moves: [],
      duplicates: [],
      daily: files,
      current,
    };
  const byId = new Map<string, { path: string; row: Entry }[]>();
  const daily = { ...files };
  for (const path of Object.keys(files).sort()) {
    if (!path.startsWith('entries/')) continue;
    const row = JSON.parse(files[path]) as Entry;
    const match = legacyEntryPath.exec(path);
    if (!match || match[1] !== row?.id) throw new AppError('migration.invalid');
    const group = byId.get(row.id) || [];
    group.push({ path, row });
    byId.set(row.id, group);
    delete daily[path];
  }
  const moves = [],
    duplicates = [],
    entries = [];
  for (const [id, rows] of byId) {
    const first = rows[0];
    if (rows.length > 1)
      duplicates.push({
        id,
        paths: rows.map((r) => r.path),
        identical: rows.every((r) => files[r.path] === files[first.path]),
      });
    else {
      moves.push({ from: first.path, to: entryPath(first.row) });
      entries.push(first.row);
    }
  }
  if (duplicates.length) return { moves, duplicates };
  manifest.requiredFeatures.push(DAY_FEATURE);
  daily['manifest.json'] = encodeDataFile(manifest);
  for (const [path, rows] of entryDays(entries))
    daily[path] = encodeDataFile(rows);
  return { workspace: fromFiles(daily), moves, duplicates, daily, current };
}

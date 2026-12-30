import { createHash } from 'node:crypto';
import {
  fromFiles,
  workspaceFingerprint,
  encodeDataFile,
} from '../lib/core.ts';
import { entryPath, entryDays, DAY_FEATURE } from '../lib/entry-path.ts';
import { parseBackup } from '../lib/backup-format.ts';
import { AppError } from '../lib/errors.ts';

const hash = (value) =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex');
export const versionId = (value) =>
  typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
export function invalid() {
  throw new AppError('migration.invalid');
}
export function changed() {
  throw new AppError('migration.changed');
}

export function fileVersion(files) {
  // Bind approval to exact bytes, including fields the regular merge ignores.
  const sum = createHash('sha256');
  for (const path of Object.keys(files).sort())
    sum.update(JSON.stringify([path, files[path]]));
  return sum.digest('hex');
}
function audit(w) {
  const running = [],
    removed = [];
  let elapsedMs = 0;
  for (const e of w.entries) {
    if (e.deletedAt) removed.push(e.id);
    else if (!e.endedAt) running.push(e.id);
    else elapsedMs += Date.parse(e.endedAt) - Date.parse(e.startedAt);
  }
  return {
    entries: w.entries.length,
    removed: removed.length,
    running: running.length,
    elapsedMs,
    fingerprint: hash(workspaceFingerprint(w)),
    activeIds: hash(running.sort((a, b) => a.localeCompare(b))),
    deletedIds: hash(removed.sort((a, b) => a.localeCompare(b))),
  };
}
function match(a, b) {
  if (hash(audit(a)) !== hash(audit(b))) invalid();
}

// This explicit converter is the only reader of one-record files. Normal
// load, sync and journal paths never infer a layout or mix the two schemes.
const legacy =
  /^entries\/\d{4}\/(?:0[1-9]|1[0-2])\/([a-zA-Z0-9-]{8,80})\.json$/;
function inspect(files) {
  const manifest = JSON.parse(files['manifest.json']);
  const current = manifest.requiredFeatures.includes(DAY_FEATURE);
  if (current)
    return {
      workspace: fromFiles(files),
      moves: [],
      duplicates: [],
      daily: files,
      current,
    };
  const byId = new Map();
  const daily = { ...files };
  for (const path of Object.keys(files).sort()) {
    if (!path.startsWith('entries/')) continue;
    const row = JSON.parse(files[path]);
    const match = legacy.exec(path);
    if (!match || match[1] !== row?.id) invalid();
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

// Reconstruct only validated rows from the reviewed day files. Receipts
// contain paths and digests, never user content. If the old files were
// hand-formatted and their exact bytes cannot be reproduced, stop safely.
function rollbackFiles(files, workspace, moves) {
  const restored = { ...files };
  const entries = new Map(workspace.entries.map((e) => [e.id, e]));
  for (const { from, to } of moves) {
    const id = legacy.exec(to)?.[1],
      row = entries.get(id);
    if (!row || entryPath(row) !== from || Object.hasOwn(restored, to))
      invalid();
    delete restored[from];
    restored[to] = encodeDataFile(row);
    entries.delete(id);
  }
  if (entries.size) invalid();
  const manifest = JSON.parse(files['manifest.json']);
  manifest.requiredFeatures = manifest.requiredFeatures.filter(
    (f) => f !== DAY_FEATURE,
  );
  restored['manifest.json'] = encodeDataFile(manifest);
  return restored;
}

function versionOf({ scope, head, before, after, moves, rollback }) {
  return hash([
    'lifelog-entry-days-v1',
    scope,
    head,
    before,
    after,
    moves,
    rollback,
  ]);
}
function checkedBackup(raw, version, scope) {
  if (!raw || !versionId(version)) invalid();
  const parsed =
    raw.format === 'lifelog-path-receipt-v1' ? null : parseBackup(raw);
  const m = raw.migration;
  if (
    !m ||
    !Array.isArray(m.moves) ||
    m.scope !== scope ||
    versionOf(m) !== version ||
    !versionId(m.workspace) ||
    (parsed && m.workspace !== hash(workspaceFingerprint(parsed.workspace)))
  )
    invalid();
  return { m, workspace: parsed?.workspace };
}

export function migrationPlan(
  files,
  { key, head = null, workspaceId, rollback = null, backup = null },
) {
  const scope = hash([key, workspaceId]);
  const {
    moves: planned,
    duplicates,
    workspace,
    daily,
    current,
  } = inspect(files);
  let moves = planned;
  if (duplicates.length)
    return { preview: true, blocked: true, duplicates, moves };
  if (!workspace || workspace.manifest.workspaceId !== workspaceId) invalid();
  const before = fileVersion(files);
  let previous;
  if (rollback) {
    if (!current) invalid();
    previous = checkedBackup(backup, rollback, scope);
    if (previous.m.after !== before) changed();
    if (previous.workspace) match(previous.workspace, workspace);
    if (previous.m.workspace !== hash(workspaceFingerprint(workspace)))
      invalid();
    moves = previous.m.moves.map(({ from, to }) => ({ from: to, to: from }));
  }
  const afterFiles = rollback ? rollbackFiles(files, workspace, moves) : daily;
  const after = fileVersion(afterFiles);
  if (previous && previous.m.before !== after) invalid();
  const intended = inspect(afterFiles).workspace;
  if (!intended) invalid();
  match(workspace, intended);
  const {
    fingerprint,
    activeIds: _,
    deletedIds: __,
    ...summary
  } = audit(workspace);
  const migration = {
    scope,
    head,
    before,
    after,
    moves,
    rollback,
    workspace: fingerprint,
  };
  const version = versionOf(migration);
  return {
    preview: true,
    blocked: false,
    changed: before !== after,
    afterFiles,
    version,
    head,
    moves,
    duplicates,
    summary,
    workspace,
    migration,
  };
}

export function publicPlan(plan) {
  const { workspace: _, migration: __, afterFiles: ___, ...result } = plan;
  return result;
}
export function migrationReceipt(plan) {
  return { format: 'lifelog-path-receipt-v1', migration: plan.migration };
}
export function verifyProtection(plan, file) {
  const { workspace, m } = checkedBackup(
    file,
    plan.version,
    plan.migration.scope,
  );
  if (m.workspace !== plan.migration.workspace) invalid();
  if (workspace) match(workspace, plan.workspace);
}
export function verifyMigration(plan, files) {
  if (fileVersion(files) !== plan.migration.after) invalid();
  const workspace = inspect(files).workspace;
  if (!workspace) invalid();
  match(workspace, plan.workspace);
  return true;
}

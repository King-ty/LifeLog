import { createHash } from 'node:crypto';
import { fromFiles, workspaceFingerprint } from '../lib/core.ts';
import { entryPath, observeEntryPath } from '../lib/entry-path.ts';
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

function inspect(files) {
  const byId = new Map();
  for (const path of Object.keys(files).sort()) {
    if (!path.startsWith('entries/')) continue;
    const row = JSON.parse(files[path]);
    observeEntryPath({}, path, row);
    const group = byId.get(row.id) || [];
    group.push({ path, target: entryPath(row), text: files[path] });
    byId.set(row.id, group);
  }
  const moves = [],
    duplicates = [];
  for (const [id, rows] of byId) {
    const first = rows[0];
    if (rows.length > 1)
      duplicates.push({
        id,
        paths: rows.map((r) => r.path),
        identical: rows.every((r) => r.text === first.text),
      });
    else if (first.path !== first.target)
      moves.push({ from: first.path, to: first.target });
  }
  return { moves, duplicates };
}

// A reverse operation may change locations only. Never take a file body or
// arbitrary destination from recovery metadata, even for a verified review.
export function movePaths(files, moves) {
  const after = { ...files };
  for (const { from, to } of moves) {
    if (
      !Object.hasOwn(files, from) ||
      !Object.hasOwn(after, from) ||
      Object.hasOwn(after, to)
    )
      invalid();
    const row = JSON.parse(files[from]);
    observeEntryPath({}, from, row);
    observeEntryPath({}, to, row);
    after[to] = files[from];
    delete after[from];
  }
  return after;
}

function versionOf({ scope, head, before, after, moves, rollback }) {
  return hash([
    'lifelog-paths-v1',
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
  const { moves: planned, duplicates } = inspect(files);
  let moves = planned;
  if (duplicates.length)
    return { preview: true, blocked: true, duplicates, moves };
  const workspace = fromFiles(files);
  if (!workspace || workspace.manifest.workspaceId !== workspaceId) invalid();
  const before = fileVersion(files);
  let previous;
  if (rollback) {
    previous = checkedBackup(backup, rollback, scope);
    if (previous.m.after !== before) changed();
    if (previous.workspace) match(previous.workspace, workspace);
    if (previous.m.workspace !== hash(workspaceFingerprint(workspace)))
      invalid();
    moves = previous.m.moves.map(({ from, to }) => ({ from: to, to: from }));
  }
  const afterFiles = movePaths(files, moves);
  const after = fileVersion(afterFiles);
  if (previous && previous.m.before !== after) invalid();
  const intended = fromFiles(afterFiles);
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
  const { workspace: _, migration: __, ...result } = plan;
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
  const workspace = fromFiles(files);
  if (!workspace) invalid();
  match(workspace, plan.workspace);
  return true;
}

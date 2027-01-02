import { createWriteStream } from 'node:fs';
import { lstatSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import {
  canonical,
  clone,
  createWorkspace,
  csv,
  rangeBounds,
} from '../../../lib/core.ts';
import { AppError } from '../../../lib/errors.ts';
import {
  transact as sharedTransact,
  workspaceDirty,
} from '../../../lib/browser-store.ts';
import { buildSearchIndex } from '../../../lib/workspace-search.ts';
import { sameContent } from '../../../lib/content-equal.ts';
import { openCliSession } from '../shared/session.ts';
import { exportWorkspaceZip } from '../shared/backup-ops.ts';

/** Read-only workspace presence probe (lstat only; never spawns the host or creates dirs). */
export function workspaceDirPresent(dir) {
  for (const rel of [
    'manifest.json',
    '.timeflow-local/state.json',
    '.timeflow-local/transaction.json',
  ]) {
    try {
      const s = lstatSync(join(dir, rel));
      if (s.isFile() && !s.isSymbolicLink()) return true;
    } catch {
      /* missing */
    }
  }
  return false;
}

export async function workspaceExists(session) {
  return (await session.context.host.invoke('workspace_manifest')) !== null;
}

export async function initWorkspace(session, dir) {
  if (await workspaceExists(session))
    throw new Error('目录已有工作区，不会覆盖');
  await mkdir(dir, { recursive: true });
  await sharedTransact((s) => {
    s.workspace = createWorkspace();
    s.revision++;
    s.localRevision = (s.localRevision || 0) + 1;
  });
  const ignore = join(dir, '.gitignore');
  const current = await readFile(ignore, 'utf8').catch(() => '');
  if (!current.includes('.timeflow-local/'))
    await writeFile(ignore, current + '\n.timeflow-local/\n*.tmp-*\n');
}

export async function requireWorkspace(session) {
  if (!(await workspaceExists(session)))
    throw new AppError('cli.uninitialized');
}

/** All entries overlapping [from, to] in local `zone` plus running rows, read
 * month-chunk by month-chunk through the shared catalog index (bounded reads). */
export async function boundedRangeView(session, from, to, zone) {
  const view = await session.readView();
  const bounds = rangeBounds(from, to, zone);
  const out = new Map();
  const cursor = new Date(bounds.start);
  while (cursor.getTime() < bounds.end) {
    const chunkEnd = Math.min(
      bounds.end,
      Date.UTC(cursor.getUTCFullYear(), cursor.getUTCMonth() + 1, 1),
    );
    const state = await session.readScope({
      range: { start: bounds.start, end: chunkEnd },
    });
    for (const e of state.workspace.entries) {
      const endMs = e.endedAt ? Date.parse(e.endedAt) : null;
      const overlaps =
        (endMs === null ? !e.deletedAt : endMs > bounds.start) &&
        Date.parse(e.startedAt) < bounds.end;
      if (overlaps) out.set(e.id, e);
    }
    cursor.setTime(chunkEnd);
  }
  for (const e of view.workspace.entries)
    if (!e.endedAt && !e.deletedAt) out.set(e.id, e);
  return {
    meta: view,
    workspace: { ...view.workspace, entries: [...out.values()] },
  };
}

/** Stream every entry (months first, then window-only rows), without duplicates. */
export async function* streamEntries(session) {
  const windowIds = new Set(
    (await session.readView()).workspace.entries.map((e) => e.id),
  );
  const emitted = new Set(windowIds);
  for await (const rows of session.months())
    for (const e of rows) {
      if (emitted.has(e.id)) continue;
      emitted.add(e.id);
      yield e;
    }
  for (const e of (await session.readView()).workspace.entries)
    if (windowIds.has(e.id)) yield e;
}

/** Stream linked non-deleted entries grouped by a link key (taskId, planId, …). */
export async function streamLinkedGroups(session, key, excluded = new Set()) {
  const groups = new Map();
  for await (const e of streamEntries(session)) {
    if (e.deletedAt || excluded.has(e.id) || !e[key]) continue;
    const list = groups.get(e[key]);
    if (list) list.push(e);
    else groups.set(e[key], [e]);
  }
  return groups;
}

/** Streamed search with bounded top-k retention and the same total order as searchWorkspace. */
export async function streamSearch(session, query, options, conflicts) {
  const view = await session.readView();
  const seen = new Set();
  const batches = [];
  batches.push([]);
  for await (const rows of session.months()) batches.push(rows);
  batches.push(view.workspace.entries);
  const limit = Math.max(1, Math.floor(options.limit || 50));
  const offset = Math.max(0, Math.floor(options.offset || 0));
  // Score once per matching document; keep only offset+limit leaders.
  const matched = [];
  let total = 0;
  const normalize = (t) => t.normalize('NFKC').toLowerCase();
  const terms = normalize(query).trim().split(/\s+/).filter(Boolean);
  if (!terms.length) return { total: 0, items: [] };
  const cmp = (a, b) =>
    b.score - a.score ||
    b.doc.result.updatedAt.localeCompare(a.doc.result.updatedAt) ||
    a.doc.result.kind.localeCompare(b.doc.result.kind) ||
    a.doc.result.id.localeCompare(b.doc.result.id);
  for (const entries of batches) {
    const index = buildSearchIndex(
      { ...view.workspace, entries: entries.filter((e) => !seen.has(e.id)) },
      conflicts,
    );
    for (const e of entries) seen.add(e.id);
    if (entries.length === 0 && total === 0 && matched.length === 0) {
      // Evaluate non-entry documents on the first (empty) batch only.
    } else if (entries.length) {
      // Non-entry docs were handled on the first batch; filter to this slice.
    }
    for (const doc of index) {
      if (entries.length && doc.result.kind !== 'entry') continue;
      const key = doc.result.kind + ':' + doc.result.id;
      if (seen.has(key)) continue;
      seen.add(key);
      if (options.kind && doc.result.kind !== options.kind) continue;
      if (!options.includeDeleted && doc.result.deleted) continue;
      if (!terms.every((t) => doc.searchable.includes(t))) continue;
      total++;
      matched.push({
        doc,
        score: terms.filter((t) => doc.title.includes(t)).length,
      });
    }
    matched.sort(cmp);
    if (matched.length > offset + limit) matched.length = offset + limit;
  }
  return {
    total,
    items: matched.slice(offset, offset + limit).map((m) => m.doc.result),
  };
}

/** Stream entries into CSV (single header, monthly batches). */
export async function streamCsv(session, targetPath, zone) {
  const view = (await session.readView()).workspace;
  const out = targetPath
    ? createWriteStream(targetPath, { mode: 0o600 })
    : null;
  const write = (text) =>
    new Promise((res, rej) => {
      if (!out) {
        process.stdout.write(text, (err) => (err ? rej(err) : res()));
        return;
      }
      if (out.write(text)) res();
      else out.once('drain', res);
    });
  try {
    const headerText = csv({ ...view, entries: [] }, [], zone);
    const headerLine = headerText.split('\n')[0];
    await write(headerText.endsWith('\n') ? headerText : headerText + '\n');
    const seen = new Set();
    const emit = async (rows) => {
      const batch = rows.filter((e) => !seen.has(e.id) && !e.deletedAt);
      for (const e of rows) seen.add(e.id);
      if (!batch.length) return;
      const text = csv({ ...view, entries: batch }, batch, zone);
      const idx = text.indexOf('\n');
      if (text.startsWith(headerLine) && idx !== -1) {
        const body = text.slice(idx + 1);
        await write(body.endsWith('\n') ? body : body + '\n');
      } else await write(text.endsWith('\n') ? text : text + '\n');
    };
    for await (const rows of session.months()) await emit(rows);
    await emit(view.entries);
    if (out)
      await new Promise((res, rej) =>
        out.end((err) => (err ? rej(err) : res())),
      );
  } finally {
    if (out && !out.closed) out.destroy();
  }
}

export async function readFull(session) {
  const state = await session.readAll();
  return { workspace: state.workspace, meta: state };
}

/** Resolve short ID prefixes to unique full record IDs (month index lookup). */
export async function resolvePrefixes(session, prefixes) {
  if (!prefixes?.length) return [];
  const unique = [...new Set(prefixes.map(String))];
  const found = await session.resolveIds(unique);
  return unique.map((p) => {
    const matches = found.filter((id) => id.startsWith(p));
    if (matches.length !== 1) throw new Error('记录 ID 不存在或匹配不唯一');
    return matches[0];
  });
}
export async function resolveEntryScope(session, scope) {
  if (!scope?.ids?.length) return scope;
  return { ...scope, ids: await resolvePrefixes(session, scope.ids) };
}
export function commandScopeOf(pos, flags) {
  const [cmd, sub] = pos;
  const ids = [];
  if (
    [
      'edit',
      'delete',
      'restore',
      'repeat',
      'split',
      'bulk-edit',
      'merge',
    ].includes(cmd) &&
    sub
  )
    ids.push(...String(sub).split(','));
  if (flags.switch) ids.push(String(flags.switch));
  if (cmd === 'stop' && flags.id) ids.push(String(flags.id));
  return { ids: ids.length ? ids : undefined, running: true };
}

/** Shared-backend mutation (scoped/windowed journaled write; conflict guard;
 * optional pre-change ZIP export via `--backup FILE.zip`). */
export async function mutateShared({
  session,
  pos,
  flags,
  fn,
  scopeOverride,
  skipConflictGuard = false,
}) {
  await requireWorkspace(session);
  if (flags.backup !== undefined)
    await exportWorkspaceZip(session.context, resolve(String(flags.backup)));
  const apply = (s, guarded) => {
    const w = s.workspace;
    const result = fn(w, s);
    if (!skipConflictGuard)
      for (const g of guarded) {
        const next = w[g.collection]?.find((e) => e.id === g.entityId);
        if (!sameContent(g.previous, next))
          throw new Error('该记录存在冲突，请先使用 conflicts resolve 处理');
      }
    return result;
  };
  const guardsOf = (s) =>
    (s.conflicts || [])
      .filter((c) => c.collection !== 'preferences')
      .map((c) => ({
        collection: c.collection,
        entityId: c.entityId,
        previous: clone(
          (s.workspace[c.collection] || []).find((e) => e.id === c.entityId) ??
            null,
        ),
      }));
  const view = await session.readView();
  if (view.workspace.entryWindow) {
    let result;
    const rawScope = scopeOverride ?? commandScopeOf(pos, flags);
    // Leave multi-id organize requests unresolved only when caller asked to
    // keep prefixes out; every scoped write takes unique full record IDs.
    const writeScope = await resolveEntryScope(session, rawScope);
    await session.write(writeScope, (s) => {
      const guarded = guardsOf(s);
      const before = clone(s.workspace);
      result = apply(s, guarded);
      // record() bumps revision & marks dirty; bump the edit generation when
      // data changed (parity with legacy CLI; deferSync is true in record).
      if (!sameContent(before, s.workspace))
        s.localRevision = (s.localRevision || 0) + 1;
    });
    return result;
  }
  let result;
  await session.transact((s) => {
    const guarded = guardsOf(s);
    const before = clone(s.workspace);
    result = apply(s, guarded);
    s.revision++;
    if (!sameContent(before, s.workspace)) {
      s.dirty = true;
      s.localRevision = (s.localRevision || 0) + 1;
    }
  });
  return result;
}

/** Shared-transaction write for workspace + metadata changes (conflicts, undo metadata). */
export async function transactWorkspace(session, fn) {
  await requireWorkspace(session);
  let result;
  await session.transact((s) => {
    const before = clone(s.workspace);
    result = fn(s.workspace, s);
    s.revision++;
    if (!sameContent(before, s.workspace)) {
      s.dirty = true;
      s.localRevision = (s.localRevision || 0) + 1;
    }
  });
  return result;
}

export function excludedEntryConflicts(meta) {
  return new Set(
    (meta.conflicts || [])
      .filter((c) => c.collection === 'entries')
      .map((c) => c.entityId),
  );
}

export async function openSessionForCli({ dir, flags }) {
  return openCliSession({
    dir,
    hostBinary: flags['host-bin'] || process.env.LIFELOG_HOST_BIN || undefined,
    cacheDir: join(dir, '.timeflow-local/cache'),
    // Isolated test harnesses only (never documented as an auth bypass).
    ephemeralVault:
      process.env.LIFELOG_HOST_EPHEMERAL_VAULT === '1' ||
      process.env.NODE_ENV === 'test',
  });
}
export { canonical, workspaceDirty };

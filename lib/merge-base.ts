import {
  clone,
  requireComplete,
  validateWorkspace,
  workspaceFingerprint,
  type Workspace,
  type Collection,
} from './core.ts';
import { sameContent, sameWorkspaceContent } from './content-equal.ts';
import type { Flight } from './local-state.ts';
import { AppError } from './errors.ts';
import { fileBaseVersion, fileVersion } from './file-base-version.ts';

export const collections = [
  'entries',
  'categories',
  'tags',
  'tasks',
  'notes',
  'plans',
  'planSeries',
  'projects',
  'projectBudgets',
  'habits',
  'habitLogs',
  'templates',
] as const satisfies readonly Collection[];
type Entity = Workspace[Collection][number];
export type Originals = Record<
  string,
  Entity | Workspace['manifest'] | Workspace['preferences'] | null
>;
export type SparseBase = {
  kind: 'timeflow-base-v1';
  id: string;
  checksum: string;
  originals: Originals;
  order?: Partial<Record<Collection, string[]>>;
};
type Stored = Workspace | SparseBase;

export function sparse(value: unknown): value is SparseBase {
  return (
    !!value &&
    typeof value === 'object' &&
    (value as SparseBase).kind === 'timeflow-base-v1'
  );
}
function broken(): never {
  throw new AppError('sync.baseInvalid');
}

// Detect accidental loss of a preimage, or edits made outside file-store
// transactions. This checksum is not used to authenticate remote objects.
function checksum(workspace: Workspace) {
  const content = workspaceFingerprint(workspace);
  let value = 2166136261;
  for (let i = 0; i < content.length; i++)
    value = Math.imul(value ^ content.charCodeAt(i), 16777619);
  return content.length.toString(36) + '-' + (value >>> 0).toString(36);
}

export function originalChanges(
  current: Workspace,
  base: Workspace,
): Originals {
  const changes: Originals = {};
  for (const k of ['manifest', 'preferences'] as const)
    if (!sameContent(current[k], base[k])) changes[k] = base[k];
  for (const name of collections) {
    const before = new Map<string, Entity>(
      (base[name] ?? []).map((x) => [x.id, x]),
    );
    for (const row of current[name] ?? []) {
      const old = before.get(row.id);
      if (!old || old.updatedAt !== row.updatedAt || !sameContent(old, row))
        changes[name + '/' + row.id] = old ?? null;
      before.delete(row.id);
    }
    for (const [id, item] of before) changes[name + '/' + id] = item;
  }
  return changes;
}
type BaseOrder = 'preserve' | 'by-id';

export function compactBase(
  current: Workspace,
  base: Workspace,
  measure = checksum,
  order: BaseOrder = 'preserve',
): SparseBase {
  requireComplete(current);
  requireComplete(base);
  if (current.manifest.workspaceId !== base.manifest.workspaceId) broken();
  const originals = originalChanges(current, base);
  const delta: SparseBase = {
    kind: 'timeflow-base-v1',
    id: base.manifest.workspaceId,
    checksum: measure(base),
    originals,
  };
  // A recent-first download and a directory scan can enumerate the same
  // Git files in different orders. Their local merge base is keyed by ID,
  // so do not keep a full positional index for a permutation. Preserve
  // missing IDs and the exact order of backup and in-flight snapshots.
  for (const name of collections) {
    const previous = base[name] ?? [];
    let i = 0,
      changed = false;
    for (const row of current[name] ?? []) {
      if (originals[name + '/' + row.id] === null) continue;
      if (order === 'preserve' && previous[i]?.id !== row.id) {
        changed = true;
        break;
      }
      i++;
    }
    if (changed || i !== previous.length)
      (delta.order ??= {})[name] = previous.map((row) => row.id);
  }
  return delta;
}
type LocalCheck = (base: Workspace, expected: string) => string | undefined;
export function expandBase(
  current: Workspace,
  stored: unknown,
  localCheck?: LocalCheck,
): Workspace {
  if (!sparse(stored)) return validateWorkspace(stored);
  requireComplete(current);
  if (
    stored.id !== current.manifest.workspaceId ||
    !stored.originals ||
    typeof stored.originals !== 'object' ||
    Array.isArray(stored.originals)
  )
    broken();
  const base = clone(current);
  const groups = new Map<Collection, Map<string, Entity | null>>();
  for (const [key, value] of Object.entries(stored.originals)) {
    if (key === 'manifest' || key === 'preferences') {
      if (!value) broken();
      Object.assign(base, { [key]: clone(value) });
      continue;
    }
    const [kind, id, extra] = key.split('/');
    const name = kind as Collection;
    if (
      !collections.includes(name) ||
      !id ||
      extra !== undefined ||
      (value !== null &&
        (typeof value !== 'object' || !('id' in value) || value.id !== id))
    )
      broken();
    if (!groups.has(name)) groups.set(name, new Map());
    groups.get(name)!.set(id, value as Entity | null);
  }
  for (const name of collections) {
    const edits = groups.get(name);
    const order = stored.order?.[name];
    if (!edits && !order) continue;
    if (order && !Array.isArray(order)) broken();
    const items = new Map<string, Entity>(
      (base[name] ?? []).map((item) => [item.id, item]),
    );
    for (const [id, item] of edits ?? []) {
      if (item === null) items.delete(id);
      else items.set(id, clone(item));
    }
    if (
      order &&
      (items.size !== order.length || new Set(order).size !== items.size)
    )
      broken();
    Object.assign(base, {
      [name]: order
        ? order.map((id) => items.get(id) ?? broken())
        : [...items.values()],
    });
  }
  if (
    base.manifest.workspaceId !== stored.id ||
    (fileVersion(stored.checksum)
      ? fileBaseVersion(base)
      : (localCheck?.(base, stored.checksum) ?? checksum(base))) !==
      stored.checksum
  )
    broken();
  return validateWorkspace(base);
}

// A flight is immutable. Its candidate is relative to the confirmed baseline,
// and the originally captured local version is relative to the candidate.
// The very first upload has no confirmed base and therefore keeps its candidate.
type PackedFlight = Omit<Flight, 'captured' | 'sent'> & {
  captured: Stored;
  sent: Stored;
};
export function compactFlight(
  flight: Flight,
  base: Workspace | null,
): PackedFlight {
  return {
    ...flight,
    captured: compactBase(flight.sent, flight.captured),
    sent: base ? compactBase(base, flight.sent) : flight.sent,
  };
}
export function expandFlight(
  stored: Flight | PackedFlight,
  base: Workspace | null,
  localCheck?: LocalCheck,
): Flight {
  const sent = sparse(stored.sent)
    ? expandBase(base ?? broken(), stored.sent, localCheck)
    : stored.sent;
  const captured = sparse(stored.captured)
    ? expandBase(sent, stored.captured, localCheck)
    : stored.captured;
  return { ...stored, captured, sent };
}
export function expandRecovery(
  current: Workspace,
  meta: Record<string, unknown>,
) {
  if (sparse(meta.baseline)) meta.baseline = expandBase(current, meta.baseline);
  if (meta.flight && typeof meta.flight === 'object') {
    const f = meta.flight as PackedFlight;
    if (sparse(f.sent) || sparse(f.captured))
      meta.flight = expandFlight(
        f,
        (meta.baseline as Workspace | null) ?? null,
      );
  }
}
export function compactRecovery(
  current: Workspace,
  meta: Record<string, unknown>,
  measure = checksum,
  order: BaseOrder = 'preserve',
) {
  const base = meta.baseline as Workspace | null;
  if (base && !sparse(base)) {
    meta.dirty = !sameWorkspaceContent(current, base);
    meta.baseline = compactBase(current, base, measure, order);
    const originals = (meta.baseline as SparseBase).originals;
    const entries = Object.keys(originals).filter((key) =>
      key.startsWith('entries/'),
    );
    if (entries.length)
      meta.pendingEntries = Object.fromEntries(
        entries.map((key) => [key.slice(8), meta.revision ?? 0]),
      );
    else delete meta.pendingEntries;
  } else if (!base) meta.dirty = true;
  if (meta.flight && typeof meta.flight === 'object') {
    const f = meta.flight as Flight;
    if (!sparse(f.captured) && !sparse(f.sent))
      meta.flight = compactFlight(f, base);
  }
}
export function rememberOriginals(stored: unknown, originals: Originals) {
  if (!sparse(stored)) return;
  for (const [key, value] of Object.entries(originals))
    if (!Object.hasOwn(stored.originals, key)) stored.originals[key] = value;
}

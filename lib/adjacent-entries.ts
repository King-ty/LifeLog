import { runInline, type Operation } from './operation.ts';
import {
  canonical,
  updateEntryProgram,
  type Entry,
  type Conflict,
  type Workspace,
} from './core.ts';
import { AppError } from './errors.ts';

export type Neighbors = { previous?: Entry; next?: Entry };

// Match actual instants, including seconds and offset changes. Multiple rows
// arriving at or leaving a boundary make that boundary ambiguous.
export function adjacentEntries(entries: Entry[], target: Entry): Neighbors {
  const start = Date.parse(target.startedAt),
    end = target.endedAt ? Date.parse(target.endedAt) : NaN;
  const left: Entry[] = [],
    right: Entry[] = [];
  for (const e of entries) {
    if (e.deletedAt || e.id === target.id) continue;
    const a = Date.parse(e.startedAt),
      b = e.endedAt ? Date.parse(e.endedAt) : NaN;
    if (b === start || a === start) left.push(e);
    if (a === end || b === end) right.push(e);
  }
  return {
    previous:
      left.length === 1 &&
      left[0].endedAt &&
      Date.parse(left[0].endedAt) === start
        ? left[0]
        : undefined,
    next:
      right.length === 1 && Date.parse(right[0].startedAt) === end
        ? right[0]
        : undefined,
  };
}

export function linkedEntries(links: Neighbors): Entry[] {
  return [links.previous, links.next].filter((e): e is Entry => !!e);
}

export function overlapRows(entries: Entry[], links: Neighbors) {
  if (!links.previous && !links.next) return entries;
  return entries.filter(
    (e) => e.id !== links.previous?.id && e.id !== links.next?.id,
  );
}

// Called inside the entry transaction. Stage every new endpoint before
// replacing any row, so a validation error leaves the entire group intact.
export function* editWithNeighborsProgram(
  w: Workspace,
  target: Entry,
  patch: Partial<Entry>,
  links: Neighbors,
  conflicts: Conflict[],
): Operation<Entry[]> {
  if (!links.previous && !links.next)
    return [yield* updateEntryProgram(w, target.id, patch)];
  const before = [target, ...linkedEntries(links)];
  const current = adjacentEntries(w.entries, target);
  for (const side of ['previous', 'next'] as const) {
    if (links[side] && current[side]?.id !== links[side]?.id)
      throw new AppError('entryEdit.changed');
  }
  const positions = before.map((e) =>
    w.entries.findIndex((row) => row.id === e.id),
  );
  for (const [i, e] of before.entries()) {
    if (positions[i] < 0 || canonical(w.entries[positions[i]]) !== canonical(e))
      throw new AppError('entryEdit.changed');
    if (
      conflicts.some((c) => c.collection === 'entries' && c.entityId === e.id)
    )
      throw new AppError('entryEdit.conflict');
  }
  const working = { ...w, entries: [...before] };
  const edited = yield* updateEntryProgram(working, target.id, patch);
  if (links.previous)
    yield* updateEntryProgram(working, links.previous.id, {
      endedAt: edited.startedAt,
      endTimeZone: edited.startTimeZone,
    });
  if (links.next) {
    if (!edited.endedAt || !edited.endTimeZone)
      throw new AppError('entryEdit.changed');
    yield* updateEntryProgram(working, links.next.id, {
      startedAt: edited.endedAt,
      startTimeZone: edited.endTimeZone,
    });
  }
  positions.forEach((at, i) => {
    w.entries[at] = working.entries[i];
  });
  return working.entries;
}

export function editWithNeighbors(
  ...args: Parameters<typeof editWithNeighborsProgram>
) {
  return runInline(editWithNeighborsProgram(...args));
}

import { canonical, type Conflict } from './core.ts';
import { reviewFields } from './conflict-review.ts';

/** A split/merge must be reviewed as a group, even when entered from a child. */
export function conflictListItems(conflicts: Conflict[], entityId?: string) {
  const groups = new Map<string, { conflict: Conflict; members: Conflict[] }>();
  for (const conflict of conflicts) {
    const key = conflict.groupId ? 'group:' + conflict.groupId : conflict.id;
    const group = groups.get(key);
    if (group) group.members.push(conflict);
    else groups.set(key, { conflict, members: [conflict] });
  }
  const items = [...groups.values()];
  const index = entityId
    ? items.findIndex((item) =>
        item.members.some((c) => c.entityId === entityId),
      )
    : -1;
  if (index > 0) items.unshift(...items.splice(index, 1));
  return items;
}

export function conflictTitle(conflict: Conflict) {
  for (const candidate of [conflict.local, conflict.remote, conflict.base]) {
    const entity = candidate as Record<string, unknown> | null;
    const value = [
      entity?.title,
      entity?.name,
      entity?.text,
      entity?.description,
      entity?.date,
    ].find((v): v is string => typeof v === 'string' && !!v.trim());
    if (value) return value.trim().split(/\r?\n/)[0].slice(0, 120);
  }
  return conflict.entityId.slice(0, 8);
}

// JSON member order is incidental. Keep the familiar note summary order
// across native serializers and restored files, including future fields.
const noteSummary = ['date', 'text', 'deletedAt'];
function noteRank(field: string) {
  const index = noteSummary.indexOf(field);
  return index < 0 ? noteSummary.length : index;
}

export function conflictDifferences(conflict: Conflict) {
  const local = conflict.local as Record<string, unknown> | null;
  const remote = conflict.remote as Record<string, unknown> | null;
  const different = reviewFields(conflict).filter(
    (field) => canonical(local?.[field]) !== canonical(remote?.[field]),
  );
  return conflict.collection === 'notes'
    ? different.sort((a, b) => noteRank(a) - noteRank(b))
    : different;
}

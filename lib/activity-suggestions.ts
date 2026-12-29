import {
  canonical,
  type ActivityTemplate,
  type Conflict,
  type Entry,
  type Workspace,
} from './core.ts';
import { AppError } from './errors.ts';
import { reusableActivity, type Activity } from './reusable-activity.ts';
import { localShortcuts, type ShortcutPreferences } from './display-privacy.ts';
import type { LocalState } from './local-state.ts';

export const LOOKBACK = 30 * 86400000;
const threshold = 3;
type Sample = { row: Entry; original: Entry; key: string; at: number };
type Group = { members: Map<string, Sample>; latest?: Sample };
function newer(a: Sample, b: Sample | undefined) {
  return !b || a.at > b.at || (a.at === b.at && a.row.id > b.row.id);
}
export type Suggestion = {
  key: string;
  source: Entry;
  activity: Activity;
  count: number;
  latest: number;
};

export function shortcutSettings(s: LocalState) {
  return localShortcuts(s.widgetSettings, s.workspace.manifest.workspaceId);
}

export function updateShortcuts(
  s: LocalState,
  workspaceId: string,
  update: (current: ShortcutPreferences) => Partial<ShortcutPreferences>,
) {
  if (s.workspace.manifest.workspaceId !== workspaceId)
    throw new AppError('template.changed');
  const current = shortcutSettings(s);
  s.widgetSettings = {
    ...s.widgetSettings,
    shortcuts: { ...current, ...update(current) },
  };
}

export function orderedTemplates(w: Workspace, settings: ShortcutPreferences) {
  const rank = new Map(settings.pinnedTemplates.map((id, i) => [id, i]));
  return w.templates
    .filter((t) => !t.deletedAt)
    .sort(
      (a, b) =>
        (rank.get(a.id) ?? Infinity) - (rank.get(b.id) ?? Infinity) ||
        b.createdAt.localeCompare(a.createdAt) ||
        a.id.localeCompare(b.id),
    );
}

function groupKey(a: Activity | Entry) {
  return JSON.stringify([
    a.description.trim(),
    a.categoryId,
    [...a.tagIds].sort(),
    a.taskId,
    a.projectId ?? null,
    a.habitId ?? null,
  ]);
}
function meaningful(a: Activity) {
  return !!(
    a.description ||
    a.taskId ||
    a.projectId ||
    a.habitId ||
    a.tagIds.length
  );
}
function eligible(e: Entry, now: number) {
  if (!e.endedAt || e.deletedAt) return false;
  const start = Date.parse(e.startedAt);
  return (
    start >= now - LOOKBACK && start <= now && Date.parse(e.endedAt) <= now
  );
}
function sameActivity(a: Entry, b: Entry) {
  return (
    a === b ||
    (a.description === b.description &&
      a.categoryId === b.categoryId &&
      a.taskId === b.taskId &&
      a.projectId === b.projectId &&
      a.habitId === b.habitId &&
      a.tagIds.length === b.tagIds.length &&
      a.tagIds.every((tag, i) => b.tagIds[i] === tag))
  );
}

export function verifiedSource(
  w: Workspace,
  expected: Entry,
  conflicts: Conflict[],
) {
  const source = w.entries.find((e) => e.id === expected.id);
  if (
    !source ||
    source.deletedAt ||
    !source.endedAt ||
    canonical(source) !== canonical(expected) ||
    conflicts.some(
      (c) => c.collection === 'entries' && c.entityId === expected.id,
    )
  )
    throw new AppError('entryEdit.changed');
  return source;
}
export function suggestionSource(
  w: Workspace,
  item: Suggestion,
  conflicts: Conflict[],
  at: number,
) {
  const source = verifiedSource(w, item.source, conflicts);
  if (
    !eligible(source, at) ||
    groupKey(reusableActivity(w, source, conflicts)) !== groupKey(item.activity)
  )
    throw new AppError('entryEdit.changed');
  return source;
}

// The index lives only for the mounted workspace. The recent projection
// includes all 30 days. Reconcile membership by stable ID so a sync, undo,
// deletion or a tag-only edit updates just the affected groups.
export function activityIndex() {
  let workspaceId = '';
  const rows = new Map<string, Sample>();
  const groups = new Map<string, Group>();
  function remove(id: string, sample: Sample) {
    const bucket = groups.get(sample.key)!;
    bucket.members.delete(id);
    if (bucket.latest === sample) bucket.latest = undefined;
    if (!bucket.members.size) groups.delete(sample.key);
    rows.delete(id);
  }
  return (
    w: Workspace,
    conflicts: Conflict[],
    settings: ShortcutPreferences,
    now: number,
  ) => {
    if (workspaceId !== w.manifest.workspaceId) {
      workspaceId = w.manifest.workspaceId;
      groups.clear();
      rows.clear();
    }
    const blocked = new Set(
      conflicts
        .filter((c) => c.collection === 'entries')
        .map((c) => c.entityId),
    );
    const seen = new Set<string>();
    let updates = 0;
    for (const e of w.entries) {
      if (blocked.has(e.id) || !eligible(e, now)) continue;
      seen.add(e.id);
      const old = rows.get(e.id);
      if (
        old &&
        old.original.startedAt === e.startedAt &&
        sameActivity(old.original, e)
      ) {
        old.row = e;
        continue;
      }
      if (old) remove(e.id, old);
      const sample = {
        row: e,
        original: { ...e, tagIds: [...e.tagIds] },
        at: Date.parse(e.startedAt),
        key: groupKey(e),
      };
      if (!groups.has(sample.key))
        groups.set(sample.key, { members: new Map() });
      const group = groups.get(sample.key)!;
      if (!group.members.size || (group.latest && newer(sample, group.latest)))
        group.latest = sample;
      group.members.set(e.id, sample);
      rows.set(e.id, sample);
      updates++;
    }
    for (const [id, sample] of rows)
      if (!seen.has(id)) {
        remove(id, sample);
        updates++;
      }
    const suggestions: Suggestion[] = [];
    const hidden = new Set(settings.hiddenSuggestions);
    const taken = new Set(
      w.templates
        .filter((t) => !t.deletedAt)
        .map((t) => groupKey(reusableActivity(w, t, conflicts))),
    );
    for (const [key, bucket] of groups) {
      if (bucket.members.size < threshold || hidden.has(key)) continue;
      // Only losing the latest sample can require rescanning this group.
      if (!bucket.latest)
        for (const sample of bucket.members.values()) {
          if (newer(sample, bucket.latest)) bucket.latest = sample;
        }
      const last = bucket.latest!;
      const activity = reusableActivity(w, last.row, conflicts);
      if (!meaningful(activity) || taken.has(groupKey(activity))) continue;
      suggestions.push({
        key,
        source: last.row,
        activity,
        count: bucket.members.size,
        latest: last.at,
      });
    }
    suggestions.sort(
      (a, b) =>
        b.count - a.count || b.latest - a.latest || a.key.localeCompare(b.key),
    );
    const kinds = new Set<string>();
    return {
      updates,
      suggestions: suggestions.filter((s) => {
        const key = groupKey(s.activity);
        if (kinds.has(key)) return false;
        kinds.add(key);
        return true;
      }),
    };
  };
}

export function templateShortcut(
  s: LocalState,
  expected: ActivityTemplate,
  command: 'pin' | 'bind' | 'up' | 'down',
) {
  const ws = s.workspace;
  if (!ws.templates.some((t) => t.id === expected.id && !t.deletedAt))
    throw new AppError('template.changed');
  updateShortcuts(s, ws.manifest.workspaceId, (p) => {
    if (command === 'bind')
      return {
        boundTemplateId: p.boundTemplateId === expected.id ? null : expected.id,
      };
    const ids = p.pinnedTemplates.filter((id) =>
      ws.templates.some((t) => !t.deletedAt && t.id === id),
    );
    const idx = ids.indexOf(expected.id);
    if (command === 'pin')
      return {
        pinnedTemplates:
          idx < 0
            ? [expected.id, ...ids]
            : ids.filter((id) => id !== expected.id),
      };
    const dest = idx + (command === 'up' ? -1 : 1);
    if (idx >= 0 && dest >= 0 && dest < ids.length)
      [ids[idx], ids[dest]] = [ids[dest], ids[idx]];
    return { pinnedTemplates: ids };
  });
}

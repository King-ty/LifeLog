import { runInline, type Operation } from './operation.ts';
import {
  canonical,
  clone,
  ensureTags,
  updateEntryProgram,
  uid,
  type Entry,
  type Workspace,
} from './core.ts';
import { stoppedExtensions } from './timer-origin.ts';
import { tagNames } from './tag-names.ts';

export type RunningDraftFields = {
  text: string;
  categoryId: string;
  projectId: string;
  tags: string;
};

export type RunningDraft = RunningDraftFields & {
  id: string;
  expected: Entry;
  version: number;
};

export function createRunningDraft(
  entry: Entry,
  fields: RunningDraftFields,
  version: number,
): RunningDraft {
  return { id: entry.id, expected: clone(entry), ...fields, version };
}

function runningEntry(ws: Workspace, id: string, endedMessage: string): Entry {
  const current = ws.entries.find((entry) => entry.id === id);
  if (!current || current.endedAt || current.deletedAt)
    throw new Error(endedMessage);
  return current;
}

function unchanged(current: Entry, expected: Entry, message: string) {
  if (canonical(current) !== canonical(expected)) throw new Error(message);
}

function draftPatch(ws: Workspace, draft: RunningDraft): Partial<Entry> {
  return {
    projectId: draft.projectId === 'none' ? null : draft.projectId,
    description: draft.text,
    categoryId: draft.categoryId === 'none' ? null : draft.categoryId,
    tagIds: ensureTags(ws, tagNames(draft.tags)),
  };
}

export function* applyRunningDraftProgram(
  ws: Workspace,
  draft: RunningDraft,
): Operation<Entry> {
  const current = runningEntry(
    ws,
    draft.id,
    '记录已在其他位置结束，草稿尚未覆盖原记录',
  );
  unchanged(
    current,
    draft.expected,
    '记录已在其他位置修改，当前输入未覆盖新版本。请重新编辑记录确认。',
  );
  return yield* updateEntryProgram(ws, draft.id, draftPatch(ws, draft));
}

export function* discardRunningEntryProgram(
  ws: Workspace,
  id: string,
  deletedAt: string,
): Operation<Entry> {
  runningEntry(ws, id, '记录已在其他位置结束或删除，请刷新');
  return yield* updateEntryProgram(ws, id, { deletedAt });
}

export function* stopRunningEntryProgram(
  ws: Workspace,
  id: string,
  options: {
    endedAt: string;
    endTimeZone: string;
    draft?: RunningDraft | null;
  },
): Operation<Entry> {
  const current = runningEntry(ws, id, '记录已在其他位置结束或删除，请刷新');
  const patch: Partial<Entry> = {
    endedAt: options.endedAt,
    endTimeZone: options.endTimeZone,
    extensions: stoppedExtensions(
      current,
      uid(),
      options.endedAt,
      options.endTimeZone,
    ),
  };
  const draft = options.draft?.id === id ? options.draft : null;
  if (draft) {
    unchanged(
      current,
      draft.expected,
      '记录已在其他位置修改，未覆盖新内容。请重新打开编辑记录确认。',
    );
    Object.assign(patch, draftPatch(ws, draft));
  }
  return yield* updateEntryProgram(ws, id, patch);
}

/**
 * Reconciles the pending draft after a save commits. A draft the user kept
 * editing stays pending; when the entry did not change underneath it, its
 * baseline advances to the freshly saved entry so the next save still passes
 * the concurrent-edit check.
 */
export function reconcileRunningDraft(
  latest: RunningDraft | null,
  saved: RunningDraft,
  savedEntry: Entry | undefined,
): RunningDraft | null {
  if (!latest || latest.version === saved.version) return null;
  if (
    latest.id === saved.id &&
    savedEntry &&
    canonical(latest.expected) === canonical(saved.expected)
  )
    return { ...latest, expected: clone(savedEntry) };
  return latest;
}

export function applyRunningDraft(
  ...args: Parameters<typeof applyRunningDraftProgram>
) {
  return runInline(applyRunningDraftProgram(...args));
}
export function discardRunningEntry(
  ...args: Parameters<typeof discardRunningEntryProgram>
) {
  return runInline(discardRunningEntryProgram(...args));
}
export function stopRunningEntry(
  ...args: Parameters<typeof stopRunningEntryProgram>
) {
  return runInline(stopRunningEntryProgram(...args));
}

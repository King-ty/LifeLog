import { clockAhead } from './entry-time.ts';
import { AppError } from '../../lib/errors.ts';
import {
  uid,
  ensureTags,
  validateStoredEntry,
  type Entry,
  type Workspace,
  type EntryInput,
} from '../../lib/core.ts';
const stopKey = 'lifelog.timerStop';
export function clearEditedStop(before: Entry, after: Entry) {
  if (!before.extensions?.[stopKey]) return;
  if (
    before.startedAt !== after.startedAt ||
    before.endedAt !== after.endedAt ||
    before.endTimeZone !== after.endTimeZone ||
    before.deletedAt !== after.deletedAt
  ) {
    after.extensions = { ...after.extensions };
    delete after.extensions[stopKey];
  }
}

export function addEntry(w: Workspace, input: EntryInput, deviceId: string) {
  const now = new Date().toISOString();
  const linkedPlan = w.plans.find((p) => p.id === input.planId);
  const startedAt = input.startedAt;
  const e: Entry = {
    schemaVersion: 1,
    id: uid(),
    createdAt: now,
    updatedAt: now,
    startedAt,
    endedAt: input.endedAt,
    startTimeZone: input.timeZone,
    endTimeZone: input.endedAt ? input.timeZone : null,
    description: (input.description || '').trim(),
    categoryId: input.categoryId || null,
    tagIds: ensureTags(w, input.tags || []),
    taskId: input.taskId || null,
    planId: input.planId || null,
    projectId:
      input.projectId !== undefined
        ? input.projectId
        : linkedPlan?.projectId !== undefined
          ? linkedPlan.projectId
          : (w.tasks.find((t) => t.id === input.taskId)?.projectId ?? null),
    ...(input.habitId !== undefined
      ? { habitId: input.habitId }
      : linkedPlan?.habitId &&
          w.habits?.some(
            (h) => h.id === linkedPlan.habitId && h.kind === 'duration',
          )
        ? { habitId: linkedPlan.habitId }
        : {}),
    source: input.source || 'manual',
    createdOnDeviceId: deviceId,
    deletedAt: null,
    extensions: input.extensions ? { ...input.extensions } : {},
  };
  validateEntry(e, w);
  w.entries.push(e);
  return e;
}
export function updateEntry(w: Workspace, id: string, patch: Partial<Entry>) {
  const index = w.entries.findIndex((e) => e.id === id);
  if (index < 0) throw new Error('记录不存在');
  const prev = w.entries[index];
  const next = {
    ...prev,
    ...patch,
    id: prev.id,
    createdAt: prev.createdAt,
    updatedAt: new Date().toISOString(),
  };
  clearEditedStop(prev, next);
  validateEntry(next, w);
  w.entries[index] = next;
  return next;
}
export function validateEntry(e: Entry, w: Workspace) {
  validateStoredEntry(e, w);
  if (clockAhead(e, Date.now())) {
    if (!e.endedAt) throw new AppError('entry.futureStart');
    throw new Error('实际记录的结束时间不能在未来');
  }
}

import { runInline, type Operation } from './operation.ts';
import {
  addEntryProgram,
  type Conflict,
  type Entry,
  type Workspace,
  type ActivityTemplate,
} from './core.ts';
import { currentTemplate } from './activity-templates.ts';

export type Activity = Pick<
  ActivityTemplate,
  'description' | 'tagIds' | 'categoryId' | 'projectId' | 'taskId' | 'habitId'
>;
type Source = Pick<Entry, keyof Activity>;

// A historical link remains on the original row for reporting, but it need not
// be available to a new timer. Check against the transaction's current catalog.
export function reusableActivity(
  w: Workspace,
  source: Source,
  conflicts: Conflict[] = [],
): Activity {
  const allowed = (kind: Conflict['collection'], id: string) =>
    !conflicts.some((c) => c.collection === kind && c.entityId === id);
  const category = w.categories.find(
    (c) =>
      c.id === source.categoryId &&
      !c.archivedAt &&
      allowed('categories', c.id),
  );
  const project = w.projects.find(
    (p) =>
      p.id === source.projectId &&
      !p.deletedAt &&
      !p.completedAt &&
      !p.archivedAt &&
      allowed('projects', p.id),
  );
  const task = w.tasks.find(
    (t) =>
      t.id === source.taskId &&
      !t.deletedAt &&
      !t.completedAt &&
      allowed('tasks', t.id),
  );
  const habit = w.habits.find(
    (h) =>
      h.id === source.habitId &&
      h.kind === 'duration' &&
      !h.deletedAt &&
      !h.archivedAt &&
      allowed('habits', h.id),
  );
  return {
    description: source.description.trim(),
    categoryId: category?.id ?? null,
    tagIds: [
      ...new Set(
        source.tagIds.filter(
          (id) => w.tags.some((t) => t.id === id) && allowed('tags', id),
        ),
      ),
    ].sort(),
    taskId: task?.id ?? null,
    projectId: project?.id ?? null,
    habitId: habit?.id ?? null,
  };
}

export function* startActivityProgram(
  w: Workspace,
  source: Source,
  deviceId: string,
  timeZone: string,
  startedAt: string,
  conflicts: Conflict[] = [],
): Operation<Entry> {
  const { tagIds, habitId, ...fields } = reusableActivity(w, source, conflicts);
  const entry = yield* addEntryProgram(
    w,
    {
      ...fields,
      ...(habitId ? { habitId } : {}),
      planId: null,
      startedAt,
      endedAt: null,
      timeZone,
      source: 'timer',
    },
    deviceId,
  );
  // IDs survive tag renames and same-name tags imported from other devices.
  entry.tagIds = tagIds;
  return entry;
}

export function* startTemplateProgram(
  w: Workspace,
  expected: ActivityTemplate,
  deviceId: string,
  timeZone: string,
  startedAt: string,
  conflicts: Conflict[] = [],
): Operation<Entry> {
  return yield* startActivityProgram(
    w,
    currentTemplate(w, expected, conflicts),
    deviceId,
    timeZone,
    startedAt,
    conflicts,
  );
}

export function startActivity(
  ...args: Parameters<typeof startActivityProgram>
) {
  return runInline(startActivityProgram(...args));
}
export function startTemplate(
  ...args: Parameters<typeof startTemplateProgram>
) {
  return runInline(startTemplateProgram(...args));
}

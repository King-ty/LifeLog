import {
  canonical,
  TEMPLATE_FEATURE,
  uid,
  validateTemplate,
  type Workspace,
  type ActivityTemplate,
  type Conflict,
} from './core.ts';
import { AppError } from './errors.ts';

export type TemplateInput = Pick<
  ActivityTemplate,
  | 'name'
  | 'description'
  | 'categoryId'
  | 'tagIds'
  | 'taskId'
  | 'projectId'
  | 'habitId'
>;
type Owner = { deviceId: string; conflicts?: Conflict[] };

export function currentTemplate(
  w: Workspace,
  expected: ActivityTemplate,
  conflicts: Conflict[] = [],
) {
  const item = w.templates.find((t) => t.id === expected.id);
  if (
    !item ||
    item.deletedAt ||
    canonical(item) !== canonical(expected) ||
    conflicts.some(
      (c) => c.collection === 'templates' && c.entityId === item.id,
    )
  )
    throw new AppError('template.changed');
  return item;
}

export function saveTemplate(
  w: Workspace,
  owner: Owner,
  draft: TemplateInput,
  expected?: ActivityTemplate,
) {
  const before = expected
    ? currentTemplate(w, expected, owner.conflicts)
    : null;
  const now = new Date().toISOString();
  // Copy by allowlist so passing an entry as the draft cannot accidentally
  // persist its interval, source ID, extensions or a scheduled occurrence.
  const next: ActivityTemplate = {
    schemaVersion: 1,
    id: before?.id ?? uid(),
    name: draft.name.trim(),
    description: draft.description.trim(),
    categoryId: draft.categoryId,
    tagIds: [...new Set(draft.tagIds)].sort(),
    taskId: draft.taskId,
    projectId: draft.projectId,
    habitId: draft.habitId,
    createdAt: before?.createdAt ?? now,
    createdOnDeviceId: before?.createdOnDeviceId ?? owner.deviceId,
    updatedAt: now,
    deletedAt: null,
    extensions: before?.extensions ?? {},
  };
  validateTemplate(next, w);
  if (!w.manifest.requiredFeatures.includes(TEMPLATE_FEATURE))
    w.manifest.requiredFeatures.push(TEMPLATE_FEATURE);
  if (before) w.templates[w.templates.indexOf(before)] = next;
  else w.templates.push(next);
  return next;
}

export function deleteTemplate(
  w: Workspace,
  owner: Owner,
  expected: ActivityTemplate,
) {
  const item = currentTemplate(w, expected, owner.conflicts);
  const at = new Date().toISOString();
  w.templates[w.templates.indexOf(item)] = {
    ...item,
    deletedAt: at,
    updatedAt: at,
  };
}

import { AppError } from './errors.ts';
import { request, type Operation } from './operation.ts';
import type { Workspace } from './core.ts';

type Subject = 'projects' | 'plans' | 'tasks' | 'habits' | 'notes';
type Row<K extends Subject> = Workspace[K][number];
type Fields = Record<string, unknown>;
export type Create = {
  collection: Subject;
  fields: Fields;
  device: string;
  at: string;
  id: string;
  order?: number;
};
export type Edit = { original: Fields; patch: Fields; at: string };

// User content can be much larger than an IPC frame. Only identity, links
// and fields used by the command are submitted. The caller validates the
// reassembled row before staging it and enabling its required feature.
function project(source: Fields) {
  const fields: Fields = {},
    content: Fields = {};
  for (const [key, value] of Object.entries(source)) {
    if (['extensions', 'notes', 'text', 'tagIds'].includes(key))
      content[key] = value;
    else fields[key] = value;
  }
  return { fields, content };
}

export function* createSubject<K extends Subject>(
  input: Create & { collection: K },
  validate: (row: Row<K>) => void,
): Operation<{ row: Row<K>; feature: string }> {
  const { fields, content } = project(input.fields);
  const result = yield* request('catalogCreate', { ...input, fields });
  if (
    !result?.row ||
    typeof result.feature !== 'string' ||
    result.row.id !== input.id ||
    result.row.createdAt !== input.at ||
    result.row.createdOnDeviceId !== input.device ||
    result.row.updatedAt !== input.at ||
    result.row.deletedAt !== null
  )
    throw new AppError('core.command');
  const row = { ...result.row, ...structuredClone(content) } as Row<K>;
  validate(row);
  return { row, feature: result.feature };
}

export function* editSubject<T extends Row<Subject>>(
  original: T,
  patch: Partial<T>,
  at: string,
  validate: (row: T) => void,
): Operation<T> {
  const before = project(original),
    changes = project(patch);
  const result = yield* request('catalogEdit', {
    original: before.fields,
    patch: changes.fields,
    at,
  });
  if (
    !result ||
    result.id !== original.id ||
    result.createdAt !== original.createdAt ||
    result.createdOnDeviceId !== original.createdOnDeviceId ||
    result.updatedAt !== at ||
    result.schemaVersion !== original.schemaVersion
  )
    throw new AppError('core.command');
  const row = {
    ...result,
    ...before.content,
    ...structuredClone(changes.content),
  } as T;
  validate(row);
  return row;
}

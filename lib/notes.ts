import { createSubject, editSubject } from './catalog-commands.ts';
import { runInline, type Operation } from './operation.ts';
import { uid, validateNote, type DailyNote, type Workspace } from './core.ts';

export function* addNoteProgram(
  w: Workspace,
  date: string,
  text: string,
  deviceId: string,
  id: string = uid(),
): Operation<DailyNote> {
  const { row: note, feature } = yield* createSubject(
    {
      collection: 'notes',
      fields: { date, text },
      at: new Date().toISOString(),
      device: deviceId,
      id,
    },
    validateNote,
  );
  w.notes ??= [];
  w.notes.push(note);
  if (!w.manifest.requiredFeatures.includes(feature))
    w.manifest.requiredFeatures.push(feature);
  return note;
}
export function* updateNoteProgram(
  w: Workspace,
  id: string,
  patch: Partial<Pick<DailyNote, 'date' | 'text' | 'deletedAt'>>,
): Operation<DailyNote> {
  const index = w.notes.findIndex((n) => n.id === id);
  if (index < 0) throw new Error('随手记不存在');
  const note = yield* editSubject(
    w.notes[index],
    patch,
    new Date().toISOString(),
    validateNote,
  );
  w.notes[index] = note;
  return note;
}
export function listNotes(
  w: Workspace,
  filters: { date?: string; search?: string; deleted?: boolean } = {},
) {
  const query = filters.search?.trim().toLocaleLowerCase();
  return (w.notes || [])
    .filter(
      (n) =>
        (filters.deleted ? !!n.deletedAt : !n.deletedAt) &&
        (!filters.date || n.date === filters.date) &&
        (!query || n.text.toLocaleLowerCase().includes(query)),
    )
    .sort(
      (a, b) =>
        b.date.localeCompare(a.date) ||
        b.createdAt.localeCompare(a.createdAt) ||
        b.id.localeCompare(a.id),
    );
}
export function notesText(notes: DailyNote[]) {
  return (
    notes.map((n) => `${n.date}\n${n.text}`).join('\n\n--------\n\n') +
    (notes.length ? '\n' : '')
  );
}

export function addNote(...args: Parameters<typeof addNoteProgram>) {
  return runInline(addNoteProgram(...args));
}
export function updateNote(...args: Parameters<typeof updateNoteProgram>) {
  return runInline(updateNoteProgram(...args));
}

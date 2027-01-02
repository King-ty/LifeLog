import {
  uid,
  validateNote,
  type DailyNote,
  type Workspace,
} from '../../lib/core.ts';

export function addNote(
  w: Workspace,
  date: string,
  text: string,
  deviceId: string,
) {
  const at = new Date().toISOString();
  const note: DailyNote = {
    schemaVersion: 1,
    id: uid(),
    date,
    text,
    createdAt: at,
    updatedAt: at,
    createdOnDeviceId: deviceId,
    deletedAt: null,
  };
  validateNote(note);
  w.notes ??= [];
  w.notes.push(note);
  if (!w.manifest.requiredFeatures.includes('daily-notes-v1'))
    w.manifest.requiredFeatures.push('daily-notes-v1');
  return note;
}
export function updateNote(
  w: Workspace,
  id: string,
  patch: Partial<Pick<DailyNote, 'date' | 'text' | 'deletedAt'>>,
) {
  const index = w.notes.findIndex((n) => n.id === id);
  if (index < 0) throw new Error('随手记不存在');
  const previous = w.notes[index];
  const note = {
    ...previous,
    ...patch,
    id: previous.id,
    schemaVersion: previous.schemaVersion,
    createdAt: previous.createdAt,
    createdOnDeviceId: previous.createdOnDeviceId,
    updatedAt: new Date().toISOString(),
  };
  validateNote(note);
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

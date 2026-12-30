import { rangeBounds, shiftDate, type Entry, type Workspace } from './core.ts';

export type LocalRange = { start: number; end: number };
type Page = { range: LocalRange; rows: Promise<Entry[]> };

export function monthNeighbors(day: string, zone: string) {
  const first = day.slice(0, 8) + '01';
  const last = shiftDate(shiftDate(first, 32).slice(0, 8) + '01', -1);
  const months = [rangeBounds(first, last, zone)];
  if (day <= shiftDate(first, 2)) {
    const prev = shiftDate(first, -1);
    months.push(rangeBounds(prev.slice(0, 8) + '01', prev, zone));
  }
  if (day >= shiftDate(last, -2)) {
    const next = shiftDate(last, 1);
    months.push(
      rangeBounds(
        next,
        shiftDate(shiftDate(next, 32).slice(0, 8) + '01', -1),
        zone,
      ),
    );
  }
  return months;
}

// One cache per local read revision. A restore, edit or sync replaces the
// revision, so a slow read cannot inject stale records into the next one.
export class LocalRanges {
  private pages: Page[] = [];
  private read: (range: LocalRange) => Promise<Entry[]>;
  constructor(read: (range: LocalRange) => Promise<Entry[]>) {
    this.read = read;
  }
  get(range: LocalRange) {
    this.pages = this.pages.filter(
      (p) =>
        p.range.end >= range.start - 32 * 86400000 &&
        p.range.start <= range.end + 32 * 86400000,
    );
    const page = this.pages.find(
      (p) => p.range.start <= range.start && p.range.end >= range.end,
    );
    if (page)
      return page.rows.then((rows) =>
        rows.filter(
          (e) =>
            Date.parse(e.startedAt) < range.end &&
            (!e.endedAt || Date.parse(e.endedAt) > range.start),
        ),
      );
    const rows = this.read(range);
    const next = { range, rows };
    this.pages = [
      next,
      ...this.pages.filter(
        (p) => p.range.start < range.start || p.range.end > range.end,
      ),
    ].slice(0, 3);
    void rows.catch(() => {
      this.pages = this.pages.filter((p) => p !== next);
    });
    return rows;
  }
}

export function addRange(workspace: Workspace, batches: Entry[][]): Workspace {
  const existing = new Map(workspace.entries.map((e) => [e.id, e]));
  for (const entries of batches)
    for (const e of entries) if (!existing.has(e.id)) existing.set(e.id, e);
  if (existing.size === workspace.entries.length) return workspace;
  return { ...workspace, entries: [...existing.values()] };
}

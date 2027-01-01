import { AppError } from './errors.ts';

export type Transition = {
  action: 'start' | 'stop' | 'switch';
  replay: boolean;
  expectedIdle: boolean;
  running: boolean;
  hasTarget: boolean;
  conflict: boolean;
  present: boolean;
  finished: boolean;
  startChanged: boolean;
  elapsed: number | null;
  shortChoice?: 'discard' | 'keep';
};
export type Effect =
  | 'create'
  | 'replay'
  | 'finish'
  | 'discard'
  | 'missing'
  | 'conflict'
  | 'noTarget'
  | 'timer.stale'
  | 'timer.reversed'
  | 'timer.short';

type Selection = {
  projectId?: string | null;
  planProject?: string | null;
  taskProject?: string | null;
  habitId?: string | null;
  planHabit?: string | null;
  duration: boolean;
};
type Operations = {
  arrange: [
    {
      mode: 'merge' | 'split' | 'bulk';
      intervals: number[][];
      at: number | null;
      same: boolean;
      hasCategory: boolean;
      categoryValid: boolean;
      tags?: string;
      validNames: boolean;
      hasName: boolean;
    },
    (
      | {
          error:
            | 'entryEdit.selection'
            | 'entryEdit.splitTime'
            | 'entryEdit.mergeCount'
            | 'entryEdit.attributes'
            | 'entryEdit.adjacent'
            | 'entryEdit.empty'
            | 'entryEdit.category'
            | 'entryEdit.tags';
        }
      | { order: number[]; totalMs: number }
    ),
  ];
  tags: [
    {
      mode: 'add' | 'remove' | 'replace';
      current: string[];
      selected: string[];
    },
    string[],
  ];
  transition: [Transition, Effect];
  links: [
    { selection: Selection },
    { projectId: string | null; habitId?: string | null },
  ];
};

export type Exchange = (input: string) => string | null;
let current: Exchange | undefined;
export function setActionEngine(exchange?: Exchange) {
  const previous = current;
  current = exchange;
  return previous;
}
export function actionRule<K extends keyof Operations>(
  op: K,
  args: Operations[K][0],
): Operations[K][1] | undefined {
  if (!current) return;
  const raw = current(JSON.stringify({ op, ...args }));
  // A transport failure is not a successful action or a reason to retry a
  // write. All callers finish planning before entering the commit path.
  if (!raw) throw new AppError('storage.journal');
  return JSON.parse(raw);
}

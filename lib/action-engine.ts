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
type Comparison = {
  equal: boolean;
  localUnchanged: boolean;
  remoteUnchanged: boolean;
};
export type Transfer = {
  matchingHead: boolean;
  matchingRemote: boolean;
  conflicts: boolean;
  busy: boolean;
  recovering: boolean;
  incomplete: boolean;
  automatic: boolean;
  enabled: boolean;
  sending: boolean;
  dirty: boolean;
};
type Entry = import('./core.ts').Entry;
type EditTarget = Pick<
  Entry,
  'id' | 'startedAt' | 'endedAt' | 'startTimeZone' | 'endTimeZone' | 'deletedAt'
>;
type EditPatch = Pick<Entry, 'id' | 'categoryId' | 'tagIds'>;
export type Operations = {
  undoEntries: [
    { before: string[]; after: [string, boolean, boolean][] },
    (number | null)[] | null,
  ];
  replaceEntries: [
    {
      rows: EditTarget[];
      cut?: [string, string];
      device: string;
      at: string;
      operation: string;
      outputs: string[];
    },
    (EditTarget & Partial<Entry>)[] | null,
  ];
  bulkEdit: [
    {
      rows: EditPatch[];
      patch: { categoryId?: string | null; tags?: { mode: string } };
      selected: string[];
      at: string;
    },
    { changed: boolean; rows: (EditPatch & { updatedAt: string })[] } | null,
  ];
  archiveBatch: [
    { rows: number; used: number; sizes: number[] },
    number[] | null,
  ];
  window: [{ size: number; rows: number; elapsed: number | null }, number];
  clockPolicy: [Record<string, never>, import('./time-policy.ts').ClockPolicy];
  agendaPolicy: [
    Record<string, never>,
    import('./agenda-policy.ts').AgendaPolicy,
  ];
  replicaPolicy: [
    Record<string, never>,
    import('./replica-policy.ts').ReplicaPolicy,
  ];
  timer: [
    { command: import('./timer-command.ts').TimerCommand },
    import('./timer-command.ts').TimerResult,
  ];
  transfer: [Transfer, boolean];
  publication: [{ paths: number; bytes: number }, boolean];
  mergeFields: [
    {
      timing?: Comparison;
      fields: Comparison[];
      tags: [boolean, boolean, boolean][];
    },
    { fields: number[]; tags: number[] } | null,
  ];
  coverage: [
    {
      rows: readonly (readonly number[])[];
      from: number | null;
      until: number | null;
      cursor: import('./time-coverage.ts').CoverageCursor | null;
    },
    import('./time-coverage.ts').Coverage & {
      cursor: import('./time-coverage.ts').CoverageCursor;
    },
  ];
  breakdown: [
    {
      days: [number, number][];
      parents: number[];
      rows: [number, number, number, number[], number][];
    },
    {
      categories: Record<number, number>;
      tags: Record<number, number>;
      tasks: Record<number, number>;
      daily: [number, number, number][];
      unassigned: number;
    },
  ];
  projectReview: [
    import('./project-review.ts').ReviewPage,
    Record<number, import('./project-review.ts').Progress>,
  ];
  effort: [
    {
      from: number;
      to: number;
      now: number;
      rows: [number, number, number | null][];
    },
    Record<
      number,
      {
        actualMs: number;
        runningMs: number;
        totalActualMs: number;
        totalRunningMs: number;
        entryCount: number;
      }
    >,
  ];
  recurrence: [
    {
      frequency: 'daily' | 'weekdays' | 'weekly' | 'monthly';
      anchor: number;
      from: number;
      to: number;
    },
    number[],
  ];
  habitProgress: [
    { series: import('./habit-progress.ts').ProgressSeries[] },
    import('./habit-progress.ts').ProgressReview[],
  ];
  goalLevel: [
    {
      limit: Pick<
        import('./habit-types.ts').HabitGoal,
        'target' | 'upper' | 'bound'
      >;
      value: number;
    },
    'below' | 'within' | 'over',
  ];
  entryWrite: [
    { command: import('./entry-commands.ts').EntryWrite },
    import('./entry-commands.ts').WriteResult<Entry>,
  ];
  habitGoal: [
    {
      start: string;
      today: string;
      goals: import('./habit-types.ts').HabitGoal[];
      next: Omit<import('./habit-types.ts').HabitGoal, 'effectiveFrom'>;
    },
    import('./habit-types.ts').HabitGoal[],
  ];
  habitPause: [
    {
      day: string;
      enabled: boolean;
      pauses: import('./habit-types.ts').Habit['pauses'];
    },
    import('./habit-types.ts').Habit['pauses'],
  ];
  habitLog: [
    {
      habit: string;
      day: string;
      check: boolean;
      skipped: boolean;
      total: boolean;
      amount: number;
      device: string;
      at: string;
      timeZone: string;
      requestId?: string;
    },
    {
      resume: string | null;
      row: Omit<import('./habit-types.ts').HabitLog, 'id' | 'note'> & {
        id: string | null;
      };
    },
  ];
  habitTotal: [
    { check: boolean; amount: number; recorded: number },
    { manual: number; create: boolean } | { error: 'belowRecorded' | 'check' },
  ];
  goalAlerts: [
    import('./goal-reminders.ts').AlertPage,
    import('./goal-reminders.ts').AlertCursor,
  ];
  seriesTemplate: [
    {
      slot: boolean;
      first: number;
      until: number | null;
      duration: number | null;
    },
    'ok' | 'date' | 'slot' | 'span',
  ];
  seriesChange: [
    {
      frequency: import('./core.ts').RecurrenceRule['frequency'];
      scope: 'future' | 'all';
      action: 'edit' | 'delete' | 'restore';
      first: number;
      cut: number;
      start: number;
    },
    (
      | { kind: 'shorten' | 'cancel' | 'restore' | 'reject' }
      | { kind: 'revise' | 'split'; days: number }
    ),
  ];
  planSlot: [
    {
      task: Pick<import('./core.ts').Task, 'id' | 'plannedAt' | 'reminder'>;
      schedule: import('./core.ts').PlanSchedule;
      day: string;
    },
    {
      id: string;
      task: Pick<
        import('./core.ts').Task,
        'scheduledPlanId' | 'plannedDate' | 'plannedAt' | 'reminder'
      >;
      reminder: import('./core.ts').Plan['reminder'];
    },
  ];
  taskCompletion: [
    import('./tasks.ts').Completion,
    {
      current: Pick<import('./core.ts').Task, 'completedAt' | 'nextTaskId'>;
      next: Partial<import('./core.ts').Task> | null;
    },
  ];
  catalogCreate: [
    import('./catalog-commands.ts').Create,
    { row: Record<string, unknown>; feature: string },
  ];
  catalogEdit: [import('./catalog-commands.ts').Edit, Record<string, unknown>];
  budgetEdit: [
    {
      project: string;
      week: string;
      minutes: number | null;
      at: string;
      device: string;
      previous?: import('./core.ts').ProjectBudget;
    },
    import('./core.ts').ProjectBudget | null,
  ];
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
const frameBytes = 1024 * 1024;
let current: Exchange | undefined;
export const hasActionEngine = () => !!current;
export function setActionEngine(exchange?: Exchange) {
  const previous = current;
  current = exchange;
  return previous;
}
export function actionRule<K extends keyof Operations>(
  op: K,
  args: Operations[K][0],
): Operations[K][1] {
  if (!current) throw new AppError('core.command');
  const frame = JSON.stringify({ op, ...args });
  // Large inputs must be paged by the caller before the first write.
  if (
    frame.length > frameBytes ||
    (frame.length * 3 > frameBytes &&
      (typeof TextEncoder === 'undefined' ||
        new TextEncoder().encode(frame).length > frameBytes))
  )
    throw new AppError('core.command');
  const raw = current(frame);
  // A transport failure is not a successful action or a reason to retry a
  // write. All callers finish planning before entering the commit path.
  if (!raw) throw new AppError('storage.journal');
  try {
    const result = JSON.parse(raw);
    if (
      (op === 'transfer' || op === 'publication') &&
      typeof result !== 'boolean'
    )
      throw new Error();
    if (
      op === 'habitLog' &&
      (!result ||
        !Number.isFinite(result.row?.amount) ||
        !(result.row.id === null || typeof result.row.id === 'string') ||
        !(result.resume === null || typeof result.resume === 'string'))
    )
      throw new Error();
    return result;
  } catch {
    throw new AppError('storage.journal');
  }
}

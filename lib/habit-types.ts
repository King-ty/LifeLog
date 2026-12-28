export type HabitGoal = {
  effectiveFrom: string;
  period: 'day' | 'week';
  target: number;
  /** Omitted for minimums. A maximum uses target, a range also has an upper bound. */
  bound?: 'max' | 'range';
  upper?: number;
  /** Missing on legacy and directly linked goals. Stable IDs survive renames. */
  match?: { by: 'category' | 'tag'; id: string };
  weekdays: number[]; // ISO Monday = 1, Sunday = 7.
  daysPerWeek: number | null; // Weekly distinct days reaching the daily target.
};
export type Habit = {
  schemaVersion: 1;
  id: string;
  name: string;
  notes: string;
  kind: 'check' | 'quantity' | 'duration';
  unit: string;
  step: number;
  color: string;
  icon: string;
  categoryId: string | null;
  projectId: string | null;
  tagIds: string[];
  timeOfDay: 'any' | 'morning' | 'daytime' | 'evening';
  order: number;
  startDate: string;
  goals: HabitGoal[];
  pauses: { from: string; to: string | null }[]; // Inclusive local dates.
  progressReminder?: boolean;
  reminder: { time: string; mode: 'local' | 'fixed'; timeZone: string } | null;
  archivedAt: string | null;
  deletedAt: string | null;
  createdAt: string;
  updatedAt: string;
  createdOnDeviceId: string;
};
export type HabitLog = {
  schemaVersion: 1;
  id: string;
  habitId: string;
  date: string; // Intentional activity date; never reprojected on travel.
  timeZone: string;
  status: 'progress' | 'skipped';
  amount: number; // Duration uses minutes. Check uses exactly 1.
  note: string;
  deletedAt: string | null;
  createdAt: string;
  updatedAt: string;
  createdOnDeviceId: string;
};

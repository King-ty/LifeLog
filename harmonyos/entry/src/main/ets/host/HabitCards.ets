import { util } from '@kit.ArkTS';

export interface HabitLabels { title: string; all: string; undo: string; today: string; week: string; }
export interface HabitRow { expectedStart?: string; id: string; name: string; kind: string; color: string; icon: string; updatedAt: string; period: string; value: number; target: number; progress: string; unit: string; action: string; actionLabel: string; entryId: string | null; blocked: boolean; complete: boolean; status: string; undoId: string | null; undoAt: string | null; }
export interface HabitSnapshot { date: string; timeZone: string; rows: HabitRow[]; labels: HabitLabels; }
export interface HabitRequest { expectedStart?: string; id: string; kind: string; workspaceId: string; entryId: string; at: string; timeZone: string; habitId?: string; habitUpdatedAt?: string; undoId?: string; }
export interface HabitCommand { token: string; signature: string; date: string; request: HabitRequest; }
export interface HabitDisplay { row: HabitRow; token: string; undoToken: string; }
export interface HabitCardData { rows: HabitDisplay[]; labels: HabitLabels; }
interface CommandSignature { expectedStart?: string; workspace: string; date: string; zone: string; habit: string; version: string; action: string; entry: string; undo: string; value: number; }
export function habitCommands(workspace: string, habits: HabitSnapshot | undefined, previous: HabitCommand[]): HabitCommand[] {
  const commands: HabitCommand[] = [];
  if (!habits) return commands;
  for (const row of habits.rows.slice(0, 64)) {
    for (const undo of [false, true]) {
      if (undo ? !row.undoId : row.blocked) continue;
      const action = undo ? 'habit-undo' : row.action;
      const signature = JSON.stringify({ workspace, date: habits.date, zone: habits.timeZone, habit: row.id, version: row.updatedAt,
        action, expectedStart: row.expectedStart, entry: row.entryId || '', undo: undo ? row.undoId || '' : '', value: row.value } as CommandSignature);
      const old = previous.find((item: HabitCommand) => item.signature === signature);
      commands.push(old || { token: util.generateRandomUUID(true), signature, date: habits.date,
        request: { id: '', kind: action, workspaceId: workspace, habitId: row.id, habitUpdatedAt: row.updatedAt,
          expectedStart: row.expectedStart, entryId: row.entryId || '', undoId: undo ? row.undoId || '' : '', at: '', timeZone: habits.timeZone } } as HabitCommand);
    }
  }
  return commands;
}

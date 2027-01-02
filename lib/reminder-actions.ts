import { run, runInline, type Operation } from './operation.ts';
import type { LocalState } from './local-state.ts';
import type { ReminderItem, ReminderLedger } from './reminders.ts';
import { reminderItemsProgram } from './reminders.ts';
import { completeTaskProgram } from './tasks.ts';

export type NativeReminderAction = {
  id: string;
  kind: 'dismiss' | 'snooze' | 'complete';
  key: string;
  workspaceId: string;
  taskId?: string;
  due: number;
  at: number;
  snoozedUntil?: number;
  scheduled?: boolean;
};

// Called inside the normal latest-workspace transaction. Never replace a
// workspace with a notification snapshot or complete a moved/cancelled reminder.
export function* completeReminderTaskProgram(
  state: LocalState,
  action: NativeReminderAction,
  zone: string,
): Operation<boolean> {
  if (
    action.kind !== 'complete' ||
    !action.taskId ||
    state.workspace.manifest.workspaceId !== action.workspaceId
  )
    return false;
  const task = state.workspace.tasks.find(
    (t) => t.id === action.taskId && !t.deletedAt,
  );
  if (!task) return false;
  if (task.completedAt) return true; // Retry after a committed save and lost ack.
  if (Date.parse(task.updatedAt) > action.at) return false;
  const item = (yield* reminderItemsProgram(
    state.workspace,
    Date.now(),
    zone,
    state.conflicts,
  )).find((r) => r.key === action.key && r.taskId === action.taskId);
  if (!item) return false;
  yield* completeTaskProgram(
    state.workspace,
    task.id,
    new Date(action.at).toISOString(),
  );
  return true;
}

export const completeReminderTask = (
  ...args: Parameters<typeof completeReminderTaskProgram>
) => runInline(completeReminderTaskProgram(...args));
export const runReminderTask = (
  ...args: Parameters<typeof completeReminderTaskProgram>
) => run(completeReminderTaskProgram(...args));
export function applyReminderReceipt(
  ledger: ReminderLedger,
  action: NativeReminderAction,
) {
  const receipt = (ledger.receipts[action.key] ||= {});
  if ((receipt.handledAt || 0) > action.at) return;
  receipt.handledAt = action.at;
  if (action.kind === 'snooze') {
    if (
      !Number.isFinite(action.snoozedUntil) ||
      action.snoozedUntil! <= action.at
    )
      throw new Error('notification.unavailable');
    receipt.snoozedUntil = action.snoozedUntil;
    if (action.scheduled) receipt.scheduledFor = action.snoozedUntil;
    else delete receipt.scheduledFor; // A failed native enqueue must remain retryable.
    delete receipt.dismissed;
    delete receipt.retryAt;
  } else receipt.dismissed = true;
}

export async function consumeReminderActions(options: {
  read(): Promise<NativeReminderAction[]>;
  acknowledge(ids: string[]): Promise<void>;
  workspaceId: string;
  currentItems(): ReminderItem[];
  complete(action: NativeReminderAction): Promise<boolean>;
  transact<T>(fn: (ledger: ReminderLedger) => T): Promise<T>;
  active(): boolean;
}) {
  const actions = await options.read();
  for (const action of actions) {
    if (!options.active()) return;
    const newer = await options.transact(
      (ledger) => (ledger.receipts[action.key]?.handledAt || 0) > action.at,
    );
    if (
      !newer &&
      action.workspaceId === options.workspaceId &&
      (action.kind === 'complete' ||
        options.currentItems().some((item) => item.key === action.key))
    ) {
      const accepted =
        action.kind !== 'complete' || (await options.complete(action));
      if (!options.active()) return;
      if (accepted)
        await options.transact((ledger) =>
          applyReminderReceipt(ledger, action),
        );
    }
    // Ack only after durable task/receipt writes; failures leave the outbox intact.
    await options.acknowledge([action.id]);
  }
}

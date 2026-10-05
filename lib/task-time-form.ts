/** Editor-only state. Following the plan is a default, not a persisted rule. */
export type TaskTimeFields = {
  plannedDate: string;
  plannedTime: string;
  deadlineDate: string;
  deadlineTime: string;
  deadlineFollowsPlan: boolean;
  remind: string;
};

export function newTaskTimes(plannedDate = ''): TaskTimeFields {
  return {
    plannedDate,
    plannedTime: '',
    deadlineDate: plannedDate,
    deadlineTime: '',
    deadlineFollowsPlan: true,
    remind: 'none',
  };
}

export function changeTaskTimeFields<T extends TaskTimeFields>(
  current: T,
  kind: 'planned' | 'deadline',
  value: string,
): T {
  const [day, time = ''] = value.split('T');
  const next = { ...current };
  if (kind === 'planned') {
    next.plannedDate = day;
    next.plannedTime = time;
    if (current.deadlineFollowsPlan) {
      next.deadlineDate = day;
      next.deadlineTime = time;
    }
  } else {
    next.deadlineDate = day;
    next.deadlineTime = time;
    next.deadlineFollowsPlan = false;
  }
  // Time selection never enables a reminder. Only clear an existing reminder
  // if its anchor has been removed; custom reminders remain independent.
  if (
    (next.remind.startsWith('planned:') && !next.plannedTime) ||
    (next.remind.startsWith('deadline:') && !next.deadlineTime)
  )
    next.remind = 'none';
  return next;
}

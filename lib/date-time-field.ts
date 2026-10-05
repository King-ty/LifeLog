/** Join native date/time fields without converting the chosen wall clock to UTC. */
export function replaceDateTimePart(
  value: string,
  part: 'date' | 'time',
  next: string,
  options: { reference: string; dateOnly?: boolean; optionalTime?: boolean },
) {
  const [day = '', time = ''] = value.split('T');
  const [referenceDay, referenceTime] = options.reference.split('T');
  if (part === 'time') {
    if (!next) return day;
    return (day || referenceDay) + 'T' + next;
  }
  if (!next) return '';
  if (options.dateOnly) return next;
  const nextTime = time || (options.optionalTime ? '' : referenceTime);
  return next + (nextTime ? 'T' + nextTime : '');
}

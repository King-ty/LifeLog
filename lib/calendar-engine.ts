// Inputs are UTC millisecond instants or YYYYMMDD calendar values. IANA rules
// stay with the platform. No credentials, user content or workspace crosses.
export type CalendarEngine = {
  utc: (ms: number) => number;
  shift: (code: number, days: number) => number;
  parse: (value: string) => number;
  resolve: (nominal: number, observed: number[]) => number;
  minutes: (ms: number) => number;
  floor: (ms: number) => number;
  ahead: (ms: number, now: number) => boolean;
};
let current: CalendarEngine | undefined;
export const calendarEngine = () => current;
export function setCalendarEngine(engine: CalendarEngine) {
  if (
    engine.shift(20000228, 1) !== 20000229 ||
    engine.utc(engine.parse('2024-03-01T00:00:00+05:45')) !== 20240229 ||
    engine.resolve(0, [3600000, 3600000]) !== -3600000 ||
    engine.minutes(30000) !== 1 ||
    engine.floor(-1) !== -60000 ||
    engine.ahead(60000, 0)
  )
    throw new Error('lifelog_calendar');
  current = engine;
}

export function calendarNumber(date: string) {
  return Number(date.slice(0, 4) + date.slice(5, 7) + date.slice(8));
}
export function calendarText(value: number, separator: string) {
  const text = String(value).padStart(8, '0');
  return (
    text.slice(0, 4) + separator + text.slice(4, 6) + separator + text.slice(6)
  );
}

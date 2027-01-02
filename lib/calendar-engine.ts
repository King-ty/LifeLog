// Inputs are UTC millisecond instants or YYYYMMDD calendar values. IANA rules
// stay with the platform. No credentials, user content or workspace crosses.
export type CalendarEngine = {
  weekday: (day: number) => number;
  repeats: (frequency: number, anchor: number, date: number) => boolean;
  taskVisible: (
    view: number,
    deleted: boolean,
    complete: boolean,
    planned: number,
    deadline: number,
    today: number,
  ) => boolean;
  goal: (
    value: number,
    target: number,
    ceiling: number,
    maximum: boolean,
  ) => number;
  month: (month: number, first: number, last: number) => number;
  overlaps: (
    start: number,
    end: number,
    active: boolean,
    from: number,
    until: number,
  ) => boolean;
  span: (elapsed: number) => number;
  index: (start: number, end: number, deleted: boolean) => number;
  choose: (delta: number, leftFirst: boolean) => number;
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

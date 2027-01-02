import { actionRule } from './action-engine.ts';
import { AppError } from './errors.ts';

type Wall = 'accept' | 'missing' | 'ambiguous';
export type ClockPolicy = {
  minute: number;
  day: number;
  span: number[];
  index: number[];
  choose: number[];
  months: number[];
  future: boolean[];
  overlap: boolean[];
  wall: Wall[];
};

let active: ClockPolicy | undefined;
export function checkedClock(value: ClockPolicy | undefined) {
  const flags = (list: boolean[], length: number) =>
    Array.isArray(list) &&
    list.length === length &&
    list.every((x) => typeof x === 'boolean');
  const numbers = (list: number[], length: number, lo: number, hi: number) =>
    Array.isArray(list) &&
    list.length === length &&
    list.every((x) => Number.isInteger(x) && x >= lo && x <= hi);
  if (
    !value ||
    value.minute !== 60000 ||
    value.day !== 86400000 ||
    !numbers(value.months, 961, -1, 0x7fffffff) ||
    !numbers(value.choose, 10, -1, 1) ||
    !numbers(value.span, 4, -1, 2) ||
    !numbers(value.index, 6, 0, 2) ||
    !flags(value.overlap, 12) ||
    !flags(value.future, 3) ||
    !Array.isArray(value.wall) ||
    value.wall.length !== 3 ||
    !value.wall.every((x) => ['accept', 'missing', 'ambiguous'].includes(x))
  )
    throw new AppError('core.command');
  for (const array of Object.values(value))
    if (Array.isArray(array)) Object.freeze(array);
  return Object.freeze(value);
}
export function installClock(value: ClockPolicy) {
  active = value;
}
export function prepareWidgetClock() {
  if (!active) installClock(checkedClock(actionRule('clockPolicy', {})));
}
function rules() {
  if (!active) throw new AppError('core.command');
  return active;
}

// Civil dates, wall offsets and number formatting are supplied by the host.
// These keys index the same bounded facts as clock_policy::decisions.
export const minuteUnit = () => rules().minute;
export const wallStatus = (count: number) => rules().wall[Math.min(count, 2)];
export function spanCode(ms: number) {
  const { minute, span } = rules();
  return span[
    !Number.isFinite(ms) || ms < 0 ? 0 : ms === 0 ? 1 : ms < minute ? 2 : 3
  ];
}
export function isFuture(end: number, now: number) {
  const { minute, future } = rules();
  const limit = now + minute;
  return future[end > limit ? 2 : end === limit ? 1 : 0];
}
export function chooseStop(delta: number, leftFirst: boolean) {
  const { minute, choose } = rules();
  const position =
    !Number.isFinite(delta) || delta < -minute
      ? 0
      : delta < 0
        ? 1
        : delta === 0
          ? 2
          : delta <= minute
            ? 3
            : 4;
  return choose[position * 2 + Number(leftFirst)];
}
export function indexKind(start: number, end: number | null, deleted: boolean) {
  const { day, index } = rules();
  const endState =
    end === null
      ? 2
      : Number(Math.floor(start / day) !== Math.floor((end - 1) / day));
  return index[endState * 2 + Number(deleted)];
}
export function monthWindow(month: number, first: number, last: number) {
  const start = Math.floor(first / 100),
    end = Math.floor(last / 100);
  if (month < start || month > end || first > last) return 0;
  const a = month === start ? first % 100 : 1,
    b = month === end ? last % 100 : 31;
  return rules().months[(a - 1) * 31 + b - 1];
}
export function overlaps(
  start: number,
  end: number | null,
  active: boolean,
  from: number,
  until: number,
) {
  const kind = end === null ? (active ? 2 : 1) : 0;
  const key =
    kind * 4 +
    Number(start < until) * 2 +
    Number(end === null ? start >= from : end > from);
  return rules().overlap[key];
}

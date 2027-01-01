import type { CalendarEngine } from './calendar-engine.ts';

interface Clock extends WebAssembly.Exports {
  memory: WebAssembly.Memory;
  clock_text: () => number;
  clock_parse: (len: number) => number;
  clock_weekday: CalendarEngine['weekday'];
  clock_repeats: CalendarEngine['repeats'];
  task_visible: CalendarEngine['taskVisible'];
  goal_level: CalendarEngine['goal'];
  clock_month: CalendarEngine['month'];
  clock_overlaps: CalendarEngine['overlaps'];
  clock_span: CalendarEngine['span'];
  clock_index: CalendarEngine['index'];
  clock_choose: CalendarEngine['choose'];
  clock_utc: (ms: number) => number;
  clock_shift: (date: number, days: number) => number;
  clock_offsets: () => number;
  clock_resolve: (nominal: number, length: number) => number;
  clock_minutes: (ms: number) => number;
  clock_floor: (ms: number) => number;
  clock_ahead: (ms: number, now: number) => number;
}

export function wasmCalendar(instance: WebAssembly.Instance): CalendarEngine {
  const core = instance.exports as Clock;
  const text = core.clock_text();
  const offsets = core.clock_offsets();
  let buffer = new Uint8Array(core.memory.buffer, text, 64);
  return {
    weekday: core.clock_weekday,
    repeats: (...args) => !!core.clock_repeats(...args),
    taskVisible: (...args) => !!core.task_visible(...args),
    goal: core.goal_level,
    month: core.clock_month,
    overlaps: (...args) => !!core.clock_overlaps(...args),
    span: core.clock_span,
    index: core.clock_index,
    choose: core.clock_choose,
    utc: core.clock_utc,
    shift: core.clock_shift,
    parse(value) {
      if (value.length > 64) return NaN;
      if (buffer.buffer !== core.memory.buffer)
        buffer = new Uint8Array(core.memory.buffer, text, 64);
      for (let i = 0; i < value.length; i++) {
        const code = value.charCodeAt(i);
        if (code > 127) return NaN;
        buffer[i] = code;
      }
      return core.clock_parse(value.length);
    },
    resolve(nominal, observed) {
      if (observed.length > 14) return NaN;
      new Float64Array(core.memory.buffer, offsets, 14).set(observed);
      return core.clock_resolve(nominal, observed.length);
    },
    minutes: core.clock_minutes,
    floor: core.clock_floor,
    ahead: (ms, now) => !!core.clock_ahead(ms, now),
  };
}

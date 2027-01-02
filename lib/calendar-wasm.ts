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
  const engine: CalendarEngine = {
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
  if (
    engine.shift(20000228, 1) !== 20000229 ||
    engine.utc(engine.parse('2024-03-01T00:00:00+05:45')) !== 20240229 ||
    engine.resolve(0, [3600000, 3600000]) !== -3600000 ||
    engine.minutes(30000) !== 1 ||
    engine.floor(-1) !== -60000 ||
    engine.weekday(20240229) !== 4 ||
    !engine.repeats(2, 20240229, 20240307) ||
    engine.goal(1, 1, 1, true) !== 0 ||
    !engine.taskVisible(0, false, false, 20240101, 0, 20240201) ||
    engine.month(202402, 20240228, 20240229) !== 3 << 27 ||
    !engine.overlaps(0, 2, false, 1, 3) ||
    engine.overlaps(0, 2, false, 2, 3) ||
    engine.span(60000) !== 2 ||
    engine.index(0, Infinity, false) !== 2 ||
    engine.choose(-60000, false) !== -1 ||
    engine.ahead(60000, 0)
  )
    throw new Error('lifelog_calendar');
  return engine;
}

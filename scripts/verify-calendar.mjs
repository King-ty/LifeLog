import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { wasmCalendar } from '../lib/calendar-wasm.ts';
import { setCalendarEngine } from '../lib/calendar-engine.ts';
import * as referenceClock from '../legacy/lib/clock.ts';
import { entryPath, validDay, utcDay } from '../lib/entry-path.ts';
import { initializeApplication } from '../lib/application.ts';
import { wasmActions } from '../lib/action-wasm.ts';
import {
  durationParts,
  rangeBounds,
  shiftDate,
  validDate,
  zonedInputToISO,
} from '../lib/core.ts';
import { clockAhead, floorMinute } from '../lib/entry-time.ts';

const source = new URL(
  '../native/core/target/wasm32-unknown-unknown/release/lifelog_core.wasm',
  import.meta.url,
);
const { instance } = await WebAssembly.instantiate(await readFile(source));
const core = wasmCalendar(instance);
const instants = [];
for (let i = 0; i < 4096; i++) {
  const utc = Date.UTC(
    1900 + (i % 200),
    i % 12,
    1 + (i % 31),
    i % 24,
    i % 60,
    59,
    i % 1000,
  );
  const offset = [-720, -480, -210, 0, 330, 345, 765, 840][i % 8];
  const abs = Math.abs(offset);
  const zone =
    (offset < 0 ? '-' : '+') +
    String(Math.floor(abs / 60)).padStart(2, '0') +
    (i % 3 ? ':' : '') +
    String(abs % 60).padStart(2, '0');
  const startedAt =
    new Date(utc + offset * 60000).toISOString().slice(0, -1) + zone;
  assert.equal(core.parse(startedAt), utc);
  instants.push({ id: 'sample-' + i.toString().padStart(4, '0'), startedAt });
}
const wall = [
  ['2026-03-08T02:30', 'America/New_York'],
  ['2026-11-01T01:30:00', 'America/New_York'],
  ['2026-11-01T01:30:00-04:00', 'America/New_York'],
  ['2026-11-01T01:30:00-05:00', 'America/New_York'],
  ['2026-04-05T01:45', 'Australia/Lord_Howe'],
  ['2026-10-04T02:15', 'Australia/Lord_Howe'],
  ['2011-12-30T10:30', 'Pacific/Apia'],
  ['2024-02-29T07:15:37', 'Asia/Kathmandu'],
  ['2026-02-29T00:00', 'UTC'],
  ['2026-01-01T00:00', 'Pacific/Kiritimati'],
];
function outcome(callback) {
  try {
    return { value: callback() };
  } catch (error) {
    return { error: error.message };
  }
}
function sample({
  entryPath,
  validDay,
  utcDay,
  durationParts,
  rangeBounds,
  shiftDate,
  validDate,
  zonedInputToISO,
  clockAhead,
  floorMinute,
}) {
  return {
    paths: instants.map(entryPath),
    dates: [
      '2024-02-29',
      '1900-02-29',
      '0000-01-01',
      '2025-04-31',
      '9999-12-31',
      '2026-03-01',
      '2026-12-31',
    ].map((value) => [
      validDate(value),
      validDay(value.replaceAll('-', '/')),
      shiftDate(value, 1),
      shiftDate(value, -1),
    ]),
    utc: [
      -8.64e15,
      -62167219200000,
      -1,
      -0.5,
      0,
      1,
      253402300799999,
      8.64e15,
      Infinity,
      NaN,
    ].map((v) => outcome(() => utcDay(v))),
    wall: wall.map(([v, z]) => outcome(() => zonedInputToISO(v, z))),
    bounds: ['2026-03-08', '2026-11-01'].map((d) =>
      rangeBounds(d, d, 'America/New_York'),
    ),
    ms: [-1, 0, 1, 29999, 30000, 59999, 60000, 60001, 90000, 3600000].map(
      (v) => [
        durationParts(v),
        clockAhead({ startedAt: new Date(v).toISOString(), endedAt: null }, 0),
        floorMinute(v),
      ],
    ),
  };
}
const reference = sample(referenceClock);
await initializeApplication(wasmActions(instance), 'wasm');
setCalendarEngine(core);
const actual = sample({
  entryPath,
  validDay,
  utcDay,
  durationParts,
  rangeBounds,
  shiftDate,
  validDate,
  zonedInputToISO,
  clockAhead,
  floorMinute,
});
assert.deepEqual(actual, reference);
assert.deepEqual(
  actual.bounds.map(({ start, end }) => (end - start) / 3600000),
  [23, 25],
);
assert.equal(
  Date.parse(actual.wall[3].value) - Date.parse(actual.wall[2].value),
  3600000,
);
for (const i of [0, 1, 4, 5, 6, 8]) assert.ok(actual.wall[i].error);
assert.equal(core.parse('2024-02-29T24:00:00Z'), Date.UTC(2024, 2, 1));
assert.equal(
  core.parse('2024-02-29t10:20:30.123456z'),
  Date.UTC(2024, 1, 29, 10, 20, 30, 123),
);
for (const value of [
  '2026-02-29T10:20:30Z',
  '2016-12-31T23:59:60Z',
  '2026-01-01T12:30+08',
  '2026-01-01T12:30',
  '2026-01-01T12:30+00:60',
  '2026-01-01T12:30Ł',
  'x'.repeat(80),
])
  assert.ok(Number.isNaN(core.parse(value)));
console.log(
  'Calendar agrees on 4,096 offset instants, date boundaries, DST gaps, folds, minute tolerance and rounding.',
);

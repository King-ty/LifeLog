import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { wasmCoverage } from '../lib/coverage-wasm.ts';
import { hasActionEngine, setActionEngine } from '../lib/action-engine.ts';
import { calendarEngine } from '../lib/calendar-engine.ts';
import { replicaEngine } from '../lib/replica-engine.ts';
import { connect } from '../lib/application.ts';
import { installCore } from '../lib/core-wasm.ts';
import { coverageEngine, setCoverageEngine } from '../lib/coverage-engine.ts';
import { intervalCoverage } from '../lib/time-coverage.ts';

const source = new URL(
  '../native/core/target/wasm32-unknown-unknown/release/lifelog_core.wasm',
  import.meta.url,
);
const compiled = await WebAssembly.compile(await readFile(source));
assert.deepEqual(WebAssembly.Module.imports(compiled), []);
const instance = await WebAssembly.instantiate(compiled);
const core = instance.exports;
const engine = wasmCoverage(instance);
const pages = core.coverage_capacity();
assert.ok(pages > 1);
assert.equal(core.coverage_append(pages + 1), 0);
const bytes = core.memory.buffer.byteLength;
let state = 12915378;
function random(n) {
  state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
  return state % n;
}

function sample(count, start) {
  let next = start;
  return Array.from({ length: count }, () => {
    next += random(60);
    return [next, next + random(240) - 2];
  });
}
const fixtures = [
  [[], Infinity, Infinity],
  [
    [
      [0, 10],
      [10, 20],
    ],
    Infinity,
    Infinity,
  ],
  [
    [
      [0, 100],
      [0, 50],
      [10, 20],
    ],
    30,
    100,
  ],
  [
    [
      [-60, 10],
      [-10, 70],
      [0, 1],
    ],
    0,
    80,
  ],
  [
    [
      [0, 1],
      [1, 1],
      [2, 0],
    ],
    4,
    10,
  ],
  [
    [
      [-300, -1],
      [5, 200],
    ],
    -300,
    400,
  ],
  [
    [
      [3, 6],
      [7, 8],
    ],
    8,
    8,
  ],
  [
    [
      [1, 21],
      [10, 22],
      [12, 30],
    ],
    12,
    28,
  ],
];
function compare(rows, from, now) {
  const reference = intervalCoverage(rows, from, now);
  assert.deepEqual(engine(rows, from, now), reference);
}
for (const args of fixtures) compare(...args);
for (let i = 0; i < 4096; i++) {
  const start = i % 2 ? 1767225600000 : -86400000;
  const from = i % 3 ? start + random(1200) : Infinity;
  compare(sample(random(75), start), from, from + random(9000));
}
for (const count of [pages - 1, pages, pages + 1, 2 * pages + 15, 330000]) {
  const rows = sample(count, -100);
  compare(rows, 0, 7210);
  compare(rows, Infinity, Infinity);
}
assert.equal(core.memory.buffer.byteLength, bytes);
const before = intervalCoverage([[1, 12]], 10, 18);
assert.equal(calendarEngine(), undefined);
assert.equal(replicaEngine(), undefined);
assert.equal(coverageEngine(), undefined);
assert.equal(hasActionEngine(), false);
checkRejectedModules();
let calls = 0;
setCoverageEngine((...args) => {
  calls++;
  return engine(...args);
});
assert.deepEqual(intervalCoverage([[1, 12]], 10, 18), before);
assert.equal(calls, 1);
console.log('Coverage agrees on 4,114 cases with fixed WebAssembly memory.');

// A broken module must not leave some calculations on a new ABI and others
// on their original version. Test both cold startup and an already active set.
function checkRejectedModules() {
  function activeActions() {
    const previous = setActionEngine();
    setActionEngine(previous);
    return previous;
  }
  const before = [
    calendarEngine(),
    replicaEngine(),
    coverageEngine(),
    activeActions(),
  ];
  function refuse(exports) {
    assert.throws(() => installCore({ exports }));
    assert.equal(calendarEngine(), before[0]);
    assert.equal(replicaEngine(), before[1]);
    assert.equal(coverageEngine(), before[2]);
    assert.equal(activeActions(), before[3]);
  }
  for (const key of Object.keys(core)) {
    const incomplete = { ...core };
    delete incomplete[key];
    refuse(incomplete);
  }
  for (const key of [
    'lifelog_abi',
    'clock_month',
    'clock_overlaps',
    'replica_review',
  ]) {
    refuse({ ...core, [key]: () => 0 });
  }
}
const exchange = installCore(instance);
await assert.rejects(connect(exchange, 'native'));
const application = await connect(exchange, 'wasm');
assert.equal(await application('publication', { paths: 1, bytes: 1 }), false);
assert.equal(await application('publication', { paths: 101, bytes: 1 }), true);
assert.ok(
  calendarEngine() && replicaEngine() && coverageEngine() && hasActionEngine(),
);
checkRejectedModules();
assert.deepEqual(intervalCoverage([[1, 12]], 10, 18), before);
console.log(
  'The complete module activates together. Rejected exports leave all previous rules intact.',
);

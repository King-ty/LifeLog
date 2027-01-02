import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { intervalCoverage as referenceCoverage } from '../legacy/lib/time-coverage.ts';
import { hasActionEngine, setActionEngine } from '../lib/action-engine.ts';
import { connect } from '../lib/application.ts';
import { wasmActions } from '../lib/action-wasm.ts';
import { intervalCoverage } from '../lib/time-coverage.ts';

const source = new URL(
  '../native/core/target/wasm32-unknown-unknown/release/lifelog_core.wasm',
  import.meta.url,
);
const compiled = await WebAssembly.compile(await readFile(source));
assert.deepEqual(WebAssembly.Module.imports(compiled), []);
const functions = WebAssembly.Module.exports(compiled)
  .filter(({ kind }) => kind === 'function')
  .map(({ name }) => name)
  .sort();
assert.deepEqual(functions, ['rule_prepare', 'rule_result', 'rule_run']);
const instance = await WebAssembly.instantiate(compiled);
const core = instance.exports;
const pages = 8192;
assert.equal(hasActionEngine(), false);
assert.throws(() => intervalCoverage([]), { code: 'core.command' });
checkRejectedModules();
setActionEngine(wasmActions(instance));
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
  const reference = referenceCoverage(rows, from, now);
  assert.deepEqual(intervalCoverage(rows, from, now), reference);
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
// A second large stream must reuse the peak pages from the first.
const bytes = core.memory.buffer.byteLength;
compare(sample(330000, -100), 0, 7210);
assert.equal(core.memory.buffer.byteLength, bytes);
const before = referenceCoverage([[1, 12]], 10, 18);
setActionEngine();
console.log(
  '4,115 coverage cases passed, including repeated 330,000-row sweeps with stable peak Wasm memory.',
);

// A broken module must not leave some calculations on a new ABI and others
// on their original version. Test both cold startup and an already active set.
function checkRejectedModules() {
  function activeActions() {
    const previous = setActionEngine();
    setActionEngine(previous);
    return previous;
  }
  const before = activeActions();
  function refuse(exports) {
    assert.throws(() => wasmActions({ exports }));
    assert.equal(activeActions(), before);
  }
  for (const key of ['memory', ...functions]) {
    const incomplete = { ...core };
    delete incomplete[key];
    refuse(incomplete);
  }
  for (const key of ['rule_prepare', 'rule_run']) {
    refuse({ ...core, [key]: () => 0 });
  }
}
const exchange = wasmActions(instance);
setActionEngine(exchange);
await assert.rejects(connect(exchange, 'native'));
const application = await connect(exchange, 'wasm');
assert.equal(await application('publication', { paths: 1, bytes: 1 }), false);
assert.equal(await application('publication', { paths: 101, bytes: 1 }), true);
assert.ok(hasActionEngine());
checkRejectedModules();
assert.deepEqual(intervalCoverage([[1, 12]], 10, 18), before);
console.log(
  'The complete module activates together. Rejected exports leave all previous rules intact.',
);

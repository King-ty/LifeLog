import test from 'node:test';
import assert from 'node:assert/strict';
import { exchange } from '../../scripts/test-core.mjs';
import {
  checkedClock,
  monthWindow,
  chooseStop,
  indexKind,
  overlaps,
} from '../../lib/time-policy.ts';

void test('all civil date windows select only the required day counters', () => {
  for (let lo = 1; lo <= 31; lo++)
    for (let hi = 1; hi <= 31; hi++) {
      const actual = monthWindow(202601, 20260100 + lo, 20260100 + hi);
      let mask = 0;
      for (let day = lo; day <= hi; day++) mask |= 1 << (day - 1);
      assert.equal(actual, mask === 0x7fffffff ? -1 : mask);
    }
  assert.equal(monthWindow(202602, 20260101, 20260301), -1);
  assert.equal(monthWindow(202604, 20260101, 20260301), 0);
});
void test('deleted timers, exact midnight and concurrent stops use the shared clock boundaries', () => {
  assert.equal(indexKind(-60000, 0, false), 0);
  assert.equal(indexKind(-60000, 1, false), 1);
  assert.equal(indexKind(0, null, false), 2);
  assert.equal(indexKind(0, null, true), 1);
  assert.equal(overlaps(1, null, true, 2, 3), true);
  assert.equal(overlaps(1, null, false, 2, 3), false);
  assert.equal(overlaps(1, null, false, 1, 2), true);
  assert.equal(overlaps(1, 2, false, 2, 3), false);
  for (const first of [true, false]) {
    assert.deepEqual(
      [-60001, -60000, -1, 0, 1, 60000, 60001].map((d) => chooseStop(d, first)),
      [0, -1, -1, first ? -1 : 1, 1, 1, 0],
    );
  }
});
void test('rejecting a damaged clock table leaves the installed policy frozen', () => {
  const sample = () => JSON.parse(exchange('{"op":"clockPolicy"}'));
  for (const broken of [
    { minute: 60 },
    { months: [] },
    { overlap: [true] },
    { wall: ['accept', 'missing', 'other'] },
  ]) {
    assert.throws(() => checkedClock({ ...sample(), ...broken }), {
      code: 'core.command',
    });
  }
  const table = checkedClock(sample());
  assert.throws(() => {
    table.span[0] = 0;
  }, TypeError);
  assert.equal(chooseStop(60001, false), 0);
});

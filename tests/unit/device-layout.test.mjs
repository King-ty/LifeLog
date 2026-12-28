import test from 'node:test';
import assert from 'node:assert/strict';
import {
  moduleOrder,
  defaultLayout,
  isLayout,
  moveModule,
  parsePreference,
  preferenceValue,
  savePreference,
} from '../../lib/device-layout.ts';
import { createWorkspace, canonical, toFiles } from '../../lib/core.ts';
void test('layout can be reset after malformed preferences, never changes user data, and is isolated on each device', () => {
  const w = createWorkspace();
  const before = canonical(toFiles(w));
  const storage = () => {
    const map = new Map();
    return {
      getItem: (key) => map.get(key) ?? null,
      setItem: (k, v) => map.set(k, v),
    };
  };
  const a = storage(),
    b = storage();
  const defaults = ['daily', 'agenda', 'review'];
  const next = moveModule(defaultLayout, defaults, 'agenda', -1);
  savePreference('layout.home', next, a);
  const read = (device) =>
    parsePreference(
      preferenceValue('layout.home', device),
      defaultLayout,
      isLayout,
    );
  assert.deepEqual(moduleOrder(read(a), defaults), [
    'agenda',
    'daily',
    'review',
  ]);
  assert.deepEqual(read(b), defaultLayout);
  assert.equal(parsePreference('{', defaultLayout, isLayout), defaultLayout);
  assert.deepEqual(
    moduleOrder({ ...next, order: ['retired', 'agenda', 'agenda'] }, defaults),
    ['agenda', 'daily', 'review'],
  );
  assert.equal(canonical(toFiles(w)), before);
});

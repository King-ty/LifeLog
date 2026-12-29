import assert from 'node:assert/strict';
import test from 'node:test';
import { snapshotResult } from '../../lib/snapshot-result.ts';

void test('immutable snapshots skip repeat work without cross-version or date reuse', () => {
  let calls = 0;
  const query = snapshotResult((state, ...args) => {
    if (args.includes('fail')) throw new Error('fail');
    return { calls: ++calls, state };
  });
  const a = {},
    b = {};
  assert.equal(query(a, 1, 'UTC'), query(a, 1, 'UTC'));
  assert.equal(query(a, 1, 'Asia/Shanghai').calls, 2);
  assert.equal(query(a, 2, 'Asia/Shanghai').calls, 3);
  assert.equal(query(a, 2).calls, 4);
  assert.equal(query(b, 2).calls, 5);
  assert.throws(() => query(a, 'fail'));
  assert.equal(query(a, 2).calls, 4);
});

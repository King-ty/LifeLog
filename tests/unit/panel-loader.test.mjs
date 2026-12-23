import { test } from 'node:test';
import assert from 'node:assert/strict';
import { panelLoader } from '../../lib/panel-loader.ts';
void test('prefetch and navigation share one request; subsequent visits have synchronous content', async () => {
  let calls = 0,
    resolve;
  const value = { default: () => null };
  const loader = panelLoader(() => {
    calls++;
    return new Promise((r) => {
      resolve = r;
    });
  });
  const first = loader.load(),
    second = loader.load();
  assert.equal(first, second);
  assert.equal(loader.peek(), undefined);
  await Promise.resolve();
  resolve(value);
  assert.equal(await first, value);
  assert.equal(loader.peek(), value);
  assert.equal(await loader.load(), value);
  assert.equal(calls, 1);
});
void test('a failed prefetch can be retried instead of poisoning later navigation', async () => {
  let calls = 0;
  const loader = panelLoader(async () => {
    if (++calls === 1) throw new Error('offline');
    return { ready: true };
  });
  await assert.rejects(loader.load(), /offline/);
  assert.equal(loader.peek(), undefined);
  assert.deepEqual(await loader.load(), { ready: true });
  assert.equal(calls, 2);
});

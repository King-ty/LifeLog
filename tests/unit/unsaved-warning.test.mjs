import test from 'node:test';
import assert from 'node:assert/strict';
import {
  hasUnsavedChanges,
  observeUnsavedChanges,
  watchUnsavedChanges,
} from '../../lib/unsaved-warning.ts';

const exit = (target) => {
  const event = new Event('beforeunload', { cancelable: true });
  // BeforeUnloadEvent has a writable string returnValue; Node's Event does not.
  Object.defineProperty(event, 'returnValue', { value: '', writable: true });
  target.dispatchEvent(event);
  return event.defaultPrevented;
};

void test('unsaved input blocks reload only until the editor saves or closes', () => {
  const target = new EventTarget();
  assert.equal(exit(target), false);
  assert.equal(hasUnsavedChanges(target), false);
  const stop = watchUnsavedChanges(target);
  assert.equal(exit(target), true);
  assert.equal(hasUnsavedChanges(target), true);
  stop();
  assert.equal(exit(target), false);
  assert.equal(hasUnsavedChanges(target), false);
});

void test('closing an editor does not remove the warning for a separate note draft', () => {
  const target = new EventTarget();
  const note = watchUnsavedChanges(target);
  const editor = watchUnsavedChanges(target);
  editor();
  editor();
  assert.equal(exit(target), true);
  assert.equal(hasUnsavedChanges(target), true);
  note();
  assert.equal(exit(target), false);
  assert.equal(hasUnsavedChanges(target), false);
});

void test('native quit guards stay isolated and old cleanup cannot remove a newer guard', () => {
  const a = new EventTarget(),
    b = new EventTarget();
  const old = watchUnsavedChanges(a);
  assert.equal(hasUnsavedChanges(b), false);
  old();
  const current = watchUnsavedChanges(a);
  old();
  assert.equal(hasUnsavedChanges(a), true);
  current();
  assert.equal(hasUnsavedChanges(a), false);
});

void test('observers follow unsaved state transitions until unsubscribed', () => {
  const target = new EventTarget();
  const seen = [];
  const stopObserving = observeUnsavedChanges(target, () =>
    seen.push(hasUnsavedChanges(target)),
  );
  const note = watchUnsavedChanges(target);
  const editor = watchUnsavedChanges(target);
  editor();
  note();
  stopObserving();
  const later = watchUnsavedChanges(target);
  later();
  assert.deepEqual(seen, [true, true, true, false]);
});

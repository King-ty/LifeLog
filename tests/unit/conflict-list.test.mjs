import test from 'node:test';
import assert from 'node:assert/strict';
import { canonical, clone } from '../../lib/core.ts';
import { backup, restoreBackupState } from '../../lib/browser-store.ts';
import { initialState } from '../../lib/local-state.ts';
import {
  conflictListItems,
  conflictTitle,
  conflictDifferences,
} from '../../lib/conflict-list.ts';
import {
  conflictSnapshot,
  resolveConflict,
} from '../../lib/conflict-review.ts';
import { conflictListFixture } from '../fixtures/conflict-list.mjs';

void test('deferred conflicts survive backup/reopen, and choosing one leaves the others intact', () => {
  const state = conflictListFixture();
  const saved = canonical(state.conflicts);
  conflictListItems(state.conflicts);
  assert.equal(canonical(state.conflicts), saved);
  const reopened = initialState();
  restoreBackupState(reopened, JSON.parse(JSON.stringify(backup(state))));
  assert.equal(canonical(reopened.conflicts), saved);
  const [first, remaining] = reopened.conflicts;
  const other = canonical(remaining);
  resolveConflict(
    reopened,
    first.id,
    'remote',
    conflictSnapshot(reopened.conflicts, first),
  );
  assert.equal(canonical(reopened.conflicts), '[' + other + ']');
  assert.equal(conflictListItems(reopened.conflicts).length, 1);
  assert.equal(
    reopened.workspace.notes.find((note) => note.id === first.entityId).text,
    first.remote.text,
  );
  resolveConflict(
    reopened,
    remaining.id,
    'local',
    conflictSnapshot(reopened.conflicts, remaining),
  );
  assert.deepEqual(conflictListItems(reopened.conflicts), []);
});

void test('list groups related edits once and finds the whole group from any member without mutation', () => {
  const state = conflictListFixture();
  const [first, second] = clone(state.conflicts);
  second.groupId = 'split';
  const child = { ...clone(second), id: 'child', entityId: 'child-entity' };
  const conflicts = [first, second, child];
  const before = canonical(conflicts);
  const list = conflictListItems(conflicts, child.entityId);
  assert.equal(list.length, 2);
  assert.equal(list[0].conflict.id, second.id);
  assert.equal(list[0].members.length, 2);
  assert.equal(canonical(conflicts), before);
  assert.equal(
    conflictListItems(conflicts, 'missing')[0].conflict.id,
    first.id,
  );
});

void test('list summaries identify notes by their first line and ignore revision metadata', () => {
  const conflict = conflictListFixture().conflicts[0];
  assert.equal(conflictTitle(conflict), '周末安排');
  conflict.remote.updatedAt = '2026-09-21T05:00:00Z';
  assert.deepEqual(conflictDifferences(conflict), ['text']);
  conflict.local = null;
  assert.equal(conflictTitle(conflict), '周末安排');
  conflict.remote = null;
  assert.equal(conflictTitle(conflict), '周末安排');
  conflict.base = null;
  assert.equal(conflictTitle(conflict), conflict.entityId.slice(0, 8));
});

void test('deletion conflicts expose deletion in their summary without hiding the surviving title', () => {
  const conflict = conflictListFixture().conflicts[0];
  conflict.local.deletedAt = '2026-09-21T04:00:00Z';
  assert.deepEqual(conflictDifferences(conflict), ['text', 'deletedAt']);
  assert.equal(conflictTitle(conflict), '周末安排');
});

void test('note summaries keep content before deletion across serializer key orders', () => {
  for (const keys of [
    ['deletedAt', 'text', 'date'],
    ['date', 'text', 'deletedAt'],
    ['text', 'deletedAt', 'date'],
  ]) {
    const conflict = conflictListFixture().conflicts[0];
    conflict.local.deletedAt = '2026-09-21T04:00:00Z';
    conflict.local.date = '2026-09-20';
    for (const name of ['base', 'local', 'remote']) {
      const value = conflict[name];
      conflict[name] = {
        ...Object.fromEntries(keys.map((k) => [k, value[k]])),
        ...value,
      };
    }
    const before = JSON.stringify(conflict);
    assert.deepEqual(conflictDifferences(conflict), [
      'date',
      'text',
      'deletedAt',
    ]);
    assert.equal(JSON.stringify(conflict), before);
  }
});

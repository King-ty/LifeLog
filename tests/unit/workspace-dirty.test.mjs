import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addEntry,
  clone,
  createWorkspace,
  ensureTags,
  updateEntry,
  workspaceFingerprint,
} from '../../lib/core.ts';
import { workspaceDirty } from '../../lib/browser-store.ts';

const legacyDirty = (s) =>
  !!s.flight ||
  !s.baseline ||
  workspaceFingerprint(s.workspace) !== workspaceFingerprint(s.baseline);

function reorderKeys(value) {
  if (Array.isArray(value)) return value.map(reorderKeys);
  if (value && typeof value === 'object')
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .reverse()
        .map((k) => [k, reorderKeys(value[k])]),
    );
  return value;
}

void test('workspaceDirty matches fingerprint comparison across edits, reordering, key order and optional fields', () => {
  const device = 'device-1';
  const base = createWorkspace();
  for (let i = 0; i < 12; i++) {
    const at = new Date(
      Date.parse('2026-09-01T00:00:00Z') + i * 3600000,
    ).toISOString();
    addEntry(
      base,
      {
        startedAt: at,
        endedAt: new Date(Date.parse(at) + 1800000).toISOString(),
        timeZone: 'UTC',
        description: 'entry ' + i,
        tags: i % 2 ? ['focus'] : [],
      },
      device,
    );
  }
  const check = (workspace, baseline, flight = null, label = '') => {
    const s = { workspace, baseline, flight };
    assert.equal(workspaceDirty(s), legacyDirty(s), label);
  };

  check(base, base, null, 'same reference');
  check(clone(base), clone(base), null, 'equal clones');
  check(base, null, null, 'no baseline');
  check(base, clone(base), { batchId: 'x' }, 'flight pending');

  const timestampOnly = clone(base);
  timestampOnly.entries[3].updatedAt = '2027-01-01T00:00:00.000Z';
  check(timestampOnly, base, null, 'updatedAt only');

  const reversed = clone(base);
  reversed.entries.reverse();
  reversed.categories.reverse();
  check(reversed, base, null, 'reordered collections');

  const reorderedKeys = reorderKeys(clone(base));
  check(reorderedKeys, base, null, 'reordered object keys');

  for (const index of [0, 5, 11]) {
    const edited = clone(base);
    updateEntry(edited, edited.entries[index].id, {
      description: 'changed ' + index,
    });
    check(edited, base, null, 'edited entry ' + index);
  }

  const removed = clone(base);
  removed.entries.splice(4, 1);
  check(removed, base, null, 'removed entry');

  const added = clone(base);
  ensureTags(added, ['new-tag']);
  check(added, base, null, 'added tag');

  const undefVsNull = clone(base);
  undefVsNull.entries[0].projectId = undefined;
  const nullBase = clone(base);
  nullBase.entries[0].projectId = null;
  check(undefVsNull, nullBase, null, 'undefined vs null');
  const missing = clone(base);
  delete missing.entries[0].projectId;
  check(undefVsNull, missing, null, 'undefined vs missing');

  const pref = clone(base);
  pref.preferences.timezoneMode = 'fixed';
  check(pref, base, null, 'preferences changed');
});

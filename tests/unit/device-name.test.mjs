import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addEntry,
  createWorkspace,
  fromFiles,
  mergeWorkspaces,
  toFiles,
  updateEntry,
  validateWorkspace,
} from '../../lib/core.ts';
import {
  DEVICE_KEYS,
  MAX_DEVICE_NAME_LENGTH,
  entryDeviceName,
  normalizeDeviceName,
  readDeviceName,
  saveDeviceName,
} from '../../lib/device-settings.ts';

function memoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    has: (k) => map.has(k),
  };
}

void test('device names are normalized, stored locally and cleared when emptied', () => {
  assert.equal(normalizeDeviceName('  iPhone\n15\t '), 'iPhone15');
  assert.equal(
    normalizeDeviceName('x'.repeat(80)).length,
    MAX_DEVICE_NAME_LENGTH,
  );
  assert.equal(normalizeDeviceName(null), '');
  const storage = memoryStorage();
  assert.equal(readDeviceName(storage), '');
  assert.equal(saveDeviceName(' 公司电脑 ', storage), '公司电脑');
  assert.equal(readDeviceName(storage), '公司电脑');
  assert.equal(saveDeviceName('   ', storage), '');
  assert.equal(storage.has(DEVICE_KEYS.deviceName), false);
});

void test('timer entries carry the optional device name through files, validation and three-way merge', () => {
  const w = createWorkspace(),
    phone = 'device-phone';
  const entry = addEntry(
    w,
    {
      startedAt: '2026-09-01T09:00:00Z',
      endedAt: null,
      timeZone: 'UTC',
      source: 'timer',
      extensions: { deviceName: 'iPhone' },
    },
    phone,
  );
  const reloaded = fromFiles(toFiles(w));
  assert.doesNotThrow(() => validateWorkspace(reloaded));
  assert.equal(entryDeviceName(reloaded.entries[0]), 'iPhone');

  const base = fromFiles(toFiles(w)),
    local = fromFiles(toFiles(w)),
    remote = fromFiles(toFiles(w));
  updateEntry(remote, entry.id, {
    endedAt: '2026-09-01T09:30:00Z',
    endTimeZone: 'UTC',
  });
  local.entries[0].extensions = { deviceName: '小王的 iPhone' };
  const merged = mergeWorkspaces(base, local, remote);
  assert.equal(merged.conflicts.length, 0);
  assert.equal(merged.workspace.entries[0].endedAt, '2026-09-01T09:30:00Z');
  assert.equal(entryDeviceName(merged.workspace.entries[0]), '小王的 iPhone');

  const legacy = addEntry(
    w,
    {
      startedAt: '2026-09-01T10:00:00Z',
      endedAt: '2026-09-01T10:30:00Z',
      timeZone: 'UTC',
    },
    'device-cli',
  );
  assert.equal(entryDeviceName(legacy), '');
});

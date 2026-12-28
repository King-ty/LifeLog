import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEVICE_KEYS,
  readTheme,
  saveTheme,
  themePreference,
} from '../../lib/device-settings.ts';
import { THEME_COLORS, applyTheme, resolveTheme } from '../../lib/theme.ts';

function memoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    has: (k) => map.has(k),
  };
}

function fakeDocument() {
  const classes = new Set();
  const meta = {
    content: '',
    setAttribute(name, value) {
      if (name === 'content') this.content = value;
    },
  };
  return {
    classes,
    meta,
    documentElement: {
      style: {},
      classList: {
        toggle: (name, on) => (on ? classes.add(name) : classes.delete(name)),
      },
    },
    querySelectorAll: (selector) =>
      selector === 'meta[name="theme-color"]' ? [meta] : [],
  };
}

void test('theme preference falls back to auto for unknown values', () => {
  assert.equal(themePreference('dark'), 'dark');
  assert.equal(themePreference('light'), 'light');
  assert.equal(themePreference('auto'), 'auto');
  assert.equal(themePreference('sepia'), 'auto');
  assert.equal(themePreference(null), 'auto');
  assert.equal(themePreference(undefined), 'auto');
});

void test('theme preference persists per device and survives storage failures', () => {
  const storage = memoryStorage();
  assert.equal(readTheme(storage), 'auto');
  saveTheme('dark', storage);
  assert.equal(storage.getItem(DEVICE_KEYS.theme), 'dark');
  assert.equal(readTheme(storage), 'dark');
  const broken = {
    getItem() {
      throw new Error('blocked');
    },
  };
  assert.equal(readTheme(broken), 'auto');
});

void test('resolveTheme follows the OS only in auto mode', () => {
  assert.equal(resolveTheme('auto', true), 'dark');
  assert.equal(resolveTheme('auto', false), 'light');
  assert.equal(resolveTheme('light', true), 'light');
  assert.equal(resolveTheme('dark', false), 'dark');
});

void test('applyTheme toggles the dark class, color-scheme and theme-color meta', () => {
  const doc = fakeDocument();
  applyTheme('dark', doc);
  assert.equal(doc.classes.has('dark'), true);
  assert.equal(doc.documentElement.style.colorScheme, 'dark');
  assert.equal(doc.meta.content, THEME_COLORS.dark);
  applyTheme('light', doc);
  assert.equal(doc.classes.has('dark'), false);
  assert.equal(doc.documentElement.style.colorScheme, 'light');
  assert.equal(doc.meta.content, THEME_COLORS.light);
});

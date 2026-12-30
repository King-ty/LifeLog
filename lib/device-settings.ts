import { AppError } from './errors.ts';
import { displayPrefix } from './display-text.ts';
export const DEVICE_KEYS = {
  language: 'timeflow-ui-language-v1',
  theme: 'timeflow-ui-theme-v1',
  deviceName: 'timeflow-device-name-v1',
  credential: 'timeflow-github-credential-v1',
  temporaryTimers: 'lifelog-temporary-timers-v1',
  reminderDatabase: 'timeflow-reminders',
  syncCacheDatabase: 'timeflow-github-cache-v1',
} as const;
export const MAX_DEVICE_NAME_LENGTH = 40;
export function normalizeDeviceName(value: unknown): string {
  if (typeof value !== 'string') return '';
  const name = Array.from(value)
    .filter((ch) => ch.charCodeAt(0) >= 32 && ch.charCodeAt(0) !== 127)
    .join('')
    .trim();
  return displayPrefix(name, MAX_DEVICE_NAME_LENGTH);
}
export function readDeviceName(storage?: Pick<Storage, 'getItem'>): string {
  try {
    return normalizeDeviceName(
      (storage || localStorage).getItem(DEVICE_KEYS.deviceName),
    );
  } catch {
    return '';
  }
}
export function saveDeviceName(
  value: string,
  storage?: Pick<Storage, 'setItem' | 'removeItem'>,
) {
  const name = normalizeDeviceName(value);
  try {
    const target = storage || localStorage;
    if (name) target.setItem(DEVICE_KEYS.deviceName, name);
    else target.removeItem(DEVICE_KEYS.deviceName);
  } catch {
    throw new AppError('settings.write');
  }
  return name;
}
/** Optional label stamped into a timer entry's open extensions field. */
export function entryDeviceName(entry: {
  extensions?: Record<string, unknown>;
}): string {
  return normalizeDeviceName(entry.extensions?.deviceName);
}
export type LanguagePreference = 'auto' | 'zh-CN' | 'en';
export function languagePreference(value: unknown): LanguagePreference {
  return value === 'en' || value === 'zh-CN' ? value : 'auto';
}
// Narrow preference API intentionally cannot store tokens or workspace data.
// Preserve the preview.13 key and values; failure must not prevent local use.
export function readLanguage(
  storage?: Pick<Storage, 'getItem'>,
): LanguagePreference {
  try {
    return languagePreference(
      (storage || localStorage).getItem(DEVICE_KEYS.language),
    );
  } catch {
    return 'auto';
  }
}
export function saveLanguage(
  value: LanguagePreference,
  storage?: Pick<Storage, 'setItem'>,
) {
  try {
    (storage || localStorage).setItem(
      DEVICE_KEYS.language,
      languagePreference(value),
    );
  } catch {
    throw new AppError('settings.write');
  }
}
export function observeLanguage(change: () => void) {
  const receive = (event: StorageEvent) => {
    if (event.key === DEVICE_KEYS.language || event.key === null) change();
  };
  window.addEventListener('storage', receive);
  window.addEventListener('languagechange', change);
  return () => {
    window.removeEventListener('storage', receive);
    window.removeEventListener('languagechange', change);
  };
}
export type ThemePreference = 'auto' | 'light' | 'dark';
export function themePreference(value: unknown): ThemePreference {
  return value === 'light' || value === 'dark' ? value : 'auto';
}
export function readTheme(storage?: Pick<Storage, 'getItem'>): ThemePreference {
  try {
    return themePreference(
      (storage || localStorage).getItem(DEVICE_KEYS.theme),
    );
  } catch {
    return 'auto';
  }
}
export function saveTheme(
  value: ThemePreference,
  storage?: Pick<Storage, 'setItem'>,
) {
  try {
    (storage || localStorage).setItem(
      DEVICE_KEYS.theme,
      themePreference(value),
    );
  } catch {
    throw new AppError('settings.write');
  }
}
export function observeTheme(change: () => void) {
  const receive = (event: StorageEvent) => {
    if (event.key === DEVICE_KEYS.theme || event.key === null) change();
  };
  window.addEventListener('storage', receive);
  return () => window.removeEventListener('storage', receive);
}

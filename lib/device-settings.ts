import { AppError } from './errors.ts';
export const DEVICE_KEYS = {
  language: 'timeflow-ui-language-v1',
  credential: 'timeflow-github-credential-v1',
  reminderDatabase: 'timeflow-reminders',
  syncCacheDatabase: 'timeflow-github-cache-v1',
} as const;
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

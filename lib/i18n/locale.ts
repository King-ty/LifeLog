import {
  DEVICE_KEYS,
  readLanguage,
  languagePreference,
  type LanguagePreference,
} from '../device-settings.ts';
export { languagePreference, type LanguagePreference };
export const SUPPORTED_LOCALES = ['zh-CN', 'en'] as const;
export type Locale = (typeof SUPPORTED_LOCALES)[number];
export const DEFAULT_LOCALE: Locale = 'zh-CN';
export const LANGUAGE_KEY = DEVICE_KEYS.language;

export function resolveLocale(
  preference: LanguagePreference,
  languages: readonly string[] = [],
): Locale {
  if (preference !== 'auto') return preference;
  for (const value of languages) {
    const language = value.toLowerCase().replace(/_/g, '-').split(/[.@]/)[0];
    if (language === 'en' || language.startsWith('en-')) return 'en';
    if (language === 'zh' || language.startsWith('zh-')) return 'zh-CN';
  }
  return DEFAULT_LOCALE;
}
export function browserLanguage() {
  const preference = readLanguage();
  return {
    preference,
    locale: resolveLocale(
      preference,
      typeof navigator === 'undefined' ? [] : navigator.languages,
    ),
  };
}

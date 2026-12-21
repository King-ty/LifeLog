'use client';
import {
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { createI18n } from '@/lib/i18n';
import { nativeLabels } from '@/lib/i18n/native';
import { LanguageContext as Context } from '@/lib/i18n/context';
import {
  browserLanguage,
  languagePreference,
  resolveLocale,
  type LanguagePreference,
} from '@/lib/i18n/locale';
import { getPlatform } from '@/lib/platform';
import { saveLanguage, observeLanguage } from '@/lib/device-settings';

export function LanguageProvider({ children }: { children: ReactNode }) {
  // Match the server's first render, then resolve the device preference.
  const [preference, setPreferenceState] = useState<LanguagePreference>(() =>
    languagePreference(null),
  );
  const [languages, setLanguages] = useState<readonly string[]>([]);
  const [preferenceError, setPreferenceError] = useState(false);
  useEffect(() => {
    const refresh = () => {
      setPreferenceState(browserLanguage().preference);
      setLanguages([...navigator.languages]);
    };
    refresh();
    return observeLanguage(refresh);
  }, []);
  const locale = resolveLocale(preference, languages);
  const i18n = useMemo(() => createI18n(locale), [locale]);
  const setPreference = (value: LanguagePreference) => {
    const next = languagePreference(value);
    setPreferenceState(next);
    setLanguages([...navigator.languages]);
    try {
      saveLanguage(next);
      setPreferenceError(false);
    } catch {
      setPreferenceError(true);
    }
  };
  useEffect(() => {
    document.documentElement.lang = locale;
    document.title = i18n.tr('LifeLog · 时间记录与生活档案');
    void getPlatform()
      .host?.setLanguage(nativeLabels(i18n))
      .catch(() => {});
  }, [i18n, locale]);
  const value = { ...i18n, preference, setPreference, preferenceError };
  return <Context.Provider value={value}>{children}</Context.Provider>;
}
export function useI18n() {
  const context = useContext(Context);
  if (!context) throw new Error('TimeFlow requires LanguageProvider');
  return context;
}

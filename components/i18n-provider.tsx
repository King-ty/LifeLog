'use client';
import {
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { createI18n, hasEnglishCatalog } from '@/lib/i18n';
import { loadLocaleCatalog } from '@/lib/i18n/load-locale';
import { nativeLabels } from '@/lib/i18n/native';
import { LanguageContext as Context } from '@/lib/i18n/context';
import {
  browserLanguage,
  languagePreference,
  resolveLocale,
  type LanguagePreference,
  type Locale,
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
  const [english, setEnglish] = useState<'ready' | 'loading' | 'failed'>(() =>
    hasEnglishCatalog() ? 'ready' : 'loading',
  );
  useEffect(() => {
    const refresh = () => {
      setPreferenceState(browserLanguage().preference);
      setLanguages([...navigator.languages]);
    };
    refresh();
    return observeLanguage(refresh);
  }, []);
  const locale = resolveLocale(preference, languages);
  useEffect(() => {
    if (locale !== 'en' || english !== 'loading') return;
    let cancelled = false;
    loadLocaleCatalog('en').then(
      () => {
        if (!cancelled) setEnglish('ready');
      },
      () => {
        if (!cancelled) setEnglish('failed');
      },
    );
    return () => {
      cancelled = true;
    };
  }, [locale, english]);
  // Keep the current language visible while English loads; fall back to
  // Chinese if the chunk cannot be fetched.
  const activeLocale: Locale =
    locale === 'en' && english === 'ready' ? 'en' : 'zh-CN';
  const i18n = useMemo(() => createI18n(activeLocale), [activeLocale]);
  const setPreference = (value: LanguagePreference) => {
    const next = languagePreference(value);
    if (next !== preference)
      setEnglish((state) => (state === 'failed' ? 'loading' : state));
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
    document.documentElement.lang = i18n.locale;
    document.title = i18n.tr('LifeLog · 时间记录与生活档案');
    void getPlatform()
      .host?.setLanguage(nativeLabels(i18n))
      .catch(() => {});
  }, [i18n]);
  const value = { ...i18n, preference, setPreference, preferenceError };
  return <Context.Provider value={value}>{children}</Context.Provider>;
}
export function useI18n() {
  const context = useContext(Context);
  if (!context) throw new Error('TimeFlow requires LanguageProvider');
  return context;
}

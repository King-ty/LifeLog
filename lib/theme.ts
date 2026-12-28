import {
  observeTheme,
  readTheme,
  themePreference,
  type ThemePreference,
} from './device-settings.ts';

export { themePreference, type ThemePreference };
export type ResolvedTheme = 'light' | 'dark';

export const THEME_QUERY = '(prefers-color-scheme: dark)';
export const THEME_COLORS: Record<ResolvedTheme, string> = {
  light: '#504bd6',
  dark: '#151a2b',
};

export function resolveTheme(
  preference: ThemePreference,
  systemDark: boolean,
): ResolvedTheme {
  if (preference === 'auto') return systemDark ? 'dark' : 'light';
  return preference;
}

export function systemPrefersDark(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  return window.matchMedia(THEME_QUERY).matches;
}

export function currentTheme(): {
  preference: ThemePreference;
  resolved: ResolvedTheme;
} {
  const preference = readTheme();
  return {
    preference,
    resolved: resolveTheme(preference, systemPrefersDark()),
  };
}

export function applyTheme(resolved: ResolvedTheme, doc: Document = document) {
  const root = doc.documentElement;
  root.classList.toggle('dark', resolved === 'dark');
  root.style.colorScheme = resolved;
  doc
    .querySelectorAll('meta[name="theme-color"]')
    .forEach((meta) => meta.setAttribute('content', THEME_COLORS[resolved]));
}

/** Applies the stored theme before first paint and keeps it in sync with the OS. */
export function initTheme(): () => void {
  if (typeof window === 'undefined' || typeof document === 'undefined')
    return () => {};
  const sync = () => applyTheme(currentTheme().resolved);
  sync();
  const media = window.matchMedia?.(THEME_QUERY);
  media?.addEventListener?.('change', sync);
  const stopStorage = observeTheme(sync);
  return () => {
    media?.removeEventListener?.('change', sync);
    stopStorage();
  };
}

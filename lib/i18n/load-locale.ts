import { hasEnglishCatalog, provideEnglishCatalog } from './index.ts';
import type { Locale } from './locale.ts';

let pending: Promise<void> | null = null;

// The web service worker precaches every build chunk, so on-demand loading
// still works offline once the app has been opened online.
export function loadLocaleCatalog(locale: Locale): Promise<void> {
  if (locale !== 'en' || hasEnglishCatalog()) return Promise.resolve();
  pending ??= import('../../locales/en.ts')
    .then(({ en }) => {
      provideEnglishCatalog(en);
    })
    .catch((error: unknown) => {
      pending = null;
      throw error;
    });
  return pending;
}

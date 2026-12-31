#!/usr/bin/env -S node --experimental-strip-types
import { createI18n, provideEnglishCatalog } from '../lib/i18n/index.ts';
import { en as englishCatalog } from '../locales/en.ts';
import { dispatch, resolveCliLocale } from './shell/run.mjs';

try {
  await dispatch(process.argv.slice(2));
} catch (error) {
  const locale = (() => {
    try {
      const langIdx = process.argv.indexOf('--lang');
      const lang =
        langIdx >= 0 && process.argv[langIdx + 1]
          ? process.argv[langIdx + 1]
          : undefined;
      provideEnglishCatalog(englishCatalog);
      return resolveCliLocale({ lang }).locale;
    } catch {
      return 'zh-CN';
    }
  })();
  const { message } = createI18n(locale);
  console.error(JSON.stringify({ error: message(error) }));
  process.exitCode =
    error.code && Number.isInteger(error.code) ? error.code : 2;
}

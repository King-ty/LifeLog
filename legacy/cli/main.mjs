import { createI18n, provideEnglishCatalog } from '../../lib/i18n/index.ts';
import { en as englishCatalog } from '../../locales/en.ts';
import { dispatch, resolveCliLocale } from './shell/run.mjs';

export async function main() {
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
    // Only safe machine codes (short enum identifiers) are surfaced, never text.
    const rawCode = typeof error?.code === 'string' ? error.code : undefined;
    const safeCode =
      rawCode && /^[a-z][a-zA-Z0-9]*(?:\.[a-zA-Z0-9_-]+){0,4}$/.test(rawCode)
        ? rawCode
        : undefined;
    const transport = error?.params?.transport;
    const safeDetail =
      typeof transport === 'string' &&
      /^[a-z][a-zA-Z0-9]*(?:\.[a-zA-Z0-9_-]+){0,4}$/.test(transport)
        ? transport
        : undefined;
    console.error(
      JSON.stringify({
        error: message(error),
        ...(safeCode ? { code: safeCode } : {}),
        ...(safeDetail ? { detail: safeDetail } : {}),
      }),
    );
    const conflict =
      error?.code === 'sync.conflicts' ||
      (error?.kind === 'blocked' &&
        /conflict|冲突/.test(
          String(error?.code ?? '') + String(error?.message ?? ''),
        ) &&
        error?.code === 'sync.conflictScope') ||
      /已合并两个工作区，有内容冲突|先使用 conflicts resolve/.test(
        String(error?.message ?? ''),
      );
    const busyCode =
      error?.code === 'storage.busy' ||
      error?.code === 'sync.nativeBusy' ||
      error?.code === 'sync.busy' ||
      /工作区正在写入|暂时不可用|Busy|busy/i.test(String(error?.message ?? ''));
    process.exitCode = conflict
      ? 6
      : busyCode
        ? 3
        : error.code && Number.isInteger(error.code)
          ? error.code
          : 2;
  }
}

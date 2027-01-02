import { nativeCommand } from '../lib/platform/native-application';
import { createRoot } from 'react-dom/client';
import { checkStartupUpgrade } from '../components/workspace-upgrade';
import TimeFlowApp from '../components/timeflow-app';
import { LanguageProvider } from '../components/i18n-provider';
import { AppErrorBoundary } from '../components/app-error-boundary';
import { readRecordingView } from '../lib/browser-store';
import { createI18n } from '../lib/i18n';
import { loadLocaleCatalog } from '../lib/i18n/load-locale';
import { browserLanguage } from '../lib/i18n/locale';
import { TemporaryTimer } from '../components/temporary-timer';
import { AppError } from '../lib/errors';
import { getPlatform } from '../lib/platform';
import { initTheme } from '../lib/theme';
import '../app/globals.css';
import { requireCore } from '../lib/platform/start-calculations';
initTheme();

const initialLocale = browserLanguage().locale;
async function startupI18n() {
  await loadLocaleCatalog(initialLocale).catch(() => {});
  return createI18n(initialLocale);
}
async function main() {
  const { tr } = await startupI18n();
  if (!(await requireCore(tr, nativeCommand))) return;
  await checkStartupUpgrade();
  const platform = getPlatform();
  const status = document.getElementById('startup-status')!;
  const bar = document.getElementById('index-progress') as HTMLProgressElement;
  status.textContent = tr('正在打开手机工作区…');
  // Check the host before enabling writes, using the same bounded view as
  // the home screen. Its own refresh observes edits made during vault access.
  let timer: ReturnType<typeof createRoot> | undefined;
  await readRecordingView(true, (progress) => {
    if (!timer) {
      timer = createRoot(document.getElementById('startup-timer')!);
      timer.render(
        <LanguageProvider>
          <TemporaryTimer />
        </LanguageProvider>,
      );
    }
    bar.max = progress.total;
    bar.value = progress.done;
    bar.hidden = false;
    status.textContent = tr(
      '正在检查本机记录… 已完成 {{done}} / {{total}} 个月',
      progress,
    );
  });
  await platform.credentials.bootstrap();
  timer?.unmount();
  document.addEventListener('click', (event) => {
    const link = (event.target as Element | null)?.closest('a[href]');
    if (!link) return;
    event.preventDefault();
    const href = link.getAttribute('href') || '';
    if (href.startsWith('https://'))
      void platform.openExternal?.(href).catch(() => {});
  });
  createRoot(document.getElementById('root')!).render(
    <LanguageProvider>
      <AppErrorBoundary>
        <TimeFlowApp />
      </AppErrorBoundary>
    </LanguageProvider>,
  );
}
void main().catch(async (error) => {
  const { tr, message } = await startupI18n();
  document.getElementById('index-progress')!.hidden = true;
  document.getElementById('startup-status')!.textContent =
    error instanceof AppError
      ? message(error)
      : tr('手机接口尚未就绪。请重新打开 LifeLog；现有记录不会被覆盖。');
});

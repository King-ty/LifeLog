import { createRoot } from 'react-dom/client';
import TimeFlowApp from '../components/timeflow-app';
import { LanguageProvider } from '../components/i18n-provider';
import { createI18n } from '../lib/i18n';
import { browserLanguage } from '../lib/i18n/locale';
import { AppError } from '../lib/errors';
import { getPlatform } from '../lib/platform';
import '../app/globals.css';

const { tr, message } = createI18n(browserLanguage().locale);
async function main() {
  const platform = getPlatform();
  document.getElementById('startup-status')!.textContent = tr(
    '正在打开手机工作区…',
  );
  // Fail closed before rendering any write controls if the host is absent.
  await platform.workspace.read();
  await platform.credentials.bootstrap();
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
      <TimeFlowApp />
    </LanguageProvider>,
  );
}
void main().catch((error) => {
  document.getElementById('startup-status')!.textContent =
    error instanceof AppError
      ? message(error)
      : tr('手机接口尚未就绪。请重新打开 TimeFlow；现有记录不会被覆盖。');
});

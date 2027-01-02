import { nativeCommand } from '../lib/platform/native-application';
import { createI18n } from '../lib/i18n';
import { loadLocaleCatalog } from '../lib/i18n/load-locale';
import { browserLanguage } from '../lib/i18n/locale';
import { LanguageProvider } from '../components/i18n-provider';
import { AppErrorBoundary } from '../components/app-error-boundary';
import { createRoot } from 'react-dom/client';
import { checkStartupUpgrade } from '../components/workspace-upgrade';
import TimeFlowApp from '../components/timeflow-app';
import { initTheme } from '../lib/theme';
import '../app/globals.css';
import { requireCore } from '../lib/platform/start-calculations';
initTheme();
import { bootstrapDesktopCredential } from '../lib/github-credential';
import { getPlatform } from '../lib/platform';

const initialLocale = browserLanguage().locale;
async function startupI18n() {
  await loadLocaleCatalog(initialLocale).catch(() => {});
  return createI18n(initialLocale);
}
async function main() {
  const { tr } = await startupI18n();
  if (!(await requireCore(tr, nativeCommand))) return;
  await checkStartupUpgrade();
  const host = getPlatform().host;
  if (host) {
    document.getElementById('startup-status')!.textContent = tr(
      '正在读取保存的连接。如果系统弹出钥匙串提示，请在系统窗口中允许或拒绝；拒绝后仍可使用本地记录。',
    );
    await bootstrapDesktopCredential();
    await host.listen('desktop-data-changed', () =>
      window.dispatchEvent(new Event('timeflow-changed')),
    );
    document.addEventListener('click', (event) => {
      const link = (event.target as Element | null)?.closest('a[href]');
      if (!link) return;
      const href = link.getAttribute('href') || '';
      if (/^https?:\/\//.test(href)) {
        event.preventDefault();
        void host.openExternal(href);
      }
    });
  }
  createRoot(document.getElementById('root')!).render(
    <LanguageProvider>
      <AppErrorBoundary>
        <TimeFlowApp />
      </AppErrorBoundary>
    </LanguageProvider>,
  );
}
void main().catch(async () => {
  const { tr } = await startupI18n();
  document.getElementById('root')!.textContent = tr(
    'LifeLog 无法启动。请重新打开 App；本机记录仍保存在工作区文件夹。',
  );
});

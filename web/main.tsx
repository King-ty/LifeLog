import { createI18n } from '../lib/i18n';
import { createRoot } from 'react-dom/client';
import { LanguageProvider } from '../components/i18n-provider';
import { AppErrorBoundary } from '../components/app-error-boundary';
import { UpdatePrompt } from '../components/update-prompt';
import { checkStartupUpgrade } from '../components/workspace-upgrade';
import TimeFlowApp from '../components/timeflow-app';
import { loadLocaleCatalog } from '../lib/i18n/load-locale';
import { browserLanguage } from '../lib/i18n/locale';
import { initTheme } from '../lib/theme';
import '../app/globals.css';
import { requireCore } from '../lib/platform/start-calculations';
initTheme();

async function main() {
  // Keep the static startup screen in place until the active catalog is ready.
  const { locale } = browserLanguage();
  await loadLocaleCatalog(locale).catch(() => {});
  const { tr } = createI18n(locale);
  if (!(await requireCore(tr, 'wasm'))) return;
  await checkStartupUpgrade();
  createRoot(document.getElementById('root')!).render(
    <LanguageProvider>
      <AppErrorBoundary>
        <TimeFlowApp />
      </AppErrorBoundary>
      <UpdatePrompt />
    </LanguageProvider>,
  );
}
void main();

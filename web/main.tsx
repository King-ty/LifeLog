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
initTheme();

// Keep the existing sweep during startup or if the browser cannot load Wasm.
// The optional calculation engine never opens or writes a workspace.
void import('./load-core').then(({ loadCore }) => loadCore()).catch(() => {});

async function main() {
  // Keep the static startup screen in place until the active catalog is ready.
  await loadLocaleCatalog(browserLanguage().locale).catch(() => {});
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

import { createRoot } from 'react-dom/client';
import { LanguageProvider } from '../components/i18n-provider';
import { AppErrorBoundary } from '../components/app-error-boundary';
import TimeFlowApp from '../components/timeflow-app';
import '../app/globals.css';

createRoot(document.getElementById('root')!).render(
  <LanguageProvider>
    <AppErrorBoundary>
      <TimeFlowApp />
    </AppErrorBoundary>
  </LanguageProvider>,
);

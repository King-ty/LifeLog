import { LanguageProvider } from '@/components/i18n-provider';
import TimeFlowApp from '@/components/timeflow-app';
export default function Home() {
  return (
    <LanguageProvider>
      <TimeFlowApp />
    </LanguageProvider>
  );
}

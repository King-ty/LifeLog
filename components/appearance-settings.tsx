'use client';
import { LanguageSettings } from './language-settings';
import { ThemeSettings } from './theme-settings';

export default function AppearanceSettings() {
  return (
    <>
      <LanguageSettings />
      <ThemeSettings />
    </>
  );
}

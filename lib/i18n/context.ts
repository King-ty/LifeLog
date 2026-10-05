'use client';
import { createContext } from 'react';
import type { createI18n } from './index.ts';
import type { LanguagePreference } from './locale.ts';

export type LanguageContextValue = ReturnType<typeof createI18n> & {
  preference: LanguagePreference;
  setPreference: (preference: LanguagePreference) => void;
  preferenceError: boolean;
};

// Keep context identity outside the Fast Refresh component module. Editing
// the provider must not leave mounted consumers reading a new, empty context.
export const LanguageContext = createContext<LanguageContextValue | null>(null);

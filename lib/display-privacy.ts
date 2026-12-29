export const privacyLevels = ['full', 'compact', 'private'] as const;
export type DisplayPrivacy = (typeof privacyLevels)[number];

export function displayPrivacy(value: unknown): DisplayPrivacy {
  if (value === undefined || value === 'full') return 'full';
  return value === 'compact' ? 'compact' : 'private';
}
// Kept in local metadata so a background card action observes the same policy
// without a running WebView. Never part of a portable workspace or backup.
export type ShortcutPreferences = {
  workspaceId: string;
  pinnedTemplates: string[];
  pinnedTimers: string[];
  hiddenSuggestions: string[];
  boundTemplateId: string | null;
};
export type WidgetSettings = {
  privacy?: DisplayPrivacy;
  shortcuts?: ShortcutPreferences;
};

export function localShortcuts(
  settings: WidgetSettings | undefined,
  workspaceId: string,
): ShortcutPreferences {
  const current = settings?.shortcuts;
  if (current?.workspaceId === workspaceId) return current;
  return {
    workspaceId,
    pinnedTemplates: [],
    pinnedTimers: [],
    hiddenSuggestions: [],
    boundTemplateId: null,
  };
}

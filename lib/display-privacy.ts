export const privacyLevels = ['full', 'compact', 'private'] as const;
export type DisplayPrivacy = (typeof privacyLevels)[number];

export function displayPrivacy(value: unknown): DisplayPrivacy {
  if (value === undefined || value === 'full') return 'full';
  return value === 'compact' ? 'compact' : 'private';
}
// Kept in local metadata so a background card action observes the same policy
// without a running WebView. Never part of a portable workspace or backup.
export type WidgetSettings = { privacy?: DisplayPrivacy };

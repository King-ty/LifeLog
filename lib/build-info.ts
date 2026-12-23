declare const __LIFELOG_COMMIT__: string | undefined;

/** Short git commit injected by scripts/build-assets.ts ('' in dev/archives). */
export const buildCommit =
  typeof __LIFELOG_COMMIT__ === 'string' ? __LIFELOG_COMMIT__ : '';

export function versionLabel(platform: string, version: string) {
  const base = `${platform} ${version}`;
  return buildCommit ? `${base} · ${buildCommit}` : base;
}

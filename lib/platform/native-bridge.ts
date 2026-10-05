/** Native APIs are loaded only inside the packaged application. */
export function isDesktop(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}
export type DesktopSnapshot = {
  files: Record<string, string>;
  meta: Record<string, unknown> | null;
  version: string;
  path: string;
};
export async function invokeDesktop<T>(
  command: string,
  args?: Record<string, unknown>,
): Promise<T> {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<T>(command, args);
}
export async function onDesktopEvent<T>(
  event: string,
  handler: (payload: T) => void,
): Promise<() => void> {
  const { listen } = await import('@tauri-apps/api/event');
  return listen<T>(event, ({ payload }) => handler(payload));
}
export async function saveDesktopFile(
  name: string,
  contents: string,
): Promise<void> {
  await invokeDesktop('export_file', { name, contents });
}

// A single local performance hint, independent of the remote and its checkpoint.
export const WINDOW_KEY = 'lifelog-sync-batch-size-v1';
export function readWindow(): number {
  try {
    return Number(localStorage.getItem(WINDOW_KEY));
  } catch {
    return 0;
  }
}
export function saveWindow(size: number): void {
  try {
    localStorage.setItem(WINDOW_KEY, String(size));
  } catch {
    /* Storage is optional. */
  }
}

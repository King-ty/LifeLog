import type { LocalState } from '../local-state.ts';
// Workers disallow randomness during module evaluation. Create this browser
// identity only when an event subscription or a commit actually needs it.
let windowId: string | undefined;
const sourceId = () => (windowId ??= crypto.randomUUID());

export function announceWorkspace(state: LocalState) {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent('timeflow-changed', { detail: state }));
}

function openChannel() {
  try {
    return typeof BroadcastChannel === 'undefined'
      ? null
      : new BroadcastChannel('timeflow-changes');
  } catch {
    // A host may expose the API but deny it. Local commits and foreground
    // refresh must still work when optional cross-window messaging is absent.
    return null;
  }
}

export function broadcastWorkspace() {
  const channel = openChannel();
  if (!channel) return;
  try {
    channel.postMessage({ source: sourceId() });
  } catch {
    // Storage already committed: a notification failure must not strand its
    // promise or invite the caller to repeat a successful mutation.
  } finally {
    channel.close();
  }
}

export function observeWorkspace(refresh: (state?: LocalState) => void) {
  if (typeof window === 'undefined') return () => {};
  const ownSource = sourceId();
  const channel = openChannel();
  // Only same-window commits carry their already validated snapshot. Other
  // windows still read storage; large workspaces never go through the channel.
  const remote = (event: MessageEvent) => {
    if (event.data?.source !== ownSource) refresh();
  };
  const local = (event: Event) =>
    refresh((event as CustomEvent<LocalState>).detail);
  channel?.addEventListener('message', remote);
  window.addEventListener('timeflow-changed', local);
  return () => {
    channel?.close();
    window.removeEventListener('timeflow-changed', local);
  };
}

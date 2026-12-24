export const SKIP_WAITING_MESSAGE = 'timeflow-skip-waiting';

export type UpdateWorker = {
  state: string;
  postMessage(message: unknown): void;
  addEventListener(type: 'statechange', listener: () => void): void;
  removeEventListener(type: 'statechange', listener: () => void): void;
};
export type UpdateRegistration = {
  active: UpdateWorker | null;
  waiting: UpdateWorker | null;
  installing: UpdateWorker | null;
  update(): Promise<unknown>;
  addEventListener(type: 'updatefound', listener: () => void): void;
  removeEventListener(type: 'updatefound', listener: () => void): void;
};
export type UpdateContainer = {
  controller: unknown;
  register(
    url: string,
    options: { scope: string },
  ): Promise<UpdateRegistration>;
  addEventListener(type: 'controllerchange', listener: () => void): void;
  removeEventListener(type: 'controllerchange', listener: () => void): void;
};

/**
 * A new worker installs in the background and waits so open tabs keep their
 * drafts. Report it as ready once installed over an existing controller, and
 * only activate it when the user asks to reload.
 */
export function watchServiceWorkerUpdates({
  container,
  url,
  reload,
  canReload,
  onChange,
  shouldAutoApply,
  subscribeVisible,
  minCheckIntervalMs = 30 * 60 * 1000,
  activationTimeoutMs = 4000,
  now = () => Date.now(),
  setTimer = (fn, ms) => setTimeout(fn, ms),
  clearTimer = (id) => clearTimeout(id),
}: {
  container: UpdateContainer;
  url: string;
  reload: () => void;
  canReload: () => boolean;
  onChange: (ready: boolean) => void;
  /** Return true right after a user-initiated reload to skip the prompt. */
  shouldAutoApply?: () => boolean;
  subscribeVisible?: (listener: () => void) => () => void;
  minCheckIntervalMs?: number;
  activationTimeoutMs?: number;
  now?: () => number;
  setTimer?: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
  clearTimer?: (id: ReturnType<typeof setTimeout>) => void;
}) {
  let disposed = false;
  let ready = false;
  let applying = false;
  let reloaded = false;
  let registration: UpdateRegistration | null = null;
  let installing: UpdateWorker | null = null;
  let lastCheck = now();
  let fallbackTimer: ReturnType<typeof setTimeout> | undefined;

  const setReady = (value: boolean) => {
    if (disposed || ready === value) return;
    if (value && shouldAutoApply?.() && apply()) return;
    ready = value;
    onChange(value);
  };
  const reloadOnce = () => {
    if (disposed || reloaded) return;
    reloaded = true;
    if (fallbackTimer !== undefined) clearTimer(fallbackTimer);
    reload();
  };
  // On a first visit the page starts uncontrolled; the initial claim fires
  // controllerchange too and must not reload the page.
  let controlled = !!container.controller;
  const onControllerChange = () => {
    if (applying) {
      reloadOnce();
      return;
    }
    if (!controlled) {
      controlled = true;
      return;
    }
    // Another tab activated the new worker. Match it immediately only when
    // this tab has no unsaved drafts; otherwise let the user choose when.
    if (canReload()) reloadOnce();
    else setReady(true);
  };
  const onInstallingState = () => {
    // An installed worker is an update only when an active worker already
    // exists. container.controller can flip mid-install via clients.claim()
    // on a first visit, which would falsely prompt for an update.
    if (installing?.state === 'installed' && registration?.active)
      setReady(true);
  };
  const watchInstalling = () => {
    installing?.removeEventListener('statechange', onInstallingState);
    installing = registration?.installing ?? null;
    installing?.addEventListener('statechange', onInstallingState);
  };
  const checkForUpdate = () => {
    if (disposed || !registration) return;
    const current = now();
    if (current - lastCheck < minCheckIntervalMs) return;
    lastCheck = current;
    void registration.update().catch(() => {});
  };

  container.addEventListener('controllerchange', onControllerChange);
  const stopVisible = subscribeVisible?.(checkForUpdate);
  void container
    .register(url, { scope: './' })
    .then((value) => {
      if (disposed) return;
      registration = value;
      lastCheck = now();
      registration.addEventListener('updatefound', watchInstalling);
      if (registration.waiting) setReady(true);
      watchInstalling();
    })
    .catch(() => {});

  function apply() {
    if (disposed || applying || !canReload()) return false;
    applying = true;
    const waiting =
      registration?.waiting ??
      (installing?.state === 'installed' ? installing : null);
    if (!waiting) {
      reloadOnce();
      return true;
    }
    waiting.postMessage({ type: SKIP_WAITING_MESSAGE });
    // Reload anyway if controllerchange never arrives; the new worker has
    // already precached its shell, so a reload cannot strand the user.
    fallbackTimer = setTimer(reloadOnce, activationTimeoutMs);
    return true;
  }

  return {
    apply,
    dispose() {
      disposed = true;
      if (fallbackTimer !== undefined) clearTimer(fallbackTimer);
      container.removeEventListener('controllerchange', onControllerChange);
      stopVisible?.();
      installing?.removeEventListener('statechange', onInstallingState);
      registration?.removeEventListener('updatefound', watchInstalling);
    },
  };
}

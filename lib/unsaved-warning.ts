const activeWarnings = new WeakMap<EventTarget, Set<symbol>>();
const observers = new WeakMap<EventTarget, Set<() => void>>();

function notify(target: EventTarget) {
  observers.get(target)?.forEach((listener) => listener());
}

/** Native quit must use the same editor guard as browser reload. */
export function hasUnsavedChanges(target: EventTarget): boolean {
  return !!activeWarnings.get(target)?.size;
}

/** Fires whenever any editor on this target opens or clears unsaved changes. */
export function observeUnsavedChanges(
  target: EventTarget,
  listener: () => void,
): () => void {
  const set = observers.get(target) ?? new Set<() => void>();
  set.add(listener);
  observers.set(target, set);
  return () => {
    set.delete(listener);
    if (set.size === 0 && observers.get(target) === set)
      observers.delete(target);
  };
}

/** A browser-owned prompt, installed only while an editor has unsaved changes. */
export function watchUnsavedChanges(target: EventTarget): () => void {
  const token = Symbol();
  const active = activeWarnings.get(target) ?? new Set<symbol>();
  active.add(token);
  activeWarnings.set(target, active);
  notify(target);
  const warn = (event: Event) => {
    event.preventDefault();
    // oxlint-disable-next-line typescript/no-deprecated -- Required by older embedded WebViews for the unsaved-changes prompt.
    (event as BeforeUnloadEvent).returnValue = '';
  };
  target.addEventListener('beforeunload', warn);
  return () => {
    target.removeEventListener('beforeunload', warn);
    active.delete(token);
    if (active.size === 0 && activeWarnings.get(target) === active)
      activeWarnings.delete(target);
    notify(target);
  };
}

// Only device display and delivery preferences use this prefix. Repository
// data, credentials and sync state have separate stores.
const prefix = 'lifelog.ui.v1.';
export const preferenceEvent = 'lifelog-preferences';
export function preferenceKey(key: string) {
  return prefix + key;
}
export function preferenceValue(
  key: string,
  storage?: Pick<Storage, 'getItem'>,
) {
  try {
    return (storage ?? localStorage).getItem(preferenceKey(key));
  } catch {
    return null;
  }
}
export function parsePreference<T>(
  raw: string | null,
  fallback: T,
  valid: (value: unknown) => value is T,
): T {
  try {
    const value: unknown = raw ? JSON.parse(raw) : null;
    return valid(value) ? value : fallback;
  } catch {
    return fallback;
  }
}
export function savePreference<T>(
  key: string,
  value: T,
  storage?: Pick<Storage, 'setItem'>,
) {
  try {
    (storage ?? localStorage).setItem(
      preferenceKey(key),
      JSON.stringify(value),
    );
    if (!storage && typeof window !== 'undefined')
      window.dispatchEvent(new CustomEvent(preferenceEvent, { detail: key }));
    return true;
  } catch {
    return false;
  }
}
export const isList = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((v) => typeof v === 'string');
export const isFlag = (v: unknown): v is boolean => typeof v === 'boolean';
export const oneOf =
  <T extends string>(...choices: T[]) =>
  (value: unknown): value is T =>
    typeof value === 'string' && choices.some((c) => c === value);
export function toggleItem<T>(values: readonly T[], item: T) {
  return values.includes(item)
    ? values.filter((i) => i !== item)
    : [...values, item];
}

export type ModuleLayout = {
  order: string[];
  hidden: string[];
  collapsed: string[];
};
export const defaultLayout: ModuleLayout = {
  order: [],
  hidden: [],
  collapsed: [],
};
export function isLayout(value: unknown): value is ModuleLayout {
  if (!value || typeof value !== 'object') return false;
  const v = value as Partial<ModuleLayout>;
  return isList(v.order) && isList(v.hidden) && isList(v.collapsed);
}
export function moduleOrder(layout: ModuleLayout, available: string[]) {
  const allowed = new Set(available);
  return [
    ...new Set([...layout.order.filter((k) => allowed.has(k)), ...available]),
  ];
}
export function moveModule(
  layout: ModuleLayout,
  available: string[],
  id: string,
  delta: -1 | 1,
) {
  const order = moduleOrder(layout, available);
  const i = order.indexOf(id),
    to = i + delta;
  if (i < 0 || to < 0 || to >= order.length) return layout;
  [order[i], order[to]] = [order[to], order[i]];
  return { ...layout, order };
}

type QuickCategoryHandler = (
  onCreated: (categoryId: string) => void,
  initialName?: string,
) => void;

let handler: QuickCategoryHandler | null = null;

/** The mounted workspace registers the single quick-create dialog host. */
export function registerQuickCategory(next: QuickCategoryHandler) {
  handler = next;
  return () => {
    if (handler === next) handler = null;
  };
}

export function requestQuickCategory(
  onCreated: (categoryId: string) => void,
  initialName?: string,
) {
  handler?.(onCreated, initialName);
}

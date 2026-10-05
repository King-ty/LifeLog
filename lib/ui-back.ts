/** Let Base UI apply its existing Escape behavior to the topmost popup.
 * This also handles a select/menu inside a dialog without closing both.
 */
export function dismissOverlayOnBack(doc: Document): boolean {
  const overlays = Array.from(
    doc.querySelectorAll<HTMLElement>(
      '[role="dialog"], [role="alertdialog"], [role="listbox"], [role="menu"]',
    ),
  ).filter((element) => element.getClientRects().length > 0);
  if (!overlays.length) return false;
  const target =
    doc.activeElement && doc.activeElement !== doc.body
      ? doc.activeElement
      : overlays[overlays.length - 1];
  target.dispatchEvent(
    new KeyboardEvent('keydown', {
      key: 'Escape',
      code: 'Escape',
      bubbles: true,
      cancelable: true,
    }),
  );
  return true;
}

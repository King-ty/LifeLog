/** Keep the UTF-16 length budget without emitting broken JSON strings to
 * native readers. A character straddling the limit stays out of the label. */
export function displayPrefix(text: string, limit: number) {
  const prefix = text.slice(0, limit);
  return prefix
    .replace(/[\uD800-\uDBFF]$/u, '')
    .replace(/[\uD800-\uDFFF]/gu, '\uFFFD');
}

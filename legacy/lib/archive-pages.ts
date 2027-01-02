const encoder = new TextEncoder();
const maxPart = 16 * 1024 * 1024;
const pageBytes = 512 * 1024;
const invalid = () => new Error('file.backupInvalid');
export function* referencePages(
  table: string,
  items: unknown[],
  positionsInFile?: number[],
) {
  const groups = new Map([[table, items.map((_, i) => i)]]);
  for (const [folder, positions] of groups) {
    let rows: string[] = [];
    let size = 1;
    for (const index of positions) {
      const json = JSON.stringify([
        positionsInFile?.[index] ?? index,
        items[index],
      ]);
      const bytes = encoder.encode(json).length + 1;
      // Check before narrowing the byte length to a Wasm integer.
      if (bytes > maxPart) throw invalid();
      const action =
        bytes + 1 > maxPart
          ? -1
          : rows.length && (rows.length >= 512 || size + bytes > pageBytes)
            ? 1
            : 0;
      if (action < 0) throw invalid();
      if (action > 0) {
        yield { folder, count: rows.length, text: '[' + rows.join(',') + ']' };
        rows = [];
        size = 1;
      }
      rows.push(json);
      size += bytes;
    }
    if (rows.length)
      yield { folder, count: rows.length, text: '[' + rows.join(',') + ']' };
  }
}

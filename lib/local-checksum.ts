// FNV-1a over UTF-16 code units. This is a local consistency check shared
// by page staging, upgrades and Web/file baselines. Keep the seeding and
// unsigned 32-bit result identical across runtimes.
export function localChecksum(text: string, value = 2166136261) {
  for (let i = 0; i < text.length; i++)
    value = Math.imul(value ^ text.charCodeAt(i), 16777619);
  return value >>> 0;
}

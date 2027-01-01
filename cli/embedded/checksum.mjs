// Avoid an interpreter dispatch per character of each staged page.
export const localChecksum = (text, initial = 2166136261) =>
  __localChecksum(text, initial >>> 0) >>> 0;

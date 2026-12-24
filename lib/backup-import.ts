import { parseBackup } from './browser-store.ts';
import { AppError } from './errors.ts';

// Keep the same ceiling as the Android, iOS and Harmony document readers.
export const MAX_IMPORT_BYTES = 64 * 1024 * 1024;

/** Validate before any storage mutation or restore confirmation. */
export async function readBackupImport(file: {
  size: number;
  text(): Promise<string>;
}) {
  if (file.size > MAX_IMPORT_BYTES) throw new AppError('file.importTooLarge');
  const raw = await file.text();
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    throw new AppError('file.invalidJson');
  }
  return parseBackup(value);
}

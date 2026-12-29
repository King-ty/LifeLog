import { MAX_IMPORT_BYTES, parseBackup } from './backup-format.ts';
import { AppError } from './errors.ts';
export { MAX_IMPORT_BYTES };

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

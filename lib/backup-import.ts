import type { ArchiveInput } from './archive-backup.ts';
import type { LocalState } from './local-state.ts';
import { createArchiveStage } from './platform/archive-stage.ts';
import { getPlatform } from './platform/index.ts';

// Load the ZIP codec only when a file is requested.
export async function readBackupImport(
  file: ArchiveInput,
  signal?: AbortSignal,
) {
  const { readArchive } = await import('./archive-backup.ts');
  const provideStage = getPlatform().stageArchive;
  const stage = provideStage
    ? await provideStage()
    : await createArchiveStage();
  return readArchive(file, stage, signal);
}

export async function saveBackupArchive(
  name: string,
  state: LocalState,
  streams?: ReadonlyMap<string, import('./archive-backup.ts').ArchiveRows>,
) {
  const { writeArchive } = await import('./archive-backup.ts');
  await getPlatform().archives.save(name, (stream) =>
    writeArchive(state, stream, undefined, streams),
  );
}

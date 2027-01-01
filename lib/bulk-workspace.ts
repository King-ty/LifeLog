import type { Entry } from './core.ts';
import type { LocalState } from './local-state.ts';
import type { EntryPages } from './entry-pages.ts';

// Entry arrays in these catalogs are empty. Only the accompanying page streams
// contain the records. Never publish a catalog through the ordinary state API.
export type BulkWorkspace = {
  state: LocalState;
  entries: EntryPages;
  base?: EntryPages;
};
export type BulkSource = BulkWorkspace & {
  version: string;
  lookup?: (ids: string[]) => Promise<Map<string, Entry>>;
};
export interface BulkSession {
  table(): EntryPages;
  current(signal?: AbortSignal): Promise<BulkSource>;
  check(source: BulkSource): Promise<void>;
  // Store only object identifiers and a checksum under the same snapshot
  // guard as a bulk commit. Advance the source version after our own write.
  checkpoint(
    source: BulkSource,
    marker: LocalState['initialUpload'],
  ): Promise<void>;
  commit(source: BulkSource, next: BulkWorkspace): Promise<LocalState>;
  dispose(): Promise<void>;
}

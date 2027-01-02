import {
  mismatchedMonths,
  selectFiles,
  type FileCatalog,
  type FileSelection,
} from '../../../lib/file-entries.ts';
import { readFileIndex, type CatalogRead } from '../../../lib/monthly-index.ts';
import type { EntryScope } from '../../../lib/entry-transaction.ts';
import { initialState, type LocalState } from '../../../lib/local-state.ts';
import {
  decodeDesktopState,
  type DesktopSnapshot,
} from '../../../lib/desktop-state.ts';
import { AppError } from '../../../lib/errors.ts';
import type { NativeInvoke } from '../../../lib/platform/native-store.ts';

const stale = () => new AppError('entryEdit.changed');

/** Catalog-backed selective reads over the shared file store: resolves only the
 * months/days needed for `scope` (no full workspace scan). */
export function createScopedReader(invoke: NativeInvoke) {
  async function catalog(
    invalid = new Set<string>(),
  ): Promise<{ stamp: string; catalog: FileCatalog } | undefined> {
    let rebuild = invalid.size > 0;
    for (let attempt = 0; attempt < 3; attempt++) {
      const data = await invoke<CatalogRead | null>('workspace_catalog', {
        rebuild,
      });
      if (!data) return;
      const value = await readFileIndex(data, invalid, ({ operation, args }) =>
        invoke(
          operation === 'indexPage'
            ? 'workspace_index_page'
            : 'workspace_index',
          args,
        ),
      );
      if (value && !data.fresh) return { stamp: data.stamp, catalog: value };
      rebuild = !value;
    }
    throw stale();
  }
  async function selectSelection(
    index: { stamp: string; catalog: FileCatalog },
    selection: FileSelection,
  ): Promise<LocalState> {
    const snapshot = await invoke<DesktopSnapshot | null>('workspace_select', {
      stamp: index.stamp,
      selection,
    });
    if (!snapshot) throw stale();
    const state = decodeDesktopState(snapshot, initialState);
    state.dirty = snapshot.meta?.dirty !== false;
    if (mismatchedMonths(index.catalog, selection, state.workspace).size)
      throw stale();
    return state;
  }
  return {
    async readScope(
      scope: EntryScope,
      index?: { stamp: string; catalog: FileCatalog },
    ) {
      const resolved = index ?? (await catalog());
      if (!resolved) {
        const snapshot = await invoke<DesktopSnapshot>('workspace_read');
        return decodeDesktopState(snapshot, initialState);
      }
      const selection = selectFiles(resolved.catalog, scope);
      try {
        return await selectSelection(resolved, selection);
      } catch (error) {
        if ((error as { code?: string }).code !== 'entryEdit.changed')
          throw error;
        const fresh = await catalog(new Set(['entries']));
        if (!fresh) throw stale();
        return selectSelection(fresh, selectFiles(fresh.catalog, scope));
      }
    },
    catalog,
    selectSelection,
  };
}

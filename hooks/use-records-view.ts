'use client';
import { useMemo, useState } from 'react';
import {
  categoryIncludes,
  rangeBounds,
  type Conflict,
  type Workspace,
} from '@/lib/core';

export type RecordRange = { from: string; to: string } | null;

export function useRecordsView({
  workspace: w,
  conflicts,
  zone,
  page,
  navigationScope,
}: {
  workspace: Workspace | undefined;
  conflicts: Conflict[] | undefined;
  zone: string;
  page: string;
  navigationScope: string;
}) {
  const [recordCategory, setRecordCategory] = useState('all');
  const [recordTag, setRecordTag] = useState('all');
  const [selectingRecords, setSelectingRecords] = useState(false);
  const [search, setSearch] = useState('');
  const [recordMode, setRecordMode] = useState('active');
  const [recordRange, setRecordRange] = useState<RecordRange>(null);
  const [entrySelection, setEntrySelection] = useState<string[]>([]);
  const selectionScope = JSON.stringify([
    search,
    recordCategory,
    recordTag,
    recordMode,
    recordRange,
    page,
    navigationScope,
  ]);
  const [previousSelectionScope, setPreviousSelectionScope] =
    useState(selectionScope);
  if (previousSelectionScope !== selectionScope) {
    setPreviousSelectionScope(selectionScope);
    setEntrySelection([]);
    setSelectingRecords(false);
  }
  const recordBounds = useMemo(
    () =>
      recordRange ? rangeBounds(recordRange.from, recordRange.to, zone) : null,
    [recordRange, zone],
  );
  const records = useMemo(
    () =>
      page === 'records'
        ? w?.entries
            .filter(
              (e) =>
                (recordMode === 'trash' ? !!e.deletedAt : !e.deletedAt) &&
                (recordMode !== 'incomplete' || !e.description.trim()) &&
                (!search ||
                  e.description.toLowerCase().includes(search.toLowerCase())) &&
                (recordCategory === 'all' ||
                  categoryIncludes(w, recordCategory, e.categoryId)) &&
                (recordTag === 'all' || e.tagIds.includes(recordTag)) &&
                (!recordBounds ||
                  (e.endedAt &&
                    Date.parse(e.startedAt) < recordBounds.end &&
                    Date.parse(e.endedAt) > recordBounds.start &&
                    !conflicts?.some(
                      (c) => c.collection === 'entries' && c.entityId === e.id,
                    ))),
            )
            .sort(
              (a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt),
            ) || []
        : [],
    [
      w,
      page,
      recordMode,
      search,
      recordCategory,
      recordTag,
      recordBounds,
      conflicts,
    ],
  );
  const recordFilterKey = JSON.stringify([
    w?.manifest.workspaceId,
    recordMode,
    search,
    recordCategory,
    recordTag,
    recordBounds,
    zone,
  ]);
  const [shownRecords, setShownRecords] = useState({
    key: recordFilterKey,
    limit: 100,
  });
  const recordLimit =
    shownRecords.key === recordFilterKey ? shownRecords.limit : 100;

  function applyFilter(category: string, tag: string, range: RecordRange) {
    setRecordCategory(category);
    setRecordTag(tag);
    setSearch('');
    setRecordMode('active');
    setRecordRange(range);
  }

  return {
    search,
    setSearch,
    recordMode,
    setRecordMode,
    recordRange,
    setRecordRange,
    recordCategory,
    setRecordCategory,
    recordTag,
    setRecordTag,
    selectingRecords,
    setSelectingRecords,
    entrySelection,
    setEntrySelection,
    clearSelection: () => setEntrySelection([]),
    applyFilter,
    recordBounds,
    records,
    recordFilterKey,
    setShownRecords,
    recordLimit,
  };
}
export type RecordsView = ReturnType<typeof useRecordsView>;

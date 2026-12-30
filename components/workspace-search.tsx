'use client';
import { useEffect, useRef, useState } from 'react';
import { Search } from 'lucide-react';
import { useI18n } from './i18n-provider';
import { Button } from './ui/button';
import { Dialog } from './ui/dialog';
import { deferredPanel } from './deferred-panel';
import type { SearchResult } from '@/lib/workspace-search';
import type { LocalState } from '@/lib/browser-store';

const SearchDialog = deferredPanel<
  import('react').ComponentProps<
    typeof import('./workspace-search-dialog').WorkspaceSearchDialog
  >
>(() =>
  import('./workspace-search-dialog').then((module) => ({
    default: module.WorkspaceSearchDialog,
  })),
);

/** Keep the trigger and shortcut ready; load indexing and results only on demand. */
export function WorkspaceSearch({
  state,
  download,
  zone,
  now,
  openRequest,
  onSelect,
}: {
  state: LocalState;
  download?: LocalState['historyProgress'];
  zone: string;
  now: number;
  openRequest: number;
  onSelect: (result: SearchResult) => void;
}) {
  const { tr } = useI18n();
  const [open, setOpen] = useState(false),
    [requested, setRequested] = useState(false);
  const handledRequest = useRef(openRequest);
  function show() {
    setRequested(true);
    setOpen(true);
  }
  useEffect(() => {
    if (handledRequest.current !== openRequest) {
      handledRequest.current = openRequest;
      setRequested(true);
      setOpen(true);
    }
  }, [openRequest]);
  useEffect(() => {
    const handle = (event: KeyboardEvent) => {
      if (
        event.isComposing ||
        event.repeat ||
        event.altKey ||
        !(event.metaKey || event.ctrlKey) ||
        event.key.toLowerCase() !== 'k'
      )
        return;
      if (
        !open &&
        document.querySelector('[role="dialog"], [role="alertdialog"]')
      )
        return;
      event.preventDefault();
      setRequested(true);
      setOpen(true);
    };
    window.addEventListener('keydown', handle);
    return () => window.removeEventListener('keydown', handle);
  }, [open]);
  return (
    <>
      <Button
        variant="outline"
        onClick={show}
        aria-label={tr('全局搜索')}
        title={tr('全局搜索 · Ctrl / ⌘ K')}
      >
        <Search size={16} />
        <span>{tr('搜索')}</span>
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        {requested && (
          <SearchDialog
            state={state}
            download={download}
            zone={zone}
            now={now}
            open={open}
            setOpen={setOpen}
            onSelect={onSelect}
          />
        )}
      </Dialog>
    </>
  );
}

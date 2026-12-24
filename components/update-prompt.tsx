'use client';
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { RefreshCw, X } from 'lucide-react';
import { useI18n } from './i18n-provider';
import { getPlatform } from '@/lib/platform';
import {
  hasUnsavedChanges,
  observeUnsavedChanges,
} from '@/lib/unsaved-warning';

// Stays outside AppErrorBoundary so a fix can still be loaded after a crash.
// Hidden while any editor holds unsaved input; appears once drafts are saved.
export function UpdatePrompt() {
  const { tr } = useI18n();
  const [ready, setReady] = useState(false);
  const [unsaved, setUnsaved] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [applying, setApplying] = useState(false);
  useEffect(() => {
    const updates = getPlatform().updates;
    if (!updates) return;
    const stopUpdates = updates.subscribe((value) => {
      setReady(value);
      if (!value) setDismissed(false);
    });
    const syncUnsaved = () => setUnsaved(hasUnsavedChanges(window));
    syncUnsaved();
    const stopUnsaved = observeUnsavedChanges(window, syncUnsaved);
    return () => {
      stopUpdates();
      stopUnsaved();
    };
  }, []);
  if (!ready || dismissed || unsaved) return null;
  return createPortal(
    <div className="notice notice-floating update-prompt">
      <RefreshCw size={18} aria-hidden="true" />
      <output aria-live="polite">
        {tr('新版本已就绪，重新加载即可更新。')}
      </output>
      <button
        type="button"
        disabled={applying}
        onClick={() => {
          setApplying(true);
          getPlatform().updates?.apply();
        }}
      >
        {applying ? tr('正在更新…') : tr('重新加载')}
      </button>
      <button
        type="button"
        className="update-prompt-close"
        aria-label={tr('关闭提示')}
        disabled={applying}
        onClick={() => setDismissed(true)}
      >
        <X size={16} aria-hidden="true" />
      </button>
    </div>,
    document.body,
  );
}

'use client';
import { useEffect } from 'react';
import { watchUnsavedChanges } from '@/lib/unsaved-warning';

export function useUnsavedWarning(unsaved: boolean) {
  useEffect(() => {
    if (unsaved) return watchUnsavedChanges(window);
  }, [unsaved]);
}

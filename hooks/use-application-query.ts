'use client';
import { useEffect, useState } from 'react';

type Result<T> =
  | { value: T; error?: never }
  | { value?: never; error: unknown };

// The caller memoizes one read per input set. A response for an old selection
// must not enable a save after the user edits or closes a dialog.
export function useApplicationQuery<T>(read: (() => Promise<T>) | null) {
  const [result, setResult] = useState<{
    read: () => Promise<T>;
    data: Result<T>;
  }>();
  useEffect(() => {
    if (!read) return;
    let current = true;
    void read().then(
      (value) => {
        if (current) setResult({ read, data: { value } });
      },
      (error) => {
        if (current) setResult({ read, data: { error } });
      },
    );
    return () => {
      current = false;
    };
  }, [read]);
  return read && result?.read === read ? result.data : undefined;
}

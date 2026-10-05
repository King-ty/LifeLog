'use client';
import { useLayoutEffect, useRef } from 'react';

// Remember each page without keeping its expensive content mounted off screen.
export function usePageScroll(page: string, scope: string, resetKey = '') {
  const positions = useRef(new Map<string, { y: number; resetKey: string }>());
  useLayoutEffect(() => {
    const key = scope + ':' + page;
    const savedPositions = positions.current;
    const saved = savedPositions.get(key);
    let y = saved?.resetKey === resetKey ? saved.y : 0;
    const capture = () => {
      y = window.scrollY;
    };
    const frame = requestAnimationFrame(() => {
      window.scrollTo({ top: y, left: 0, behavior: 'instant' });
      window.addEventListener('scroll', capture, { passive: true });
    });
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('scroll', capture);
      savedPositions.set(key, { y, resetKey });
    };
  }, [page, scope, resetKey]);
}

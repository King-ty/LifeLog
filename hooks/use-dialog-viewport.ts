'use client';
import { useEffect } from 'react';

/** Mobile keyboards can shrink only the visual viewport, leaving 100dvh tall. */
export function useDialogViewport() {
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const style = document.documentElement.style;
    const update = () => {
      // During pinch zoom leave the page zoomable rather than resizing dialogs.
      if (viewport.scale !== 1) return;
      style.setProperty('--dialog-viewport-height', `${viewport.height}px`);
      style.setProperty('--dialog-viewport-top', `${viewport.offsetTop}px`);
    };
    update();
    viewport.addEventListener('resize', update);
    viewport.addEventListener('scroll', update);
    return () => {
      viewport.removeEventListener('resize', update);
      viewport.removeEventListener('scroll', update);
      style.removeProperty('--dialog-viewport-height');
      style.removeProperty('--dialog-viewport-top');
    };
  }, []);
}

'use client';

import type { ComponentProps } from 'react';
import { useSidebar } from '@/components/ui/sidebar';

/** Selecting a page or workspace should also reveal it on a small screen. */
export function SidebarNavigationButton({
  onClick,
  ...props
}: ComponentProps<'button'>) {
  const { setOpenMobile } = useSidebar();
  return (
    <button
      {...props}
      onClick={(event) => {
        onClick?.(event);
        if (!event.defaultPrevented) setOpenMobile(false);
      }}
    />
  );
}

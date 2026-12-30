'use client';
import type { LucideIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';

export type EntryAction = {
  label: string;
  icon: LucideIcon;
  run: () => void;
  destructive?: boolean;
  repeat?: boolean;
};

export function EntryActions({
  actions,
  disabled = false,
}: {
  actions: EntryAction[];
  disabled?: boolean;
}) {
  return (
    <div className="row-actions">
      {actions.map(({ label, icon: Icon, run, repeat }) => (
        <Button
          key={label}
          data-repeat={repeat || undefined}
          variant="ghost"
          size="icon"
          aria-label={label}
          title={label}
          disabled={disabled}
          onClick={run}
        >
          <Icon size={16} />
        </Button>
      ))}
    </div>
  );
}

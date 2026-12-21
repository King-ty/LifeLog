'use client';
import type { ReactNode } from 'react';
import { Clock3 } from 'lucide-react';

export function EmptyState({
  title,
  text,
  action,
}: {
  title: string;
  text: string;
  action?: ReactNode;
}) {
  return (
    <div className="empty-state">
      <Clock3 size={31} />
      <strong>{title}</strong>
      <p>{text}</p>
      {action}
    </div>
  );
}

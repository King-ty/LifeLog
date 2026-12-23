'use client';
import {
  CalendarDays,
  ChartNoAxesCombined,
  Clock3,
  LayoutGrid,
  NotebookPen,
  Square,
} from 'lucide-react';
import { useI18n } from '@/components/i18n-provider';
import { LiveDuration } from '@/components/live-duration';
import type { Entry } from '@/lib/core';
import type { ReactNode } from 'react';

export function mobileSection(page: string) {
  if (['calendar', 'tasks', 'projects', 'habits'].includes(page)) return 'plan';
  if (['analytics', 'review', 'day-review'].includes(page)) return 'analytics';
  if (['settings', 'categories', 'conflicts', 'more'].includes(page))
    return 'more';
  return page === 'notes' ? 'notes' : 'today';
}

export function MobileNavigation({
  page,
  planPage,
  navigate,
  active,
  displayStart,
  clockFrozenAt,
  count,
  description,
  busy,
  stop,
  homeActions,
}: {
  page: string;
  planPage: string;
  navigate: (page: string) => void;
  active?: Entry;
  displayStart?: string;
  clockFrozenAt?: number | null;
  count: number;
  description: string;
  busy: boolean;
  stop: () => void;
  homeActions: ReactNode;
}) {
  const { tr } = useI18n();
  const items = [
    { id: 'today', label: tr('记录'), icon: Clock3, page: 'today' },
    { id: 'plan', label: tr('计划导航'), icon: CalendarDays, page: planPage },
    { id: 'notes', label: tr('随记'), icon: NotebookPen, page: 'notes' },
    {
      id: 'analytics',
      label: tr('统计'),
      icon: ChartNoAxesCombined,
      page: 'analytics',
    },
    { id: 'more', label: tr('更多'), icon: LayoutGrid, page: 'more' },
  ];
  return (
    <div className="mobile-dock">
      {page === 'today' && homeActions}
      {active && page !== 'today' && (
        <section className="mobile-running" aria-label={tr('本机进行中的计时')}>
          <button
            className="mobile-running-summary"
            aria-label={description || tr('本机进行中的计时')}
            onClick={() => navigate('today')}
          >
            <span className="running-dot" />
            <span>
              <strong>{description || tr('待补充内容')}</strong>
              <span className="mobile-running-time">
                <LiveDuration
                  starts={[displayStart || active.startedAt]}
                  frozenAt={clockFrozenAt}
                />
                {count > 1 && (
                  <small>
                    {tr('另有 {{count}} 段计时', { count: count - 1 })}
                  </small>
                )}
              </span>
            </span>
          </button>
          <button
            className="mobile-running-stop"
            disabled={busy}
            onClick={stop}
            aria-label={tr('结束当前计时')}
          >
            <Square size={15} fill="currentColor" />
            {tr('结束')}
          </button>
        </section>
      )}
      <nav className="mobile-nav" aria-label={tr('主导航')}>
        {items.map((item) => (
          <button
            key={item.id}
            className={mobileSection(page) === item.id ? 'active' : ''}
            aria-current={mobileSection(page) === item.id ? 'page' : undefined}
            onClick={() => navigate(item.page)}
          >
            <item.icon size={21} />
            <span>{item.label}</span>
          </button>
        ))}
      </nav>
    </div>
  );
}

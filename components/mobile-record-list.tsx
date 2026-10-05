'use client';
import { useMemo, type ReactNode } from 'react';
import { Clock3, Ellipsis } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { EntryAction } from '@/components/entry-actions';
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
} from '@/components/ui/dropdown-menu';
import { useI18n } from '@/components/i18n-provider';
import { CategoryIcon } from '@/components/timeflow-controls';
import { dateKey, timeLabel, type Entry, type Workspace } from '@/lib/core';

export function MobileRecordList({
  entries,
  workspace,
  zone,
  now,
  bounds,
  selection,
  busy,
  toggle,
  open,
  actions,
  links,
  category,
  tag,
}: {
  entries: Entry[];
  workspace: Workspace;
  zone: string;
  now: number;
  bounds?: { start: number; end: number } | null;
  selection: string[] | null;
  busy: boolean;
  toggle: (id: string, checked: boolean) => void;
  open: (entry: Entry) => void;
  actions: (entry: Entry) => EntryAction[];
  links: (entry: Entry) => ReactNode;
  category: (id: string) => void;
  tag: (id: string) => void;
}) {
  const { tr, duration, dateTime, categoryPath } = useI18n();
  const groups = useMemo(() => {
    const days = new Map<string, Entry[]>();
    for (const entry of entries) {
      const day = dateKey(entry.startedAt, zone);
      const group = days.get(day) || [];
      group.push(entry);
      days.set(day, group);
    }
    return Array.from(days);
  }, [entries, zone]);
  return (
    <div className="mobile-record-list">
      {groups.map(([day, rows]) => (
        <section className="record-day" key={day} aria-label={day}>
          <h3>
            <time dateTime={day}>
              {dateTime(day + 'T12:00:00Z', 'UTC', {
                year: 'numeric',
                month: 'short',
                day: 'numeric',
                weekday: 'short',
              })}
            </time>
          </h3>
          {rows.map((entry) => {
            const itemCategory = workspace.categories.find(
              (item) => item.id === entry.categoryId,
            );
            const start = Date.parse(entry.startedAt),
              end = entry.endedAt ? Date.parse(entry.endedAt) : now;
            const ms = bounds
              ? Math.max(
                  0,
                  Math.min(bounds.end, end) - Math.max(bounds.start, start),
                )
              : end - start;
            const nextDay =
              entry.endedAt && dateKey(entry.endedAt, zone) !== day;
            return (
              <article className="record-card" key={entry.id}>
                <div className="record-card-top">
                  {selection && (
                    <label className="record-card-selection">
                      <input
                        type="checkbox"
                        aria-label={tr('选择记录 {{text}}', {
                          text:
                            entry.description ||
                            timeLabel(entry.startedAt, zone),
                        })}
                        disabled={
                          !entry.endedAt ||
                          (!selection.includes(entry.id) &&
                            selection.length >= 100)
                        }
                        checked={selection.includes(entry.id)}
                        onChange={(e) => toggle(entry.id, e.target.checked)}
                      />
                    </label>
                  )}
                  <span className="record-card-period">
                    <Clock3 size={14} />
                    <time dateTime={entry.startedAt}>
                      {timeLabel(entry.startedAt, zone)}
                    </time>
                    <span>—</span>
                    {entry.endedAt ? (
                      <time dateTime={entry.endedAt}>
                        {nextDay ? dateKey(entry.endedAt, zone) + ' ' : ''}
                        {timeLabel(entry.endedAt, zone)}
                      </time>
                    ) : (
                      <span className="record-card-running">
                        {tr('进行中')}
                      </span>
                    )}
                  </span>
                  <DropdownMenu>
                    <DropdownMenuTrigger
                      render={<Button variant="ghost" size="icon" />}
                      disabled={busy}
                      aria-label={tr('记录操作')}
                    >
                      <Ellipsis size={20} />
                    </DropdownMenuTrigger>
                    <DropdownMenuContent
                      align="end"
                      className="entry-action-menu"
                    >
                      {actions(entry).map(
                        ({ label, icon: Icon, run, destructive }) => (
                          <DropdownMenuItem
                            key={label}
                            onClick={run}
                            variant={destructive ? 'destructive' : 'default'}
                          >
                            <Icon size={17} />
                            {label}
                          </DropdownMenuItem>
                        ),
                      )}
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
                <button
                  className="record-card-main"
                  disabled={!!entry.deletedAt}
                  onClick={() => open(entry)}
                  aria-label={tr('编辑记录: {{text}}', {
                    text: entry.description || tr('待补充内容'),
                  })}
                >
                  <span className={entry.description ? '' : 'incomplete'}>
                    {entry.description || tr('待补充内容')}
                  </span>
                </button>
                <div className="record-card-details">
                  <button
                    className="category-badge"
                    onClick={() => category(entry.categoryId || 'none')}
                    style={{
                      color: itemCategory?.color,
                      background: (itemCategory?.color || '#9aa4b7') + '12',
                    }}
                  >
                    <CategoryIcon category={itemCategory} size={14} />
                    {categoryPath(workspace, entry.categoryId)}
                  </button>
                  <span className="record-card-duration">
                    {bounds && <small>{tr('范围内时长')}</small>}
                    {duration(ms)}
                  </span>
                </div>
                <div className="entry-meta">
                  {links(entry)}
                  {entry.tagIds.map((id) => (
                    <button
                      className="tag-chip"
                      key={id}
                      onClick={() => tag(id)}
                    >
                      #
                      {workspace.tags.find((item) => item.id === id)?.name ||
                        tr('未命名')}
                    </button>
                  ))}
                </div>
              </article>
            );
          })}
        </section>
      ))}
    </div>
  );
}

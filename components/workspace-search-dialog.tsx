'use client';
import { useDeferredValue, useMemo, useRef, useState, useEffect } from 'react';
import {
  CalendarDays,
  CircleCheck,
  Clock3,
  NotebookPen,
  Search,
} from 'lucide-react';
import { useI18n } from '@/components/i18n-provider';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  progressiveIndex,
  type SearchDocument,
  searchSnippet,
  searchWorkspace,
  type SearchKind,
  type SearchResult,
} from '@/lib/workspace-search';
import { getPlatform } from '@/lib/platform';
import { PendingMonths } from '@/components/download-notice';
import type { LocalState } from '@/lib/browser-store';

export function WorkspaceSearchDialog({
  state,
  download,
  zone,
  now,
  open,
  setOpen,
  onSelect,
}: {
  state: LocalState;
  download?: LocalState['historyProgress'];
  zone: string;
  now: number;
  open: boolean;
  setOpen: (value: boolean) => void;
  onSelect: (result: SearchResult) => void;
}) {
  const { tr, locale } = useI18n();
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState<SearchKind | ''>('');
  const [includeDeleted, setIncludeDeleted] = useState(false);
  const [limit, setLimit] = useState(50);
  const input = useRef<HTMLInputElement>(null);
  const deferredQuery = useDeferredValue(query);
  const [cache] = useState(() => new Map<string, SearchDocument>());
  const [retry, setRetry] = useState(0);
  const searchTime = Math.floor(now / 60000) * 60000;
  const enabled = open && !!query.trim();
  const [indexed, setIndexed] = useState<{
    state: LocalState;
    at: number;
    index: SearchDocument[];
    complete: boolean;
    incomplete?: boolean;
  }>();
  const ready = indexed?.state === state && indexed.at === searchTime;
  const finished = !!(ready && indexed?.complete);
  useEffect(() => {
    if (!enabled || finished) return;
    const controller = new AbortController();
    const { signal } = controller;
    const run = async () => {
      const store = getPlatform().workspace;
      const history = state.workspace.entryWindow
        ? store.history?.(state, signal)
        : undefined;
      let latest: SearchDocument[] = [];
      try {
        for await (const page of progressiveIndex(
          state.workspace,
          state.conflicts,
          searchTime,
          { cache, signal, history },
        )) {
          if (signal.aborted) return;
          latest = page.index;
          setIndexed({ state, at: searchTime, ...page });
        }
      } catch {
        if (!signal.aborted)
          setIndexed({
            state,
            at: searchTime,
            index: latest,
            complete: false,
            incomplete: true,
          });
      }
    };
    void run();
    return () => controller.abort();
  }, [enabled, finished, state, searchTime, cache, retry]);
  const failed = ready && !!indexed?.incomplete;
  const partial = !!state.historyRemaining;
  const searching =
    enabled && (query !== deferredQuery || (!finished && !failed));
  const results = useMemo(
    () =>
      searchWorkspace(
        ready && enabled && query === deferredQuery ? indexed.index : [],
        deferredQuery,
        {
          kind: kind || undefined,
          includeDeleted,
          limit,
        },
      ),
    [
      indexed,
      query,
      enabled,
      ready,
      deferredQuery,
      kind,
      includeDeleted,
      limit,
    ],
  );
  const kinds = [
    { id: 'entry' as const, label: tr('时间记录'), icon: Clock3 },
    { id: 'task' as const, label: tr('待办任务'), icon: CircleCheck },
    { id: 'plan' as const, label: tr('日程'), icon: CalendarDays },
    { id: 'habit' as const, label: tr('习惯'), icon: CircleCheck },
    { id: 'project' as const, label: tr('长期任务'), icon: CircleCheck },
    { id: 'note' as const, label: tr('每日随手记'), icon: NotebookPen },
  ];
  const dateLabel = (date: string) =>
    !date
      ? ''
      : date.length === 10
        ? date
        : new Intl.DateTimeFormat(locale, {
            timeZone: zone,
            month: 'short',
            day: 'numeric',
            year: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
            hourCycle: 'h23',
          }).format(new Date(date));
  return (
    <>
      <DialogContent
        className="editor-dialog workspace-search"
        closeLabel={tr('关闭')}
        initialFocus={input}
      >
        <DialogTitle>{tr('全局搜索')}</DialogTitle>
        <DialogDescription>
          {tr('查找记录、待办、日程、习惯和随手记，点击结果打开。')}
        </DialogDescription>
        {partial && download?.oldest && (
          <p className="microcopy">
            <PendingMonths progress={download} />
          </p>
        )}
        <div className="workspace-search-input">
          <Search size={18} />
          <Input
            ref={input}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setLimit(50);
            }}
            aria-label={tr('搜索整个工作区')}
            placeholder={tr('输入关键词、分类或标签…')}
            type="search"
          />
        </div>
        <div className="workspace-search-filters">
          <select
            aria-label={tr('搜索类型')}
            value={kind}
            onChange={(event) => {
              setKind(event.target.value as SearchKind | '');
              setLimit(50);
            }}
          >
            <option value="">{tr('所有类型')}</option>
            {kinds.map((item) => (
              <option key={item.id} value={item.id}>
                {item.label}
              </option>
            ))}
          </select>
          <label>
            <input
              type="checkbox"
              checked={includeDeleted}
              onChange={(event) => {
                setIncludeDeleted(event.target.checked);
                setLimit(50);
              }}
            />
            {tr('包含回收站')}
          </label>
        </div>
        <output className="muted" aria-live="polite">
          {!query.trim()
            ? tr('多个关键词用空格分隔，搜索只在本机进行。')
            : searching
              ? tr('正在搜索…')
              : failed
                ? tr('历史记录读取中断，当前只显示部分结果。')
                : partial
                  ? tr('还有 {{count}} 条历史数据待同步，仅显示本机结果。', {
                      count: download
                        ? download.total - download.downloaded
                        : state.historyRemaining!,
                    })
                  : tr('找到 {{count}} 项结果', { count: results.total })}
          {enabled && failed && (
            <Button
              variant="link"
              onClick={() => {
                cache.clear();
                setIndexed(undefined);
                setRetry((v) => v + 1);
              }}
            >
              {tr('重新搜索')}
            </Button>
          )}
        </output>
        <div
          className="workspace-search-results"
          aria-label={tr('搜索结果')}
          aria-busy={searching}
        >
          {results.items.map((result) => {
            const type = kinds.find((item) => item.id === result.kind)!;
            return (
              <button
                className="workspace-search-result"
                key={result.kind + ':' + result.id}
                onClick={() => {
                  setOpen(false);
                  onSelect(result);
                }}
              >
                <type.icon size={19} className="workspace-search-icon" />
                <span className="workspace-search-copy">
                  <strong>
                    {searchSnippet(
                      result.title || tr('未填写说明'),
                      deferredQuery,
                      100,
                    )}
                  </strong>
                  {result.text && (
                    <span className="workspace-search-snippet">
                      {searchSnippet(result.text, deferredQuery)}
                    </span>
                  )}
                  <span className="workspace-search-meta">
                    {type.label}
                    {result.recurring
                      ? ' · ' +
                        (result.kind === 'plan'
                          ? result.id === result.targetId
                            ? tr('单次实例')
                            : tr('重复规则')
                          : tr('重复'))
                      : ''}
                    {result.date ? ' · ' + dateLabel(result.date) : ''}
                    {result.category ? ' · ' + result.category : ''}
                    {result.tags.length ? ' · #' + result.tags.join(' #') : ''}
                  </span>
                  {(result.deleted || result.conflict || !result.targetId) && (
                    <span className="workspace-search-flags">
                      {[
                        result.deleted ? tr('回收站') : '',
                        result.conflict ? tr('存在同步冲突') : '',
                        !result.targetId ? tr('暂无可定位的重复实例') : '',
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </span>
                  )}
                </span>
              </button>
            );
          })}
          {query.trim() &&
            query === deferredQuery &&
            finished &&
            !partial &&
            !results.total && (
              <p className="workspace-search-empty">
                {tr('没有匹配结果，试试减少关键词或包含回收站。')}
              </p>
            )}
          {results.total > results.items.length && (
            <Button variant="outline" onClick={() => setLimit(limit + 50)}>
              {tr('查看更多，剩余 {{count}} 条', {
                count: results.total - results.items.length,
              })}
            </Button>
          )}
        </div>
      </DialogContent>
    </>
  );
}

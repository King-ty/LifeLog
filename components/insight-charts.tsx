'use client';
import { useApplicationQuery } from '@/hooks/use-application-query';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Download, X } from 'lucide-react';
import { useI18n } from '@/components/i18n-provider';
import { Button } from '@/components/ui/button';
import { CategoryRanking } from '@/components/category-ranking';
import {
  LayoutButton,
  ModuleBlock,
  useModuleLayout,
} from '@/components/module-layout';
import type { TimeBasis } from '@/lib/time-coverage';
import { TimeDistribution } from '@/components/time-distribution';
import {
  AdvancedRangeChart,
  AnnualInsights,
} from '@/components/advanced-insights';
import {
  categoryBreakdown,
  categoryIncludes,
  rangeBounds,
  loadReport,
  type Entry,
  type Workspace,
} from '@/lib/core';
import {
  changeInTime,
  comparisonRows,
  previousPeriod,
  type ComparisonMode,
  type InsightReport,
} from '@/lib/insights';

import type { LocalState } from '@/lib/local-state';
export function InsightCharts({
  source,
  workspace,
  view,
  basis,
  setBasis,
  setView,
  current,
  period,
  now,
  category,
  tag,
  excludedIds,
  openEntry,
  openDay,
  exportFile,
}: {
  source: LocalState | null;
  workspace: Workspace;
  view: string;
  basis: TimeBasis;
  setBasis: (basis: TimeBasis) => void;
  setView: (view: string) => void;
  current: InsightReport;
  period: string;
  now: number;
  category: string;
  tag: string;
  excludedIds: string[];
  openEntry: (entry: Entry) => void;
  openDay: (date: string) => void;
  exportFile: (name: string, contents: string) => void;
}) {
  const { tr, duration, axisDuration, number, dateTime, message } = useI18n();
  const [mode, setMode] = useState<ComparisonMode>('aligned');
  const [offset, setOffset] = useState(Math.max(0, current.daily.length - 7));
  const [selection, setSelection] = useState<{
    side: 'current' | 'previous';
    categoryId?: string;
    date?: string;
  } | null>(null);
  const [limit, setLimit] = useState(30);
  const detailPanel = useRef<HTMLElement>(null);
  useEffect(() => {
    if (selection) detailPanel.current?.scrollIntoView({ block: 'nearest' });
  }, [selection]);
  const key = JSON.stringify([
    workspace.manifest.workspaceId,
    current.from,
    current.to,
    current.timeZone,
    category,
    tag,
    mode,
  ]);
  const [previousKey, setPreviousKey] = useState(key);
  if (previousKey !== key) {
    setPreviousKey(key);
    setOffset(Math.max(0, current.daily.length - 7));
    setSelection(null);
    setLimit(30);
  }
  const readComparison = useMemo(
    () => async () => {
      if (view !== 'comparison')
        return { range: null, previous: null, error: '' };
      try {
        const range = previousPeriod(
          period,
          current.from,
          current.to,
          current.timeZone,
          now,
          mode,
        );
        const previous = await loadReport(
          workspace,
          range.from,
          range.to,
          current.timeZone,
          {
            categoryId: category === 'all' ? undefined : category,
            tagId: tag === 'all' ? undefined : tag,
            excludedIds,
            endAt: range.endAt,
          },
        );
        return { range, previous, error: '' };
      } catch (error) {
        return { range: null, previous: null, error: message(error) };
      }
    },
    [
      workspace,
      current.from,
      current.to,
      current.timeZone,
      period,
      now,
      mode,
      category,
      tag,
      excludedIds,
      message,
      view,
    ],
  );
  const response = useApplicationQuery(
    view === 'comparison' ? readComparison : null,
  );
  const comparison = response?.value ?? {
    range: null,
    previous: null,
    error: response?.error ? message(response.error) : '',
  };
  const groups = useMemo(
    () =>
      categoryBreakdown(current).sort(
        (a, b) => b.totalMs - a.totalMs || a.id.localeCompare(b.id),
      ),
    [current],
  );
  const rows = useMemo(
    () =>
      comparison.previous ? comparisonRows(current, comparison.previous) : [],
    [current, comparison.previous],
  );
  const shownDays = current.daily.slice(offset, offset + 7);
  const maximum = Math.max(1, ...current.daily.map((d) => d.totalMs));
  const choose = (
    side: 'current' | 'previous',
    categoryId?: string,
    date?: string,
  ) => {
    setSelection({ side, categoryId, date });
    setLimit(30);
  };
  const detail = useMemo(() => {
    if (!selection) return null;
    const r = selection.side === 'previous' ? comparison.previous : current;
    if (!r) return null;
    const bounds = selection.date
      ? rangeBounds(selection.date, selection.date, r.timeZone)
      : { start: r.startAt, end: r.endAt };
    const start = Math.max(bounds.start, r.startAt),
      end = Math.min(bounds.end, r.endAt);
    const entries = r.entries
      .filter(
        (e) =>
          (!selection.categoryId ||
            categoryIncludes(workspace, selection.categoryId, e.categoryId)) &&
          Date.parse(e.startedAt) < end &&
          Date.parse(e.endedAt!) > start,
      )
      .map((e) => ({
        entry: e,
        start: Math.max(start, Date.parse(e.startedAt)),
        end: Math.min(end, Date.parse(e.endedAt!)),
      }))
      .sort(
        (a, b) => a.start - b.start || a.entry.id.localeCompare(b.entry.id),
      );
    return {
      entries,
      totalMs: entries.reduce((sum, e) => sum + e.end - e.start, 0),
    };
  }, [selection, current, comparison.previous, workspace]);
  const label = (id: string, name: string) =>
    id === 'none' ? tr('未分类') : name;
  const delta = (a: number, b: number) => {
    const d = changeInTime(a, b);
    return d.state === 'new'
      ? tr('新增投入')
      : d.state === 'empty'
        ? tr('无记录')
        : `${d.deltaMs > 0 ? '+' : d.deltaMs < 0 ? '−' : ''}${duration(Math.abs(d.deltaMs))} · ${d.percent! > 0 ? '+' : ''}${number(d.percent!, { maximumFractionDigits: 1 })}%`;
  };
  const stamp = (at: number) =>
    dateTime(at, current.timeZone, {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  const trend = (
    <>
      <div className="panel-title insight-heading">
        <div>
          <h2>{tr('分类堆叠')}</h2>
          <p className="microcopy">{tr('点色块查看记录，点日期回顾当天。')}</p>
        </div>
        <span className="muted">{tr('累计投入')}</span>
      </div>
      <fieldset className="insight-stack-chart" aria-label={tr('每日分类投入')}>
        {shownDays.map((d) => (
          <div className="insight-day" key={d.date}>
            <span className="insight-day-total">{axisDuration(d.totalMs)}</span>
            <div className="insight-stack-track">
              <div
                className="insight-stack-bar"
                style={{ height: `${(d.totalMs / maximum) * 100}%` }}
              >
                {groups
                  .filter((c) => d.categoryTotals[c.id] > 0)
                  .map((c) => (
                    <button
                      key={c.id}
                      style={{
                        height: `${(d.categoryTotals[c.id] / d.totalMs) * 100}%`,
                        background: c.color,
                      }}
                      title={`${d.date} · ${label(c.id, c.name)} · ${duration(d.categoryTotals[c.id])}`}
                      aria-label={tr(
                        '{{date}}，{{category}}，{{duration}}，查看记录',
                        {
                          date: d.date,
                          category: label(c.id, c.name),
                          duration: duration(d.categoryTotals[c.id]),
                        },
                      )}
                      onClick={() => choose('current', c.id, d.date)}
                    />
                  ))}
              </div>
            </div>
            <button
              className="insight-day-link"
              onClick={() => openDay(d.date)}
              aria-label={tr('回顾 {{date}}', { date: d.date })}
            >
              {d.date.slice(5).replace('-', '/')}
            </button>
          </div>
        ))}
      </fieldset>
      <div className="insight-page-control">
        <Button
          variant="ghost"
          size="icon"
          disabled={!offset}
          aria-label={tr('前七天')}
          onClick={() => setOffset(Math.max(0, offset - 7))}
        >
          <ChevronLeft size={18} />
        </Button>
        <span>
          {shownDays[0]?.date} — {shownDays.at(-1)?.date}
        </span>
        <Button
          variant="ghost"
          size="icon"
          disabled={offset + 7 >= current.daily.length}
          aria-label={tr('后七天')}
          onClick={() => setOffset(offset + 7)}
        >
          <ChevronRight size={18} />
        </Button>
      </div>
      <div className="insight-legend">
        {groups.map((c) => (
          <button key={c.id} onClick={() => choose('current', c.id)}>
            <i style={{ background: c.color }} />
            <span>{label(c.id, c.name)}</span>
            <strong>{duration(c.totalMs)}</strong>
          </button>
        ))}
      </div>
      {!current.totalMs && (
        <p className="muted">{tr('当前范围内没有可统计的记录')}</p>
      )}
    </>
  );
  const ranking = (
    <CategoryRanking
      report={current}
      basis={basis}
      setBasis={setBasis}
      onSelect={(id) => choose('current', id)}
      onAll={() => choose('current')}
    />
  );
  const layout = useModuleLayout('analytics', [
    { id: 'trend', title: tr('每日投入趋势'), content: trend },
    { id: 'ranking', title: tr('分类时长排行'), content: ranking },
  ]);
  return (
    <section className="panel insight-panel">
      <fieldset className="insight-tabs" aria-label={tr('统计图表')}>
        {(
          [
            ['overview', tr('综合概览')],
            ['stack', tr('每日投入')],
            ['distribution', tr('分类分布')],
            ['comparison', tr('周期对比')],
            ['clock', tr('时钟图')],
            ['line', tr('折线图')],
            ['map', tr('时间分布图')],
            ['year', tr('年度回顾')],
          ] as const
        ).map(([id, title]) => (
          <button
            key={id}
            aria-pressed={view === id}
            onClick={() => {
              setView(id);
              setSelection(null);
            }}
          >
            {title}
          </button>
        ))}
      </fieldset>
      {['clock', 'line', 'map'].includes(view) && (
        <AdvancedRangeChart
          key={key + view}
          view={view}
          current={current}
          openEntry={openEntry}
          openDay={openDay}
        />
      )}
      {view === 'year' && (
        <AnnualInsights
          source={source}
          workspace={workspace}
          now={now}
          zone={current.timeZone}
          category={category}
          tag={tag}
          excludedIds={excludedIds}
          openDay={openDay}
          exportFile={exportFile}
        />
      )}
      {view === 'distribution' && (
        <div className="insight-distribution">
          <TimeDistribution
            report={current}
            onSelect={(id) => choose('current', id)}
            onAll={() => choose('current')}
          />
        </div>
      )}
      {view === 'overview' && (
        <div className="insight-overview">
          <div className="overview-controls">
            <LayoutButton label={tr('调整统计布局')} model={layout} />
          </div>
          {!layout.visible.length && (
            <p className="muted">{tr('所有模块已隐藏，可随时调整布局。')}</p>
          )}
          {layout.visible.map((item) => (
            <ModuleBlock key={item.id} model={layout} item={item} />
          ))}
        </div>
      )}
      {view === 'stack' && trend}
      {view === 'comparison' && (
        <>
          <div className="panel-title insight-heading">
            <h2>{tr('周期对比')}</h2>
            <Button
              variant="outline"
              onClick={() =>
                exportFile(
                  'lifelog-comparison.json',
                  JSON.stringify(
                    {
                      format: 'lifelog-analysis',
                      definitionVersion: 1,
                      generatedAt: new Date().toISOString(),
                      timeZone: current.timeZone,
                      filters: { category, tag },
                      mode,
                      current: { ...current, entries: undefined },
                      previous: comparison.previous
                        ? { ...comparison.previous, entries: undefined }
                        : null,
                      adjustment: comparison.range,
                      categories: rows,
                    },
                    null,
                    2,
                  ),
                )
              }
              disabled={!comparison.previous}
            >
              <Download size={15} />
              {tr('导出对比')}
            </Button>
          </div>
          <fieldset className="insight-mode" aria-label={tr('对比方式')}>
            <button
              aria-pressed={mode === 'aligned'}
              onClick={() => setMode('aligned')}
            >
              {tr('相同进度')}
            </button>
            <button
              aria-pressed={mode === 'full'}
              onClick={() => setMode('full')}
            >
              {tr('完整前期')}
            </button>
          </fieldset>
          {comparison.error && <p role="alert">{comparison.error}</p>}
          {comparison.previous && (
            <>
              <div className="comparison-totals">
                {(
                  [
                    ['current', tr('本期'), current],
                    ['previous', tr('前期'), comparison.previous],
                  ] as const
                ).map(([id, title, r]) => (
                  <button key={id} onClick={() => choose(id)}>
                    <span>{title}</span>
                    <strong>{duration(r.totalMs)}</strong>
                    <small>
                      {stamp(r.startAt)} → {stamp(r.endAt)}
                    </small>
                    <small>
                      {tr('排除冲突 {{conflicts}} 条，进行中 {{running}} 条', {
                        conflicts: r.excludedCount,
                        running: r.runningCount,
                      })}
                    </small>
                  </button>
                ))}
              </div>
              <p className="comparison-change">
                {delta(current.totalMs, comparison.previous.totalMs)}
              </p>
              <p className="microcopy">
                {tr(
                  '比较的是已记录投入；未记录不代表没有发生。本期最多计算到当前时刻。',
                )}
              </p>
              {comparison.range?.shorter && (
                <p className="microcopy">
                  {tr('前期较短：对应日期不存在，截止到前期末。')}
                </p>
              )}
              {comparison.range?.clockAdjusted && (
                <p className="microcopy">
                  {tr('前期截止时间遇到夏令时跳跃，已移至下一个有效时刻。')}
                </p>
              )}
              <p className="microcopy">
                {tr(
                  mode === 'aligned'
                    ? '按本地日历位置对齐，夏令时可能使两期小时数不同；重复小时取第一次。'
                    : '完整前期保留全部记录，本期尚未结束时，两期长度可能不同。',
                )}
              </p>
              <div className="comparison-list">
                {rows.map((row) => (
                  <div className="comparison-row" key={row.id}>
                    <strong>
                      <i style={{ background: row.color }} />
                      {label(row.id, row.name)}
                    </strong>
                    <div>
                      <button
                        aria-label={tr('本期 {{category}}，查看记录', {
                          category: label(row.id, row.name),
                        })}
                        onClick={() => choose('current', row.id)}
                      >
                        {tr('本期')} {duration(row.currentMs)}
                      </button>
                      <button
                        aria-label={tr('前期 {{category}}，查看记录', {
                          category: label(row.id, row.name),
                        })}
                        onClick={() => choose('previous', row.id)}
                      >
                        {tr('前期')} {duration(row.previousMs)}
                      </button>
                    </div>
                    <span>{delta(row.currentMs, row.previousMs)}</span>
                  </div>
                ))}
              </div>
              {!rows.length && (
                <p className="muted">{tr('两期均没有可统计的记录。')}</p>
              )}
            </>
          )}
        </>
      )}
      {detail && (
        <section
          ref={detailPanel}
          className="insight-detail"
          aria-label={tr('图表记录明细')}
        >
          <div className="panel-title">
            <h3>
              {tr('对应记录')} · {duration(detail.totalMs)}
            </h3>
            <Button
              size="icon"
              variant="ghost"
              aria-label={tr('关闭明细')}
              onClick={() => setSelection(null)}
            >
              <X size={17} />
            </Button>
          </div>
          <p className="microcopy">
            {tr('这里的时长仅计算图表选中范围内的部分；点击可编辑原记录。')}
          </p>
          {detail.entries.slice(0, limit).map((row) => (
            <button
              className="insight-entry"
              key={row.entry.id}
              onClick={() => openEntry(row.entry)}
            >
              <span>
                {row.entry.description || tr('待补充内容')}
                <small>
                  {stamp(row.start)} — {stamp(row.end)}
                </small>
              </span>
              <strong>{duration(row.end - row.start)}</strong>
            </button>
          ))}
          {!detail.entries.length && <p>{tr('无记录')}</p>}
          {detail.entries.length > limit && (
            <Button variant="outline" onClick={() => setLimit(limit + 30)}>
              {tr('查看更多')}
            </Button>
          )}
        </section>
      )}
      <p className="microcopy">
        {tr(
          '只统计已结束、未删除且无冲突的记录。分类颜色在图表与图例中保持一致。',
        )}
      </p>
    </section>
  );
}

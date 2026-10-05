'use client';
import { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Download } from 'lucide-react';
import { useI18n } from '@/components/i18n-provider';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Picker } from '@/components/timeflow-controls';
import {
  categoryBreakdown,
  dateKey,
  report,
  rangeBounds,
  shiftDate,
  timeLabel,
  type Entry,
  type Workspace,
} from '@/lib/core';
import {
  annualSummary,
  calendarMonth,
  daySegments,
  trendSeries,
} from '@/lib/insight-series';
import type { InsightReport } from '@/lib/insights';

const point = (fraction: number, radius: number) => ({
  x: 150 + Math.sin(fraction * Math.PI * 2) * radius,
  y: 150 - Math.cos(fraction * Math.PI * 2) * radius,
});
function arc(from: number, to: number, radius: number) {
  const a = point(from, radius),
    b = point(to, radius);
  if (to - from >= 0.999999) {
    const mid = point(from + 0.5, radius);
    return `M ${a.x} ${a.y} A ${radius} ${radius} 0 0 1 ${mid.x} ${mid.y} A ${radius} ${radius} 0 0 1 ${b.x} ${b.y}`;
  }
  return `M ${a.x} ${a.y} A ${radius} ${radius} 0 ${to - from > 0.5 ? 1 : 0} 1 ${b.x} ${b.y}`;
}

export function DayClock({
  current,
  date,
  openEntry,
}: {
  current: InsightReport;
  date: string;
  openEntry: (entry: Entry) => void;
}) {
  const { tr, duration, number, dateTime } = useI18n();
  const day = useMemo(() => daySegments(current, date), [current, date]);
  const [limit, setLimit] = useState(25);
  const stamp = (at: number) =>
    dateTime(at, current.timeZone, {
      hour: '2-digit',
      minute: '2-digit',
      timeZoneName: 'shortOffset',
    });
  return (
    <>
      <svg
        viewBox="0 0 300 300"
        className="insight-clock"
        aria-label={tr('一天的活动时钟')}
      >
        {Array.from(
          { length: Math.max(1, Math.min(day.laneCount, 6)) },
          (_, lane) => (
            <circle
              key={lane}
              cx="150"
              cy="150"
              r={110 - lane * 12}
              fill="none"
              stroke="var(--lifelog-track, #eeeef6)"
              strokeWidth="9"
            />
          ),
        )}
        {day.ticks.map((tick, i) => {
          const p = point(tick.fraction, 126),
            a = point(tick.fraction, 117),
            b = point(tick.fraction, 121);
          return (
            <g key={tick.at}>
              <path d={`M ${a.x} ${a.y} L ${b.x} ${b.y}`} stroke="#a0a5b8" />
              <title>{stamp(tick.at)}</title>
              {i % 3 === 0 && (
                <text
                  x={p.x}
                  y={p.y}
                  textAnchor="middle"
                  dominantBaseline="middle"
                  className="clock-label"
                >
                  {day.hours === 24 ? tick.label.slice(0, 2) : tick.label}
                </text>
              )}
            </g>
          );
        })}
        {day.segments
          .slice(0, 300)
          .filter((s) => s.lane < 6)
          .map((s) => (
            <path
              key={s.entry.id}
              d={arc(
                (s.start - day.start) / (day.end - day.start),
                (s.end - day.start) / (day.end - day.start),
                110 - s.lane * 12,
              )}
              fill="none"
              stroke={s.color}
              strokeWidth="9"
              strokeLinecap="butt"
              // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- SVG marks provide keyboard activation; an HTML button is invalid inside svg.
              role="button"
              tabIndex={0}
              aria-label={`${s.entry.description || tr('待补充内容')} · ${stamp(s.start)} — ${stamp(s.end)} · ${duration(s.end - s.start)}`}
              onClick={() => openEntry(s.entry)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  openEntry(s.entry);
                }
              }}
            >
              <title>
                {s.entry.description || tr('待补充内容')} · {stamp(s.start)} —{' '}
                {stamp(s.end)}
              </title>
            </path>
          ))}
        <text x="150" y="148" textAnchor="middle" className="clock-total">
          {number(day.totalMs / 3600000, { maximumFractionDigits: 1 })}h
        </text>
        <text x="150" y="168" textAnchor="middle" className="clock-label">
          {tr('累计投入')}
        </text>
      </svg>
      <p className="microcopy">
        {tr('从上方零点顺时针阅读；空白表示没有已结束记录，重叠活动分圈显示。')}
      </p>
      {day.hours !== 24 && (
        <p className="insight-callout">
          {tr(
            '这一天实际有 {{hours}} 小时，刻度按真实时间展开，保留跳过或重复的小时。',
            { hours: day.hours },
          )}
        </p>
      )}
      {day.segments.length > 300 && (
        <p className="microcopy">
          {tr('图形显示前 300 条，全部记录可在明细中查看。')}
        </p>
      )}
      {day.laneCount > 6 && (
        <p className="microcopy">
          {tr('图中最多显示六层重叠，全部记录保留在下方明细。')}
        </p>
      )}
      {!day.segments.length && (
        <p className="muted">{tr('当前范围内没有可统计的记录')}</p>
      )}
      <div className="clock-entries">
        {day.segments.slice(0, limit).map((s) => (
          <button
            className="insight-entry"
            key={s.entry.id}
            onClick={() => openEntry(s.entry)}
          >
            <i style={{ background: s.color }} />
            <span>
              {s.entry.description || tr('待补充内容')}
              <small>
                {stamp(s.start)} — {stamp(s.end)}
              </small>
            </span>
            <strong>{duration(s.end - s.start)}</strong>
          </button>
        ))}
      </div>
      {day.segments.length > limit && (
        <Button variant="ghost" onClick={() => setLimit(limit + 25)}>
          {tr('加载更多')}
        </Button>
      )}
    </>
  );
}

export function AdvancedRangeChart({
  view,
  current,
  openEntry,
  openDay,
}: {
  view: string;
  current: InsightReport;
  openEntry: (entry: Entry) => void;
  openDay: (date: string) => void;
}) {
  const { tr, duration, number } = useI18n();
  const [date, setDate] = useState(
    current.daily.filter((d) => d.totalMs > 0).at(-1)?.date || current.from,
  );
  const [unit, setUnit] = useState<'day' | 'week' | 'month'>('day');
  const [offset, setOffset] = useState(Math.max(0, current.daily.length - 7));
  const [selected, setSelected] = useState(0);
  const [detailLimit, setDetailLimit] = useState(0);
  const trend = useMemo(
    () => (view === 'line' ? trendSeries(current, unit) : []),
    [current, unit, view],
  );
  const maximum = Math.max(1, ...trend.map((d) => d.totalMs));
  const points = trend.map((d, i) => ({
    ...d,
    x: trend.length < 2 ? 300 : 30 + (i / (trend.length - 1)) * 540,
    y: 185 - (d.totalMs / maximum) * 155,
  }));
  const chosen = points[Math.min(selected, points.length - 1)];
  const bucket = trend[Math.min(selected, trend.length - 1)];
  const detailVisible = detailLimit > 0;
  const bucketEntries = useMemo(() => {
    if (view !== 'line' || !bucket || !detailVisible) return [];
    const bounds = rangeBounds(bucket.from, bucket.to, current.timeZone);
    const start = Math.max(bounds.start, current.startAt),
      end = Math.min(bounds.end, current.endAt);
    if (end <= start) return [];
    return current.entries
      .filter(
        (e) => Date.parse(e.startedAt) < end && Date.parse(e.endedAt!) > start,
      )
      .map((e) => ({
        entry: e,
        totalMs:
          Math.min(end, Date.parse(e.endedAt!)) -
          Math.max(start, Date.parse(e.startedAt)),
      }));
  }, [view, bucket, current, detailVisible]);
  const days = useMemo(
    () =>
      view === 'map'
        ? current.daily
            .slice(offset, offset + 7)
            .map((d) => ({ date: d.date, ...daySegments(current, d.date) }))
        : [],
    [current, offset, view],
  );
  if (view === 'clock')
    return (
      <>
        <div className="advanced-date">
          <Button
            size="icon"
            variant="ghost"
            aria-label={tr('前一天')}
            disabled={date <= current.from}
            onClick={() => setDate(shiftDate(date, -1))}
          >
            <ChevronLeft size={18} />
          </Button>
          <Input
            type="date"
            aria-label={tr('时钟日期')}
            min={current.from}
            max={current.to}
            value={date}
            onChange={(e) => {
              if (
                e.target.value >= current.from &&
                e.target.value <= current.to
              )
                setDate(e.target.value);
            }}
          />
          <Button
            size="icon"
            variant="ghost"
            aria-label={tr('后一天')}
            disabled={date >= current.to}
            onClick={() => setDate(shiftDate(date, 1))}
          >
            <ChevronRight size={18} />
          </Button>
        </div>
        <DayClock
          key={date}
          current={current}
          date={date}
          openEntry={openEntry}
        />
      </>
    );
  if (view === 'line')
    return (
      <>
        <div className="panel-title insight-heading">
          <h2>{tr('投入趋势')}</h2>
          <Picker
            label={tr('聚合粒度')}
            value={unit}
            onChange={(v) => {
              setUnit(v as typeof unit);
              setSelected(0);
              setDetailLimit(0);
            }}
            options={[
              { value: 'day', label: tr('按日') },
              { value: 'week', label: tr('按周') },
              { value: 'month', label: tr('按月') },
            ]}
          />
        </div>
        <svg
          viewBox="0 0 600 245"
          className="insight-line"
          aria-label={tr('投入折线图')}
        >
          {[0, 0.5, 1].map((f) => (
            <g key={f}>
              <line
                x1="30"
                x2="570"
                y1={185 - f * 155}
                y2={185 - f * 155}
                stroke="#e7e8f0"
              />
              <text x="30" y={177 - f * 155} className="clock-label">
                {number((maximum * f) / 3600000, { maximumFractionDigits: 1 })}h
              </text>
            </g>
          ))}
          <text x="30" y="227" className="clock-label">
            {current.from}
          </text>
          <text x="570" y="227" textAnchor="end" className="clock-label">
            {current.to}
          </text>
          <polyline
            points={points
              .filter((d) => !d.future)
              .map((d) => `${d.x},${d.y}`)
              .join(' ')}
            fill="none"
            stroke="#6465ed"
            strokeWidth="3"
            strokeLinejoin="round"
          />
          {points
            .filter((d) => !d.future)
            .map((d, i) => (
              <circle
                key={d.from}
                cx={d.x}
                cy={d.y}
                r={selected === i ? 6 : 3}
                fill="#6465ed"
                // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- SVG marks provide keyboard activation; an HTML button is invalid inside svg.
                role="button"
                tabIndex={0}
                aria-label={`${d.from} — ${d.to}: ${duration(d.totalMs)}`}
                onClick={() => {
                  setSelected(i);
                  setDetailLimit(0);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setSelected(i);
                    setDetailLimit(0);
                  }
                }}
              >
                <title>
                  {d.from} — {d.to}: {duration(d.totalMs)}
                </title>
              </circle>
            ))}
        </svg>
        <label className="trend-slider">
          {tr('选择一个时间段')}
          <input
            type="range"
            min="0"
            max={Math.max(0, points.length - 1)}
            value={Math.min(selected, points.length - 1)}
            onChange={(e) => {
              setSelected(Number(e.target.value));
              setDetailLimit(0);
            }}
          />
        </label>
        {chosen && (
          <div className="trend-detail">
            <strong>
              {chosen.from} {chosen.to !== chosen.from && `— ${chosen.to}`}
            </strong>
            <span>
              {chosen.future ? tr('尚未到来') : duration(chosen.totalMs)}
            </span>
            <Button
              variant="ghost"
              disabled={chosen.future}
              onClick={() => setDetailLimit(detailLimit ? 0 : 25)}
            >
              {tr('查看记录')}
            </Button>
          </div>
        )}
        {detailLimit > 0 && (
          <div className="clock-entries">
            {!bucketEntries.length && (
              <p className="muted">{tr('当前范围内没有可统计的记录')}</p>
            )}
            {bucketEntries.slice(0, detailLimit).map(({ entry, totalMs }) => (
              <button
                className="insight-entry"
                key={entry.id}
                onClick={() => openEntry(entry)}
              >
                <span>
                  {entry.description || tr('待补充内容')}
                  <small>
                    {dateKey(entry.startedAt, current.timeZone)} ·{' '}
                    {timeLabel(entry.startedAt, current.timeZone)}
                  </small>
                </span>
                <strong>{duration(totalMs)}</strong>
              </button>
            ))}
            {bucketEntries.length > detailLimit && (
              <Button
                variant="ghost"
                onClick={() => setDetailLimit(detailLimit + 25)}
              >
                {tr('加载更多')}
              </Button>
            )}
          </div>
        )}
        <p className="microcopy">
          {tr(
            '折线表示已记录的累计投入，按周从周一开始；零值不代表没有活动，未来不连线。',
          )}
        </p>
      </>
    );
  return (
    <>
      <div className="panel-title insight-heading">
        <h2>{tr('时间分布图')}</h2>
        <span className="muted">{current.timeZone}</span>
      </div>
      <p className="microcopy">
        {tr('每行一天，色块表示活动发生的位置；点击色块编辑，点击日期回顾。')}
      </p>
      <div className="time-map">
        {days.map((d) => (
          <div className="time-map-day" key={d.date}>
            <button
              className="insight-day-link"
              onClick={() => openDay(d.date)}
            >
              {d.date.slice(5)} <small>{duration(d.totalMs)}</small>
            </button>
            <div>
              <div className="time-map-scale">
                {[0, 0.25, 0.5, 0.75].map((f) => (
                  <span key={f}>
                    {timeLabel(
                      d.start + (d.end - d.start) * f,
                      current.timeZone,
                    ).slice(0, d.hours === 24 ? 2 : 5)}
                  </span>
                ))}
                <span>24</span>
              </div>
              <div
                className="time-map-track"
                style={{
                  height: `${Math.max(1, Math.min(6, d.laneCount)) * 17}px`,
                }}
              >
                {d.segments
                  .slice(0, 300)
                  .filter((s) => s.lane < 6)
                  .map((s) => (
                    <button
                      key={s.entry.id}
                      style={{
                        left: `${((s.start - d.start) / (d.end - d.start)) * 100}%`,
                        width: `${((s.end - s.start) / (d.end - d.start)) * 100}%`,
                        top: `${s.lane * 17 + 1}px`,
                        background: s.color,
                      }}
                      title={`${s.entry.description || tr('待补充内容')} · ${timeLabel(s.start, current.timeZone)} — ${timeLabel(s.end, current.timeZone)} · ${duration(s.end - s.start)}`}
                      aria-label={`${s.entry.description || tr('待补充内容')} · ${duration(s.end - s.start)}`}
                      onClick={() => openEntry(s.entry)}
                    />
                  ))}
              </div>
              {d.hours !== 24 && (
                <small className="microcopy">
                  {tr('实际 {{hours}} 小时，按全天比例展开', {
                    hours: d.hours,
                  })}
                </small>
              )}
              {d.laneCount > 6 && <small>{tr('更多重叠记录见当天回顾')}</small>}
              {d.segments.length > 300 && (
                <small>
                  {tr('图形显示前 300 条，全部记录可在明细中查看。')}
                </small>
              )}
            </div>
          </div>
        ))}
      </div>
      <div className="insight-page-control">
        <Button
          size="icon"
          variant="ghost"
          aria-label={tr('前七天')}
          disabled={!offset}
          onClick={() => setOffset(Math.max(0, offset - 7))}
        >
          <ChevronLeft size={18} />
        </Button>
        <span>
          {days[0]?.date} — {days.at(-1)?.date}
        </span>
        <Button
          size="icon"
          variant="ghost"
          aria-label={tr('后七天')}
          disabled={offset + 7 >= current.daily.length}
          onClick={() => setOffset(offset + 7)}
        >
          <ChevronRight size={18} />
        </Button>
      </div>
      <div className="insight-legend">
        {categoryBreakdown(current).map((c) => (
          <span key={c.id}>
            <i style={{ background: c.color }} />
            {c.id === 'none' ? tr('未分类') : c.name}
          </span>
        ))}
      </div>
    </>
  );
}

export function AnnualInsights({
  workspace,
  now,
  zone,
  category,
  tag,
  excludedIds,
  openDay,
  exportFile,
}: {
  workspace: Workspace;
  now: number;
  zone: string;
  category: string;
  tag: string;
  excludedIds: string[];
  openDay: (date: string) => void;
  exportFile: (name: string, contents: string) => void;
}) {
  const { tr, duration, number } = useI18n();
  const thisYear = Number(dateKey(now, zone).slice(0, 4));
  const [year, setYear] = useState(thisYear),
    [quarter, setQuarter] = useState(
      Math.floor((Number(dateKey(now, zone).slice(5, 7)) - 1) / 3),
    );
  const data = useMemo(() => {
    const from = `${year}-01-01`,
      to = `${year}-12-31`;
    const all = report(workspace, from, to, zone, { excludedIds, endAt: now });
    const selected =
      category === 'all' && tag === 'all'
        ? all
        : report(workspace, from, to, zone, {
            excludedIds,
            endAt: now,
            categoryId: category === 'all' ? undefined : category,
            tagId: tag === 'all' ? undefined : tag,
          });
    return {
      report: selected,
      summary: annualSummary(selected, all, workspace.notes),
    };
  }, [workspace, now, zone, category, tag, excludedIds, year]);
  const r = data.report,
    summary = data.summary;
  const max = Math.max(1, ...r.daily.map((d) => d.totalMs));
  const totals = new Map(r.daily.map((d) => [d.date, d.totalMs]));
  const today = dateKey(now, zone);
  return (
    <>
      <div className="panel-title annual-heading">
        <div className="advanced-date">
          <Button
            variant="ghost"
            size="icon"
            aria-label={tr('上一年')}
            disabled={year <= 1900}
            onClick={() => setYear(year - 1)}
          >
            <ChevronLeft size={18} />
          </Button>
          <strong>{year}</strong>
          <Button
            variant="ghost"
            size="icon"
            aria-label={tr('下一年')}
            disabled={year >= thisYear}
            onClick={() => setYear(year + 1)}
          >
            <ChevronRight size={18} />
          </Button>
        </div>
        <Button
          variant="outline"
          onClick={() =>
            exportFile(
              `lifelog-year-${year}.json`,
              JSON.stringify(
                {
                  format: 'lifelog-analysis',
                  definitionVersion: 1,
                  generatedAt: new Date().toISOString(),
                  timeZone: zone,
                  filters: { category, tag },
                  report: { ...r, entries: undefined },
                  summary: { ...summary, knownDays: [...summary.knownDays] },
                },
                null,
                2,
              ),
            )
          }
        >
          <Download size={15} />
          {tr('导出年度回顾')}
        </Button>
      </div>
      <p className="microcopy">
        {tr('年度视图使用整年范围，沿用当前分类和标签筛选；本年只统计到现在。')}
      </p>
      <div className="annual-metrics">
        {[
          [tr('累计投入'), duration(r.totalMs)],
          [tr('有投入的天数'), number(summary.activeDays)],
          [tr('记录片段'), number(r.count)],
          [tr('有投入日均'), duration(summary.averageActiveMs)],
        ].map(([name, value]) => (
          <div key={name}>
            <span>{name}</span>
            <strong>{value}</strong>
          </div>
        ))}
      </div>
      <fieldset className="insight-mode" aria-label={tr('查看季度')}>
        {[0, 1, 2, 3].map((q) => (
          <button
            key={q}
            aria-pressed={quarter === q}
            onClick={() => setQuarter(q)}
          >
            Q{q + 1}
          </button>
        ))}
      </fieldset>
      <div className="heatmap-months">
        {[1, 2, 3]
          .map((m) => m + quarter * 3)
          .map((month) => (
            <section className="heatmap-month" key={month}>
              <h3>{tr('{{month}} 月', { month })}</h3>
              <div className="heatmap-grid">
                {[
                  tr('周一'),
                  tr('周二'),
                  tr('周三'),
                  tr('周四'),
                  tr('周五'),
                  tr('周六'),
                  tr('周日'),
                ].map((d) => (
                  <span className="heatmap-weekday" key={d}>
                    {d}
                  </span>
                ))}
                {calendarMonth(year, month).map((date, i) => {
                  if (!date) return <span key={`blank-${i}`} />;
                  const total = totals.get(date) || 0,
                    future = date > today,
                    known = summary.knownDays.has(date);
                  const level =
                    total > 0 ? Math.max(1, Math.ceil((total / max) * 4)) : 0;
                  const label = future
                    ? tr('尚未到来')
                    : total
                      ? duration(total)
                      : known
                        ? tr('有其他记录，筛选投入为零')
                        : tr('未记录');
                  return (
                    <button
                      className={`heatmap-cell heat-${level} ${!known && !future ? 'heat-missing' : ''}`}
                      disabled={future}
                      key={date}
                      title={`${date} · ${label}`}
                      aria-label={`${date} · ${label}`}
                      onClick={() => openDay(date)}
                    >
                      {Number(date.slice(8))}
                    </button>
                  );
                })}
              </div>
            </section>
          ))}
      </div>
      <p className="microcopy">
        {tr(
          '颜色越深，已记录投入越多；虚线表示未记录，浅实色表示有其他记录但筛选投入为零。',
        )}
      </p>
      <div className="annual-recap">
        <h3>{tr('这一年的生活档案')}</h3>
        {summary.most ? (
          <button onClick={() => openDay(summary.most!.date)}>
            {tr('投入最多的一天')}{' '}
            <strong>
              {summary.most.date} · {duration(summary.most.totalMs)}
            </strong>
          </button>
        ) : (
          <p className="muted">{tr('当前范围内没有可统计的记录')}</p>
        )}
        <p>
          {tr('这一年留下 {{count}} 条随手记（不受时长筛选影响）。', {
            count: summary.noteCount,
          })}
        </p>
        <div className="annual-month-totals">
          {summary.months.map((m) => (
            <button
              key={m.from}
              disabled={m.future}
              onClick={() => {
                setQuarter(Math.floor((Number(m.from.slice(5, 7)) - 1) / 3));
              }}
            >
              <span>{m.from.slice(5, 7)}</span>
              <i
                style={{
                  width: `${Math.max(2, (m.totalMs / Math.max(1, ...summary.months.map((x) => x.totalMs))) * 65)}%`,
                }}
              />
              <strong>{m.future ? '—' : duration(m.totalMs)}</strong>
            </button>
          ))}
        </div>
      </div>
      <p className="microcopy">
        {tr('排除冲突 {{conflicts}} 条，进行中 {{running}} 条', {
          conflicts: r.excludedCount,
          running: r.runningCount,
        })}
      </p>
    </>
  );
}

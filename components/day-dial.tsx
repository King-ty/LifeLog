'use client';
import { useMemo, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { useI18n } from '@/components/i18n-provider';
import { Button } from '@/components/ui/button';
import { rangeBounds, timeLabel, type Entry } from '@/lib/core';
import type { InsightReport } from '@/lib/insights';
import type { TimeInterval } from '@/lib/entry-intervals';
import {
  dialSlices,
  concurrentItems,
  type DialItem,
  type DialSlice,
} from '@/lib/day-dial';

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

export function DayDial({
  entries,
  current,
  date,
  now,
  openEntry,
}: {
  entries: Entry[];
  current: InsightReport;
  date: string;
  now: number;
  openEntry: (e: Entry) => void;
}) {
  const { tr, duration, axisDuration, dateTime } = useI18n();
  const zone = current.timeZone;
  const bounds = useMemo(() => rangeBounds(date, date, zone), [date, zone]);
  const span = bounds.end - bounds.start;
  const elapsed = Math.max(bounds.start, Math.min(bounds.end, now));
  const ratio = (at: number) => (at - bounds.start) / span;
  const hours = span / 3600000;
  const [expanded, setExpanded] = useState<number | null>(null);
  const [limit, setLimit] = useState(12);
  const model = useMemo(() => {
    const categories = new Map(current.categories.map((c) => [c.id, c]));
    const actual: DialItem[] = [];
    for (const entry of entries) {
      const start = Math.max(bounds.start, Date.parse(entry.startedAt)),
        end = Math.min(
          elapsed,
          entry.endedAt ? Date.parse(entry.endedAt) : now,
        );
      if (entry.deletedAt || !(end > start)) continue;
      const c = categories.get(entry.categoryId ?? '');
      actual.push({
        id: entry.id,
        start,
        end,
        entry,
        label: entry.description || c?.name || tr('未分类'),
        color: c?.color || '#8191af',
      });
    }
    const past = dialSlices(actual, { start: bounds.start, end: elapsed });
    const overlaps =
      expanded == null
        ? undefined
        : past.find((s) => s.start === expanded && s.count > 1);
    const detail = overlaps ? concurrentItems(actual, overlaps) : [];
    return { actual, past, overlaps, detail };
  }, [current.categories, entries, bounds, now, elapsed, tr, expanded]);
  const stamp = (at: number) =>
    at === bounds.end
      ? '24:00'
      : hours === 24
        ? timeLabel(at, zone)
        : dateTime(at, zone, {
            hour: '2-digit',
            minute: '2-digit',
            timeZoneName: 'shortOffset',
          });
  const label = (slot: TimeInterval) =>
    stamp(slot.start) + ' – ' + stamp(slot.end);
  const marker = point(ratio(elapsed), 112);
  const toggle = (slot: DialSlice) => {
    setExpanded((v) => (v === slot.start ? null : slot.start));
    setLimit(12);
  };
  const crowded = model.past.length > 650;
  const visible = crowded ? model.past.slice(0, 650) : model.past;

  function arcButton(
    slot: DialSlice,
    kind: 'gap' | 'actual',
    item?: DialItem,
    lane = 0,
  ) {
    const gap = kind === 'gap';
    const overlap = slot.count > 1;
    const width = 39 / Math.max(1, slot.items.length);
    const radius = 108 - width * (lane + 0.5);
    const description =
      label(slot) +
      ' · ' +
      (gap
        ? tr('未记录')
        : overlap
          ? tr('{{count}} 项同时进行，查看详情', { count: slot.count })
          : item!.label);
    const enabled = !!item?.entry;
    function activate() {
      if (overlap) return toggle(slot);
      if (item?.entry) openEntry(item.entry);
    }
    const interactive = enabled && (!overlap || lane === 0);
    return (
      <path
        key={kind + slot.start + '-' + lane}
        data-kind={kind}
        data-count={slot.count}
        className={
          'dial-segment' + (model.overlaps === slot ? ' is-selected' : '')
        }
        d={arc(ratio(slot.start), ratio(slot.end), radius)}
        fill="none"
        stroke={item?.color ?? 'var(--dial-gap)'}
        strokeWidth={Math.max(1, width - (item ? 1 : 0))}
        role={interactive ? 'button' : undefined}
        tabIndex={interactive ? 0 : undefined}
        aria-label={interactive ? description : undefined}
        aria-expanded={
          overlap && interactive ? model.overlaps === slot : undefined
        }
        onClick={enabled ? activate : undefined}
        onKeyDown={
          interactive
            ? (event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault();
                  activate();
                }
              }
            : undefined
        }
      >
        <title>{description}</title>
      </path>
    );
  }
  const first = model.detail.reduce((v, d) => Math.min(v, d.start), Infinity);
  const last = model.detail.reduce((v, d) => Math.max(v, d.end), -Infinity);
  const dayTotal = model.actual.reduce(
    (total, e) => total + (e.entry?.endedAt ? e.end - e.start : 0),
    0,
  );
  const singleDay = current.from === current.to;
  const showRemaining = elapsed > bounds.start && elapsed < bounds.end;
  return (
    <div className="day-dial">
      <svg
        viewBox="0 0 300 300"
        className="day-dial-face"
        aria-label={tr('一天的活动时钟')}
      >
        <circle cx="150" cy="150" r="115" fill="var(--card)" />
        {visible.map((slot) =>
          slot.count
            ? slot.items.map((item, i) => arcButton(slot, 'actual', item, i))
            : arcButton(slot, 'gap'),
        )}
        {Array.from({ length: Math.ceil(hours * 4) }, (_, i) => {
          const f = i / (hours * 4),
            major = i % 4 === 0;
          const a = point(f, 118),
            b = point(f, major ? 124 : 120.5),
            p = point(f, 134);
          const at = bounds.start + i * 900000;
          return (
            <g key={i} pointerEvents="none">
              <path
                d={'M ' + a.x + ' ' + a.y + ' L ' + b.x + ' ' + b.y}
                stroke={major ? 'var(--text-secondary)' : 'var(--border)'}
                strokeWidth={major ? 1.1 : 0.8}
              />
              {major && (
                <text
                  x={p.x}
                  y={p.y}
                  textAnchor="middle"
                  dominantBaseline="central"
                  className={'dial-tick' + (i % 24 === 0 ? ' cardinal' : '')}
                >
                  {timeLabel(at, zone).slice(0, 2)}
                </text>
              )}
            </g>
          );
        })}
        {showRemaining && (
          <g pointerEvents="none">
            <circle
              cx={marker.x}
              cy={marker.y}
              r="4.7"
              stroke="var(--card)"
              strokeWidth="1.9"
              fill="var(--primary)"
            />
          </g>
        )}
        <g pointerEvents="none" textAnchor="middle">
          <text x="150" y="126" className="dial-caption">
            {showRemaining ? tr('今日剩余') : tr('累计投入')}
          </text>
          <text x="150" y="155" className="dial-figure">
            {axisDuration(showRemaining ? bounds.end - elapsed : dayTotal)}
          </text>
          <text x="150" y="179" className="dial-secondary">
            {showRemaining
              ? tr('已记录 {{value}}', { value: axisDuration(dayTotal) })
              : date.slice(5).replace('-', ' / ')}
          </text>
        </g>
      </svg>
      {hours !== 24 && (
        <p className="microcopy">
          {tr(
            '这一天实际有 {{hours}} 小时，刻度按真实时间展开，保留跳过或重复的小时。',
            { hours },
          )}
        </p>
      )}
      {singleDay && (
        <div className="dial-summary">
          <span>
            {tr('累计投入')}
            <strong>{duration(dayTotal)}</strong>
          </span>
          <span>
            {tr('时间覆盖')}
            <strong>{duration(current.coveredMs)}</strong>
          </span>
          <span>
            {tr('未记录')}
            <strong>{duration(current.unrecordedMs)}</strong>
          </span>
        </div>
      )}
      {crowded && (
        <p className="microcopy">
          {tr('时段密集，时间盘仅显示部分色块。全部记录可在时间轴中查看。')}
        </p>
      )}
      {model.past.some((s) => s.count > 1) && (
        <div className="dial-overlaps">
          {model.past
            .filter((s) => s.count > 1)
            .slice(0, 6)
            .map((slot) => (
              <button
                type="button"
                key={slot.start}
                aria-expanded={model.overlaps === slot}
                onClick={() => toggle(slot)}
              >
                {label(slot)} ·{' '}
                {tr('{{count}} 项同时进行', { count: slot.count })}
                <ChevronDown size={14} />
              </button>
            ))}
        </div>
      )}
      {model.overlaps && (
        <section className="dial-details" aria-label={tr('同时进行的活动')}>
          <div>
            {stamp(first)}
            <span>{stamp(last)}</span>
          </div>
          {model.detail.slice(0, limit).map((d) => (
            <button
              key={d.id}
              type="button"
              onClick={() => openEntry(d.entry!)}
            >
              <strong>{d.label}</strong>
              <small>{label(d)}</small>
              <span>
                <i
                  style={{
                    marginLeft:
                      ((d.start - first) * 100) / (last - first) + '%',
                    width: ((d.end - d.start) * 100) / (last - first) + '%',
                    background: d.color,
                  }}
                />
              </span>
            </button>
          ))}
          {limit < model.detail.length && (
            <Button variant="ghost" onClick={() => setLimit((n) => n + 25)}>
              {tr('加载更多')}
            </Button>
          )}
        </section>
      )}
    </div>
  );
}

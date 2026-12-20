'use client';
import { useI18n } from '@/components/i18n-provider';
import { categoryBreakdown, type report } from '@/lib/core';
import type { CSSProperties } from 'react';

export function TimeDistribution({
  report: r,
  onSelect,
  onAll,
}: {
  report: ReturnType<typeof report>;
  onSelect: (id: string) => void;
  onAll: () => void;
}) {
  const { tr, number, duration } = useI18n();

  const values = categoryBreakdown(r).map((c) =>
      c.id === 'none' ? { ...c, name: tr('未分类') } : c,
    ),
    radius = 96,
    circumference = 2 * Math.PI * radius;
  const arcs: ((typeof values)[number] & {
    fraction: number;
    start: number;
    angle: number;
  })[] = [];
  for (const c of values) {
    const previous = arcs.at(-1);
    const start = previous ? previous.start + previous.fraction : 0;
    const fraction = c.totalMs / r.totalMs;
    arcs.push({
      ...c,
      fraction,
      start,
      angle: (start + fraction / 2) * 2 * Math.PI - Math.PI / 2,
    });
  }
  return (
    <div className="time-distribution">
      <div className="distribution-ring">
        <svg viewBox="0 0 256 256" aria-label={tr('分类投入分布')}>
          <circle
            cx="128"
            cy="128"
            r={radius}
            fill="none"
            stroke="#eef1f7"
            strokeWidth="38"
          />
          {arcs.map((a) => (
            <g
              key={a.id}
              // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- SVG groups cannot contain HTML buttons; keyboard activation and labels are provided.
              role="button"
              tabIndex={0}
              aria-label={tr('{{value0}} {{value1}} {{value2}}%，查看记录', {
                value0: a.name,
                value1: duration(a.totalMs),
                value2: number(a.fraction * 100, {
                  minimumFractionDigits: 1,
                  maximumFractionDigits: 1,
                }),
              })}
              onClick={() => onSelect(a.id)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onSelect(a.id);
                }
              }}
            >
              <title>
                {a.name} · {duration(a.totalMs)} ·{' '}
                {number(a.fraction * 100, {
                  minimumFractionDigits: 1,
                  maximumFractionDigits: 1,
                })}
                %
              </title>
              <circle
                className="distribution-arc"
                cx="128"
                cy="128"
                r={radius}
                fill="none"
                stroke={a.color}
                strokeWidth="38"
                strokeDasharray={`${Math.max(0.1, a.fraction * circumference - (arcs.length > 1 ? Math.min(2, a.fraction * circumference * 0.12) : 0))} ${circumference}`}
                strokeDashoffset={-a.start * circumference}
                transform="rotate(-90 128 128)"
              />
              {a.fraction >= 0.065 && (
                <text
                  x={128 + radius * Math.cos(a.angle)}
                  y={128 + radius * Math.sin(a.angle)}
                  textAnchor="middle"
                  dominantBaseline="central"
                  className="distribution-percent"
                >
                  {number(a.fraction * 100, {
                    minimumFractionDigits: 1,
                    maximumFractionDigits: 1,
                  })}
                  %
                </text>
              )}
            </g>
          ))}
        </svg>
        <div className="distribution-center">
          <span>{tr('累计投入')}</span>
          <strong>
            {(r.totalMs > 0 && r.totalMs < 60000
              ? [duration(r.totalMs)]
              : duration(r.totalMs).match(/[\d,]+ \S+/g)
            )?.map((part) => (
              <span key={part}>{part}</span>
            ))}
          </strong>
          <button onClick={onAll}>{tr('查看记录')}</button>
        </div>
      </div>
      <div className="distribution-summary">
        <div className="distribution-columns">
          <span>{tr('分类')}</span>
          <span>{tr('时长')}</span>
          <span>{tr('占比')}</span>
        </div>
        {arcs.map((a) => (
          <button
            key={a.id}
            className="distribution-summary-row"
            onClick={() => onSelect(a.id)}
            aria-label={tr('查看{{value0}}的记录', { value0: a.name })}
          >
            <span
              className="distribution-category"
              style={{ '--category-color': a.color } as CSSProperties}
            >
              {a.name}
            </span>
            <span className="distribution-duration">{duration(a.totalMs)}</span>
            <strong>
              {number(a.fraction * 100, {
                minimumFractionDigits: 1,
                maximumFractionDigits: 1,
              })}
              <small>%</small>
            </strong>
          </button>
        ))}
        {!arcs.length && (
          <p className="muted text-center">
            {tr('保存第一段时间记录后，在这里查看各分类投入。')}
          </p>
        )}
      </div>
    </div>
  );
}

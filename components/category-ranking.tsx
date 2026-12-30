'use client';
import { useI18n } from '@/components/i18n-provider';
import { categoryBreakdown, type report } from '@/lib/core';
import { denominator, share, type TimeBasis } from '@/lib/time-coverage';
import { useDevicePreference } from '@/hooks/use-device-preference';
import { oneOf } from '@/lib/device-layout';

const isBasis = oneOf('recorded', 'elapsed', 'calendar');
export function useBasis(scope: 'home' | 'analytics') {
  return useDevicePreference<TimeBasis>(
    'basis.' + scope,
    scope === 'home' ? 'calendar' : 'recorded',
    isBasis,
  );
}

type Props = {
  report: ReturnType<typeof report>;
  basis: TimeBasis;
  setBasis: (value: TimeBasis) => void;
  onSelect: (id: string) => void;
  onAll: () => void;
};
export function CategoryRanking({
  report: r,
  basis,
  setBasis,
  onSelect,
  onAll,
}: Props) {
  const { tr, duration, number } = useI18n();
  const values = categoryBreakdown(r).sort(
    (a, b) => b.totalMs - a.totalMs || a.id.localeCompare(b.id),
  );
  const bases = [
    ['recorded', tr('已记录投入')],
    ['elapsed', tr('已过去时间')],
    ['calendar', tr('全天时间')],
  ] as const;
  const percent = (ms: number) =>
    number(share(ms, r, basis) * 100, {
      minimumFractionDigits: 1,
      maximumFractionDigits: 1,
    }) + '%';
  const basisText = bases.find(([id]) => id === basis)![1];
  return (
    <section className="ranking" aria-label={tr('分类时长排行')}>
      <fieldset className="segmented ranking-bases" aria-label={tr('占比基准')}>
        {bases.map(([value, label]) => (
          <button
            type="button"
            key={value}
            aria-pressed={basis === value}
            onClick={() => setBasis(value)}
          >
            {label}
          </button>
        ))}
      </fieldset>
      <div className="rank-summary">
        <span>
          {basisText}
          <strong>{duration(denominator(r, basis))}</strong>
        </span>
        <button type="button" onClick={onAll}>
          {tr('查看记录')}
        </button>
      </div>
      <div className="rank-list">
        {values.map((c) => {
          const name = c.id === 'none' ? tr('未分类') : c.name;
          return (
            <button
              type="button"
              className="rank-row"
              key={c.id}
              onClick={() => onSelect(c.id)}
            >
              <span className="rank-name">
                <i style={{ backgroundColor: c.color }} />
                {name}
              </span>
              <span>{duration(c.totalMs)}</span>
              <strong>{percent(c.totalMs)}</strong>
              <span className="rank-track" aria-hidden>
                <i
                  style={{
                    width: Math.min(1, share(c.totalMs, r, basis)) * 100 + '%',
                    backgroundColor: c.color,
                  }}
                />
              </span>
            </button>
          );
        })}
        {!values.length && (
          <p className="microcopy">{tr('当前范围内没有可统计的记录')}</p>
        )}
      </div>
      <div className="rank-foot">
        <span>
          {tr('未记录')}
          <b>{duration(r.unrecordedMs)}</b>
        </span>
        <span>
          {r.from === r.to ? tr('当日剩余') : tr('本期剩余')}
          <b>{duration(r.remainingMs)}</b>
        </span>
        {r.overlapMs > 0 && (
          <span>
            {tr('同时进行')}
            <b>{duration(r.overlapMs)}</b>
          </span>
        )}
      </div>
      {!!r.overlapMs && basis !== 'recorded' && (
        <p className="microcopy">
          {tr('并行活动各计全时长，分类占比之和可能超过 100%。')}
        </p>
      )}
    </section>
  );
}

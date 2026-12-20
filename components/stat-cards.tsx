'use client';
import { CircleCheck, Clock3, List } from 'lucide-react';
import { useI18n } from '@/components/i18n-provider';
import type { report } from '@/lib/core';

export function StatCards({
  report: r,
  labels,
}: {
  report: ReturnType<typeof report>;
  labels?: [string, string, string];
}) {
  const { tr, duration } = useI18n();
  const texts = labels ?? [tr('已记录时间'), tr('记录片段'), tr('时间覆盖')];
  return (
    <div className="stats-grid">
      {[
        { label: texts[0], value: duration(r.totalMs), icon: Clock3 },
        {
          label: texts[1],
          value: tr('记录数量', { count: r.count }),
          icon: List,
        },
        { label: texts[2], value: duration(r.coveredMs), icon: CircleCheck },
      ].map((s) => (
        <div className="stat" key={s.label}>
          <div className="flex justify-between muted">
            {s.label}
            <s.icon size={17} />
          </div>
          <strong>{s.value}</strong>
        </div>
      ))}
    </div>
  );
}

'use client';
import { useI18n } from '@/components/i18n-provider';
import { Folder } from 'lucide-react';
import { CategoryIcon, Picker } from '@/components/timeflow-controls';
import type { Workspace } from '@/lib/core';
export function ProjectPicker({
  workspace: w,
  value,
  onChange,
}: {
  workspace: Workspace;
  value: string;
  onChange: (id: string) => void;
}) {
  const { tr } = useI18n();
  return (
    <Picker
      value={value}
      onChange={onChange}
      label={tr('长期任务')}
      icon={<Folder size={16} />}
      options={[
        { value: 'none', label: tr('不归入长期任务') },
        ...w.projects
          .filter(
            (p) =>
              (!p.deletedAt && !p.archivedAt && !p.completedAt) ||
              p.id === value,
          )
          .map((p) => ({
            value: p.id,
            icon: (
              <CategoryIcon
                category={{ icon: 'folder', color: p.color, style: 'soft' }}
                size={16}
              />
            ),
            label:
              p.name +
              (p.deletedAt
                ? tr('（已删除）')
                : p.archivedAt
                  ? tr('（已归档）')
                  : p.completedAt
                    ? tr('（已完成）')
                    : ''),
          })),
      ]}
    />
  );
}

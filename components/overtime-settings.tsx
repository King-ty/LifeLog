'use client';
import { useState } from 'react';
import { X } from 'lucide-react';
import { useI18n } from './i18n-provider';
import { Input } from './ui/input';
import { Button } from './ui/button';
import type { Workspace } from '@/lib/core';
import {
  defaultOvertime,
  validMinutes,
  type OvertimeSettings as Settings,
} from '@/lib/overtime';

export function OvertimeSettings({
  workspace,
  settings = defaultOvertime,
  disabled,
  save,
}: {
  workspace: Workspace;
  settings?: Settings;
  disabled: boolean;
  save: (next: Settings) => void;
}) {
  const { tr, categoryPath } = useI18n();
  const [minutes, setMinutes] = useState(String(settings.minutes));
  const [overrides, setOverrides] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      Object.entries(settings.categories).map(([id, n]) => [id, String(n)]),
    ),
  );
  const categories = workspace.categories.filter((c) => !c.archivedAt);
  const valid =
    validMinutes(Number(minutes)) &&
    Object.values(overrides).every((value) => validMinutes(Number(value)));
  const next: Settings = {
    minutes: Number(minutes),
    categories: Object.fromEntries(
      Object.entries(overrides).map(([id, value]) => [id, Number(value)]),
    ),
  };
  const dirty = JSON.stringify(settings) !== JSON.stringify(next);
  return (
    <fieldset disabled={disabled} className="overtime-settings">
      <legend>{tr('超时提醒')}</legend>
      <p className="muted">
        {tr('到达设定时长只提醒，不会自动停表。未单独设置的分类使用默认时长。')}
      </p>
      <label>
        <span>{tr('默认时长（分钟）')}</span>
        <Input
          type="number"
          inputMode="numeric"
          min="1"
          step="1"
          value={minutes}
          onChange={(e) => setMinutes(e.currentTarget.value)}
        />
      </label>
      {Object.entries(overrides).map(([id, value]) => {
        const name = categoryPath(workspace, id);
        return (
          <div key={id} className="overtime-row">
            <label>
              <span>{name}</span>
              <Input
                type="number"
                inputMode="numeric"
                min="1"
                step="1"
                aria-label={tr('{{name}}时长（分钟）', { name })}
                value={value}
                onChange={(e) =>
                  setOverrides({ ...overrides, [id]: e.currentTarget.value })
                }
              />
            </label>
            <button
              type="button"
              aria-label={tr('{{name}}恢复默认时长', { name })}
              onClick={() => {
                const copy = { ...overrides };
                delete copy[id];
                setOverrides(copy);
              }}
            >
              <X size={16} />
            </button>
          </div>
        );
      })}
      <select
        aria-label={tr('添加分类规则')}
        value=""
        onChange={(e) => {
          const id = e.currentTarget.value;
          if (id) setOverrides({ ...overrides, [id]: minutes });
        }}
      >
        <option value="">{tr('添加分类规则')}</option>
        {categories
          .filter((c) => !Object.hasOwn(overrides, c.id))
          .map((c) => (
            <option key={c.id} value={c.id}>
              {categoryPath(workspace, c.id)}
            </option>
          ))}
      </select>
      {!valid && <p role="alert">{tr('请输入至少 1 分钟的整数。')}</p>}
      <Button
        type="button"
        variant="outline"
        disabled={!valid || !dirty}
        onClick={() => save(next)}
      >
        {tr('保存超时设置')}
      </Button>
    </fieldset>
  );
}

'use client';
import { run as runOperation } from '@/lib/operation';
import { useState } from 'react';
import {
  Check,
  Clock3,
  Hash,
  Bell,
  Sun,
  Moon,
  Sunrise,
  Circle,
  Target,
} from 'lucide-react';
import { useI18n } from './i18n-provider';
import { requestQuickCategory } from '@/lib/quick-category';
import { EditorDialog, EditorCancel } from './editor-dialog';
import { DialogContent, DialogDescription, DialogTitle } from './ui/dialog';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Textarea } from './ui/textarea';
import { CategoryIcon, Field, Picker } from './timeflow-controls';
import { ColorPicker } from './color-picker';
import { ProjectPicker } from './project-picker';
import {
  addHabitProgram,
  updateHabitProgram,
  assertHabitEditable,
  ALL_WEEKDAYS,
} from '@/lib/habits';
import {
  canonical,
  ICONS,
  ensureTags,
  type Habit,
  type Workspace,
} from '@/lib/core';
import type { LocalState } from '@/lib/local-state';

export type HabitChange = (
  fn: (w: Workspace, s: LocalState) => void | Promise<void>,
  message?: string,
) => Promise<unknown>;
export function useHabitLabels() {
  const { tr } = useI18n();
  return {
    groups: {
      any: tr('不限时段'),
      morning: tr('早晨'),
      daytime: tr('白天'),
      evening: tr('晚上'),
    },
    states: {
      complete: tr('已达标'),
      partial: tr('部分完成'),
      empty: tr('未记录'),
      skipped: tr('已跳过'),
      rest: tr('休息或暂停'),
    },
    unit: (h: Habit) =>
      h.kind === 'duration'
        ? tr('分钟')
        : h.kind === 'check' || h.unit === 'times'
          ? tr('次')
          : h.unit,
  };
}
export function HabitEditor({
  habit,
  state,
  today,
  zone,
  change,
  timeGoal = false,
  onSaved,
  close,
}: {
  habit: Habit | null;
  state: LocalState;
  today: string;
  zone: string;
  change: HabitChange;
  timeGoal?: boolean;
  onSaved?: (kind: Habit['kind']) => void;
  close: () => void;
}) {
  const { tr, message } = useI18n(),
    { groups } = useHabitLabels();
  const w = state.workspace,
    g = habit?.goals.at(-1);
  const [form, setForm] = useState({
    name: habit?.name || '',
    kind: habit?.kind || (timeGoal ? 'duration' : 'check'),
    unit: habit?.unit || '',
    target: String(g?.target || (timeGoal ? 30 : 1)),
    bound: (g?.bound || 'min') as 'min' | 'max' | 'range',
    upper: String(g?.upper || ''),
    source: (g?.match?.by ?? 'direct') as 'direct' | 'category' | 'tag',
    sourceCategory:
      g?.match?.by === 'category' ? g.match.id : habit?.categoryId || 'none',
    sourceTag:
      g?.match?.by === 'tag'
        ? w.tags.find((t) => t.id === g.match!.id)?.name || ''
        : '',
    frequency: !g
      ? 'daily'
      : g.period === 'week'
        ? g.daysPerWeek
          ? 'weekly-days'
          : 'weekly-total'
        : g?.weekdays.length === 7
          ? 'daily'
          : 'weekdays',
    days: String(g?.daysPerWeek || 3),
    weekdays: g?.weekdays || ALL_WEEKDAYS,
    color: habit?.color || '#5865ec',
    icon: habit?.icon || 'target',
    startDate: habit?.startDate || today,
    step: String(habit?.step || 1),
    group: habit?.timeOfDay || 'any',
    categoryId: habit?.categoryId || 'none',
    projectId: habit?.projectId || 'none',
    tags:
      habit?.tagIds
        .map((id) => w.tags.find((t) => t.id === id)?.name)
        .filter(Boolean)
        .join(', ') || '',
    notes: habit?.notes || '',
    progressReminder: habit?.progressReminder || false,
    reminder: habit?.reminder?.time || '',
    reminderMode: habit?.reminder?.mode || 'local',
  });
  const [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  const patch = (p: Partial<typeof form>) => setForm((f) => ({ ...f, ...p }));
  const iconNames = [
    tr('代码'),
    tr('书本'),
    tr('生活'),
    tr('咖啡'),
    tr('工作'),
    tr('写作'),
    tr('运动'),
    tr('音乐'),
    tr('旅行'),
    tr('灵感'),
    tr('目标'),
    tr('文件夹'),
  ];
  async function save() {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      if (
        form.kind === 'duration' &&
        form.bound === 'range' &&
        Number(form.upper) <= Number(form.target)
      )
        throw new Error(tr('上限必须大于下限'));
      await change(
        async (ws, s) => {
          const source = form.kind === 'duration' ? form.source : 'direct';
          const ruleId =
            source === 'tag'
              ? ensureTags(ws, [form.sourceTag])[0]
              : form.sourceCategory;
          if (source !== 'direct' && (!ruleId || ruleId === 'none'))
            throw new Error(tr('请指定要累计的分类或标签'));
          const goal = {
            ...(source !== 'direct'
              ? { match: { by: source, id: ruleId } }
              : {}),
            target: form.kind === 'check' ? 1 : Number(form.target),
            ...(form.kind === 'duration' && form.bound !== 'min'
              ? {
                  bound: form.bound,
                  ...(form.bound === 'range'
                    ? { upper: Number(form.upper) }
                    : {}),
                }
              : {}),
            period: form.frequency.startsWith('weekly')
              ? ('week' as const)
              : ('day' as const),
            weekdays:
              form.frequency === 'weekdays' ? form.weekdays : ALL_WEEKDAYS,
            daysPerWeek:
              form.frequency === 'weekly-days' ? Number(form.days) : null,
          };
          const input = {
            name: form.name,
            kind: form.kind,
            unit: form.unit.trim() || 'times',
            step: Number(form.step),
            color: form.color,
            icon: form.icon,
            notes: form.notes,
            timeOfDay: form.group,
            categoryId: form.categoryId === 'none' ? null : form.categoryId,
            projectId: form.projectId === 'none' ? null : form.projectId,
            tagIds: ensureTags(ws, form.tags.split(/[,，]/)),
            ...(form.kind === 'duration' &&
            (form.progressReminder || habit?.progressReminder !== undefined)
              ? { progressReminder: form.progressReminder }
              : {}),
            reminder: form.reminder
              ? {
                  time: form.reminder,
                  mode: form.reminderMode,
                  timeZone: habit?.reminder?.timeZone || zone,
                }
              : null,
          };
          if (habit) {
            const current = assertHabitEditable(ws, habit.id, s.conflicts);
            if (canonical(current) !== canonical(habit))
              throw new Error(tr('习惯已在其他位置修改，请重新打开'));
            await runOperation(
              updateHabitProgram(ws, habit.id, input, goal, today),
            );
          } else
            await runOperation(
              addHabitProgram(
                ws,
                { ...input, startDate: form.startDate, goal },
                s.deviceId,
              ),
            );
        },
        form.kind === 'duration' ? tr('时间目标已保存') : tr('习惯已保存'),
      );
      onSaved?.(form.kind);
      close();
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <EditorDialog open value={JSON.stringify(form)} busy={busy} onClose={close}>
      <DialogContent
        closeLabel={tr('关闭')}
        className="editor-dialog habit-editor"
      >
        <DialogTitle>
          {habit
            ? habit.kind === 'duration'
              ? tr('编辑时间目标')
              : tr('编辑习惯')
            : timeGoal
              ? tr('新建时间目标')
              : tr('新建习惯')}
        </DialogTitle>
        <DialogDescription>
          {habit
            ? tr('目标调整从下个周期生效，过去的达标结果保留。')
            : tr('从一件小事开始，按自己的节奏坚持。')}
        </DialogDescription>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <div className="form-stack">
            {!habit && !timeGoal && (
              <div className="habit-templates" aria-label={tr('习惯模板')}>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    patch({
                      name: tr('阅读'),
                      kind: 'duration',
                      target: '20',
                      icon: 'book',
                      frequency: 'daily',
                      step: '5',
                    })
                  }
                >
                  {tr('阅读')}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    patch({
                      name: tr('运动'),
                      kind: 'check',
                      target: '1',
                      icon: 'dumbbell',
                      frequency: 'weekly-days',
                      days: '3',
                      step: '1',
                    })
                  }
                >
                  {tr('运动')}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    patch({
                      name: tr('写日记'),
                      kind: 'check',
                      target: '1',
                      icon: 'pencil',
                      frequency: 'daily',
                      step: '1',
                    })
                  }
                >
                  {tr('写日记')}
                </Button>
              </div>
            )}
            <Field label={tr('名称')}>
              <Input
                required
                maxLength={200}
                value={form.name}
                onChange={(e) => patch({ name: e.target.value })}
              />
            </Field>
            {!habit && !timeGoal && (
              <Field label={tr('打卡方式')}>
                <Picker
                  label={tr('打卡方式')}
                  value={form.kind}
                  onChange={(kind) =>
                    patch({
                      kind: kind as Habit['kind'],
                      target: kind === 'duration' ? '20' : '1',
                      step: '1',
                      frequency:
                        form.frequency === 'weekly-total' && kind === 'check'
                          ? 'weekly-days'
                          : form.frequency,
                    })
                  }
                  options={[
                    {
                      value: 'check',
                      label: tr('完成一次'),
                      icon: <Check size={16} />,
                    },
                    {
                      value: 'quantity',
                      label: tr('累计数量'),
                      icon: <Hash size={16} />,
                    },
                    {
                      value: 'duration',
                      label: tr('累计时长'),
                      icon: <Clock3 size={16} />,
                    },
                  ]}
                />
              </Field>
            )}
            {form.kind === 'duration' && (
              <>
                <Field label={tr('统计来源')}>
                  <Picker
                    label={tr('统计来源')}
                    value={form.source}
                    onChange={(source) =>
                      patch({ source: source as typeof form.source })
                    }
                    options={[
                      { value: 'direct', label: tr('直接关联') },
                      { value: 'category', label: tr('按分类累计') },
                      { value: 'tag', label: tr('按标签累计') },
                    ]}
                  />
                </Field>
                {form.source === 'category' && (
                  <Field label={tr('目标分类')}>
                    <Picker
                      label={tr('目标分类')}
                      value={form.sourceCategory}
                      onChange={(sourceCategory) => patch({ sourceCategory })}
                      onCreate={(name) =>
                        requestQuickCategory(
                          (id) => patch({ sourceCategory: id }),
                          name,
                        )
                      }
                      createLabel={tr('新建分类')}
                      options={[
                        { value: 'none', label: tr('选择分类') },
                        ...w.categories
                          .filter(
                            (c) =>
                              !c.archivedAt || c.id === form.sourceCategory,
                          )
                          .map((c) => ({
                            value: c.id,
                            label: c.name,
                            icon: <CategoryIcon category={c} size={16} />,
                          })),
                      ]}
                    />
                  </Field>
                )}
                {form.source === 'tag' && (
                  <Field label={tr('目标标签')}>
                    <Input
                      required
                      list="habit-source-tags"
                      value={form.sourceTag}
                      onChange={(e) => patch({ sourceTag: e.target.value })}
                    />
                    <datalist id="habit-source-tags">
                      {w.tags.map((t) => (
                        <option key={t.id} value={t.name}>
                          {t.name}
                        </option>
                      ))}
                    </datalist>
                  </Field>
                )}
                <p className="muted">
                  {form.source === 'direct'
                    ? tr('累计直接关联这个目标的记录。')
                    : form.source === 'category'
                      ? tr(
                          '累计该分类和子分类的记录，开始计时时自动使用这个分类。',
                        )
                      : tr('累计带有这个标签的记录，开始计时时自动添加标签。')}
                </p>
              </>
            )}
            {form.kind === 'duration' && (
              <Field label={tr('目标范围')}>
                <Picker
                  label={tr('目标范围')}
                  value={form.bound}
                  onChange={(bound) =>
                    patch({
                      bound: bound as typeof form.bound,
                      ...(bound === 'max' && form.frequency === 'weekly-days'
                        ? { frequency: 'weekly-total' }
                        : {}),
                    })
                  }
                  options={[
                    { value: 'min', label: tr('至少') },
                    { value: 'max', label: tr('最多') },
                    { value: 'range', label: tr('区间') },
                  ]}
                />
              </Field>
            )}
            <Field label={tr('频率')}>
              <Picker
                label={tr('频率')}
                value={form.frequency}
                onChange={(frequency) => patch({ frequency })}
                icon={<Target size={16} />}
                options={[
                  { value: 'daily', label: tr('每天') },
                  { value: 'weekdays', label: tr('指定星期') },
                  ...(form.kind === 'duration' && form.bound === 'max'
                    ? []
                    : [{ value: 'weekly-days', label: tr('每周任选几天') }]),
                  ...(form.kind === 'check'
                    ? []
                    : [{ value: 'weekly-total', label: tr('每周累计') }]),
                ]}
              />
            </Field>
            {form.frequency === 'weekdays' && (
              <fieldset className="habit-weekdays">
                <legend>{tr('选择星期')}</legend>
                {ALL_WEEKDAYS.map((day, i) => (
                  <button
                    type="button"
                    key={day}
                    aria-pressed={form.weekdays.includes(day)}
                    onClick={() =>
                      patch({
                        weekdays: form.weekdays.includes(day)
                          ? form.weekdays.filter((v) => v !== day)
                          : [...form.weekdays, day].sort((a, b) => a - b),
                      })
                    }
                  >
                    {
                      [
                        tr('一'),
                        tr('二'),
                        tr('三'),
                        tr('四'),
                        tr('五'),
                        tr('六'),
                        tr('日'),
                      ][i]
                    }
                  </button>
                ))}
              </fieldset>
            )}
            <div className="habit-form-grid">
              {form.frequency === 'weekly-days' && (
                <Field label={tr('每周达标天数')}>
                  <Input
                    type="number"
                    min="1"
                    max="7"
                    step="1"
                    required
                    value={form.days}
                    onChange={(e) => patch({ days: e.target.value })}
                  />
                </Field>
              )}
              {form.kind !== 'check' && (
                <Field
                  label={
                    form.kind === 'duration' && form.bound === 'range'
                      ? tr('下限（分钟）')
                      : form.kind === 'duration' && form.bound === 'max'
                        ? tr('上限（分钟）')
                        : form.frequency === 'weekly-total'
                          ? tr('每周目标量')
                          : tr('每日目标量')
                  }
                >
                  <Input
                    type="number"
                    min="0.001"
                    step="any"
                    required
                    value={form.target}
                    onChange={(e) => patch({ target: e.target.value })}
                  />
                </Field>
              )}
              {form.kind === 'duration' && form.bound === 'range' && (
                <Field label={tr('上限（分钟）')}>
                  <Input
                    type="number"
                    min="0.001"
                    step="any"
                    required
                    value={form.upper}
                    onChange={(e) => patch({ upper: e.target.value })}
                  />
                </Field>
              )}
              {form.kind === 'quantity' && !habit && (
                <Field label={tr('单位')}>
                  <Input
                    maxLength={30}
                    value={form.unit}
                    placeholder={tr('例如：页、杯、公里')}
                    onChange={(e) => patch({ unit: e.target.value })}
                  />
                </Field>
              )}
            </div>
            {form.kind === 'duration' && (
              <p className="muted">
                {tr('时长目标以分钟计，可直接计时或关联已有记录。')}
              </p>
            )}
            {form.kind === 'duration' && (
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={form.progressReminder}
                  onChange={(e) =>
                    patch({ progressReminder: e.target.checked })
                  }
                />
                {form.bound === 'max'
                  ? tr('超限时提醒我')
                  : form.bound === 'range'
                    ? tr('达标和超限时提醒我')
                    : tr('达标时提醒我')}
              </label>
            )}
            <details className="habit-extra">
              <summary>{tr('更多选项')}</summary>
              <div className="form-stack">
                <div className="habit-form-grid">
                  <Field label={tr('颜色')}>
                    <ColorPicker
                      value={form.color}
                      onChange={(color) => patch({ color })}
                    />
                  </Field>
                  <Field label={tr('图标')}>
                    <Picker
                      label={tr('图标')}
                      value={form.icon}
                      onChange={(icon) => patch({ icon })}
                      options={ICONS.map((icon, i) => ({
                        value: icon,
                        label: iconNames[i],
                        icon: (
                          <CategoryIcon
                            category={{
                              icon,
                              color: form.color,
                              style: 'soft',
                            }}
                            size={16}
                          />
                        ),
                      }))}
                    />
                  </Field>
                </div>
                <Field label={tr('时段分组')}>
                  <Picker
                    label={tr('时段分组')}
                    value={form.group}
                    onChange={(group) =>
                      patch({ group: group as Habit['timeOfDay'] })
                    }
                    options={[
                      {
                        value: 'any',
                        label: groups.any,
                        icon: <Circle size={16} />,
                      },
                      {
                        value: 'morning',
                        label: groups.morning,
                        icon: <Sunrise size={16} />,
                      },
                      {
                        value: 'daytime',
                        label: groups.daytime,
                        icon: <Sun size={16} />,
                      },
                      {
                        value: 'evening',
                        label: groups.evening,
                        icon: <Moon size={16} />,
                      },
                    ]}
                  />
                </Field>
                {!habit && (
                  <Field label={tr('开始日期')}>
                    <Input
                      type="date"
                      required
                      value={form.startDate}
                      onChange={(e) => patch({ startDate: e.target.value })}
                    />
                  </Field>
                )}
                {form.kind === 'quantity' && (
                  <Field label={tr('每次增加')}>
                    <Input
                      type="number"
                      min="0.001"
                      step="any"
                      required
                      value={form.step}
                      onChange={(e) => patch({ step: e.target.value })}
                    />
                  </Field>
                )}
                {!(form.kind === 'duration' && form.source === 'category') && (
                  <Field label={tr('分类')}>
                    <Picker
                      label={tr('分类')}
                      value={form.categoryId}
                      onChange={(categoryId) => patch({ categoryId })}
                      onCreate={(initialName) =>
                        requestQuickCategory(
                          (id) => patch({ categoryId: id }),
                          initialName,
                        )
                      }
                      createLabel={tr('新建分类')}
                      options={[
                        { value: 'none', label: tr('未分类') },
                        ...w.categories
                          .filter(
                            (c) => !c.archivedAt || c.id === form.categoryId,
                          )
                          .map((c) => ({
                            value: c.id,
                            label: c.name,
                            icon: <CategoryIcon category={c} size={16} />,
                          })),
                      ]}
                    />
                  </Field>
                )}
                <Field label={tr('长期任务')}>
                  <ProjectPicker
                    workspace={w}
                    value={form.projectId}
                    onChange={(projectId) => patch({ projectId })}
                  />
                </Field>
                <Field label={tr('标签')}>
                  <Input
                    value={form.tags}
                    onChange={(e) => patch({ tags: e.target.value })}
                  />
                </Field>
                <Field label={tr('备注')}>
                  <Textarea
                    value={form.notes}
                    onChange={(e) => patch({ notes: e.target.value })}
                  />
                </Field>
                <div className="habit-reminder-field">
                  <Bell size={17} />
                  <strong>{tr('提醒')}</strong>
                  {form.reminder ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() => patch({ reminder: '' })}
                    >
                      {tr('关闭提醒')}
                    </Button>
                  ) : (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => patch({ reminder: '20:00' })}
                    >
                      {tr('添加提醒')}
                    </Button>
                  )}
                </div>
                {form.reminder && (
                  <>
                    <Field label={tr('提醒时间')}>
                      <Input
                        type="time"
                        required
                        value={form.reminder}
                        onChange={(e) => patch({ reminder: e.target.value })}
                      />
                    </Field>
                    <Picker
                      label={tr('时区模式')}
                      value={form.reminderMode}
                      onChange={(reminderMode) =>
                        patch({
                          reminderMode: reminderMode as 'local' | 'fixed',
                        })
                      }
                      options={[
                        { value: 'local', label: tr('跟随当前时区') },
                        { value: 'fixed', label: tr('保持创建时区') },
                      ]}
                    />
                    <p className="muted">
                      {tr(
                        '达标后停止本周期后续提醒；系统通知需在提醒中心开启。',
                      )}
                    </p>
                  </>
                )}
              </div>
            </details>
            {error && (
              <p className="form-error" role="alert">
                {error}
              </p>
            )}
            <div className="form-actions">
              <EditorCancel disabled={busy} />
              <Button type="submit" disabled={busy}>
                {form.kind === 'duration' ? tr('保存目标') : tr('保存习惯')}
              </Button>
            </div>
          </div>
        </form>
      </DialogContent>
    </EditorDialog>
  );
}

'use client';
import { EditorDialog, EditorCancel } from '@/components/editor-dialog';
import { useApplicationQuery } from '@/hooks/use-application-query';
import { run as runOperation } from '@/lib/operation';
import { useMemo, useRef, useState } from 'react';
import {
  Plus,
  Play,
  Pencil,
  ChevronLeft,
  ChevronRight,
  Download,
  Target,
  CalendarDays,
  Archive,
  RotateCcw,
  CircleCheck,
  Trash2,
} from 'lucide-react';
import { useI18n } from '@/components/i18n-provider';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import {
  DialogContent,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog';
import { ColorPicker } from '@/components/color-picker';
import { Field, Picker } from '@/components/timeflow-controls';
import {
  addProjectProgram,
  updateProjectProgram,
  setProjectBudgetProgram,
  projectWeekStart,
  loadProjectReport,
  projectReportCsv,
} from '@/lib/projects';
import {
  canonical,
  clone,
  dateKey,
  shiftDate,
  type Project,
  type Entry,
  type Workspace,
} from '@/lib/core';
import type { LocalState } from '@/lib/browser-store';

export function ProjectsWorkspace({
  state,
  zone,
  now,
  initialId,
  change,
  start,
  record,
  schedule,
  newTask,
  openTask,
  openEntry,
  exportFile,
}: {
  state: LocalState;
  zone: string;
  now: number;
  initialId?: string | null;
  change: (
    fn: (w: Workspace, s: LocalState) => void | Promise<void>,
    message?: string,
  ) => Promise<unknown>;
  start: (id: string) => Promise<unknown>;
  record: (id: string) => void;
  schedule: (id: string) => void;
  newTask: (id: string) => void;
  openTask: (id: string) => void;
  openEntry: (entry: Entry) => void;
  exportFile: (name: string, contents: string) => Promise<void>;
}) {
  const { tr, duration, message } = useI18n();
  const w = state.workspace;
  const nameInput = useRef<HTMLInputElement>(null);
  const [date, setDate] = useState(dateKey(now, zone)),
    [period, setPeriod] = useState('week'),
    [status, setStatus] = useState('active');
  const [selected, setSelected] = useState<string | null>(initialId || null),
    [editing, setEditing] = useState<Project | null | undefined>();
  const [form, setForm] = useState({
    name: '',
    notes: '',
    color: '#5865ec',
    total: '',
    weekly: '',
    override: '',
  });
  const [expectedBudget, setExpectedBudget] = useState<unknown>();
  const [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  const from =
    period === 'week' ? projectWeekStart(date) : date.slice(0, 8) + '01';
  const end = new Date(from + 'T12:00Z');
  end.setUTCMonth(end.getUTCMonth() + 1);
  end.setUTCDate(0);
  const to =
    period === 'week' ? shiftDate(from, 6) : end.toISOString().slice(0, 10);
  const minute = Math.floor(now / 60000) * 60000;
  const read = useMemo(
    () => () => loadProjectReport(w, from, to, zone, minute, state.conflicts),
    [w, from, to, zone, minute, state.conflicts],
  );
  const response = useApplicationQuery(read);
  const report = response?.value;
  const locked = (id: string) =>
    state.conflicts.some(
      (c) => c.collection === 'projects' && c.entityId === id,
    );
  const week = projectWeekStart(date);
  async function run(fn: () => Promise<unknown>) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await fn();
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  function edit(p?: Project) {
    setError('');
    setEditing(p ? clone(p) : null);
    const budget = w.projectBudgets.find(
      (b) => b.projectId === p?.id && b.weekStart === week,
    );
    setExpectedBudget(clone(budget ?? null));
    const hours = (n: number | null | undefined) =>
      n === null || n === undefined ? '' : String(n / 60);
    setForm({
      name: p?.name || '',
      notes: p?.notes || '',
      color: p?.color || '#5865ec',
      total: hours(p?.totalBudgetMinutes),
      weekly: hours(p?.defaultWeeklyBudgetMinutes),
      override: hours(budget && !budget.deletedAt ? budget.minutes : null),
    });
  }
  function minutes(value: string) {
    if (!value.trim()) return null;
    const n = Number(value) * 60;
    const rounded = Math.round(n);
    if (
      !Number.isFinite(n) ||
      n < 0 ||
      Math.abs(n - rounded) > 0.000001 ||
      !Number.isSafeInteger(rounded * 60000)
    )
      throw new Error(tr('预算至少精确到整分钟'));
    return rounded;
  }
  async function save() {
    await change(async (ws, s) => {
      const input = {
        name: form.name,
        notes: form.notes,
        color: form.color,
        totalBudgetMinutes: minutes(form.total),
        defaultWeeklyBudgetMinutes: minutes(form.weekly),
      };
      let p: Project;
      if (editing) {
        if (
          canonical(ws.projects.find((p) => p.id === editing.id)) !==
          canonical(editing)
        )
          throw new Error(tr('长期任务已在其他位置修改，请重新打开'));
        const current =
          ws.projectBudgets.find(
            (b) => b.projectId === editing.id && b.weekStart === week,
          ) ?? null;
        if (canonical(current) !== canonical(expectedBudget))
          throw new Error(tr('周预算已在其他位置修改，请重新打开'));
        p = await runOperation(updateProjectProgram(ws, editing.id, input));
      } else p = await runOperation(addProjectProgram(ws, input, s.deviceId));
      await runOperation(
        setProjectBudgetProgram(
          ws,
          p.id,
          week,
          minutes(form.override),
          s.deviceId,
        ),
      );
    }, tr('长期任务已保存'));
    setEditing(undefined);
  }
  async function patch(p: Project, fields: Partial<Project>) {
    await change(async (ws) => {
      if (canonical(ws.projects.find((x) => x.id === p.id)) !== canonical(p))
        throw new Error(tr('长期任务已在其他位置修改，请重新打开'));
      await runOperation(updateProjectProgram(ws, p.id, fields));
    }, tr('长期任务已保存'));
  }
  function move(step: number) {
    if (period === 'week') setDate(shiftDate(date, step * 7));
    else {
      const d = new Date(from + 'T12:00Z');
      d.setUTCMonth(d.getUTCMonth() + step);
      setDate(d.toISOString().slice(0, 10));
    }
  }
  function budgetLine(actual: number, budget: number | null, label: string) {
    return (
      <div className="project-budget">
        <div>
          <span>{label}</span>
          <strong>
            {duration(actual)}
            {budget !== null && <> / {duration(budget * 60000)}</>}
          </strong>
        </div>
        {budget !== null && (
          <>
            <progress
              aria-label={label}
              max={Math.max(1, budget * 60000)}
              value={Math.min(actual, Math.max(1, budget * 60000))}
            />
            <small
              className={actual > budget * 60000 ? 'project-over' : 'muted'}
            >
              {actual > budget * 60000
                ? tr('超出预算 {{duration}}', {
                    duration: duration(actual - budget * 60000),
                  })
                : tr('剩余预算 {{duration}}', {
                    duration: duration(
                      Math.ceil((budget * 60000 - actual) / 60000) * 60000,
                    ),
                  })}
            </small>
          </>
        )}
      </div>
    );
  }
  if (!report)
    return response && 'error' in response ? (
      <p role="alert">{message(response.error)}</p>
    ) : (
      <section aria-busy="true" />
    );
  const visible = report.rows.filter(
    (r) =>
      r.project &&
      (selected
        ? r.project.id === selected
        : status === 'deleted'
          ? r.project.deletedAt
          : !r.project.deletedAt &&
            (status === 'all' ||
              (status === 'archived'
                ? r.project.archivedAt
                : status === 'completed'
                  ? r.project.completedAt && !r.project.archivedAt
                  : !r.project.archivedAt && !r.project.completedAt))),
  );
  return (
    <section className="projects-workspace">
      <div className="project-intro">
        <div>
          <h2>{tr('让长期投入有迹可循')}</h2>
          <p className="muted">
            {tr(
              '写论文、学一门语言，都可以作为长期任务。直接记录时间，需要时再拆成具体待办。',
            )}
          </p>
        </div>
        <Button onClick={() => edit()}>
          <Plus size={16} />
          {tr('新建长期任务')}
        </Button>
      </div>
      <div className="review-toolbar">
        <Picker
          value={period}
          onChange={setPeriod}
          label={tr('复盘周期')}
          icon={<CalendarDays size={16} />}
          options={[
            { value: 'week', label: tr('周') },
            { value: 'month', label: tr('月') },
          ]}
        />
        <div className="project-date">
          <Button
            variant="ghost"
            aria-label={tr('上一期')}
            onClick={() => move(-1)}
          >
            <ChevronLeft size={18} />
          </Button>
          <Input
            type="date"
            aria-label={tr('复盘日期')}
            value={date}
            onChange={(e) => e.target.value && setDate(e.target.value)}
          />
          <Button
            variant="ghost"
            aria-label={tr('下一期')}
            onClick={() => move(1)}
          >
            <ChevronRight size={18} />
          </Button>
        </div>
        <Button variant="outline" onClick={() => setDate(dateKey(now, zone))}>
          {tr('本期')}
        </Button>
        <Button
          variant="outline"
          disabled={busy}
          onClick={() =>
            void run(() =>
              exportFile(
                `lifelog-projects-${from}-${to}.csv`,
                projectReportCsv(report),
              ),
            )
          }
        >
          <Download size={16} />
          {tr('导出复盘')}
        </Button>
        <Picker
          value={status}
          onChange={(v) => {
            setStatus(v);
            setSelected(null);
          }}
          label={tr('长期任务状态')}
          icon={<Target size={16} />}
          options={[
            { value: 'active', label: tr('进行中') },
            { value: 'completed', label: tr('已完成') },
            { value: 'archived', label: tr('已归档') },
            { value: 'all', label: tr('全部') },
            { value: 'deleted', label: tr('回收站') },
          ]}
        />
        {selected && (
          <Button variant="outline" onClick={() => setSelected(null)}>
            {tr('查看全部长期任务')}
          </Button>
        )}
      </div>
      <p className="muted">
        {from} — {to} · {zone}
      </p>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <div className="projects-grid">
        {visible.map((r) => {
          const p = r.project!;
          return (
            <article
              className="panel project-card"
              key={p.id}
              style={{ borderTopColor: p.color }}
            >
              <div className="project-card-heading">
                <button
                  onClick={() => setSelected(selected === p.id ? null : p.id)}
                >
                  <Target size={20} style={{ color: p.color }} />
                  <h3>{p.name}</h3>
                </button>
                <Button
                  variant="ghost"
                  aria-label={tr('编辑长期任务')}
                  disabled={busy || locked(p.id) || !!p.deletedAt}
                  onClick={() => edit(p)}
                >
                  <Pencil size={16} />
                </Button>
              </div>
              {p.notes && <p className="project-description">{p.notes}</p>}
              {(p.deletedAt || p.archivedAt || p.completedAt) && (
                <p className="muted">
                  {p.deletedAt
                    ? tr('已删除')
                    : p.archivedAt
                      ? tr('已归档')
                      : tr('已完成')}
                </p>
              )}
              {budgetLine(
                r.actualMs,
                r.weeklyBudgetMinutes,
                period === 'week' ? tr('本周投入 / 周预算') : tr('本月投入'),
              )}
              {budgetLine(
                r.totalActualMs,
                r.totalBudgetMinutes,
                tr('累计投入 / 总预算'),
              )}
              <p className="muted project-facts">
                {tr('本期安排 {{duration}}', {
                  duration: duration(r.plannedMs),
                })}{' '}
                ·{' '}
                {tr('本期完成 {{count}} 项待办', {
                  count: r.completedInPeriod,
                })}
                {r.runningMs > 0 && (
                  <>
                    {' '}
                    · {tr('另有计时中投入 ')}
                    {duration(r.runningMs)}
                  </>
                )}
                {r.allDayPlans > 0 && (
                  <>
                    {' '}
                    · {tr('全天日程 {{count}} 项', { count: r.allDayPlans })}
                  </>
                )}
              </p>
              {r.budgetConflict && (
                <p className="form-error">
                  {tr('预算有同步冲突，解决后显示比较结果')}
                </p>
              )}
              <div className="project-actions">
                {!p.deletedAt && !p.archivedAt && !p.completedAt && (
                  <>
                    <Button
                      disabled={busy || locked(p.id)}
                      onClick={() => void run(() => start(p.id))}
                    >
                      <Play size={15} />
                      {tr('开始计时')}
                    </Button>
                    <Button variant="outline" onClick={() => record(p.id)}>
                      {tr('补记')}
                    </Button>
                    <Button variant="outline" onClick={() => schedule(p.id)}>
                      {tr('安排日程')}
                    </Button>
                    <Button variant="outline" onClick={() => newTask(p.id)}>
                      {tr('添加具体待办')}
                    </Button>
                  </>
                )}
                {p.deletedAt ? (
                  <Button
                    variant="outline"
                    disabled={busy || locked(p.id)}
                    onClick={() =>
                      void run(() => patch(p, { deletedAt: null }))
                    }
                  >
                    <RotateCcw size={15} />
                    {tr('恢复')}
                  </Button>
                ) : (
                  <>
                    <Button
                      variant="ghost"
                      disabled={busy || locked(p.id)}
                      onClick={() =>
                        void run(() =>
                          patch(p, {
                            completedAt: p.completedAt
                              ? null
                              : new Date().toISOString(),
                          }),
                        )
                      }
                    >
                      <CircleCheck size={15} />
                      {p.completedAt ? tr('重新打开') : tr('标记完成')}
                    </Button>
                    <Button
                      variant="ghost"
                      disabled={busy || locked(p.id)}
                      onClick={() =>
                        void run(() =>
                          patch(p, {
                            archivedAt: p.archivedAt
                              ? null
                              : new Date().toISOString(),
                          }),
                        )
                      }
                    >
                      <Archive size={15} />
                      {p.archivedAt ? tr('取消归档') : tr('归档')}
                    </Button>
                    <Button
                      variant="ghost"
                      disabled={busy || locked(p.id)}
                      onClick={() =>
                        void run(() =>
                          patch(p, { deletedAt: new Date().toISOString() }),
                        )
                      }
                    >
                      <Trash2 size={15} />
                      {tr('移入回收站')}
                    </Button>
                  </>
                )}
              </div>
              {selected === p.id && (
                <div className="project-related">
                  <h4>{tr('具体待办')}</h4>
                  <p className="muted">
                    {tr(
                      '当前已完成 {{done}} / {{total}}，逾期未完成 {{overdue}}',
                      {
                        done: r.completedTasks,
                        total: r.taskCount,
                        overdue: r.overdueTasks,
                      },
                    )}
                  </p>
                  {w.tasks
                    .filter((t) => !t.deletedAt && t.projectId === p.id)
                    .slice(0, 50)
                    .map((t) => (
                      <button key={t.id} onClick={() => openTask(t.id)}>
                        {t.completedAt ? '✓' : '○'} {t.title}
                      </button>
                    ))}
                  <h4>{tr('最近记录')}</h4>
                  {w.entries
                    .filter((e) => !e.deletedAt && e.projectId === p.id)
                    .sort((a, b) => b.startedAt.localeCompare(a.startedAt))
                    .slice(0, 20)
                    .map((e) => (
                      <button key={e.id} onClick={() => openEntry(e)}>
                        {dateKey(e.startedAt, zone)} ·{' '}
                        {e.description || tr('未填写说明')}
                      </button>
                    ))}
                </div>
              )}
            </article>
          );
        })}
      </div>
      {!visible.length && (
        <div className="panel project-empty">
          <Target size={32} />
          <h3>{tr('从一个长期任务开始')}</h3>
          <p className="muted">
            {tr('例如“写论文”，设置每周 8 小时，开始记录每一次投入。')}
          </p>
          <Button onClick={() => edit()}>{tr('新建长期任务')}</Button>
        </div>
      )}
      <p className="muted project-footnote">
        {tr(
          '周预算每周沿用默认值，可单周调整；月视图仅比较本月投入。累计投入对应整个长期任务，总预算用完不会自动标记完成。归档或删除保留关联记录。',
        )}
        {tr('有同步冲突的日程或时间记录暂不计入。')}
      </p>
      <EditorDialog
        open={editing !== undefined}
        value={JSON.stringify(form)}
        busy={busy}
        onClose={() => setEditing(undefined)}
      >
        <DialogContent
          className="editor-dialog"
          initialFocus={nameInput}
          closeLabel={tr('关闭')}
        >
          <DialogTitle>
            {editing ? tr('编辑长期任务') : tr('新建长期任务')}
          </DialogTitle>
          <DialogDescription>
            {tr('可以直接计时，不必先创建待办。预算留空表示不限制。')}
          </DialogDescription>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void run(save);
            }}
          >
            <fieldset disabled={busy} aria-busy={busy}>
              <Field label={tr('名称')}>
                <Input
                  ref={nameInput}
                  required
                  maxLength={200}
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                />
              </Field>
              <Field label={tr('说明')}>
                <Textarea
                  value={form.notes}
                  onChange={(e) => setForm({ ...form, notes: e.target.value })}
                />
              </Field>
              <div className="form-grid">
                <ColorPicker
                  value={form.color}
                  onChange={(color) => setForm({ ...form, color })}
                />
                <Field label={tr('总预算（小时）')}>
                  <Input
                    type="number"
                    min="0"
                    step="any"
                    value={form.total}
                    onChange={(e) =>
                      setForm({ ...form, total: e.target.value })
                    }
                  />
                </Field>
                <Field label={tr('默认周预算（小时）')}>
                  <Input
                    type="number"
                    min="0"
                    step="any"
                    value={form.weekly}
                    onChange={(e) =>
                      setForm({ ...form, weekly: e.target.value })
                    }
                  />
                </Field>
                <Field label={tr('所选周预算（小时）')}>
                  <Input
                    type="number"
                    min="0"
                    step="any"
                    value={form.override}
                    placeholder={tr('沿用默认')}
                    onChange={(e) =>
                      setForm({ ...form, override: e.target.value })
                    }
                  />
                </Field>
              </div>
              <p className="muted">
                {week} — {shiftDate(week, 6)} ·{' '}
                {tr(
                  '单周留空沿用默认，填 0 表示不安排投入。修改默认值影响所有未单独设置的周。',
                )}
              </p>
              {error && (
                <p className="form-error" role="alert">
                  {error}
                </p>
              )}
              <div className="form-footer">
                <EditorCancel disabled={busy} />
                <Button type="submit" disabled={busy}>
                  {busy ? tr('正在保存…') : tr('保存')}
                </Button>
              </div>
            </fieldset>
          </form>
        </DialogContent>
      </EditorDialog>
    </section>
  );
}

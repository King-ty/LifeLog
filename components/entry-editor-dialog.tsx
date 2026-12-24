'use client';
import type { CSSProperties } from 'react';
import {
  CalendarDays,
  Check,
  ChevronDown,
  CircleCheck,
  Plus,
  RotateCcw,
  Target,
} from 'lucide-react';
import { useI18n } from '@/components/i18n-provider';
import { requestQuickCategory } from '@/lib/quick-category';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog';
import { EditorDialog, EditorCancel } from '@/components/editor-dialog';
import { CategoryIcon, Field, Picker } from '@/components/timeflow-controls';
import { ProjectPicker } from '@/components/project-picker';
import { getPlan } from '@/lib/recurrence';
import { tagNames } from '@/lib/tag-names';
import type { Workspace } from '@/lib/core';
import type { EntryEditor } from '@/hooks/use-entry-editor';

export function EntryEditorDialog({
  workspace: w,
  busy,
  editor,
}: {
  workspace: Workspace;
  busy: boolean;
  editor: EntryEditor;
}) {
  const { tr, duration, categoryPath, message: localizeMessage } = useI18n();
  const {
    editing,
    closeEntry,
    entryForm,
    setEntryForm,
    entryDetails,
    setEntryDetails,
    editorZone,
    allowOverlap,
    setAllowOverlap,
    formError,
    editorOverlap,
    editorTimeChanged,
    editorOffsetNote,
    selectedEntryPlan,
    saveEntry,
    restoreDeletedEntry,
  } = editor;
  return (
    <>
      <EditorDialog
        open={editing !== undefined && !editing?.deletedAt}
        value={JSON.stringify(entryForm)}
        busy={busy}
        onClose={closeEntry}
      >
        <DialogContent closeLabel={tr('关闭')} className="editor-dialog">
          <DialogTitle>
            {editing ? tr('编辑记录') : tr('补记一段时间')}
          </DialogTitle>
          <DialogDescription>
            {tr('时间按 ')}
            {editorZone}{' '}
            {tr(
              '输入。默认优先选择未记录时段；重叠可确认后保存。内容、分类和标签都可以随时补充。',
            )}
          </DialogDescription>
          {editorOffsetNote && <p className="microcopy">{editorOffsetNote}</p>}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void saveEntry();
            }}
          >
            <fieldset disabled={busy} aria-busy={busy}>
              <Field label={tr('做了什么')}>
                <Textarea
                  // oxlint-disable-next-line jsx-a11y/no-autofocus -- Focus the primary field only inside a user-opened dialog; the dialog restores prior focus.
                  autoFocus
                  placeholder={tr('例如：阅读论文，整理研究笔记')}
                  value={entryForm.description}
                  onChange={(e) =>
                    setEntryForm({ ...entryForm, description: e.target.value })
                  }
                />
              </Field>
              <div className="form-grid">
                <Field label={tr('开始时间')}>
                  <Input
                    type="datetime-local"
                    value={entryForm.start}
                    onChange={(e) =>
                      setEntryForm({ ...entryForm, start: e.target.value })
                    }
                    required
                  />
                </Field>
                <Field
                  label={
                    editing && !editing.endedAt
                      ? tr('正在计时')
                      : tr('结束时间')
                  }
                >
                  <Input
                    type="datetime-local"
                    value={entryForm.end}
                    disabled={!!editing && !editing.endedAt}
                    onChange={(e) =>
                      setEntryForm({ ...entryForm, end: e.target.value })
                    }
                    required
                  />
                </Field>
              </div>
              {editorOverlap.totalMs > 0 && (
                <div
                  className="overlap-notice"
                  // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- This status contains block paragraphs; output only permits phrasing content.
                  role="status"
                >
                  <p>
                    {tr('与 ')}
                    {editorOverlap.count} {tr(' 条已有记录重叠')}{' '}
                    {duration(editorOverlap.totalMs)}。
                    {editorTimeChanged
                      ? tr('可以调整时间，或确认这是同时进行的活动。')
                      : tr('仅编辑内容会保留原有重叠时段。')}
                  </p>
                  {editorTimeChanged && (
                    <label>
                      <input
                        type="checkbox"
                        checked={allowOverlap}
                        onChange={(e) => setAllowOverlap(e.target.checked)}
                      />
                      {tr('允许重叠记录（累计时长会分别计入）')}
                    </label>
                  )}
                </div>
              )}
              <Field label={tr('分类')}>
                <div className="category-quick-picks">
                  <button
                    type="button"
                    aria-pressed={entryForm.categoryId === 'none'}
                    className={
                      entryForm.categoryId === 'none' ? 'selected' : ''
                    }
                    onClick={() =>
                      setEntryForm({ ...entryForm, categoryId: 'none' })
                    }
                  >
                    {tr('未分类')}
                  </button>
                  {w.categories
                    .filter(
                      (c) => !c.archivedAt || c.id === entryForm.categoryId,
                    )
                    .map((c) => (
                      <button
                        type="button"
                        key={c.id}
                        style={{ '--category-color': c.color } as CSSProperties}
                        aria-pressed={entryForm.categoryId === c.id}
                        className={
                          entryForm.categoryId === c.id ? 'selected' : ''
                        }
                        onClick={() =>
                          setEntryForm({ ...entryForm, categoryId: c.id })
                        }
                      >
                        <CategoryIcon category={c} size={16} />
                        {categoryPath(w, c.id)}
                      </button>
                    ))}
                  <button
                    type="button"
                    className="category-quick-create"
                    onClick={() =>
                      requestQuickCategory((id) =>
                        setEntryForm({ ...entryForm, categoryId: id }),
                      )
                    }
                  >
                    <Plus size={15} />
                    {tr('新建')}
                  </button>
                </div>
              </Field>
              <button
                type="button"
                className="entry-details-toggle"
                aria-expanded={entryDetails}
                aria-controls="entry-extra-fields"
                onClick={() => setEntryDetails(!entryDetails)}
              >
                {tr('标签与关联')}
                <ChevronDown size={16} />
              </button>
              <div
                id="entry-extra-fields"
                className="entry-extra-fields"
                hidden={!entryDetails}
              >
                <Field label={tr('关联任务（可选）')}>
                  <Picker
                    value={entryForm.taskId}
                    onChange={(taskId) => {
                      const taskProject =
                        taskId !== 'none'
                          ? w.tasks.find((t) => t.id === taskId)?.projectId
                          : null;
                      setEntryForm({
                        ...entryForm,
                        taskId,
                        ...(entryForm.projectId === 'none' && taskProject
                          ? { projectId: taskProject }
                          : {}),
                      });
                    }}
                    label={tr('记录关联任务')}
                    icon={<CircleCheck size={16} />}
                    options={[
                      { value: 'none', label: tr('不关联任务') },
                      ...w.tasks
                        .filter(
                          (t) => !t.deletedAt || t.id === entryForm.taskId,
                        )
                        .map((t) => ({
                          value: t.id,
                          label:
                            t.title +
                            (t.deletedAt
                              ? tr('（已删除）')
                              : t.completedAt
                                ? tr('（已完成）')
                                : ''),
                        })),
                    ]}
                  />
                </Field>
                <Field label={tr('长期任务')}>
                  <ProjectPicker
                    workspace={w}
                    value={entryForm.projectId}
                    onChange={(projectId) =>
                      setEntryForm({ ...entryForm, projectId })
                    }
                  />
                </Field>
                {!!w.habits?.length && (
                  <Field label={tr('关联习惯')}>
                    <Picker
                      label={tr('关联习惯')}
                      value={entryForm.habitId}
                      onChange={(habitId) =>
                        setEntryForm({ ...entryForm, habitId })
                      }
                      icon={<Target size={16} />}
                      options={[
                        { value: 'none', label: tr('不关联习惯') },
                        ...w.habits
                          .filter(
                            (h) =>
                              h.kind === 'duration' &&
                              ((!h.deletedAt && !h.archivedAt) ||
                                h.id === entryForm.habitId),
                          )
                          .map((h) => ({
                            value: h.id,
                            label: h.name,
                            icon: (
                              <CategoryIcon
                                category={{
                                  icon: h.icon,
                                  color: h.color,
                                  style: 'soft',
                                }}
                                size={16}
                              />
                            ),
                          })),
                      ]}
                    />
                  </Field>
                )}
                <Field label={tr('关联日程（可选）')}>
                  <Picker
                    value={entryForm.planId}
                    label={tr('记录关联日程')}
                    icon={<CalendarDays size={16} />}
                    onChange={(planId) => {
                      const plan = getPlan(w, planId);
                      setEntryForm({
                        ...entryForm,
                        planId,
                        ...(entryForm.projectId === 'none' && plan?.projectId
                          ? { projectId: plan.projectId }
                          : {}),
                        ...(plan?.taskId && entryForm.taskId === 'none'
                          ? { taskId: plan.taskId }
                          : {}),
                      });
                    }}
                    options={[
                      { value: 'none', label: tr('不关联日程') },
                      ...[
                        ...w.plans,
                        ...(selectedEntryPlan &&
                        !w.plans.some((p) => p.id === selectedEntryPlan.id)
                          ? [selectedEntryPlan]
                          : []),
                      ]
                        .filter(
                          (p) => !p.deletedAt || p.id === entryForm.planId,
                        )
                        .map((p) => ({
                          value: p.id,
                          label:
                            p.title + (p.deletedAt ? tr('（已取消）') : ''),
                        })),
                    ]}
                  />
                </Field>
                <Field label={tr('标签')}>
                  <Input
                    placeholder={tr('用逗号分隔，如：阅读, 研究')}
                    value={entryForm.tags}
                    onChange={(e) =>
                      setEntryForm({ ...entryForm, tags: e.target.value })
                    }
                  />
                  <small className="muted">
                    {tr('可以填写多个标签，按项目、活动等维度筛选和分析。')}
                  </small>
                  {w.tags.length > 0 && (
                    <div className="tag-suggestions">
                      {w.tags.slice(0, 12).map((tag) => (
                        <button
                          type="button"
                          key={tag.id}
                          aria-pressed={tagNames(entryForm.tags).includes(
                            tag.name,
                          )}
                          onClick={() => {
                            const names = tagNames(entryForm.tags);
                            setEntryForm({
                              ...entryForm,
                              tags: (names.includes(tag.name)
                                ? names.filter((name) => name !== tag.name)
                                : [...names, tag.name]
                              ).join(', '),
                            });
                          }}
                        >
                          #{tag.name}
                        </button>
                      ))}
                    </div>
                  )}
                </Field>
              </div>
              {formError && (
                <p role="alert" className="form-error">
                  {localizeMessage(formError)}
                </p>
              )}
              <div className="form-footer">
                <EditorCancel disabled={busy} />
                <Button type="submit" className="primary">
                  <Check size={17} />
                  {busy ? tr('正在保存…') : tr('保存记录')}
                </Button>
              </div>
            </fieldset>
          </form>
        </DialogContent>
      </EditorDialog>
      <Dialog
        open={!!editing?.deletedAt}
        onOpenChange={(open) => {
          if (!open) closeEntry();
        }}
      >
        <DialogContent closeLabel={tr('关闭')} className="editor-dialog">
          <DialogTitle>{tr('回收站')}</DialogTitle>
          <DialogDescription>
            {tr('这条时间记录已删除，恢复后可继续编辑。')}
            {!!editing?.extensions?.['timeflow.entryEdit'] && (
              <span className="overlap-notice">
                {tr(
                  '此记录参与过拆分或合并，单独恢复可能与现有片段重叠。要恢复整组，请使用“撤销上次整理”或历史备份。',
                )}
              </span>
            )}
          </DialogDescription>
          <p style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
            {editing?.description || tr('未填写说明')}
          </p>
          <p className="muted">
            {entryForm.start.replace('T', ' ')} —{' '}
            {editing?.endedAt ? entryForm.end.replace('T', ' ') : tr('计时中')}{' '}
            · {entryForm.displayZone}
          </p>
          <p className="muted">
            {categoryPath(w, editing?.categoryId || null)} {entryForm.tags}
          </p>
          {formError && (
            <p role="alert" className="form-error">
              {formError}
            </p>
          )}
          <Button disabled={busy} onClick={() => void restoreDeletedEntry()}>
            <RotateCcw size={16} />
            {tr('恢复记录')}
          </Button>
        </DialogContent>
      </Dialog>
    </>
  );
}

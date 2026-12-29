'use client';
import { useState, type CSSProperties } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Pin,
  PinOff,
  Play,
  Plus,
  Sparkles,
  Pencil,
  Trash2,
  LayoutGrid,
} from 'lucide-react';
import { useI18n } from './i18n-provider';
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from './ui/dialog';
import { Field, Picker } from './timeflow-controls';
import { Button } from './ui/button';
import { Input } from './ui/input';
import {
  activityTitle,
  activityDetail,
  beginActivity,
  useActivities,
  type Option,
} from './activity-bar';
import {
  verifiedSource,
  suggestionSource,
  updateShortcuts,
  templateShortcut,
  type Suggestion,
} from '@/lib/activity-suggestions';
import {
  currentTemplate,
  saveTemplate,
  deleteTemplate,
} from '@/lib/activity-templates';
import { reusableActivity } from '@/lib/reusable-activity';
import {
  ensureTags,
  TEMPLATE_FEATURE,
  type ActivityTemplate,
  type Entry,
} from '@/lib/core';
import { tagNames } from '@/lib/tag-names';
import { AppError } from '@/lib/errors';
import type { LocalState } from '@/lib/local-state';
import type { WorkspaceChange } from '@/lib/entry-transaction';
import type { RunningTimer } from '@/hooks/use-running-timer';

type Editor = {
  expected?: ActivityTemplate;
  history?: Entry;
  suggestion?: Suggestion;
};
type Props = {
  state: LocalState;
  change: WorkspaceChange;
  onClose: () => void;
  begin: RunningTimer['begin'];
  zone: string;
  now: number;
  history?: Entry;
};

function TemplateForm({
  editor,
  state,
  change,
  done,
  cancel,
}: {
  editor: Editor;
  state: LocalState;
  change: WorkspaceChange;
  done: () => void;
  cancel: () => void;
}) {
  const { tr, message, categoryPath } = useI18n();
  const w = state.workspace;
  const { expected, history, suggestion } = editor;
  const [original] = useState(() => {
    const source = expected || history || suggestion?.activity;
    const a = source
      ? reusableActivity(w, source, state.conflicts)
      : {
          description: '',
          categoryId: null,
          tagIds: [],
          taskId: null,
          projectId: null,
          habitId: null,
        };
    return {
      ...a,
      name: expected?.name || activityTitle(w, a).slice(0, 200),
      tags: a.tagIds
        .map((id) => w.tags.find((t) => t.id === id)?.name)
        .join(', '),
    };
  });
  const [draft, setDraft] = useState(original);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [pin, setPin] = useState(!!suggestion);
  const association = (
    field: 'categoryId' | 'projectId' | 'taskId' | 'habitId',
    label: string,
    options: { id: string; name: string }[],
  ) => (
    <Field label={label}>
      <Picker
        label={label}
        value={draft[field] || 'none'}
        options={[
          {
            value: 'none',
            label: field === 'categoryId' ? tr('未分类') : tr('不关联'),
          },
          ...options.map((v) => ({ value: v.id, label: v.name })),
        ]}
        onChange={(id) =>
          setDraft({ ...draft, [field]: id === 'none' ? null : id })
        }
      />
    </Field>
  );
  const title = expected
    ? tr('编辑模板')
    : history
      ? tr('保存为模板')
      : suggestion
        ? tr('固定为模板')
        : tr('新建模板');
  return (
    <>
      <DialogTitle>{title}</DialogTitle>
      <DialogDescription>
        {tr('每次开始都会创建一条新计时，保留有效关联，忽略原时段和具体日程。')}
      </DialogDescription>
      <form
        onSubmit={async (event) => {
          event.preventDefault();
          if (busy || !draft.name.trim()) return;
          setBusy(true);
          try {
            await change((ws, s) => {
              if (ws.manifest.workspaceId !== w.manifest.workspaceId)
                throw new AppError('template.changed');
              if (history) verifiedSource(ws, history, s.conflicts);
              if (suggestion)
                suggestionSource(ws, suggestion, s.conflicts, Date.now());
              if (expected) currentTemplate(ws, expected, s.conflicts);
              const fields = {
                ...draft,
                description:
                  !expected &&
                  !history &&
                  !suggestion &&
                  !draft.description.trim()
                    ? draft.name
                    : draft.description,
                tagIds:
                  draft.tags === original.tags
                    ? original.tagIds
                    : ensureTags(ws, tagNames(draft.tags)),
              };
              const available = reusableActivity(ws, fields, s.conflicts);
              if (
                available.projectId !== fields.projectId ||
                available.habitId !== fields.habitId ||
                available.categoryId !== fields.categoryId ||
                available.taskId !== fields.taskId ||
                available.tagIds.length !== fields.tagIds.length
              )
                throw new AppError('template.invalid');
              const saved = saveTemplate(
                ws,
                s,
                { ...available, name: draft.name },
                expected,
              );
              if (!expected && pin) templateShortcut(s, saved, 'pin');
            }, tr('已保存活动模板'));
            done();
          } catch (err) {
            setError(message(err));
          } finally {
            setBusy(false);
          }
        }}
      >
        <Field label={tr('模板名称')}>
          <Input
            required
            maxLength={200}
            value={draft.name}
            onChange={(e) => setDraft({ ...draft, name: e.target.value })}
            placeholder={tr('例如，晨间阅读')}
          />
        </Field>
        <Field label={tr('计时描述')}>
          <Input
            value={draft.description}
            onChange={(e) =>
              setDraft({ ...draft, description: e.target.value })
            }
            placeholder={
              !history && !expected && !suggestion
                ? tr('留空使用模板名称')
                : tr('可留空')
            }
          />
        </Field>
        <div className="template-fields">
          {association(
            'categoryId',
            tr('分类'),
            w.categories
              .filter((c) => !c.archivedAt)
              .map((c) => ({ ...c, name: categoryPath(w, c.id) })),
          )}
          <Field label={tr('标签')}>
            <Input
              value={draft.tags}
              onChange={(e) => setDraft({ ...draft, tags: e.target.value })}
              placeholder={tr('添加标签，用逗号分隔')}
            />
          </Field>
          {association(
            'projectId',
            tr('长期任务'),
            w.projects.filter(
              (p) => !p.completedAt && !p.deletedAt && !p.archivedAt,
            ),
          )}
          {association(
            'taskId',
            tr('待办'),
            w.tasks
              .filter((t) => !t.completedAt && !t.deletedAt)
              .map((t) => ({ id: t.id, name: t.title })),
          )}
          {association(
            'habitId',
            tr('时长习惯'),
            w.habits.filter(
              (h) => h.kind === 'duration' && !h.archivedAt && !h.deletedAt,
            ),
          )}
        </div>
        {!expected && (
          <label className="template-check">
            <input
              type="checkbox"
              checked={pin}
              onChange={(e) => setPin(e.target.checked)}
            />
            {tr('在本机置顶')}
          </label>
        )}
        {!w.manifest.requiredFeatures.includes(TEMPLATE_FEATURE) && (
          <p className="overlap-notice">
            {tr(
              '首次保存模板后，其他设备需要更新到支持模板的版本才能继续同步。',
            )}
          </p>
        )}
        {error && (
          <p role="alert" className="form-error">
            {error}
          </p>
        )}
        <div className="form-footer">
          <Button
            type="button"
            variant="outline"
            disabled={busy}
            onClick={cancel}
          >
            {tr('取消')}
          </Button>
          <Button type="submit" disabled={busy || !draft.name.trim()}>
            {busy ? tr('正在保存…') : tr('保存模板')}
          </Button>
        </div>
      </form>
    </>
  );
}

export function TemplateManager({
  state,
  history,
  change,
  onClose,
  begin,
  now,
  zone,
}: Props) {
  const { tr, message } = useI18n();
  const w = state.workspace;
  const { templates, suggestions, p } = useActivities(state, now);
  const [editor, setEditor] = useState<Editor | null>(
    history ? { history } : null,
  );
  const [removing, setRemoving] = useState<ActivityTemplate | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const run = async (fn: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await fn();
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  };
  const start = (option: Option) =>
    void run(async () => {
      await beginActivity(option, begin, zone);
      onClose();
    });
  const shortcut = (
    t: ActivityTemplate,
    action: Parameters<typeof templateShortcut>[2],
  ) =>
    void run(() =>
      change(
        (ws, s) => {
          if (ws.manifest.workspaceId !== w.manifest.workspaceId)
            throw new AppError('template.changed');
          currentTemplate(ws, t, s.conflicts);
          templateShortcut(s, t, action);
        },
        undefined,
        false,
        false,
        {},
      ),
    );
  const hide = (item?: Suggestion) =>
    void run(() =>
      change(
        (_, s) => {
          updateShortcuts(s, w.manifest.workspaceId, (local) => ({
            hiddenSuggestions: item
              ? [...new Set([...local.hiddenSuggestions, item.key])]
              : [],
          }));
        },
        undefined,
        false,
        false,
        {},
      ),
    );
  function row(option: Option) {
    const t = 'template' in option ? option.template : undefined;
    const a =
      'template' in option ? option.template : option.suggestion.activity;
    const title = t?.name || activityTitle(w, a);
    const detail = activityDetail(w, a, title);
    const pin = t && p.pinnedTemplates.includes(t.id);
    const bound = t && p.boundTemplateId === t.id;
    const iconLabel = pin
      ? tr('取消置顶{{title}}', { title })
      : tr('置顶{{title}}', { title });
    const isLocked =
      t &&
      state.conflicts.some(
        (c) => c.collection === 'templates' && c.entityId === t.id,
      );
    return (
      <article
        key={
          'template' in option
            ? option.template.id
            : option.suggestion.source.id
        }
        className="template-row"
        style={
          {
            '--activity-color':
              w.categories.find((c) => c.id === a.categoryId)?.color ||
              'var(--primary)',
          } as CSSProperties
        }
      >
        <div className="template-heading">
          <button
            type="button"
            className="template-start"
            disabled={busy || isLocked}
            onClick={() => start(option)}
            aria-label={tr('开始活动「{{title}}」', { title })}
          >
            <Play size={15} fill="currentColor" />
          </button>
          <div>
            <strong>{title}</strong>
            {t && t.description && t.description !== title && (
              <p>{t.description}</p>
            )}
            {detail && <small>{detail}</small>}
            {'suggestion' in option && (
              <small>
                {tr('近 30 天记录了 {{count}} 次', {
                  count: option.suggestion.count,
                })}
              </small>
            )}
            {isLocked && <small>{tr('请先处理同步冲突')}</small>}
          </div>
        </div>
        {t ? (
          <div className="template-tools">
            <Button
              variant={pin ? 'secondary' : 'ghost'}
              size="sm"
              aria-label={iconLabel}
              title={iconLabel}
              aria-pressed={!!pin}
              disabled={busy || isLocked}
              onClick={() => shortcut(t, 'pin')}
            >
              {pin ? <PinOff /> : <Pin />}
              {pin ? tr('已置顶') : tr('置顶')}
            </Button>
            {pin &&
              templates.filter((t) => p.pinnedTemplates.includes(t.id)).length >
                1 && (
                <>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={tr('上移')}
                    disabled={busy || isLocked || templates.indexOf(t) === 0}
                    onClick={() => shortcut(t, 'up')}
                  >
                    <ArrowUp />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={tr('下移')}
                    disabled={
                      busy ||
                      isLocked ||
                      !p.pinnedTemplates.includes(
                        templates[templates.indexOf(t) + 1]?.id,
                      )
                    }
                    onClick={() => shortcut(t, 'down')}
                  >
                    <ArrowDown />
                  </Button>
                </>
              )}
            <Button
              variant={bound ? 'secondary' : 'ghost'}
              size="sm"
              aria-pressed={!!bound}
              disabled={busy || isLocked}
              onClick={() => shortcut(t, 'bind')}
            >
              <LayoutGrid />
              {bound ? tr('取消绑定') : tr('绑定小组件')}
            </Button>
            <Button
              variant="ghost"
              size="icon"
              aria-label={tr('编辑模板')}
              title={tr('编辑模板')}
              disabled={busy || isLocked}
              onClick={() => setEditor({ expected: t })}
            >
              <Pencil />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              aria-label={tr('删除模板')}
              title={tr('删除模板')}
              disabled={busy || isLocked}
              onClick={() => setRemoving(t)}
            >
              <Trash2 />
            </Button>
          </div>
        ) : (
          'suggestion' in option && (
            <div className="template-tools">
              <Button
                variant="secondary"
                size="sm"
                disabled={busy}
                onClick={() => setEditor({ suggestion: option.suggestion })}
              >
                <Pin />
                {tr('固定为模板')}
              </Button>
              <Button
                variant="ghost"
                size="sm"
                disabled={busy}
                onClick={() => hide(option.suggestion)}
              >
                {tr('不再推荐')}
              </Button>
            </div>
          )
        )}
      </article>
    );
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <DialogContent
        closeLabel={tr('关闭')}
        className="editor-dialog template-manager"
      >
        {editor ? (
          <TemplateForm
            editor={editor}
            state={state}
            change={change}
            cancel={() => (history ? onClose() : setEditor(null))}
            done={() => (history ? onClose() : setEditor(null))}
          />
        ) : removing ? (
          <>
            <DialogTitle>{tr('删除模板')}</DialogTitle>
            <DialogDescription>
              {tr('删除「{{title}}」会同步至其他设备，已记录的时间不受影响。', {
                title: removing.name,
              })}
            </DialogDescription>
            <div className="form-footer">
              <Button
                variant="outline"
                disabled={busy}
                onClick={() => setRemoving(null)}
              >
                {tr('取消')}
              </Button>
              <Button
                variant="destructive"
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    await change((ws, s) => {
                      if (ws.manifest.workspaceId !== w.manifest.workspaceId)
                        throw new AppError('template.changed');
                      deleteTemplate(ws, s, removing);
                      updateShortcuts(s, w.manifest.workspaceId, (local) => ({
                        pinnedTemplates: local.pinnedTemplates.filter(
                          (id) => id !== removing.id,
                        ),
                        boundTemplateId:
                          local.boundTemplateId === removing.id
                            ? null
                            : local.boundTemplateId,
                      }));
                    }, tr('已删除模板'));
                    setRemoving(null);
                  })
                }
              >
                {tr('确认删除')}
              </Button>
            </div>
          </>
        ) : (
          <>
            <DialogTitle>{tr('活动模板')}</DialogTitle>
            <DialogDescription>
              {tr('模板随工作区同步。推荐、置顶顺序和小组件绑定仅在本机生效。')}
            </DialogDescription>
            <div className="template-section">
              <h3>{tr('我的模板')}</h3>
              <Button size="sm" disabled={busy} onClick={() => setEditor({})}>
                <Plus />
                {tr('新建模板')}
              </Button>
            </div>
            {!templates.length && (
              <p className="microcopy">
                {tr('可以新建模板，也可以从已结束的记录保存。')}
              </p>
            )}
            {templates.map((template) => row({ template }))}
            <div className="template-section">
              <h3>
                <Sparkles size={15} />
                {tr('本机推荐')}
              </h3>
              {!!p.hiddenSuggestions.length && (
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={busy}
                  onClick={() => hide()}
                >
                  {tr('恢复已隐藏推荐')}
                </Button>
              )}
            </div>
            {!suggestions.length && (
              <p className="microcopy">
                {tr(
                  '最近 30 天重复记录至少 3 次的活动会显示在这里。只选分类的记录除外。',
                )}
              </p>
            )}
            {suggestions.map((suggestion) => row({ suggestion }))}
          </>
        )}
        {error && (
          <p role="alert" className="form-error">
            {error}
          </p>
        )}
      </DialogContent>
    </Dialog>
  );
}

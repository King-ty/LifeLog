'use client';
import { useMemo, useState } from 'react';
import { useApplicationQuery } from '@/hooks/use-application-query';
import { useI18n } from './i18n-provider';
import { requestQuickCategory } from '@/lib/quick-category';
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from './ui/dialog';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Folder, Tag } from 'lucide-react';
import { CategoryIcon, Picker, Field } from './timeflow-controls';
import {
  localInput,
  type Entry,
  type Workspace,
  type Conflict,
} from '@/lib/core';
import { resolveEntryInput } from '@/lib/entry-intervals';
import { entryEditPreview, type EntryEdit } from '@/lib/entry-organizer';

export type OrganizerRequest = {
  kind: EntryEdit['kind'];
  entries: Entry[];
  workspaceId: string;
};
export function EntryOrganizer({
  request,
  workspace,
  conflicts,
  zone,
  onClose,
  onSave,
}: {
  request: OrganizerRequest;
  workspace: Workspace;
  conflicts: Conflict[];
  zone: string;
  onClose: () => void;
  onSave: (edit: EntryEdit, expected: Entry[]) => Promise<unknown>;
}) {
  const { tr, duration, message } = useI18n();
  const [displayZone] = useState(zone);
  const middle =
    (Date.parse(request.entries[0].startedAt) +
      Date.parse(request.entries[0].endedAt!)) /
    2;
  const [splitAt, setSplitAt] = useState(localInput(middle, displayZone, true));
  const [category, setCategory] = useState('keep'),
    [tagMode, setTagMode] = useState('keep'),
    [tags, setTags] = useState('');
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const read = useMemo(
    () => async () => {
      const ids = request.entries.map((e) => e.id);
      const edit: EntryEdit =
        request.kind === 'split'
          ? {
              kind: 'split',
              ids,
              at: resolveEntryInput(splitAt, displayZone, middle),
              timeZone: displayZone,
            }
          : request.kind === 'merge'
            ? { kind: 'merge', ids }
            : {
                kind: 'bulk',
                ids,
                ...(category === 'keep'
                  ? {}
                  : { categoryId: category === 'none' ? null : category }),
                ...(tagMode === 'keep'
                  ? {}
                  : {
                      tags: {
                        mode: tagMode as 'add' | 'remove' | 'replace',
                        names: tags
                          .split(/[,，]/)
                          .map((s) => s.trim())
                          .filter(Boolean),
                      },
                    }),
              };
      return {
        edit,
        preview: await entryEditPreview(
          workspace,
          edit,
          conflicts,
          request.entries,
        ),
      };
    },
    [
      workspace,
      conflicts,
      request,
      splitAt,
      displayZone,
      middle,
      category,
      tagMode,
      tags,
    ],
  );
  const result = useApplicationQuery(read);
  const problem = result && 'error' in result ? message(result.error) : '';
  const { edit, preview } = result?.value ?? {};
  const rows = preview?.rows || request.entries;
  const title =
    request.kind === 'split'
      ? tr('拆分记录')
      : request.kind === 'merge'
        ? tr('合并记录')
        : tr('批量整理');
  const tagAction =
    tagMode === 'add'
      ? tr('增加标签')
      : tagMode === 'remove'
        ? tr('移除标签')
        : tr('替换全部标签');
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <DialogContent closeLabel={tr('关闭')} className="editor-dialog">
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>
          {tr('请核对预览后保存。可在所有记录中撤销上次整理。')}
        </DialogDescription>
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!edit || problem || busy) return;
            setBusy(true);
            setError('');
            try {
              await onSave(edit, request.entries);
              onClose();
            } catch (err) {
              setError(message(err));
            } finally {
              setBusy(false);
            }
          }}
        >
          {request.kind === 'split' && (
            <Field label={tr('拆分时间')}>
              <Input
                type="datetime-local"
                step="1"
                value={splitAt}
                onChange={(e) => setSplitAt(e.target.value)}
              />
            </Field>
          )}
          {request.kind === 'bulk' && (
            <>
              <Field label={tr('分类')}>
                <Picker
                  label={tr('修改分类')}
                  icon={<Folder size={16} />}
                  value={category}
                  onChange={setCategory}
                  onCreate={(initialName) =>
                    requestQuickCategory(setCategory, initialName)
                  }
                  createLabel={tr('新建分类')}
                  options={[
                    { value: 'keep', label: tr('保持不变') },
                    { value: 'none', label: tr('未分类') },
                    ...workspace.categories
                      .filter((c) => !c.archivedAt)
                      .map((c) => ({
                        value: c.id,
                        label: c.name,
                        icon: <CategoryIcon category={c} size={16} />,
                      })),
                  ]}
                />
              </Field>
              <Field label={tr('标签')}>
                <Picker
                  label={tr('标签操作')}
                  icon={<Tag size={16} />}
                  value={tagMode}
                  onChange={setTagMode}
                  options={[
                    { value: 'keep', label: tr('保持不变') },
                    { value: 'add', label: tr('增加标签') },
                    { value: 'remove', label: tr('移除标签') },
                    { value: 'replace', label: tr('替换全部标签') },
                  ]}
                />
              </Field>
              {tagMode !== 'keep' && (
                <Field label={tr('标签名称（逗号分隔）')}>
                  <Input
                    value={tags}
                    onChange={(e) => setTags(e.target.value)}
                  />
                </Field>
              )}
            </>
          )}
          <div className="entry-edit-preview" aria-live="polite">
            <strong>
              {tr('已选择 {{count}} 条记录', { count: rows.length })}
            </strong>
            <p>{tr('显示时区：{{zone}}', { zone: displayZone })}</p>
            {preview && (
              <p>
                {tr('总时长：{{duration}}', {
                  duration: duration(preview.totalMs),
                })}
              </p>
            )}
            {request.kind === 'split' && preview && (
              <p>
                <span className="entry-edit-instant">
                  {localInput(rows[0].startedAt, displayZone, true).replace(
                    'T',
                    ' ',
                  )}
                </span>{' '}
                →{' '}
                <span className="entry-edit-instant">
                  {splitAt.replace('T', ' ')}
                </span>
                <br />
                <span className="entry-edit-instant">
                  {splitAt.replace('T', ' ')}
                </span>{' '}
                →{' '}
                <span className="entry-edit-instant">
                  {localInput(rows[0].endedAt!, displayZone, true).replace(
                    'T',
                    ' ',
                  )}
                </span>
              </p>
            )}
            {request.kind === 'merge' && preview && (
              <p>
                <span className="entry-edit-instant">
                  {localInput(rows[0].startedAt, displayZone, true).replace(
                    'T',
                    ' ',
                  )}
                </span>{' '}
                →{' '}
                <span className="entry-edit-instant">
                  {localInput(rows.at(-1)!.endedAt!, displayZone, true).replace(
                    'T',
                    ' ',
                  )}
                </span>
              </p>
            )}
            {request.kind === 'bulk' && (
              <p>
                {category !== 'keep' && (
                  <>
                    {tr('分类')} →{' '}
                    {category === 'none'
                      ? tr('未分类')
                      : workspace.categories.find((c) => c.id === category)
                          ?.name}
                    <br />
                  </>
                )}
                {tagMode !== 'keep' &&
                  (tags.trim() || tagMode === 'replace') && (
                    <>
                      {tagAction} → {tags.trim() || tr('清空标签')}
                    </>
                  )}
              </p>
            )}
            <details>
              <summary>{tr('查看所选记录')}</summary>
              <ul className="entry-edit-list">
                {rows.map((e) => (
                  <li key={e.id}>
                    <span className="entry-edit-instant">
                      {localInput(e.startedAt, displayZone, true).replace(
                        'T',
                        ' ',
                      )}
                    </span>{' '}
                    —{' '}
                    <span className="entry-edit-instant">
                      {localInput(e.endedAt!, displayZone, true).replace(
                        'T',
                        ' ',
                      )}
                    </span>{' '}
                    · {e.description || tr('待补充内容')}
                  </li>
                ))}
              </ul>
            </details>
          </div>
          {request.kind !== 'bulk' &&
            !workspace.manifest.requiredFeatures.includes(
              'entry-organization-v1',
            ) && (
              <p className="overlap-notice">
                {tr(
                  '首次拆分或合并会启用记录整理格式，其他设备需更新到支持此功能的版本后才能继续同步。',
                )}
              </p>
            )}
          {request.kind === 'merge' && (
            <p className="microcopy">
              {tr(
                '仅合并连续且内容、分类、标签、任务归属一致的记录，保留原总时长。',
              )}
            </p>
          )}
          {(problem || error) && (
            <p role="alert" className="form-error">
              {error || problem}
            </p>
          )}
          <div className="form-footer">
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={onClose}
            >
              {tr('取消')}
            </Button>
            <Button type="submit" disabled={busy || !edit || !!problem}>
              {busy ? tr('正在保存…') : tr('确认整理')}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

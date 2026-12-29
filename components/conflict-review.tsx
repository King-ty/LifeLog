'use client';
import {
  conflictFieldLabels,
  conflictScalarLabel,
} from '@/lib/conflict-labels';
import { ConflictName } from '@/components/conflict-name';
import { useMemo, useState } from 'react';
import { useI18n } from './i18n-provider';
import { EditorDialog, EditorCancel } from './editor-dialog';
import { DialogContent, DialogTitle, DialogDescription } from './ui/dialog';
import { Button } from './ui/button';
import { Textarea } from './ui/textarea';
import { EntryConflictPreview } from './entry-conflict-preview';
import {
  canonical,
  clone,
  localInput,
  type Conflict,
  type Entry,
  type Workspace,
} from '@/lib/core';
import type { LocalState } from '@/lib/local-state';
import {
  canMergeFields,
  conflictGroup,
  conflictPreview,
  conflictSnapshot,
  fieldDecision,
  reviewFields,
  type Resolution,
  type Side,
} from '@/lib/conflict-review';

function Value({
  field,
  value,
  workspace,
  zone,
}: {
  field: string;
  value: unknown;
  workspace: Workspace;
  zone: string;
}) {
  const { tr } = useI18n();
  const labels = conflictFieldLabels(tr);
  if (value === null || value === undefined || value === '')
    return <span className="muted">—</span>;
  const references: Record<
    string,
    'categories' | 'tasks' | 'projects' | 'plans' | 'tags' | 'habits'
  > = {
    categoryId: 'categories',
    parentId: 'categories',
    taskId: 'tasks',
    habitId: 'habits',
    nextTaskId: 'tasks',
    projectId: 'projects',
    planId: 'plans',
    tagIds: 'tags',
  };
  const reference = references[field];
  if (reference) {
    const ids = Array.isArray(value) ? value : [value];
    return (
      <>
        {ids
          .map((id) => {
            const item = workspace[reference].find((x) => x.id === id) as
              | { name?: string; title?: string }
              | undefined;
            return item?.name || item?.title || String(id);
          })
          .join(' · ') || '—'}
      </>
    );
  }
  if (Array.isArray(value) && !value.length)
    return <span className="muted">—</span>;
  if (Array.isArray(value))
    return (
      <>
        {value.map((v, i) => (
          <div key={i}>
            <Value field={field} value={v} workspace={workspace} zone={zone} />
          </div>
        ))}
      </>
    );
  if (typeof value === 'object')
    return (
      <dl className="conflict-values">
        {Object.entries(value).map(([k, v]) => (
          <div key={k}>
            <dt>{labels[k] || k}</dt>
            <dd>
              <Value field={k} value={v} workspace={workspace} zone={zone} />
            </dd>
          </div>
        ))}
      </dl>
    );
  if (
    (field.endsWith('At') || field === 'start' || field === 'end') &&
    typeof value === 'string' &&
    /^\d{4}-\d{2}-\d{2}T/.test(value) &&
    Number.isFinite(Date.parse(value))
  )
    return (
      <>
        {localInput(value, zone, true).replace('T', ' ')} · {zone}
      </>
    );
  if (field === 'color' && typeof value === 'string')
    return (
      <>
        <span className="conflict-swatch" style={{ backgroundColor: value }} />{' '}
        {value}
      </>
    );
  if (typeof value === 'boolean') return <>{value ? tr('是') : tr('否')}</>;
  const scalar =
    typeof value === 'string'
      ? value
      : typeof value === 'number'
        ? value.toString()
        : '';
  return <>{conflictScalarLabel(field, scalar, tr)}</>;
}
export function ConflictCandidate({
  value,
  conflict,
  workspace,
  zone,
}: {
  value: unknown;
  conflict: Conflict;
  workspace: Workspace;
  zone: string;
}) {
  const { tr } = useI18n();
  const labels = conflictFieldLabels(tr);
  if (!value) return <p>{tr('此版本不包含这条数据')}</p>;
  return (
    <dl className="conflict-values">
      {reviewFields(conflict).map((key) => (
        <div
          key={key}
          className={
            canonical(
              (conflict.local as Record<string, unknown> | null)?.[key],
            ) !==
            canonical(
              (conflict.remote as Record<string, unknown> | null)?.[key],
            )
              ? 'conflict-changed'
              : undefined
          }
        >
          <dt>{labels[key] || key}</dt>
          <dd>
            <Value
              field={key}
              value={(value as Record<string, unknown>)[key]}
              workspace={workspace}
              zone={zone}
            />
          </dd>
        </div>
      ))}
    </dl>
  );
}
export function ConflictReview({
  conflict,
  state,
  zone,
  onClose,
  onSave,
}: {
  conflict: Conflict;
  state: LocalState;
  zone: string;
  onClose: () => void;
  onSave: (
    id: string,
    decision: Resolution,
    expected: string,
  ) => Promise<boolean>;
}) {
  const { tr, message } = useI18n();
  const labels = conflictFieldLabels(tr);
  const [original] = useState(() => clone(conflict));
  const [group] = useState(() =>
    clone(conflictGroup(state.conflicts, conflict)),
  );
  const [expected] = useState(() =>
    conflictSnapshot(state.conflicts, conflict),
  );
  const [mode, setMode] = useState<Side | 'merge' | ''>('');
  const [fields, setFields] = useState<Record<string, Side>>({});
  const [text, setText] = useState<string | undefined>();
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const decision = useMemo<Resolution | null>(
    () => (mode === 'merge' ? { fields, text } : mode || null),
    [mode, fields, text],
  );
  const { preview, problem } = useMemo(() => {
    if (!decision) return { preview: null, problem: '' };
    try {
      return {
        preview: conflictPreview(state, original.id, decision, expected),
        problem: '',
      };
    } catch (e) {
      return { preview: null, problem: message(e) };
    }
  }, [state, original.id, decision, expected, message]);
  const w = state.workspace,
    keys = reviewFields(original);
  const changed = keys.filter(
    (k) =>
      canonical((original.local as Record<string, unknown> | null)?.[k]) !==
      canonical((original.remote as Record<string, unknown> | null)?.[k]),
  );
  return (
    <EditorDialog
      open
      value={JSON.stringify({ mode, fields, text })}
      busy={busy}
      onClose={onClose}
    >
      <DialogContent
        closeLabel={tr('关闭')}
        className="editor-dialog conflict-review-dialog"
      >
        <DialogTitle>{tr('比较并解决冲突')}</DialogTitle>
        <DialogDescription>
          {tr('先比较双方修改，再预览保存结果。未确认前，双方候选都会保留。')}
        </DialogDescription>
        <strong>
          <ConflictName conflict={original} />
        </strong>
        {original.groupId && (
          <p>{tr('这些记录属于同一次拆分或合并，将整组保留所选版本。')}</p>
        )}
        <div className="conflict-options">
          {(['local', 'remote'] as const).map((side) => (
            <div key={side}>
              <h3>{side === 'local' ? tr('本机版本') : tr('仓库版本')}</h3>
              {original.groupId ? (
                <EntryConflictPreview
                  entries={group.map((c) => c[side] as Entry).filter(Boolean)}
                  workspace={w}
                  zone={zone}
                />
              ) : (
                <ConflictCandidate
                  conflict={original}
                  value={original[side]}
                  workspace={w}
                  zone={zone}
                />
              )}
            </div>
          ))}
        </div>
        {!!original.previousLocal?.length && (
          <details>
            <summary>
              {tr('先前本机候选（')}
              {original.previousLocal.length}）
            </summary>
            {original.previousLocal.map((v, i) => (
              <ConflictCandidate
                key={i}
                value={v}
                conflict={original}
                workspace={w}
                zone={zone}
              />
            ))}
          </details>
        )}
        <fieldset className="button-row" aria-label={tr('解决方式')}>
          {(
            [
              'local',
              'remote',
              ...(canMergeFields(original) ? ['merge'] : []),
            ] as const
          ).map((m) => (
            <Button
              key={m}
              type="button"
              variant={mode === m ? 'default' : 'outline'}
              aria-pressed={mode === m}
              onClick={() => setMode(m as typeof mode)}
            >
              {m === 'local'
                ? tr('保留本机版本')
                : m === 'remote'
                  ? tr('保留仓库版本')
                  : tr('逐字段合并')}
            </Button>
          ))}
        </fieldset>
        {!canMergeFields(original) && (
          <p className="microcopy">
            {tr('删除、身份变化或整组整理冲突需要选择完整版本。')}
          </p>
        )}
        {mode === 'merge' && (
          <section className="conflict-fields">
            <h3>{tr('选择要保留的修改')}</h3>
            {changed.map((key) => {
              const auto = fieldDecision(original, key);
              const noteText =
                key === 'text' && original.collection === 'notes';
              return (
                <fieldset key={key}>
                  <legend>{labels[key] || key}</legend>
                  <div className="button-row">
                    {(['local', 'remote'] as const).map((side) => (
                      <label key={side}>
                        <input
                          type="radio"
                          name={'field-' + key}
                          checked={
                            fields[key] === side &&
                            !(noteText && text !== undefined)
                          }
                          onChange={() => {
                            setFields({ ...fields, [key]: side });
                            if (noteText) setText(undefined);
                          }}
                        />{' '}
                        {side === 'local' ? tr('本机') : tr('仓库')}
                      </label>
                    ))}
                    {auto.resolved && (
                      <label>
                        <input
                          type="radio"
                          name={'field-' + key}
                          checked={
                            !fields[key] && !(noteText && text !== undefined)
                          }
                          onChange={() => {
                            const next = { ...fields };
                            delete next[key];
                            setFields(next);
                            if (noteText) setText(undefined);
                          }}
                        />{' '}
                        {tr('自动合并')}
                      </label>
                    )}
                  </div>
                  {noteText && (
                    <>
                      <Button
                        variant="outline"
                        disabled={text !== undefined}
                        onClick={() =>
                          setText(
                            [
                              String((original.local as { text: string }).text),
                              String(
                                (original.remote as { text: string }).text,
                              ),
                            ].join('\n\n'),
                          )
                        }
                      >
                        {tr('拼接双方文字并编辑')}
                      </Button>
                      <label className="conflict-note-label">
                        {tr('手工整理文字')}
                        <Textarea
                          rows={8}
                          value={text ?? ''}
                          placeholder={tr('在此输入最终要保存的完整文字')}
                          onChange={(e) => setText(e.target.value)}
                        />
                      </label>
                      <p className="microcopy">
                        {tr(
                          '填写后将以此处完整文字为准；上方保留双方原文供参考。',
                        )}
                      </p>
                    </>
                  )}
                  {original.base != null && (
                    <details>
                      <summary>{tr('共同原始版本')}</summary>
                      <Value
                        field={key}
                        value={(original.base as Record<string, unknown>)[key]}
                        workspace={w}
                        zone={zone}
                      />
                    </details>
                  )}
                </fieldset>
              );
            })}
          </section>
        )}
        {problem && (
          <p role="alert" className="error-text">
            {problem}
          </p>
        )}
        {preview && (
          <section className="conflict-result">
            <h3>{tr('保存结果预览')}</h3>
            {original.groupId ? (
              <EntryConflictPreview
                entries={preview.entries.filter((e) =>
                  group.some((c) => c.entityId === e.id),
                )}
                workspace={preview}
                zone={zone}
              />
            ) : (
              <ConflictCandidate
                conflict={original}
                value={
                  original.collection === 'preferences'
                    ? preview.preferences
                    : preview[original.collection].find(
                        (e) => e.id === original.entityId,
                      )
                }
                workspace={preview}
                zone={zone}
              />
            )}
          </section>
        )}
        {error && (
          <p role="alert" className="error-text">
            {error}
          </p>
        )}
        <div className="editor-actions">
          <EditorCancel disabled={busy} />
          <Button
            disabled={busy || !preview || !decision}
            onClick={async () => {
              if (!decision) return;
              setBusy(true);
              setError('');
              try {
                if (await onSave(original.id, decision, expected)) onClose();
                else
                  setError(
                    tr('当前内容已变化，新的本机候选已保留，请重新查看后选择'),
                  );
              } catch (e) {
                setError(message(e));
              } finally {
                setBusy(false);
              }
            }}
          >
            {tr('确认保存结果')}
          </Button>
        </div>
      </DialogContent>
    </EditorDialog>
  );
}

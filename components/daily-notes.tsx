'use client';
import { run as runOperation } from '@/lib/operation';
import { EditorDialog, EditorCancel } from '@/components/editor-dialog';
import { useUnsavedWarning } from '@/hooks/use-unsaved-warning';
import { useI18n } from '@/components/i18n-provider';
import { useMemo, useState } from 'react';
import {
  NotebookPen,
  Search,
  Pencil,
  Trash2,
  RotateCcw,
  Download,
  Plus,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  DialogContent,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog';
import { Field } from '@/components/timeflow-controls';
import {
  addNoteProgram,
  updateNoteProgram,
  listNotes,
  notesText,
} from '@/lib/notes';
import {
  canonical,
  clone,
  timeLabel,
  type DailyNote,
  type Workspace,
} from '@/lib/core';
import type { LocalState } from '@/lib/browser-store';

type Props = {
  focusRequest?: { id?: string; date?: string; all?: boolean } | null;
  state: LocalState;
  today: string;
  zone: string;
  change: (
    fn: (w: Workspace, s: LocalState) => void | Promise<void>,
    message?: string,
  ) => Promise<unknown>;
  exportText: (name: string, text: string, type: string) => void;
  showConflicts: (entityId?: string) => void;
};
export function DailyNotes({
  focusRequest,
  state,
  today,
  zone,
  change,
  exportText,
  showConflicts,
}: Props) {
  const { tr, message: localizeMessage } = useI18n();

  const [text, setText] = useState(''),
    [draftDate, setDraftDate] = useState('');
  useUnsavedWarning(!!text.trim());
  const [view, setView] = useState('today'),
    [search, setSearch] = useState(''),
    [filterDate, setFilterDate] = useState('');
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const [editing, setEditing] = useState<DailyNote | null>(null);
  const [editText, setEditText] = useState(''),
    [editDate, setEditDate] = useState('');
  const [limit, setLimit] = useState(50);
  const [handledFocus, setHandledFocus] = useState<Props['focusRequest']>(null);
  if (focusRequest !== handledFocus) {
    setHandledFocus(focusRequest);
    if (focusRequest?.all) {
      setView('all');
      setFilterDate('');
      setSearch('');
    }
    if (focusRequest?.date) {
      setView('all');
      setFilterDate(focusRequest.date);
      setSearch('');
      // Keep an existing unsaved note and its date intact when returning here.
      if (!text.trim()) setDraftDate(focusRequest.date);
    }
    const note = state.workspace.notes.find((n) => n.id === focusRequest?.id);
    if (note) {
      setError('');
      setEditing(clone(note));
      setEditText(note.text);
      setEditDate(note.date);
    }
  }
  const notes = useMemo(
    () =>
      listNotes(state.workspace, {
        date: view === 'today' ? today : filterDate || undefined,
        search,
        deleted: view === 'deleted',
      }),
    [state.workspace, view, today, filterDate, search],
  );
  const groups = new Map<string, DailyNote[]>();
  for (const n of notes.slice(0, limit))
    groups.set(n.date, [...(groups.get(n.date) || []), n]);
  const filterKey = JSON.stringify([view, filterDate, search]);
  const [previousFilter, setPreviousFilter] = useState(filterKey);
  if (previousFilter !== filterKey) {
    setPreviousFilter(filterKey);
    setLimit(50);
  }
  const locked = (id: string) =>
    state.conflicts.some((c) => c.collection === 'notes' && c.entityId === id);
  async function run(fn: () => Promise<unknown>) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : tr('保存失败'));
    } finally {
      setBusy(false);
    }
  }
  async function save() {
    const date = draftDate || today;
    await change(async (w, s) => {
      await runOperation(addNoteProgram(w, date, text, s.deviceId));
    }, tr('随手记已保存到本机，自动同步沿用工作区设置'));
    setText('');
    setSearch('');
    setView(date === today ? 'today' : 'all');
    setFilterDate(date === today ? '' : date);
  }
  async function patch(
    note: DailyNote,
    value: Partial<Pick<DailyNote, 'text' | 'date' | 'deletedAt'>>,
    message: string,
  ) {
    await change(async (w) => {
      if (canonical(w.notes.find((n) => n.id === note.id)) !== canonical(note))
        throw new Error(
          tr(
            '这条随手记已在其他位置修改，你的输入尚未覆盖新版本。请复制当前文字后重新打开。',
          ),
        );
      await runOperation(updateNoteProgram(w, note.id, value));
    }, message);
  }
  return (
    <div className="notes-workspace">
      <section className="panel note-composer">
        <div className="panel-title">
          <h2>
            <NotebookPen size={20} />
            {tr('记点什么')}
          </h2>
          <div className="note-date-controls">
            <Input
              type="date"
              aria-label={tr('随手记日期')}
              value={draftDate || today}
              disabled={busy}
              onChange={(e) => setDraftDate(e.target.value)}
            />
            <Button
              variant="ghost"
              disabled={busy}
              onClick={() => setDraftDate('')}
            >
              {tr('今天')}
            </Button>
          </div>
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void run(save);
          }}
        >
          <Textarea
            aria-label={tr('随手记内容')}
            placeholder={tr('一个想法、一段文字，或者稍后要用的信息……')}
            value={text}
            disabled={busy}
            required
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (
                !e.nativeEvent.isComposing &&
                (e.metaKey || e.ctrlKey) &&
                e.key === 'Enter' &&
                text.trim() &&
                !busy
              ) {
                e.preventDefault();
                void run(save);
              }
            }}
          />
          <div className="note-compose-footer">
            <span className="muted">
              {tr('纯文字 · 按工作区设置同步 · Ctrl / ⌘ + Enter 保存')}
            </span>
            <Button
              className="primary"
              type="submit"
              disabled={busy || !text.trim()}
            >
              <Plus size={16} />
              {busy ? tr('正在保存…') : tr('保存一条')}
            </Button>
          </div>
        </form>
      </section>
      {error && !editing && (
        <p role="alert" className="form-error">
          {localizeMessage(error)}
        </p>
      )}
      <div className="note-history-toolbar">
        <Tabs
          value={view}
          onValueChange={(v) => {
            setView(String(v));
            setFilterDate('');
          }}
        >
          <TabsList>
            <TabsTrigger value="today">{tr('今天')}</TabsTrigger>
            <TabsTrigger value="all">{tr('全部随手记')}</TabsTrigger>
            <TabsTrigger value="deleted">{tr('回收站')}</TabsTrigger>
          </TabsList>
        </Tabs>
        <Button
          variant="outline"
          disabled={!notes.length}
          onClick={() =>
            exportText(
              'lifelog-notes-' +
                (view === 'today' ? today : filterDate || 'all') +
                '.txt',
              notesText(notes),
              'text/plain;charset=utf-8',
            )
          }
        >
          <Download size={16} />
          {tr('导出文字')}
        </Button>
      </div>
      <div className="note-filters">
        <div className="note-search">
          <Search size={17} />
          <Input
            aria-label={tr('搜索随手记')}
            placeholder={tr('搜索文字内容')}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <Input
          type="date"
          aria-label={tr('按日期查找随手记')}
          value={view === 'today' ? today : filterDate}
          onChange={(e) => {
            if (view === 'today') setView('all');
            setFilterDate(e.target.value);
          }}
        />
        {(search || filterDate) && (
          <Button
            variant="ghost"
            onClick={() => {
              setSearch('');
              setFilterDate('');
              setView(view === 'deleted' ? 'deleted' : 'all');
            }}
          >
            {tr('清除筛选')}
          </Button>
        )}
        <span className="muted">
          {tr('随手记数量', { count: notes.length })}
        </span>
      </div>
      <div className="note-history">
        {[...groups].map(([date, items]) => (
          <section key={date} className="note-day">
            <h2>
              {date}
              {date === today && <span>{tr('今天')}</span>}
            </h2>
            <div className="note-day-items">
              {items.map((note) => (
                <article key={note.id} className="panel note-card">
                  <p className="note-body">{note.text}</p>
                  <div className="note-card-footer">
                    <span className="muted">
                      {timeLabel(note.createdAt, zone)} {tr(' 记录')}
                      {note.updatedAt !== note.createdAt ? tr(' · 已编辑') : ''}
                    </span>
                    <div className="note-actions">
                      {locked(note.id) ? (
                        <Button
                          variant="outline"
                          onClick={() => showConflicts(note.id)}
                        >
                          {tr('处理同步冲突')}
                        </Button>
                      ) : note.deletedAt ? (
                        <Button
                          variant="ghost"
                          disabled={busy}
                          onClick={() =>
                            void run(() =>
                              patch(
                                note,
                                { deletedAt: null },
                                tr('随手记已恢复'),
                              ),
                            )
                          }
                        >
                          <RotateCcw size={16} />
                          {tr('恢复')}
                        </Button>
                      ) : (
                        <>
                          <Button
                            variant="ghost"
                            disabled={busy}
                            onClick={() => {
                              setError('');
                              setEditing(clone(note));
                              setEditText(note.text);
                              setEditDate(note.date);
                            }}
                          >
                            <Pencil size={16} />
                            {tr('编辑')}
                          </Button>
                          <Button
                            variant="ghost"
                            disabled={busy}
                            onClick={() =>
                              void run(() =>
                                patch(
                                  note,
                                  { deletedAt: new Date().toISOString() },
                                  tr('随手记已移入回收站'),
                                ),
                              )
                            }
                            aria-label={tr('删除随手记')}
                          >
                            <Trash2 size={16} />
                          </Button>
                        </>
                      )}
                    </div>
                  </div>
                </article>
              ))}
            </div>
          </section>
        ))}
        {!notes.length && (
          <section className="panel note-empty">
            <NotebookPen size={30} />
            <h2>
              {search || filterDate
                ? tr('没有找到匹配的随手记')
                : view === 'deleted'
                  ? tr('回收站是空的')
                  : tr('留下一点今天的想法')}
            </h2>
            <p>{tr('每条文字都按日期保存，以后可以搜索或按天回看。')}</p>
          </section>
        )}
        {notes.length > limit && (
          <Button variant="outline" onClick={() => setLimit(limit + 50)}>
            {tr('查看更多，剩余 {{count}} 条', { count: notes.length - limit })}
          </Button>
        )}
      </div>
      <EditorDialog
        open={!!editing}
        value={JSON.stringify({ editText, editDate })}
        busy={busy}
        onClose={() => setEditing(null)}
      >
        <DialogContent
          closeLabel={tr('关闭')}
          className="editor-dialog note-editor"
        >
          <DialogTitle>
            {editing?.deletedAt ? tr('回收站') : tr('编辑随手记')}
          </DialogTitle>
          <DialogDescription>
            {editing?.deletedAt
              ? tr('这条随手记已删除，恢复后可继续编辑。')
              : tr('保留原来的文字格式，也可以调整归属日期。')}
          </DialogDescription>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (editing)
                void run(async () => {
                  await patch(
                    editing,
                    editing.deletedAt
                      ? { deletedAt: null }
                      : { text: editText, date: editDate },
                    editing.deletedAt ? tr('已恢复') : tr('随手记已更新'),
                  );
                  setEditing(null);
                });
            }}
          >
            <fieldset disabled={busy} aria-busy={busy}>
              <Field label={tr('日期')}>
                <Input
                  type="date"
                  required
                  disabled={busy}
                  value={editDate}
                  readOnly={!!editing?.deletedAt}
                  onChange={(e) => setEditDate(e.target.value)}
                />
              </Field>
              <Field label={tr('文字')}>
                <Textarea
                  // oxlint-disable-next-line jsx-a11y/no-autofocus -- Focus the primary field only inside a user-opened dialog; the dialog restores prior focus.
                  autoFocus
                  required
                  disabled={busy}
                  value={editText}
                  readOnly={!!editing?.deletedAt}
                  onChange={(e) => setEditText(e.target.value)}
                />
              </Field>
              {error && (
                <p role="alert" className="form-error">
                  {localizeMessage(error)}
                </p>
              )}
              <div className="form-footer">
                <EditorCancel disabled={busy} />
                <Button
                  type="submit"
                  className="primary"
                  disabled={busy || !editText.trim()}
                >
                  {busy
                    ? tr('正在保存…')
                    : editing?.deletedAt
                      ? tr('恢复')
                      : tr('保存修改')}
                </Button>
              </div>
            </fieldset>
          </form>
        </DialogContent>
      </EditorDialog>
    </div>
  );
}

'use client';
import type { ReactNode } from 'react';
import {
  Download,
  List,
  Plus,
  RotateCcw,
  Search,
  Shapes,
  Tag as TagIcon,
} from 'lucide-react';
import { useI18n } from '@/components/i18n-provider';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Picker } from '@/components/timeflow-controls';
import { MobileRecordList } from '@/components/mobile-record-list';
import { EmptyState as Empty } from '@/components/empty-state';
import {
  clone,
  csv,
  dateKey,
  timeLabel,
  type Category,
  type Entry,
} from '@/lib/core';
import type { LocalState } from '@/lib/local-state';
import type { OrganizerRequest } from '@/components/entry-organizer';
import type { EntryAction } from '@/components/entry-actions';
import type { EntryEditor } from '@/hooks/use-entry-editor';
import type { RecordsView } from '@/hooks/use-records-view';

export function RecordsWorkspace({
  state,
  isMobile,
  busy,
  zone,
  now,
  view,
  categoryFilterOptions,
  change,
  action,
  openEntry,
  openRecords,
  exportFile,
  setOrganizer,
  cat,
  taskLink,
  rowActions,
  entryActions,
}: {
  state: LocalState;
  isMobile: boolean;
  busy: boolean;
  zone: string;
  now: number;
  view: RecordsView;
  categoryFilterOptions: { value: string; label: string; icon?: ReactNode }[];
  change: import('@/lib/entry-transaction').WorkspaceChange;
  action: (fn: () => Promise<unknown>) => Promise<void>;
  openEntry: EntryEditor['openEntry'];
  openRecords: (
    category?: string,
    tag?: string,
    range?: { from: string; to: string } | null,
  ) => void;
  exportFile: (name: string, contents: string, type?: string) => void;
  setOrganizer: (request: OrganizerRequest) => void;
  cat: (id: string | null) => Category | undefined;
  taskLink: (entry: Entry) => ReactNode;
  rowActions: (entry: Entry) => ReactNode;
  entryActions: (entry: Entry) => EntryAction[];
}) {
  const { tr, duration, categoryPath } = useI18n();
  const w = state.workspace;
  const {
    search,
    setSearch,
    recordMode,
    setRecordMode,
    recordRange,
    setRecordRange,
    recordCategory,
    setRecordCategory,
    recordTag,
    setRecordTag,
    selectingRecords,
    setSelectingRecords,
    entrySelection,
    setEntrySelection,
    recordBounds,
    records,
    recordFilterKey,
    setShownRecords,
    recordLimit,
  } = view;
  return (
    <>
      <div className="entry-organizer-toolbar">
        {isMobile && recordMode !== 'trash' && !selectingRecords && (
          <Button variant="outline" onClick={() => setSelectingRecords(true)}>
            <List size={16} />
            {tr('选择记录')}
          </Button>
        )}
        {recordMode !== 'trash' && (!isMobile || selectingRecords) && (
          <>
            <Button
              variant="outline"
              onClick={() =>
                setEntrySelection(
                  records
                    .slice(0, recordLimit)
                    .filter((e) => e.endedAt && !e.deletedAt)
                    .slice(0, 100)
                    .map((e) => e.id),
                )
              }
            >
              {tr('选择当前显示记录（最多 100 条）')}
            </Button>
            <span>
              {tr('已选 {{count}} 条', { count: entrySelection.length })}
            </span>
            <Button
              variant="outline"
              disabled={!entrySelection.length}
              onClick={() =>
                setOrganizer({
                  kind: 'bulk',
                  entries: clone(
                    w.entries.filter((e) => entrySelection.includes(e.id)),
                  ),
                  workspaceId: w.manifest.workspaceId,
                })
              }
            >
              {tr('批量整理')}
            </Button>
            <Button
              variant="outline"
              disabled={entrySelection.length < 2}
              onClick={() =>
                setOrganizer({
                  kind: 'merge',
                  entries: clone(
                    w.entries.filter((e) => entrySelection.includes(e.id)),
                  ),
                  workspaceId: w.manifest.workspaceId,
                })
              }
            >
              {tr('合并记录')}
            </Button>
            {(entrySelection.length > 0 || (isMobile && selectingRecords)) && (
              <Button
                variant="ghost"
                onClick={() => {
                  setEntrySelection([]);
                  setSelectingRecords(false);
                }}
              >
                {tr('取消选择')}
              </Button>
            )}
          </>
        )}
        {state.entryUndo?.workspaceId === w.manifest.workspaceId && (
          <Button
            variant="outline"
            onClick={() =>
              void action(async () => {
                const { undoEntryEdit } = await import('@/lib/entry-organizer');
                await change(
                  (ws, s) => {
                    if (
                      !s.entryUndo ||
                      s.entryUndo.at !== state.entryUndo?.at ||
                      s.entryUndo.after[0]?.id !== state.entryUndo?.after[0]?.id
                    )
                      throw new Error(
                        tr(
                          '这条记录已在其他位置修改，请关闭后重新打开，避免覆盖',
                        ),
                      );
                    return undoEntryEdit(ws, s);
                  },
                  tr('已撤销上次整理'),
                  false,
                  false,
                  { ids: state.entryUndo?.after.map((e) => e.id) },
                );
              })
            }
          >
            <RotateCcw size={15} />
            {state.entryUndo?.kind === 'switch'
              ? tr('撤销切换')
              : state.entryUndo?.kind === 'edit' ||
                  state.entryUndo?.kind === 'manual'
                ? tr('撤销上次保存')
                : tr('撤销上次整理')}
          </Button>
        )}
      </div>
      <div className="section-toolbar records-toolbar">
        <div className="searchbox">
          <Search size={17} />
          <Input
            aria-label={tr('搜索记录')}
            placeholder={tr('搜索记录内容…')}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <Picker
          label={tr('筛选分类')}
          value={recordCategory}
          onChange={setRecordCategory}
          options={[
            {
              value: 'all',
              label: tr('所有分类'),
              icon: <Shapes size={16} />,
            },
            ...categoryFilterOptions.filter((x) => x.value !== 'all'),
          ]}
        />
        <Picker
          label={tr('筛选标签')}
          icon={<TagIcon size={16} />}
          value={recordTag}
          onChange={setRecordTag}
          options={[
            { value: 'all', label: tr('所有标签') },
            ...w.tags.map((t) => ({ value: t.id, label: '#' + t.name })),
          ]}
        />
        <Picker
          label={tr('记录状态')}
          icon={<List size={16} />}
          value={recordMode}
          onChange={(value) => {
            setRecordMode(value);
            setRecordRange(null);
          }}
          options={[
            { value: 'active', label: tr('全部记录') },
            { value: 'incomplete', label: tr('待补充') },
            { value: 'trash', label: tr('回收站') },
          ]}
        />
        <Button className="primary" onClick={() => openEntry()}>
          <Plus size={16} />
          {tr('补记')}
        </Button>
      </div>
      {(recordRange ||
        recordCategory !== 'all' ||
        recordTag !== 'all' ||
        search ||
        recordMode !== 'active') && (
        <div className="filter-summary">
          <span>
            {recordRange
              ? recordRange.from +
                tr(' 至 ') +
                recordRange.to +
                tr(' · 已结束记录')
              : tr('全部日期')}
            {recordCategory !== 'all'
              ? ' · ' +
                categoryPath(
                  w,
                  recordCategory === 'none' ? null : recordCategory,
                )
              : ''}
            {recordTag !== 'all'
              ? ' · #' + w.tags.find((t) => t.id === recordTag)?.name
              : ''}
          </span>
          <Button variant="link" onClick={() => openRecords()}>
            {tr('清除筛选')}
          </Button>
        </div>
      )}
      <section className="panel records-panel">
        <div className="panel-title">
          <h2>
            {recordMode === 'trash' ? tr('回收站') : tr('记录明细')}{' '}
            <span className="subtle-count">{records.length}</span>
          </h2>
          <Button
            variant="outline"
            onClick={() =>
              exportFile(
                'lifelog-filtered.csv',
                csv(w, records, zone),
                'text/csv;charset=utf-8',
              )
            }
          >
            <Download size={15} />
            {recordRange ? tr('导出完整记录 CSV') : tr('导出筛选结果')}
          </Button>
        </div>
        {recordRange && (
          <p className="microcopy">
            {tr(
              '列表显示所选范围内时长；导出保留每条记录的完整起止时间和时长。',
            )}
          </p>
        )}
        {records.length ? (
          isMobile ? (
            <MobileRecordList
              entries={records.slice(0, recordLimit)}
              workspace={w}
              zone={zone}
              now={now}
              bounds={recordBounds}
              selection={
                selectingRecords && recordMode !== 'trash'
                  ? entrySelection
                  : null
              }
              toggle={(id, checked) =>
                setEntrySelection((ids) =>
                  checked ? [...ids, id] : ids.filter((value) => value !== id),
                )
              }
              open={openEntry}
              actions={entryActions}
              busy={busy}
              links={taskLink}
              category={setRecordCategory}
              tag={setRecordTag}
            />
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  {recordMode !== 'trash' && (
                    <TableHead>
                      <span className="sr-only">{tr('选择记录')}</span>
                    </TableHead>
                  )}
                  <TableHead>{tr('日期与时段')}</TableHead>
                  <TableHead>{tr('做了什么')}</TableHead>
                  <TableHead>{tr('分类')}</TableHead>
                  <TableHead>
                    {recordRange ? tr('范围内时长') : tr('投入时长')}
                  </TableHead>
                  <TableHead>
                    <span className="sr-only">{tr('操作')}</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {records.slice(0, recordLimit).map((e) => (
                  <TableRow key={e.id}>
                    {recordMode !== 'trash' && (
                      <TableCell>
                        <input
                          type="checkbox"
                          aria-label={tr('选择记录 {{text}}', {
                            text: e.description || timeLabel(e.startedAt, zone),
                          })}
                          disabled={
                            !e.endedAt ||
                            (!entrySelection.includes(e.id) &&
                              entrySelection.length >= 100)
                          }
                          checked={entrySelection.includes(e.id)}
                          onChange={(event) =>
                            setEntrySelection((ids) =>
                              event.target.checked
                                ? [...ids, e.id]
                                : ids.filter((id) => id !== e.id),
                            )
                          }
                        />
                      </TableCell>
                    )}
                    <TableCell>
                      <div>{dateKey(e.startedAt, zone)}</div>
                      <div className="muted">
                        {timeLabel(e.startedAt, zone)} —{' '}
                        {e.endedAt ? timeLabel(e.endedAt, zone) : tr('进行中')}
                      </div>
                    </TableCell>
                    <TableCell className="record-content">
                      <div>{e.description || tr('待补充内容')}</div>
                      <div className="entry-meta">
                        {taskLink(e)}
                        {e.tagIds.map((id) => (
                          <button
                            className="tag-chip"
                            key={id}
                            onClick={() => setRecordTag(id)}
                          >
                            #{w.tags.find((t) => t.id === id)?.name}
                          </button>
                        ))}
                      </div>
                    </TableCell>
                    <TableCell>
                      <button
                        className="category-badge"
                        onClick={() =>
                          setRecordCategory(e.categoryId || 'none')
                        }
                        style={{
                          color: cat(e.categoryId)?.color,
                          background:
                            (cat(e.categoryId)?.color || '#9aa4b7') + '12',
                        }}
                      >
                        {categoryPath(w, e.categoryId)}
                      </button>
                    </TableCell>
                    <TableCell>
                      {duration(
                        recordBounds
                          ? Math.max(
                              0,
                              Math.min(
                                recordBounds.end,
                                e.endedAt ? Date.parse(e.endedAt) : now,
                              ) -
                                Math.max(
                                  recordBounds.start,
                                  Date.parse(e.startedAt),
                                ),
                            )
                          : (e.endedAt ? Date.parse(e.endedAt) : now) -
                              Date.parse(e.startedAt),
                      )}
                    </TableCell>
                    <TableCell>{rowActions(e)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )
        ) : (
          <Empty
            title={tr('这里还没有记录')}
            text={tr('试试其他筛选条件，或新增一段时间记录。')}
          />
        )}
        {records.length > recordLimit && (
          <div className="p-4">
            <Button
              variant="outline"
              onClick={() =>
                setShownRecords({
                  key: recordFilterKey,
                  limit: recordLimit + 100,
                })
              }
            >
              {tr('继续显示记录（已显示 ')}
              {recordLimit} / {records.length}）
            </Button>
          </div>
        )}
      </section>
    </>
  );
}

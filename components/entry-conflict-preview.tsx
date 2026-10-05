import { useI18n } from './i18n-provider';
import { localInput, type Entry, type Workspace } from '@/lib/core';
export function EntryConflictPreview({
  entries,
  workspace,
  zone,
}: {
  entries: Entry[];
  workspace: Workspace;
  zone: string;
}) {
  const { tr, duration, categoryPath } = useI18n();
  const active = entries
    .filter((e) => e && !e.deletedAt)
    .sort((a, b) => Date.parse(a.startedAt) - Date.parse(b.startedAt));
  return (
    <div className="entry-edit-preview">
      <p>{tr('有效记录：{{count}} 条', { count: active.length })}</p>
      <ul className="entry-edit-list">
        {active.map((e) => (
          <li key={e.id}>
            <strong>{e.description || tr('待补充内容')}</strong>
            <div>
              <span className="entry-edit-instant">
                {localInput(e.startedAt, zone, true).replace('T', ' ')}
              </span>{' '}
              →{' '}
              <span className="entry-edit-instant">
                {e.endedAt
                  ? localInput(e.endedAt, zone, true).replace('T', ' ')
                  : tr('进行中')}
              </span>
            </div>
            <div>
              {categoryPath(workspace, e.categoryId)} ·{' '}
              {e.endedAt
                ? duration(Date.parse(e.endedAt) - Date.parse(e.startedAt))
                : tr('进行中')}
            </div>
            <div>
              {e.tagIds
                .map(
                  (id) =>
                    '#' +
                    (workspace.tags.find((tag) => tag.id === id)?.name || id),
                )
                .join(' ')}
            </div>
            {e.projectId && (
              <div>
                {tr('长期任务')}：
                {workspace.projects?.find((p) => p.id === e.projectId)?.name ||
                  e.projectId}
              </div>
            )}
            {e.taskId && (
              <div>
                {tr('待办任务')}：
                {workspace.tasks?.find((t) => t.id === e.taskId)?.title ||
                  e.taskId}
              </div>
            )}
            {e.planId && (
              <div>
                {tr('日程')}：
                {workspace.plans?.find((p) => p.id === e.planId)?.title ||
                  e.planId}
              </div>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

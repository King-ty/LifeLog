'use client';
import { useI18n } from '@/components/i18n-provider';
import { conflictTitle } from '@/lib/conflict-list';
import type { Conflict } from '@/lib/core';
const collectionLabels = (
  tr: ReturnType<typeof useI18n>['tr'],
): Record<string, string> => ({
  entries: tr('时间记录'),
  notes: tr('随手记'),
  categories: tr('分类'),
  tags: tr('标签'),
  tasks: tr('待办'),
  plans: tr('日程'),
  planSeries: tr('重复日程'),
  projects: tr('长期任务'),
  habits: tr('习惯'),
  habitLogs: tr('习惯打卡'),
  templates: tr('活动模板'),
  projectBudgets: tr('周预算'),
  preferences: tr('工作区偏好'),
});
export function ConflictName({ conflict }: { conflict: Conflict }) {
  const { tr } = useI18n();
  return (
    <>
      {collectionLabels(tr)[conflict.collection]} · {conflictTitle(conflict)}
    </>
  );
}

'use client';
import { useState } from 'react';
import { useI18n } from '@/components/i18n-provider';
import {
  addEntry,
  canonical,
  ensureTags,
  localInput,
  rangeBounds,
  updateEntry,
  type Entry,
  type Workspace,
} from '@/lib/core';
import type { LocalState } from '@/lib/local-state';
import {
  overlapDetails,
  resolveEntryInput,
  unrecordedIntervals,
  wholeMinuteInterval,
  type TimeInterval,
} from '@/lib/entry-intervals';
import { getPlan, materializePlan } from '@/lib/recurrence';
import { tagNames } from '@/lib/tag-names';

export type EntryForm = {
  projectId: string;
  displayZone: string;
  description: string;
  taskId: string;
  planId: string;
  habitId: string;
  start: string;
  end: string;
  categoryId: string;
  tags: string;
};

const emptyForm = (): EntryForm => ({
  projectId: 'none',
  displayZone: 'UTC',
  description: '',
  taskId: 'none',
  planId: 'none',
  habitId: 'none',
  start: '',
  end: '',
  categoryId: 'none',
  tags: '',
});

export function useEntryEditor({
  workspace: w,
  zone,
  today,
  now,
  page,
  selectedDate,
  busy,
  setBusy,
  change,
  action,
  notify,
  clearRunningDraft,
}: {
  workspace: Workspace | undefined;
  zone: string;
  today: string;
  now: number;
  page: string;
  selectedDate: string;
  busy: boolean;
  setBusy: (value: boolean) => void;
  change: (
    fn: (workspace: Workspace, state: LocalState) => void,
    message?: string,
  ) => Promise<LocalState>;
  action: (fn: () => Promise<unknown>) => Promise<void>;
  notify: (text: string, error?: boolean) => void;
  clearRunningDraft: () => void;
}) {
  const { tr, locale, message: localizeMessage } = useI18n();
  const [editing, setEditing] = useState<Entry | null | undefined>(undefined);
  const [entryForm, setEntryForm] = useState<EntryForm>(emptyForm);
  const [entryDetails, setEntryDetails] = useState(false);
  const [editorZone, setEditorZone] = useState('UTC');
  const [editorInterval, setEditorInterval] = useState<TimeInterval | null>(
    null,
  );
  const [allowOverlap, setAllowOverlap] = useState(false);
  const [formError, setFormError] = useState('');

  function openEntry(
    entry?: Entry,
    start?: string,
    end?: string,
    interval?: TimeInterval,
    taskId?: string,
    planId?: string,
    projectId?: string,
    recordDate?: string,
  ) {
    setEntryDetails(false);
    const selectedPlan = w ? getPlan(w, planId) : undefined;
    let selectedInterval = interval || null;
    if (!entry && !start && !end && w) {
      const date =
        recordDate || (page === 'today' ? selectedDate || today : today);
      const bounds = rangeBounds(date, date, zone);
      if (bounds.start >= now) {
        notify(tr('请选择已经发生的日期和时间'), true);
        return;
      }
      const gap = unrecordedIntervals(w.entries, bounds.start, bounds.end, now)
        .map(wholeMinuteInterval)
        .filter((i): i is TimeInterval => !!i)
        .at(-1);
      const until =
        gap?.end ?? Math.floor(Math.min(bounds.end, now) / 60000) * 60000;
      const from = Math.max(gap?.start ?? bounds.start, until - 3600000);
      selectedInterval = { start: from, end: until };
      start = localInput(from, zone);
      end = localInput(until, zone);
    }
    setEditorZone(zone);
    setEditorInterval(selectedInterval);
    setFormError('');
    setAllowOverlap(false);
    setEditing(entry || null);
    setEntryForm({
      projectId:
        (entry
          ? entry.projectId
          : (projectId ??
            (selectedPlan
              ? selectedPlan.projectId
              : w?.tasks.find((t) => t.id === taskId)?.projectId))) || 'none',
      displayZone: zone,
      description:
        entry?.description ||
        selectedPlan?.title ||
        (taskId ? w?.tasks.find((t) => t.id === taskId)?.title : '') ||
        '',
      taskId: entry?.taskId || taskId || 'none',
      planId: entry?.planId || planId || 'none',
      habitId:
        entry?.habitId ||
        (w?.habits?.some(
          (h) => h.id === selectedPlan?.habitId && h.kind === 'duration',
        )
          ? selectedPlan?.habitId
          : undefined) ||
        'none',
      start: start || localInput(entry?.startedAt || now - 3600000, zone),
      end: end || localInput(entry?.endedAt || now, zone),
      categoryId:
        entry?.categoryId ||
        selectedPlan?.categoryId ||
        (taskId ? w?.tasks.find((t) => t.id === taskId)?.categoryId : null) ||
        'none',
      tags:
        (
          entry?.tagIds ||
          selectedPlan?.tagIds ||
          w?.tasks.find((t) => t.id === taskId)?.tagIds ||
          []
        )
          .map((id) => w?.tags.find((t) => t.id === id)?.name)
          .filter(Boolean)
          .join(', ') || '',
    });
  }

  async function saveEntry() {
    if (busy) return;
    setBusy(true);
    try {
      const formZone = editorZone;
      const startChanged =
        !editing || entryForm.start !== localInput(editing.startedAt, formZone);
      const endChanged =
        !editing ||
        (!!editing.endedAt &&
          entryForm.end !== localInput(editing.endedAt, formZone));
      const from = resolveEntryInput(
        entryForm.start,
        formZone,
        editing?.startedAt ?? editorInterval?.start,
      );
      const to =
        editing && !editing.endedAt
          ? null
          : resolveEntryInput(
              entryForm.end,
              formZone,
              editing?.endedAt ?? editorInterval?.end,
            );
      if (to && Date.parse(from) === Date.parse(to))
        throw new Error(tr('记录时间太短，结束时间至少要比开始时间晚 1 分钟'));
      // Validate overlap before change() so the message stays inline in the
      // dialog instead of also floating over its Save button. change() still
      // re-checks against the latest workspace to guard against races.
      if (
        w &&
        overlapDetails(
          w.entries,
          Date.parse(from),
          to ? Date.parse(to) : Date.now(),
          Date.now(),
          editing?.id,
        ).totalMs &&
        (!editing || startChanged || endChanged) &&
        !allowOverlap
      )
        throw new Error(
          tr('这段时间已有记录；请调整时间，或勾选“允许重叠记录”后保存。'),
        );
      await change((ws, s) => {
        const overlap = overlapDetails(
          ws.entries,
          Date.parse(from),
          to ? Date.parse(to) : Date.now(),
          Date.now(),
          editing?.id,
        );
        if (
          overlap.totalMs &&
          (!editing || startChanged || endChanged) &&
          !allowOverlap
        )
          throw new Error(
            tr('这段时间已有记录；请调整时间，或勾选“允许重叠记录”后保存。'),
          );
        if (entryForm.planId !== 'none') materializePlan(ws, entryForm.planId);
        if (editing) {
          const current = ws.entries.find((e) => e.id === editing.id);
          if (canonical(current) !== canonical(editing))
            throw new Error(
              tr('这条记录已在其他位置修改，请关闭后重新打开，避免覆盖'),
            );
          updateEntry(ws, editing.id, {
            projectId:
              entryForm.projectId === 'none' ? null : entryForm.projectId,
            description: entryForm.description,
            taskId: entryForm.taskId === 'none' ? null : entryForm.taskId,
            planId: entryForm.planId === 'none' ? null : entryForm.planId,
            habitId: entryForm.habitId === 'none' ? null : entryForm.habitId,
            startedAt: from,
            endedAt: to,
            startTimeZone: startChanged ? formZone : editing.startTimeZone,
            endTimeZone: to
              ? endChanged
                ? formZone
                : editing.endTimeZone
              : null,
            categoryId:
              entryForm.categoryId === 'none' ? null : entryForm.categoryId,
            tagIds: ensureTags(ws, tagNames(entryForm.tags)),
          });
        } else
          addEntry(
            ws,
            {
              projectId:
                entryForm.projectId === 'none' ? null : entryForm.projectId,
              description: entryForm.description,
              taskId: entryForm.taskId === 'none' ? null : entryForm.taskId,
              planId: entryForm.planId === 'none' ? null : entryForm.planId,
              habitId: entryForm.habitId === 'none' ? null : entryForm.habitId,
              startedAt: from,
              endedAt: to,
              timeZone: formZone,
              categoryId:
                entryForm.categoryId === 'none' ? null : entryForm.categoryId,
              tags: tagNames(entryForm.tags),
            },
            s.deviceId,
          );
      }, tr('记录已保存'));
      clearRunningDraft();
      setEditing(undefined);
    } catch (e) {
      setFormError(localizeMessage(e));
    } finally {
      setBusy(false);
    }
  }

  function restoreDeletedEntry() {
    return action(async () => {
      if (!editing) return;
      try {
        await change((ws) => {
          const current = ws.entries.find((e) => e.id === editing.id);
          if (canonical(current) !== canonical(editing))
            throw new Error(
              tr('这条记录已在其他位置修改，请关闭后重新打开，避免覆盖'),
            );
          updateEntry(ws, editing.id, { deletedAt: null });
        }, tr('记录已恢复'));
        setEditing(undefined);
      } catch (e) {
        setFormError(localizeMessage(e));
      }
    });
  }

  let editorOverlap = { count: 0, totalMs: 0 };
  const editorTimeChanged =
    !editing ||
    entryForm.start !== localInput(editing.startedAt, editorZone) ||
    (!!editing.endedAt &&
      entryForm.end !== localInput(editing.endedAt, editorZone));
  if (editing !== undefined && w) {
    try {
      const from = resolveEntryInput(
          entryForm.start,
          editorZone,
          editing?.startedAt ?? editorInterval?.start,
        ),
        to =
          editing && !editing.endedAt
            ? now
            : Date.parse(
                resolveEntryInput(
                  entryForm.end,
                  editorZone,
                  editing?.endedAt ?? editorInterval?.end,
                ),
              );
      editorOverlap = overlapDetails(
        w.entries,
        Date.parse(from),
        to,
        now,
        editing?.id,
      );
    } catch {
      /* Input validation is shown on save. */
    }
  }
  let editorOffsetNote = '';
  if (
    editing === null &&
    editorInterval &&
    entryForm.start === localInput(editorInterval.start, editorZone) &&
    entryForm.end === localInput(editorInterval.end, editorZone)
  ) {
    const format = new Intl.DateTimeFormat(locale, {
      timeZone: editorZone,
      hour: '2-digit',
      minute: '2-digit',
      timeZoneName: 'shortOffset',
      hourCycle: 'h23',
    });
    const offset = (value: number) =>
      format.formatToParts(value).find((p) => p.type === 'timeZoneName')?.value;
    if (offset(editorInterval.start) !== offset(editorInterval.end))
      editorOffsetNote =
        tr('此时段跨越夏令时变化，实际起止为 ') +
        format.format(editorInterval.start) +
        ' → ' +
        format.format(editorInterval.end) +
        '。';
  }
  const selectedEntryPlan = w ? getPlan(w, entryForm.planId) : undefined;

  return {
    editing,
    closeEntry: () => setEditing(undefined),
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
    openEntry,
    saveEntry,
    restoreDeletedEntry,
  };
}
export type EntryEditor = ReturnType<typeof useEntryEditor>;

'use client';
import { run as runOperation } from '@/lib/operation';
import { useState } from 'react';
import { useI18n } from '@/components/i18n-provider';
import {
  addEntryProgram,
  canonical,
  clone,
  ensureTags,
  localInput,
  updateEntryProgram,
  type Entry,
  type Plan,
  type Workspace,
} from '@/lib/core';
import type { LocalState } from '@/lib/local-state';
import {
  defaultEntryInterval,
  overlapDetails,
  resolveEntryInput,
  type TimeInterval,
} from '@/lib/entry-intervals';
import { savedSegment, type SavedSegment } from '@/lib/plan-completion';
import { checkPendingPlan } from '@/lib/pending-plans';
import { confirmPlan } from '@/lib/plan-links';
import { getPlan, materializePlan } from '@/lib/recurrence';
import { tagNames } from '@/lib/tag-names';
import {
  adjacentEntries,
  editWithNeighborsProgram,
  linkedEntries,
  overlapRows,
  type Neighbors,
} from '@/lib/adjacent-entries';

export type EntryForm = {
  linkPrevious: boolean;
  linkNext: boolean;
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
  linkPrevious: false,
  linkNext: false,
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
  saved: onSaved,
}: {
  workspace: Workspace | undefined;
  zone: string;
  today: string;
  now: number;
  page: string;
  selectedDate: string;
  busy: boolean;
  setBusy: (value: boolean) => void;
  change: import('@/lib/entry-transaction').WorkspaceChange;
  action: (fn: () => Promise<unknown>) => Promise<void>;
  notify: (text: string, error?: boolean) => void;
  saved: (undo: LocalState['entryUndo'], segment?: SavedSegment | null) => void;
  clearRunningDraft: (entryId: string) => void;
}) {
  const { tr, locale, message: localizeMessage } = useI18n();
  const [editing, setEditing] = useState<Entry | null | undefined>(undefined);
  const [correctionAt, setCorrectionAt] = useState<number | null>(null);
  const [reviewPlan, setReviewPlan] = useState<Plan | null>(null);
  const [suggestion, setSuggestion] = useState<Plan | null>(null);
  const [entryForm, setEntryForm] = useState<EntryForm>(emptyForm);
  const [neighbors, setNeighbors] = useState<Neighbors>({});
  const [entryDetails, setEntryDetails] = useState(false);
  const [editorZone, setEditorZone] = useState('UTC');
  const [editorInterval, setEditorInterval] = useState<TimeInterval | null>(
    null,
  );
  const [allowOverlap, setAllowOverlap] = useState(false);
  const [formError, setFormError] = useState('');

  function openEntry(
    entry?: Entry,
    {
      interval,
      taskId,
      planId,
      projectId,
      recordDate,
      correction,
      pending,
    }: {
      interval?: TimeInterval;
      taskId?: string;
      planId?: string;
      projectId?: string;
      recordDate?: string;
      correction?: number;
      pending?: Plan;
    } = {},
  ) {
    setReviewPlan(pending || null);
    setSuggestion(null);
    setCorrectionAt(correction ?? null);
    setEntryDetails(false);
    const selectedPlan = w ? getPlan(w, planId) : undefined;
    let selectedInterval = interval || null;
    if (!entry && !interval && w) {
      const date =
        recordDate || (page === 'today' ? selectedDate || today : today);
      const suggested = defaultEntryInterval(w.entries, date, zone, Date.now());
      if (!suggested) {
        notify(tr('请选择已经发生的日期和时间'), true);
        return;
      }
      selectedInterval = suggested;
    }
    setEditorZone(zone);
    setEditorInterval(selectedInterval);
    setFormError('');
    setAllowOverlap(false);
    setEditing(entry || null);
    setNeighbors(
      entry && w && !entry.deletedAt && correction == null
        ? clone(adjacentEntries(w.entries, entry))
        : {},
    );
    setEntryForm({
      linkPrevious: false,
      linkNext: false,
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
      start: localInput(
        selectedInterval?.start ?? entry?.startedAt ?? now - 3600000,
        zone,
      ),
      end: localInput(
        selectedInterval?.end ?? entry?.endedAt ?? correction ?? now,
        zone,
      ),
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

  const previous =
    editing && entryForm.start !== localInput(editing.startedAt, editorZone)
      ? neighbors.previous
      : undefined;
  const next =
    editing?.endedAt &&
    entryForm.end !== localInput(editing.endedAt, editorZone)
      ? neighbors.next
      : undefined;
  const links: Neighbors = {
    previous: entryForm.linkPrevious ? previous : undefined,
    next: entryForm.linkNext ? next : undefined,
  };
  async function saveEntry() {
    if (busy) return;
    setBusy(true);
    try {
      const formZone = editorZone;
      const startChanged =
        !editing || entryForm.start !== localInput(editing.startedAt, formZone);
      const endChanged =
        !editing ||
        (!editing.endedAt && correctionAt !== null) ||
        (!!editing.endedAt &&
          entryForm.end !== localInput(editing.endedAt, formZone));
      const from = resolveEntryInput(
        entryForm.start,
        formZone,
        editing?.startedAt ?? editorInterval?.start,
      );
      const to =
        editing && !editing.endedAt && correctionAt === null
          ? null
          : resolveEntryInput(
              entryForm.end,
              formZone,
              editing?.endedAt ?? correctionAt ?? editorInterval?.end,
            );
      if (to && Date.parse(from) >= Date.parse(to))
        throw new Error(tr('结束时间必须晚于开始时间'));
      // Validate overlap before change() so the message stays inline in the
      // dialog instead of also floating over its Save button. change() still
      // re-checks against the latest workspace to guard against races.
      if (
        w &&
        overlapDetails(
          overlapRows(w.entries, links),
          Date.parse(from),
          to ? Date.parse(to) : now,
          now,
          editing?.id,
        ).totalMs &&
        (!editing || startChanged || endChanged) &&
        !allowOverlap
      )
        throw new Error(
          tr('这段时间已有记录；请调整时间，或勾选“允许重叠记录”后保存。'),
        );
      const result = await change(
        async (ws, s) => {
          const overlap = overlapDetails(
            overlapRows(ws.entries, links),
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
          if (reviewPlan?.id === entryForm.planId)
            checkPendingPlan(ws, reviewPlan, editorZone, s.conflicts);
          if (suggestion?.id === entryForm.planId)
            confirmPlan(ws, suggestion, s.conflicts);
          else if (entryForm.planId !== 'none')
            materializePlan(ws, entryForm.planId);
          let saved: Entry[];
          if (editing) {
            const current = ws.entries.find((e) => e.id === editing.id);
            if (
              canonical(current) !== canonical(editing) ||
              (correctionAt !== null &&
                s.conflicts.some(
                  (c) =>
                    c.collection === 'entries' && c.entityId === editing.id,
                ))
            )
              throw new Error(
                tr('这条记录已在其他位置修改，请关闭后重新打开，避免覆盖'),
              );
            saved = await runOperation(
              editWithNeighborsProgram(
                ws,
                editing,
                {
                  projectId:
                    entryForm.projectId === 'none' ? null : entryForm.projectId,
                  description: entryForm.description,
                  taskId: entryForm.taskId === 'none' ? null : entryForm.taskId,
                  planId: entryForm.planId === 'none' ? null : entryForm.planId,
                  habitId:
                    entryForm.habitId === 'none' ? null : entryForm.habitId,
                  startedAt: from,
                  endedAt: to,
                  startTimeZone: startChanged
                    ? formZone
                    : editing.startTimeZone,
                  endTimeZone: to
                    ? endChanged
                      ? formZone
                      : editing.endTimeZone
                    : null,
                  categoryId:
                    entryForm.categoryId === 'none'
                      ? null
                      : entryForm.categoryId,
                  tagIds: ensureTags(ws, tagNames(entryForm.tags)),
                },
                links,
                s.conflicts,
              ),
            );
          } else
            saved = [
              await runOperation(
                addEntryProgram(
                  ws,
                  {
                    projectId:
                      entryForm.projectId === 'none'
                        ? null
                        : entryForm.projectId,
                    description: entryForm.description,
                    taskId:
                      entryForm.taskId === 'none' ? null : entryForm.taskId,
                    planId:
                      entryForm.planId === 'none' ? null : entryForm.planId,
                    habitId:
                      entryForm.habitId === 'none' ? null : entryForm.habitId,
                    startedAt: from,
                    endedAt: to,
                    timeZone: formZone,
                    categoryId:
                      entryForm.categoryId === 'none'
                        ? null
                        : entryForm.categoryId,
                    tags: tagNames(entryForm.tags),
                  },
                  s.deviceId,
                ),
              ),
            ];
          s.entryUndo = {
            workspaceId: ws.manifest.workspaceId,
            kind: editing ? 'edit' : 'manual',
            at: new Date().toISOString(),
            before: editing ? clone([editing, ...linkedEntries(links)]) : [],
            after: clone(saved),
          };
        },
        undefined,
        false,
        false,
        reviewPlan
          ? false
          : {
              ids: editing
                ? [editing.id, ...linkedEntries(links).map((e) => e.id)]
                : [],
              range:
                links.previous ||
                links.next ||
                ((!editing || startChanged || endChanged) && !allowOverlap)
                  ? {
                      start: Math.min(
                        Date.parse(from),
                        links.previous
                          ? Date.parse(links.previous.endedAt!) - 1
                          : Infinity,
                      ),
                      end: Math.max(
                        to ? Date.parse(to) : now,
                        links.next
                          ? Date.parse(links.next.startedAt) + 1
                          : -Infinity,
                      ),
                    }
                  : undefined,
            },
      );
      const ended =
        correctionAt !== null ? result.entryUndo?.after[0] : undefined;
      onSaved(
        result.entryUndo,
        ended ? savedSegment(result.workspace, ended, result.conflicts) : null,
      );
      if (editing) clearRunningDraft(editing.id);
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
        await change(
          async (ws) => {
            const current = ws.entries.find((e) => e.id === editing.id);
            if (canonical(current) !== canonical(editing))
              throw new Error(
                tr('这条记录已在其他位置修改，请关闭后重新打开，避免覆盖'),
              );
            await runOperation(
              updateEntryProgram(ws, editing.id, { deletedAt: null }),
            );
          },
          tr('记录已恢复'),
          false,
          false,
          { ids: [editing.id] },
        );
        setEditing(undefined);
      } catch (e) {
        setFormError(localizeMessage(e));
      }
    });
  }

  let editorOverlap = { count: 0, totalMs: 0 };
  let editorStart = NaN,
    editorEnd = NaN;
  let editorDuration: number | null = null;
  const editorTimeChanged =
    !editing ||
    entryForm.start !== localInput(editing.startedAt, editorZone) ||
    ((!!editing.endedAt || correctionAt !== null) &&
      entryForm.end !==
        localInput(editing.endedAt ?? correctionAt!, editorZone));
  if (editing !== undefined && w) {
    try {
      const from = resolveEntryInput(
          entryForm.start,
          editorZone,
          editing?.startedAt ?? editorInterval?.start,
        ),
        to =
          editing && !editing.endedAt && correctionAt === null
            ? now
            : Date.parse(
                resolveEntryInput(
                  entryForm.end,
                  editorZone,
                  editing?.endedAt ?? correctionAt ?? editorInterval?.end,
                ),
              );
      editorStart = Date.parse(from);
      editorEnd = to;
      editorDuration = to - editorStart;
      editorOverlap = overlapDetails(
        overlapRows(w.entries, links),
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
    previous,
    next,
    editing,
    correctionAt,
    correctTime: (entry: Entry, atMs: number) =>
      openEntry(entry, { correction: atMs }),
    closeEntry: () => setEditing(undefined),
    entryForm,
    setEntryForm,
    entryDetails,
    setEntryDetails,
    editorZone,
    allowOverlap,
    setAllowOverlap,
    formError,
    editorDuration,
    editorOverlap,
    editorTimeChanged,
    editorOffsetNote,
    editorStart,
    editorEnd,
    suggestPlan: (plan: Plan | null) => {
      setSuggestion(plan);
      setEntryForm((prev) => ({ ...prev, planId: plan?.id || 'none' }));
    },
    selectedEntryPlan,
    openEntry,
    saveEntry,
    restoreDeletedEntry,
  };
}
export type EntryEditor = ReturnType<typeof useEntryEditor>;

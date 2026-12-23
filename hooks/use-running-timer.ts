'use client';
import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useI18n } from '@/components/i18n-provider';
import type { ConfirmRequest } from '@/components/confirm-request';
import {
  canonical,
  clone,
  ensureTags,
  timeLabel,
  uid,
  updateEntry,
  type Entry,
  type Workspace,
} from '@/lib/core';
import type { LocalState } from '@/lib/local-state';
import { getPlatform } from '@/lib/platform';
import { applyQuickAction } from '@/lib/quick-actions';
import { recordTask } from '@/lib/tasks';
import { recordPlan } from '@/lib/plans';
import { addEntry } from '@/lib/core';
import {
  planTimerStop,
  runningTimers,
  timerDisplayStart,
} from '@/lib/entry-time';
import { entryDeviceName, readDeviceName } from '@/lib/device-settings';
import { tagNames } from '@/lib/tag-names';

type RunningDraft = {
  id: string;
  expected: Entry;
  text: string;
  categoryId: string;
  projectId: string;
  tags: string;
  version: number;
};

export type ShortStopRequest = {
  entry: Entry;
  canRoundUp: boolean;
  atMs: number;
};

export function useRunningTimer({
  workspace: w,
  deviceId,
  stateRef,
  zone,
  setConfirm,
  change,
  goToday,
}: {
  workspace: Workspace | undefined;
  deviceId: string | undefined;
  stateRef: { current: LocalState | null };
  zone: string;
  setConfirm: (request: ConfirmRequest | null) => void;
  change: (
    fn: (workspace: Workspace, state: LocalState) => void,
    message?: string,
    forceBackup?: boolean,
    deferSync?: boolean,
  ) => Promise<LocalState>;
  goToday: () => void;
}) {
  const { tr, categoryPath } = useI18n();
  const [description, setDescription] = useState('');
  const [categoryId, setCategoryId] = useState('none');
  const [projectId, setProjectId] = useState('none');
  const [tagsInput, setTagsInput] = useState('');
  const [timerDetails, setTimerDetails] = useState(false);
  const [shortStop, setShortStop] = useState<ShortStopRequest | null>(null);
  // Actual click time of the timer started on this device (for the live clock).
  const [localStart, setLocalStart] = useState<{
    id: string;
    atMs: number;
  } | null>(null);
  const draftRef = useRef<RunningDraft | null>(null);
  const draftVersion = useRef(0);
  const [draftId, setDraftId] = useState<string | null>(null);
  const activeSave = useRef<ReturnType<typeof setTimeout> | null>(null);
  const draftWrite = useRef<Promise<void> | null>(null);

  const { local: active, remote: remoteRunning } = useMemo(
    () => runningTimers(w?.entries || [], deviceId),
    [w?.entries, deviceId],
  );
  function remoteEntryName(entry: Entry) {
    return (
      entry.description.trim() ||
      (entry.categoryId && w
        ? categoryPath(w, entry.categoryId)
        : tr('待补充内容'))
    );
  }
  function timerExtensions() {
    const name = readDeviceName();
    return name ? { extensions: { deviceName: name } } : {};
  }

  const activeSnapshot = JSON.stringify([
    active?.id,
    active?.description,
    active?.categoryId,
    active?.projectId,
    active?.tagIds,
  ]);
  const [previousActiveSnapshot, setPreviousActiveSnapshot] = useState('');
  if (activeSnapshot !== previousActiveSnapshot) {
    setPreviousActiveSnapshot(activeSnapshot);
    if (!draftId || draftId !== active?.id) {
      setDraftId(null);
      setDescription(active?.description || '');
      setCategoryId(active?.categoryId || 'none');
      setProjectId(active?.projectId || 'none');
      setTagsInput(
        active?.tagIds
          .map((id) => w?.tags.find((t) => t.id === id)?.name)
          .filter(Boolean)
          .join(', ') || '',
      );
    }
  }
  useLayoutEffect(() => {
    if (draftRef.current?.id !== active?.id) draftRef.current = null;
  }, [active?.id]);

  const clearRunningDraft = () => {
    draftRef.current = null;
  };
  const flushRunningDraft = async (): Promise<void> => {
    if (activeSave.current) {
      clearTimeout(activeSave.current);
      activeSave.current = null;
    }
    while (true) {
      while (draftWrite.current) await draftWrite.current;
      const draft = draftRef.current;
      if (!draft) return;
      const write = change(
        (ws) => {
          const current = ws.entries.find((x) => x.id === draft.id);
          if (!current || current.endedAt || current.deletedAt)
            throw new Error(tr('记录已在其他位置结束，草稿尚未覆盖原记录'));
          if (canonical(current) !== canonical(draft.expected))
            throw new Error(
              tr(
                '记录已在其他位置修改，当前输入未覆盖新版本。请重新编辑记录确认。',
              ),
            );
          updateEntry(ws, draft.id, {
            projectId: draft.projectId === 'none' ? null : draft.projectId,
            description: draft.text,
            categoryId: draft.categoryId === 'none' ? null : draft.categoryId,
            tagIds: ensureTags(ws, tagNames(draft.tags)),
          });
        },
        undefined,
        false,
        true,
      ).then((saved) => {
        const latestDraft = draftRef.current;
        if (latestDraft?.version === draft.version) {
          draftRef.current = null;
          setDraftId(null);
        } else if (
          latestDraft?.id === draft.id &&
          canonical(latestDraft.expected) === canonical(draft.expected)
        ) {
          const entry = saved.workspace.entries.find((e) => e.id === draft.id);
          if (entry) latestDraft.expected = clone(entry);
        }
      });
      draftWrite.current = write;
      try {
        await write;
      } finally {
        if (draftWrite.current === write) draftWrite.current = null;
      }
    }
  };
  function saveRunning(
    text: string,
    cat: string,
    tags: string,
    project = projectId,
  ) {
    if (!active) return;
    if (activeSave.current) clearTimeout(activeSave.current);
    const draft: RunningDraft = {
      id: active.id,
      expected: clone(active),
      text,
      categoryId: cat,
      projectId: project,
      tags,
      version: ++draftVersion.current,
    };
    draftRef.current = draft;
    setDraftId(draft.id);
    activeSave.current = setTimeout(() => {
      void flushRunningDraft().catch(() => {});
    }, 400);
  }
  const backgroundSave = useEffectEvent(async () => {
    await flushRunningDraft();
  });
  useEffect(
    () => getPlatform().lifecycle.onSuspend(() => backgroundSave()),
    [],
  );

  function clearRunningInputs() {
    draftRef.current = null;
    setDraftId(null);
    setDescription('');
    setCategoryId('none');
    setProjectId('none');
    setTagsInput('');
    setLocalStart(null);
  }
  async function start() {
    const id = uid();
    const workspaceId = stateRef.current!.workspace.manifest.workspaceId;
    const atMs = Date.now();
    const startedAt = new Date(atMs).toISOString();
    setLocalStart({ id, atMs });
    try {
      await change((ws, s) => {
        applyQuickAction(ws, s, {
          id,
          workspaceId,
          kind: 'start',
          input: {
            startedAt,
            endedAt: null,
            timeZone: zone,
            description,
            projectId: projectId === 'none' ? null : projectId,
            categoryId: categoryId === 'none' ? null : categoryId,
            tags: tagNames(tagsInput),
            source: 'timer',
            ...timerExtensions(),
          },
        });
      }, tr('已开始计时，记录已保存到本机'));
    } catch (error) {
      setLocalStart((current) => (current?.id === id ? null : current));
      throw error;
    }
  }
  function confirmRemoteStart(run: () => Promise<unknown>): Promise<unknown> {
    const other = remoteRunning[0];
    if (active || !other) return run();
    const device = entryDeviceName(other),
      name = remoteEntryName(other),
      time = timeLabel(other.startedAt, zone);
    setConfirm({
      title: device
        ? tr('{{device}} 正在计时', { device })
        : tr('另一台设备正在计时'),
      text: device
        ? tr(
            '{{device}} 正在记录「{{name}}」（从 {{time}} 开始）。同时开始新的计时会与它重叠，确定仍要开始吗？',
            { device, name, time },
          )
        : tr(
            '另一台设备正在记录「{{name}}」（从 {{time}} 开始）。同时开始新的计时会与它重叠，确定仍要开始吗？',
            { name, time },
          ),
      actionLabel: tr('仍然开始'),
      run: async () => {
        await run();
      },
    });
    void getPlatform()
      .host?.show()
      .catch(() => {});
    return Promise.resolve();
  }
  const requestStart = () => confirmRemoteStart(start);

  async function stop(
    entry = active,
    shortChoice?: 'round-up' | 'discard',
    atMs = Date.now(),
  ) {
    if (!entry) return;
    const plan = planTimerStop(entry, atMs);
    if (plan.kind === 'short' && !shortChoice) {
      // Freeze the clock and the decision at the moment Stop was pressed, so
      // waiting in the dialog cannot turn "round up to 1 min" into 2 minutes.
      setShortStop({ entry, canRoundUp: plan.roundUpAt !== null, atMs });
      void getPlatform()
        .host?.show()
        .catch(() => {});
      return;
    }
    if (shortChoice === 'discard') {
      if (entry.id === active?.id && activeSave.current) {
        clearTimeout(activeSave.current);
        activeSave.current = null;
      }
      if (draftRef.current?.id === entry.id) draftRef.current = null;
      await change((ws) => {
        const current = ws.entries.find((e) => e.id === entry.id);
        if (!current || current.endedAt || current.deletedAt)
          throw new Error(tr('记录已在其他位置结束或删除，请刷新'));
        updateEntry(ws, entry.id, { deletedAt: new Date().toISOString() });
      }, tr('已放弃这段不足 1 分钟的计时'));
      if (entry.id === active?.id) clearRunningInputs();
      return;
    }
    const endedAt =
      plan.kind === 'stop'
        ? plan.endedAt
        : plan.kind === 'short' && plan.roundUpAt
          ? plan.roundUpAt
          : new Date(atMs).toISOString();
    await flushRunningDraft();
    const draft = draftRef.current;
    const stopped = await change((ws) => {
      const current = ws.entries.find((e) => e.id === entry.id);
      if (!current || current.endedAt || current.deletedAt)
        throw new Error(tr('记录已在其他位置结束或删除，请刷新'));
      const patch: Partial<Entry> = {
        endedAt,
        endTimeZone: zone,
      };
      if (draft && draft.id === entry.id) {
        if (canonical(current) !== canonical(draft.expected))
          throw new Error(
            tr('记录已在其他位置修改，未覆盖新内容。请重新打开编辑记录确认。'),
          );
        Object.assign(patch, {
          projectId: draft.projectId === 'none' ? null : draft.projectId,
          description: draft.text,
          categoryId: draft.categoryId === 'none' ? null : draft.categoryId,
          tagIds: ensureTags(ws, tagNames(draft.tags)),
        });
      }
      updateEntry(ws, entry.id, patch);
    }, tr('计时已结束，可随时继续编辑内容'));
    if (entry.id === active?.id) clearRunningInputs();
    return stopped.workspace.entries.find((e) => e.id === entry.id);
  }

  const markRunningStart = (saved: LocalState, atMs: number) => {
    const running = runningTimers(
      saved.workspace.entries,
      saved.deviceId,
    ).local;
    if (running) setLocalStart({ id: running.id, atMs });
  };
  async function startTask(id: string) {
    await confirmRemoteStart(async () => {
      const atMs = Date.now();
      const saved = await change((ws, local) => {
        recordTask(
          ws,
          id,
          {
            startedAt: new Date(atMs).toISOString(),
            endedAt: null,
            timeZone: zone,
            source: 'timer',
            ...timerExtensions(),
          },
          local.deviceId,
        );
      }, tr('已开始任务计时'));
      markRunningStart(saved, atMs);
    });
  }
  async function startCalendarPlan(
    id: string,
    confirmed = false,
  ): Promise<unknown> {
    if (!confirmed)
      return confirmRemoteStart(() => startCalendarPlan(id, true));
    const atMs = Date.now();
    const saved = await change((ws, local) => {
      recordPlan(
        ws,
        id,
        {
          startedAt: new Date(atMs).toISOString(),
          endedAt: null,
          timeZone: zone,
          source: 'timer',
          ...timerExtensions(),
        },
        local.deviceId,
      );
    }, tr('已开始日程计时'));
    markRunningStart(saved, atMs);
    goToday();
  }
  async function startProject(id: string, confirmed = false): Promise<unknown> {
    if (!confirmed) return confirmRemoteStart(() => startProject(id, true));
    const atMs = Date.now();
    const saved = await change((ws, s) => {
      const p = ws.projects.find((p) => p.id === id);
      if (!p || p.deletedAt) throw new Error(tr('项目已删除或不存在'));
      addEntry(
        ws,
        {
          projectId: id,
          description: p.name,
          startedAt: new Date(atMs).toISOString(),
          endedAt: null,
          timeZone: zone,
          source: 'timer',
          ...timerExtensions(),
        },
        s.deviceId,
      );
    }, tr('已开始计时，记录已保存到本机'));
    markRunningStart(saved, atMs);
    goToday();
  }

  return {
    active,
    displayStart: active ? timerDisplayStart(active, localStart) : undefined,
    clockFrozenAt:
      shortStop && shortStop.entry.id === active?.id ? shortStop.atMs : null,
    remoteRunning,
    remoteEntryName,
    description,
    setDescription,
    categoryId,
    setCategoryId,
    projectId,
    setProjectId,
    tagsInput,
    setTagsInput,
    timerDetails,
    setTimerDetails,
    draftId,
    shortStop,
    dismissShortStop: () => setShortStop(null),
    saveRunning,
    flushRunningDraft,
    clearRunningDraft,
    requestStart,
    confirmRemoteStart,
    stop,
    startTask,
    startCalendarPlan,
    startProject,
  };
}
export type RunningTimer = ReturnType<typeof useRunningTimer>;

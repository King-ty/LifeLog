'use client';
import { run as runOperation } from '@/lib/operation';
import type { Operation } from '@/lib/operation';
import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useI18n } from '@/components/i18n-provider';
import { uid, type Entry, type Workspace } from '@/lib/core';
import type { LocalState } from '@/lib/local-state';
import { getPlatform } from '@/lib/platform';
import { runQuickAction, type QuickAction } from '@/lib/quick-actions';
import { recordTaskProgram } from '@/lib/tasks';
import { savedSegment, type SavedSegment } from '@/lib/plan-completion';
import { recordPlanProgram } from '@/lib/plans';
import { addEntryProgram } from '@/lib/core';
import {
  planTimerStop,
  runningTimers,
  type ShortChoice,
} from '@/lib/entry-time';
import { readDeviceName } from '@/lib/device-settings';
import {
  applyRunningDraftProgram,
  createRunningDraft,
  reconcileRunningDraft,
  type RunningDraft,
} from '@/lib/running-draft';
import { tagNames } from '@/lib/tag-names';

export type ShortStopRequest = {
  entry: Entry;
  canSave: boolean;
  commit: (choice: ShortChoice) => Promise<Entry | undefined>;
  atMs: number;
};

export type TimerFactory = (
  ws: Workspace,
  local: LocalState,
  at: string,
  original: Workspace,
) => Operation<Entry>;
type TimerSelection = {
  entries: Entry[];
  mode: 'start' | 'stop';
  choose: (entry?: Entry) => Promise<unknown>;
};

export function useRunningTimer({
  workspace: w,
  deviceId,
  zone,
  change,
  goToday,
  correctTime,
  onSegment,
}: {
  workspace: Workspace | undefined;
  deviceId: string | undefined;
  zone: string;
  change: (
    fn: (workspace: Workspace, state: LocalState) => void,
    message?: string,
    forceBackup?: boolean,
    deferSync?: boolean,
    recording?: import('@/lib/entry-transaction').EntryWrite,
  ) => Promise<LocalState>;
  goToday: () => void;
  onSegment: (segment: SavedSegment) => void;
  correctTime: (entry: Entry, atMs: number) => void;
}) {
  const { tr, categoryPath } = useI18n();
  const [description, setDescription] = useState('');
  const [categoryId, setCategoryId] = useState('none');
  const [projectId, setProjectId] = useState('none');
  const [tagsInput, setTagsInput] = useState('');
  const [timerDetails, setTimerDetails] = useState(false);
  const [shortStop, setShortStop] = useState<ShortStopRequest | null>(null);
  const [selection, setSelection] = useState<TimerSelection | null>(null);
  const [focused, setFocused] = useState<string | null>(null);
  const [composer, setComposer] = useState<{ target?: Entry } | null>(null);
  const draftRef = useRef<RunningDraft | null>(null);
  const draftVersion = useRef(0);
  const [draftId, setDraftId] = useState<string | null>(null);
  const activeSave = useRef<ReturnType<typeof setTimeout> | null>(null);
  const draftWrite = useRef<Promise<void> | null>(null);

  const {
    all: running,
    local,
    remote: remoteRunning,
  } = useMemo(
    () => runningTimers(w?.entries || [], deviceId),
    [w?.entries, deviceId],
  );
  const active = running.find((e) => e.id === (draftId ?? focused)) ?? local[0];
  async function focusTimer(id: string) {
    await flushRunningDraft();
    setFocused(id);
  }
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

  const clearRunningDraft = (entryId: string) => {
    if (draftRef.current?.id !== entryId) return;
    draftRef.current = null;
    setDraftId(null);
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
        async (ws) => {
          await runOperation(applyRunningDraftProgram(ws, draft));
        },
        undefined,
        false,
        false,
        true,
      ).then((saved) => {
        const latestDraft = draftRef.current;
        const sameVersion = latestDraft?.version === draft.version;
        draftRef.current = reconcileRunningDraft(
          latestDraft,
          draft,
          saved.workspace.entries.find((e) => e.id === draft.id),
        );
        if (sameVersion) setDraftId(null);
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
    const draft = createRunningDraft(
      active,
      { text, categoryId: cat, projectId: project, tags },
      ++draftVersion.current,
    );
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
    setFocused(null);
  }
  function showHost() {
    void getPlatform()
      .host?.show()
      .catch(() => {});
  }

  // Capture identity and instant before any draft flush or dialog. A delayed
  // answer must never stop a different timer or extend a five-second entry.
  async function execute(
    command: QuickAction,
    target?: Entry,
    create?: TimerFactory,
    recording: import('@/lib/entry-transaction').EntryWrite = true,
  ): Promise<Entry | undefined> {
    const atMs = Date.parse(
      command.kind === 'stop'
        ? command.at
        : command.kind === 'note'
          ? ''
          : command.input.startedAt,
    );
    if (target) {
      const plan = planTimerStop(target, atMs);
      if (plan.kind === 'invalid') {
        correctTime(target, atMs);
        showHost();
        return;
      }
      if (plan.kind === 'short' && !command.shortChoice) {
        setShortStop({
          entry: target,
          canSave: !!plan.endedAt,
          atMs,
          commit: (choice) =>
            execute(
              { ...command, shortChoice: choice },
              target,
              create,
              recording,
            ),
        });
        showHost();
        return;
      }
    }
    await flushRunningDraft();
    const message =
      command.kind === 'stop'
        ? command.shortChoice === 'discard'
          ? tr('已放弃这段不足 1 分钟的计时')
          : tr('计时已结束，可随时继续编辑内容')
        : command.kind === 'switch'
          ? tr('已切换活动')
          : tr('已开始计时，记录已保存到本机');
    const saved = await change(
      (ws, s) => {
        return runQuickAction(
          ws,
          s,
          command,
          create
            ? function* (next, at) {
                const result = yield* create(next, s, at, ws);
                const name = readDeviceName();
                if (name)
                  result.extensions = {
                    ...result.extensions,
                    deviceName: name,
                  };
                return result;
              }
            : undefined,
        );
      },
      message,
      false,
      false,
      recording,
    );
    const ended =
      target && saved.workspace.entries.find((e) => e.id === target.id);
    const segment =
      ended && savedSegment(saved.workspace, ended, saved.conflicts);
    if (segment) onSegment(segment);
    if (command.kind === 'stop') {
      if (target?.id === active?.id) clearRunningInputs();
      return ended?.deletedAt ? undefined : ended;
    }
    setFocused(command.id);
    setComposer(null);
    goToday();
  }

  function launch(
    create?: TimerFactory,
    target?: Entry,
    recording: import('@/lib/entry-transaction').EntryWrite = true,
    expectedIdle = false,
  ) {
    const startedAt = new Date().toISOString();
    return execute(
      {
        id: uid(),
        workspaceId: w!.manifest.workspaceId,
        kind: target ? 'switch' : 'start',
        stopId: target?.id,
        expectedIdle,
        expectedStart: target?.startedAt,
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
      },
      target,
      create,
      recording,
    );
  }

  async function begin(
    create?: TimerFactory,
    entries = running,
    recording: import('@/lib/entry-transaction').EntryWrite = true,
  ) {
    if (!entries.length) return launch(create, undefined, recording, true);
    setSelection({
      entries,
      mode: 'start',
      choose: (entry) => launch(create, entry, recording),
    });
    showHost();
  }
  const requestStart = () => begin();
  const startTask = (id: string) =>
    begin((ws, s, at) =>
      recordTaskProgram(
        ws,
        id,
        { startedAt: at, endedAt: null, timeZone: zone, source: 'timer' },
        s.deviceId,
      ),
    );
  const startCalendarPlan = (id: string) =>
    begin((ws, s, at) =>
      recordPlanProgram(
        ws,
        id,
        { startedAt: at, endedAt: null, timeZone: zone, source: 'timer' },
        s.deviceId,
      ),
    );
  const startProject = (id: string) =>
    begin((ws, s, at) => {
      const project = ws.projects.find((p) => p.id === id);
      if (!project || project.deletedAt)
        throw new Error(tr('项目已删除或不存在'));
      return addEntryProgram(
        ws,
        {
          projectId: id,
          description: project.name,
          startedAt: at,
          endedAt: null,
          timeZone: zone,
          source: 'timer',
        },
        s.deviceId,
      );
    });
  async function stop(
    entry?: Entry,
    atMs = Date.now(),
    entries = running,
  ): Promise<Entry | undefined> {
    if (!entry && entries.length > 1) {
      setSelection({ mode: 'stop', entries, choose: (target) => stop(target) });
      showHost();
      return;
    }
    const target = entry ?? entries[0];
    if (!target) return;
    return execute(
      {
        id: uid(),
        workspaceId: w!.manifest.workspaceId,
        kind: 'stop',
        entryId: target.id,
        expectedStart: target.startedAt,
        at: new Date(atMs).toISOString(),
        timeZone: zone,
      },
      target,
    );
  }
  return {
    active,
    displayStart: active?.startedAt,
    running,
    focusTimer,
    selection,
    setSelection,
    composer,
    setComposer,
    launch,
    begin,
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
    stop,
    startTask,
    startCalendarPlan,
    startProject,
  };
}
export type RunningTimer = ReturnType<typeof useRunningTimer>;

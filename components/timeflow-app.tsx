'use client';
import { run as runOperation } from '@/lib/operation';
import { useI18n } from '@/components/i18n-provider';
import { BrandMark } from '@/components/brand-mark';
import {
  MobileNavigation,
  mobileSection,
} from '@/components/mobile-navigation';
import { useIsMobile } from '@/hooks/use-mobile';
import { useDialogViewport } from '@/hooks/use-dialog-viewport';
import { usePageScroll } from '@/hooks/use-page-scroll';
import { EntryActions, type EntryAction } from '@/components/entry-actions';
import { version as appVersion } from '@/package.json';
import { versionLabel } from '@/lib/build-info';
import { workspaceRefresh } from '@/lib/workspace-refresh';
import { WorkspaceSearch } from '@/components/workspace-search';
import { conflictListItems } from '@/lib/conflict-list';
import { deferredPanel } from '@/components/deferred-panel';
import { refreshConflictCandidates } from '@/lib/conflict-review';
import type { OrganizerRequest } from '@/components/entry-organizer';
import {
  useEffect,
  useLayoutEffect,
  useEffectEvent,
  useRef,
  useState,
  useMemo,
  useCallback,
  type CSSProperties,
} from 'react';
import { createPortal } from 'react-dom';
import {
  Sidebar,
  SidebarContent,
  SidebarProvider,
} from '@/components/ui/sidebar';
import { Button } from '@/components/ui/button';
import { SidebarNavigationButton } from '@/components/sidebar-navigation-button';
import { TemporaryTimer } from '@/components/temporary-timer';
import { waitingForRecent } from '@/lib/temporary-timers';
import { DownloadNotice } from '@/components/download-notice';
import { WorkspaceReviewDialog } from './workspace-review';
import { useGithubSync } from '@/hooks/use-github-sync';
import { useDesktop } from '@/hooks/use-desktop';
import { getPlatform } from '@/lib/platform';
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog';
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogFooter,
} from '@/components/ui/alert-dialog';
import {
  NotebookPen,
  CalendarDays,
  Clock3,
  List,
  ChartNoAxesCombined,
  Shapes,
  Settings2,
  Globe2,
  Play,
  CircleCheck,
  ArrowUpRight,
  ChevronLeft,
  Trash2,
  Pencil,
  Scissors,
  RefreshCw,
  Search,
  Sparkles,
  Target,
  Folder,
  RotateCcw,
  AlertCircle,
  GitCompareArrows,
  X,
  ArrowRight,
} from 'lucide-react';
import {
  readState,
  readRecordingView,
  mutateWorkspace,
  transact,
  applyConflict,
  initialState,
  type LocalState,
  workspaceDirty,
} from '@/lib/browser-store';
import {
  updateEntryProgram,
  ensureTags,
  clone,
  validateWorkspace,
  loadReport,
  dateKey,
  rangeBounds,
  systemZone,
  COLORS,
  type Entry,
} from '@/lib/core';
import { CategoryIcon } from '@/components/category-icon';
import {
  byEntryId,
  undoScope,
  type EntryWrite,
  type WorkspaceEdit,
  type IndexProgress,
} from '@/lib/entry-transaction';
import { flushRemindersBeforeQuit } from '@/lib/reminder-scheduler';
import type { Plan } from '@/lib/core';
import type { CalendarNavigation } from '@/components/calendar-workspace';
import type { TaskNavigation } from '@/components/tasks-workspace';
import { useNativeQuickEntry } from '@/hooks/use-native-quick-entry';
import { runReminderTask } from '@/lib/reminder-actions';
import { runQuickAction, type QuickAction } from '@/lib/quick-actions';
import { hasUnsavedChanges } from '@/lib/unsaved-warning';
import { dismissOverlayOnBack } from '@/lib/ui-back';
import type { TimeInterval } from '@/lib/entry-intervals';
import { clockAhead, floorMinute, selectedDay } from '@/lib/entry-time';
import { useLocalRange, whenIdle } from '@/hooks/use-local-range';
import { useAnalytics } from '@/hooks/use-analytics';
import { useSyncConnection } from '@/hooks/use-sync-connection';
import type { ConfirmRequest } from '@/components/confirm-request';
import { useEntryEditor } from '@/hooks/use-entry-editor';
import { useCategoryEditor } from '@/hooks/use-category-editor';
import { useRunningTimer } from '@/hooks/use-running-timer';
import { useRecordsView } from '@/hooks/use-records-view';
import { TimerDialogs } from '@/components/timer-dialogs';
import {
  canCompleteSegment,
  completeSegmentProgram,
  type SavedSegment,
} from '@/lib/plan-completion';
import { overtimeTarget } from '@/lib/overtime';
import { ShortTimerDialog } from '@/components/short-timer-dialog';
import { registerQuickCategory } from '@/lib/quick-category';
import { nextCategoryColor } from '@/lib/taxonomy';

const AppearanceSettings = deferredPanel(
  () => import('@/components/appearance-settings'),
);
const EntryEditorDialog = deferredPanel<
  import('react').ComponentProps<
    typeof import('@/components/entry-editor-dialog').EntryEditorDialog
  >
>(() =>
  import('@/components/entry-editor-dialog').then((module) => ({
    default: module.EntryEditorDialog,
  })),
);
const CategoryEditorDialog = deferredPanel<
  import('react').ComponentProps<
    typeof import('@/components/category-editor-dialog').CategoryEditorDialog
  >
>(() =>
  import('@/components/category-editor-dialog').then((module) => ({
    default: module.CategoryEditorDialog,
  })),
);
const ConflictReview = deferredPanel<
  import('react').ComponentProps<
    typeof import('@/components/conflict-review').ConflictReview
  >
>(() =>
  import('@/components/conflict-review').then((module) => ({
    default: module.ConflictReview,
  })),
);
const TemplateManager = deferredPanel<
  import('react').ComponentProps<
    typeof import('@/components/template-manager').TemplateManager
  >
>(() =>
  import('@/components/template-manager').then((module) => ({
    default: module.TemplateManager,
  })),
);
const EntryOrganizer = deferredPanel<
  import('react').ComponentProps<
    typeof import('@/components/entry-organizer').EntryOrganizer
  >
>(() =>
  import('@/components/entry-organizer').then((module) => ({
    default: module.EntryOrganizer,
  })),
);
const CalendarWorkspace = deferredPanel<
  import('react').ComponentProps<
    typeof import('@/components/calendar-workspace').CalendarWorkspace
  >
>(() =>
  import('@/components/calendar-workspace').then((module) => ({
    default: module.CalendarWorkspace,
  })),
);
const DailyNotes = deferredPanel<
  import('react').ComponentProps<
    typeof import('@/components/daily-notes').DailyNotes
  >
>(() =>
  import('@/components/daily-notes').then((module) => ({
    default: module.DailyNotes,
  })),
);
const TasksWorkspace = deferredPanel<
  import('react').ComponentProps<
    typeof import('@/components/tasks-workspace').TasksWorkspace
  >
>(() =>
  import('@/components/tasks-workspace').then((module) => ({
    default: module.TasksWorkspace,
  })),
);
const MoreWorkspace = deferredPanel<
  import('react').ComponentProps<
    typeof import('@/components/more-workspace').MoreWorkspace
  >
>(() =>
  import('@/components/more-workspace').then((module) => ({
    default: module.MoreWorkspace,
  })),
);
const RecordsWorkspace = deferredPanel<
  import('react').ComponentProps<
    typeof import('@/components/records-workspace').RecordsWorkspace
  >
>(() =>
  import('@/components/records-workspace').then((module) => ({
    default: module.RecordsWorkspace,
  })),
);
const TodayWorkspace = deferredPanel<
  import('react').ComponentProps<
    typeof import('@/components/today-workspace').TodayWorkspace
  >
>(() =>
  import('@/components/today-workspace').then((module) => ({
    default: module.TodayWorkspace,
  })),
);
const SettingsWorkspace = deferredPanel<
  import('react').ComponentProps<
    typeof import('@/components/settings-workspace').SettingsWorkspace
  >
>(() =>
  import('@/components/settings-workspace').then((module) => ({
    default: module.SettingsWorkspace,
  })),
);
const HabitsWorkspace = deferredPanel<
  import('react').ComponentProps<
    typeof import('@/components/habits-workspace').HabitsWorkspace
  >
>(() =>
  import('@/components/habits-workspace').then((module) => ({
    default: module.HabitsWorkspace,
  })),
);
const ProjectsWorkspace = deferredPanel<
  import('react').ComponentProps<
    typeof import('@/components/projects-workspace').ProjectsWorkspace
  >
>(() =>
  import('@/components/projects-workspace').then((module) => ({
    default: module.ProjectsWorkspace,
  })),
);
const CategoriesWorkspace = deferredPanel<
  import('react').ComponentProps<
    typeof import('@/components/categories-workspace').CategoriesWorkspace
  >
>(() =>
  import('@/components/categories-workspace').then((module) => ({
    default: module.CategoriesWorkspace,
  })),
);
const PlanReview = deferredPanel<
  import('react').ComponentProps<
    typeof import('@/components/plan-review').PlanReview
  >
>(() =>
  import('@/components/plan-review').then((module) => ({
    default: module.PlanReview,
  })),
);
const AnalyticsWorkspace = deferredPanel<
  import('react').ComponentProps<
    typeof import('@/components/analytics-workspace').AnalyticsWorkspace
  >
>(() =>
  import('@/components/analytics-workspace').then((module) => ({
    default: module.AnalyticsWorkspace,
  })),
);
const DailyReview = deferredPanel<
  import('react').ComponentProps<
    typeof import('@/components/daily-review').DailyReview
  >
>(() =>
  import('@/components/daily-review').then((module) => ({
    default: module.DailyReview,
  })),
);
const QuickRecord = deferredPanel<
  import('react').ComponentProps<
    typeof import('@/components/quick-record').QuickRecord
  >
>(() =>
  import('@/components/quick-record').then((module) => ({
    default: module.QuickRecord,
  })),
);
const ConflictList = deferredPanel<
  import('react').ComponentProps<
    typeof import('@/components/conflict-list').ConflictList
  >
>(() =>
  import('@/components/conflict-list').then((module) => ({
    default: module.ConflictList,
  })),
);
const MobileRecordList = deferredPanel<
  import('react').ComponentProps<
    typeof import('@/components/mobile-record-list').MobileRecordList
  >
>(() =>
  import('@/components/mobile-record-list').then((module) => ({
    default: module.MobileRecordList,
  })),
);

const ReminderCenter = deferredPanel<
  import('react').ComponentProps<
    typeof import('@/components/reminder-center').ReminderCenter
  >
>(
  () =>
    import('@/components/reminder-center').then((module) => ({
      default: module.ReminderCenter,
    })),
  null,
);

const pagePanels = {
  reminders: ReminderCenter,
  records: MobileRecordList,
  calendar: CalendarWorkspace,
  tasks: TasksWorkspace,
  notes: DailyNotes,
  projects: ProjectsWorkspace,
  categories: CategoriesWorkspace,
  more: MoreWorkspace,
  today: TodayWorkspace,
  settings: SettingsWorkspace,
  habits: HabitsWorkspace,
  analytics: AnalyticsWorkspace,
  review: PlanReview,
  'day-review': DailyReview,
  quick: QuickRecord,
  conflicts: ConflictList,
} as const;
function preloadPage(page: string) {
  const panel = pagePanels[page as keyof typeof pagePanels];
  // A failed speculative fetch must remain retryable when the page is opened.
  return panel?.preload().catch(() => undefined);
}

async function download(
  name: string,
  contents: string,
  type = 'application/json',
) {
  return getPlatform().exportFile(name, contents, type);
}
export default function TimeFlowApp() {
  const {
    tr,
    locale,
    duration,
    dateTime,
    categoryPath,
    message: localizeMessage,
  } = useI18n();

  const nav = [
    { id: 'today', icon: Clock3, label: tr('今天') },
    { id: 'records', icon: List, label: tr('所有记录') },
    { id: 'notes', icon: NotebookPen, label: tr('每日随手记') },
    { id: 'calendar', icon: CalendarDays, label: tr('日历') },
    { id: 'tasks', icon: CircleCheck, label: tr('待办任务') },
    { id: 'projects', icon: Folder, label: tr('长期任务') },
    { id: 'habits', icon: Target, label: tr('目标与习惯') },
    { id: 'analytics', icon: ChartNoAxesCombined, label: tr('时间分析') },
    { id: 'review', icon: Target, label: tr('计划复盘') },
    { id: 'day-review', icon: NotebookPen, label: tr('每日回顾') },
    { id: 'categories', icon: Shapes, label: tr('分类与标签') },
    { id: 'conflicts', icon: GitCompareArrows, label: tr('冲突列表') },
    { id: 'settings', icon: Settings2, label: tr('数据与设置') },
  ];
  const isMobile = useIsMobile();
  const [focusedHabit, setFocusedHabit] = useState<string>();
  const [lastPlanPage, setLastPlanPage] = useState('calendar');
  const [retainedPages, setRetainedPages] = useState<string[]>([]);
  const [languageOpen, setLanguageOpen] = useState(false);
  const [calendarMemory, setCalendarMemory] = useState(
    new Map<string, CalendarNavigation>(),
  );
  const [taskMemory, setTaskMemory] = useState(
    new Map<string, TaskNavigation>(),
  );
  const [reminderRequest, setReminderRequest] = useState(0);
  const [searchRequest, setSearchRequest] = useState(0);
  const [focusedProject, setFocusedProject] = useState<string | null>(null);
  const [taskProject, setTaskProject] = useState<string | null>(null);
  const [taskRequest, setTaskRequest] = useState(0);
  const [taskCreate, setTaskCreate] = useState(false);
  const [schedulingHabit, setSchedulingHabit] = useState<string | null>(null);
  const [rescheduling, setRescheduling] = useState<Plan | null>(null);
  const [schedulingTask, setSchedulingTask] = useState<string | null>(null);
  const [noteRequest, setNoteRequest] = useState<{
    all?: boolean;
    id?: string;
    date?: string;
  } | null>(null);
  const [homeToolbar, setHomeToolbar] = useState<HTMLDivElement | null>(null);
  const [homeDock, setHomeDock] = useState<HTMLDivElement | null>(null);
  const [compact, setCompact] = useState(false);
  const compactRef = useRef(false);
  const quickReturn = useRef('today');
  const quickDirty = useRef(false);
  const markQuickDirty = useCallback((value: boolean) => {
    quickDirty.current = value;
  }, []);
  const [pendingReminders, setPendingReminders] = useState(0);
  const [reviewConflict, setReviewConflict] = useState<
    import('@/lib/core').Conflict | null
  >(null);
  const [conflictsReturn, setConflictsReturn] = useState('more');
  const [conflictRequest, setConflictRequest] = useState<{
    entityId?: string;
    request: number;
  }>({ request: 0 });
  const [quickRequest, setQuickRequest] = useState(0);
  const [quickNoteFocus, setQuickNoteFocus] = useState(0);
  const [restoring, setRestoring] = useState(false);
  const [indexProgress, setIndexProgress] = useState<IndexProgress>();
  const [state, setState] = useState<LocalState | null>(null),
    [page, setPage] = useState('today'),
    [focusedTask, setFocusedTask] = useState<string | null>(null),
    [calendarFocus, setCalendarFocus] = useState<{
      start?: number;
      create?: boolean;
      date?: string;
      projectId?: string;
      taskId?: string;
      planId?: string;
      request?: number;
    }>({}),
    [demo, setDemo] = useState(false),
    [now, setNow] = useState(Date.now),
    [sysZone, setSysZone] = useState(systemZone);
  if ((page === 'quick' || page === 'notes') && !retainedPages.includes(page))
    setRetainedPages([...retainedPages, page]);
  const navigationScope =
    String(demo) + ':' + (state?.workspace.manifest.workspaceId || 'loading');
  const [previousNavigation, setPreviousNavigation] = useState({
    page,
    navigationScope,
  });
  if (
    previousNavigation.page !== page ||
    previousNavigation.navigationScope !== navigationScope
  ) {
    setPreviousNavigation({ page, navigationScope });
    setSchedulingTask(null);
    setRescheduling(null);
    if (mobileSection(page) === 'plan') setLastPlanPage(page);
  }
  useEffect(() => {
    // Warm only the common first destinations, after startup has settled.
    // Importing a module does not mount it or compute its reports.
    const pages = [
      'records',
      'tasks',
      'calendar',
      'analytics',
      'notes',
      'reminders',
    ];
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const next = async () => {
      const destination = pages.shift();
      if (stopped || !destination) return;
      await preloadPage(destination);
      if (!stopped) timer = setTimeout(() => void next(), 800);
    };
    timer = setTimeout(() => void next(), 1200);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, []);
  useDialogViewport();
  const rememberCalendar = useCallback(
    (value: CalendarNavigation) => {
      setCalendarMemory((previous) =>
        new Map(previous).set(navigationScope, value),
      );
    },
    [navigationScope],
  );
  const rememberTasks = useCallback(
    (value: TaskNavigation) => {
      setTaskMemory((previous) =>
        new Map(previous).set(navigationScope, value),
      );
    },
    [navigationScope],
  );
  const demoRef = useRef(false),
    stateRef = useRef<LocalState | null>(null);
  useLayoutEffect(() => {
    stateRef.current = state;
  }, [state]);
  const [notice, setNotice] = useState<{
      text: string;
      error: boolean;
      temporaryTimerId?: string;
      calendarDate?: string;
      segment?: SavedSegment;
      undo?: LocalState['entryUndo'];
    } | null>(null),
    [busy, setBusy] = useState(false);
  const [pinnedDate, setPinnedDate] = useState<string | null>(null);
  const [recordsReturn, setRecordsReturn] = useState({
    page: 'today',
    scope: navigationScope,
  });
  const recordsParent =
    recordsReturn.scope === navigationScope ? recordsReturn.page : 'today';
  const [templateRequest, setTemplateRequest] = useState<{
    workspaceId: string;
    history?: Entry;
  } | null>(null);
  const [organizer, setOrganizer] = useState<OrganizerRequest | null>(null);
  const [organizerScope, setOrganizerScope] = useState(navigationScope);
  if (organizerScope !== navigationScope) {
    setOrganizerScope(navigationScope);
    setTemplateRequest(null);
    setOrganizer(null);
  }
  const [confirm, setConfirm] = useState<ConfirmRequest | null>(null);
  function notify(text: string, error = false) {
    setNotice({ text, error });
  }
  const githubSync = useGithubSync(state, demo, (text) => {
    if (!notice?.temporaryTimerId) notify(text);
  });
  // A first upload may open a modal immediately after a temporary timer
  // joins the workspace. Keep its action available after the review.
  const waitingForReview = !!(notice?.temporaryTimerId && githubSync.pending);
  useEffect(() => {
    if (!notice || notice.error || notice.calendarDate || waitingForReview)
      return;
    const timer = setTimeout(
      () => {
        setNotice((current) => (current === notice ? null : current));
      },
      notice.segment ? 15000 : 6000,
    );
    return () => clearTimeout(timer);
  }, [notice, waitingForReview]);
  const syncConnection = useSyncConnection({
    state,
    setState,
    demo,
    githubSync,
    notify,
    setConfirm,
  });
  const { syncing, doSync } = syncConnection;
  const reportWorkspaceError = useEffectEvent((e: unknown) =>
    notify(localizeMessage(e), true),
  );
  // Settings owns its archive previews and loads export data on demand.
  // Opening the sync controls must not hydrate the entire entry history.
  const archivePage = ![
    'today',
    'quick',
    'notes',
    'more',
    'calendar',
    'analytics',
    'settings',
  ].includes(page);
  const needsArchive = useEffectEvent(() => archivePage);
  useEffect(() => {
    const loader = workspaceRefresh(
      () =>
        needsArchive()
          ? readState()
          : readRecordingView(
              true,
              stateRef.current ? undefined : setIndexProgress,
            ),
      (s) => {
        if (!demoRef.current) setState(s);
      },
      reportWorkspaceError,
    );
    const refresh = (saved?: LocalState) => {
      if (!demoRef.current)
        loader.refresh(
          saved?.workspace.entryWindow && needsArchive() ? undefined : saved,
        );
    };
    refresh();
    const interval = setInterval(() => {
      if (!getPlatform().lifecycle.active()) return;
      setSysZone(systemZone());
      setNow((previous) =>
        floorMinute(Date.now()) === floorMinute(previous)
          ? previous
          : Date.now(),
      );
    }, 15000);
    const foreground = () => {
      if (!getPlatform().lifecycle.active()) return;
      setNow(Date.now());
      setSysZone(systemZone());
      refresh();
    };
    const stopWorkspace = getPlatform().observeWorkspace(refresh);
    const stopLifecycle = getPlatform().lifecycle.subscribe(
      foreground,
      reportWorkspaceError,
    );
    void import('@/lib/github')
      .then(({ recoverSyncOwnership }) => recoverSyncOwnership())
      .catch(reportWorkspaceError);
    getPlatform().prepare();
    return () => {
      loader.dispose();
      clearInterval(interval);
      stopWorkspace();
      stopLifecycle();
    };
  }, []);
  const openConflicts = useCallback(
    (entityId?: string) => {
      if (page !== 'conflicts') setConflictsReturn(page);
      setConflictRequest((previous) => ({
        entityId,
        request: previous.request + 1,
      }));
      setPage('conflicts');
      setNotice(null);
    },
    [page],
  );
  const conflictItems = useMemo(
    () => conflictListItems(state?.conflicts || []),
    [state?.conflicts],
  );
  const w = state?.workspace;
  const tasksById = useMemo(
    () => new Map(w?.tasks.map((task) => [task.id, task])),
    [w?.tasks],
  );
  const plansById = useMemo(
    () => new Map(w?.plans.map((plan) => [plan.id, plan])),
    [w?.plans],
  );
  const zone =
    w?.preferences.timezoneMode === 'fixed'
      ? w.preferences.fixedTimeZone
      : sysZone;
  const today = dateKey(now, zone);
  const selectedDate = selectedDay(pinnedDate, today);
  const setSelectedDate = (day: string) =>
    setPinnedDate(day === today ? null : day);
  const ahead = useMemo(
    () => w?.entries.find((e) => !e.deletedAt && clockAhead(e, now)),
    [w?.entries, now],
  );
  const homeDay = page === 'today' ? selectedDate : '';
  const localDay = useLocalRange(state, homeDay, homeDay, zone, true);
  const needHistory = !!w?.entryWindow && archivePage;
  useEffect(() => {
    if (!state || demo) return;
    // Keep the authoritative state bound to its storage revision. Screens
    // compose older rows separately, never as the base of a write.
    if (
      !needHistory &&
      (archivePage ||
        state.workspace.entryWindow ||
        !getPlatform().workspace.readView)
    )
      return;
    let stale = false;
    void (needHistory ? readState() : readRecordingView(true)).then(
      (next) => {
        if (!needHistory && !next.workspace.entryWindow) return;
        if (!stale) setState((current) => (current === state ? next : current));
      },
      (error) => {
        if (!stale) reportWorkspaceError(error);
      },
    );
    return () => {
      stale = true;
    };
  }, [state, needHistory, archivePage, demo]);
  useEffect(() => {
    const recent = state?.workspace.entryWindow;
    if (
      !recent ||
      demo ||
      page !== 'today' ||
      selectedDate !== today ||
      recent.from <= Date.now() - 30 * 86400000
    )
      return;
    // Enrich the first paint once for recent suggestions. Entry-only writes
    // then update this bounded set in place, without re-reading the month.
    let stale = false;
    const cancel = whenIdle(() => {
      void readRecordingView().then(
        (next) => {
          if (
            !stale &&
            next.workspace.entryWindow &&
            next.workspace.entryWindow.from < recent.from
          )
            setState((current) => (current === state ? next : current));
        },
        (error) => {
          if (!stale) reportWorkspaceError(error);
        },
      );
    });
    return () => {
      stale = true;
      cancel();
    };
  }, [state, demo, page, selectedDate, today]);
  const recordsView = useRecordsView({
    workspace: w,
    conflicts: state?.conflicts,
    zone,
    page,
    navigationScope,
  });
  const analyticsState = useAnalytics({
    state,
    conflicts: state?.conflicts,
    zone,
    today,
    now,
    active: page === 'analytics',
    clockKey: page,
  });
  async function change(
    fn: WorkspaceEdit,
    message?: string,
    forceBackup = false,
    deferSync = false,
    recording: EntryWrite = false,
  ) {
    try {
      let next: LocalState;
      if (demoRef.current) {
        next = clone(stateRef.current!);
        await fn(next.workspace, next);
        validateWorkspace(next.workspace);
        next.revision++;
        setState(next);
      } else {
        next = await mutateWorkspace(fn, {
          forceBackup,
          deferSync,
          recording: recording ? (stateRef.current ?? undefined) : undefined,
          scope: typeof recording === 'object' ? recording : undefined,
        });
        stateRef.current = next;
        setState(next);
      }
      if (message) notify(message);
      return next;
    } catch (e) {
      const msg = localizeMessage(e);
      notify(msg, true);
      throw e;
    }
  }
  async function action(fn: () => Promise<unknown>) {
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      notify(localizeMessage(e), true);
      void getPlatform()
        .host?.show()
        .catch(() => {});
    } finally {
      setBusy(false);
    }
  }
  function offerCompletion(
    segment: SavedSegment,
    undo?: LocalState['entryUndo'],
  ) {
    setNotice({
      segment,
      undo,
      text: tr('已保存「{{title}}」的投入', { title: segment.plan.title }),
      error: false,
    });
  }
  const timer = useRunningTimer({
    workspace: w,
    deviceId: state?.deviceId,
    zone,
    change,
    goToday: () => {
      if (page !== 'habits') setPage('today');
    },
    onSegment: offerCompletion,
    correctTime: (entry, atMs) => entryEditor.correctTime(entry, atMs),
  });
  const {
    active,
    description,
    draftId,
    shortStop,
    flushRunningDraft,
    stop,
    startTask,
    startCalendarPlan,
    startProject,
  } = timer;
  const entryEditor = useEntryEditor({
    workspace: localDay.workspace,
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
    saved: (undo, segment) =>
      segment
        ? offerCompletion(segment, undo)
        : setNotice({ text: tr('记录已保存'), error: false, undo }),
    clearRunningDraft: timer.clearRunningDraft,
  });
  const { openEntry } = entryEditor;
  const categoryEditor = useCategoryEditor({ busy, setBusy, change });
  const { openCategory } = categoryEditor;
  useLayoutEffect(
    () =>
      registerQuickCategory((onCreated, initialName = '') =>
        openCategory(
          undefined,
          { name: initialName, color: w ? nextCategoryColor(w) : COLORS[0] },
          onCreated,
        ),
      ),
    [openCategory, w],
  );
  function exportFile(name: string, contents: string, type?: string) {
    void action(() => download(name, contents, type));
  }
  function navigatePage(next: string) {
    if (page === next) return;
    if (next === 'calendar') setCalendarFocus({});
    if (next === 'tasks') {
      setFocusedTask(null);
      setTaskCreate(false);
    }
    if (next === 'habits') setFocusedHabit(undefined);
    setPage(next);
  }
  function openTask(id?: string, project?: string, create = false) {
    setTaskCreate(create);
    setTaskProject(project || null);
    setFocusedTask(id || null);
    setTaskRequest((request) => request + 1);
    setPage('tasks');
  }
  function taskLink(entry: Entry) {
    const task = entry.taskId && tasksById.get(entry.taskId);
    const plan = entry.planId && plansById.get(entry.planId);
    return (
      <>
        {task ? (
          <button
            className="task-record-link"
            onClick={() => openTask(task.id)}
          >
            <CircleCheck size={14} />
            {task.title}
            {task.deletedAt ? tr('（已删除）') : ''}
          </button>
        ) : null}
        {plan && (
          <button
            className="task-record-link"
            onClick={() => openCalendar(undefined, plan.id)}
          >
            <CalendarDays size={14} />
            {plan.title}
            {plan.deletedAt ? tr('（已取消）') : ''}
          </button>
        )}
      </>
    );
  }
  function openCalendar(
    taskId?: string,
    planId?: string,
    projectId?: string,
    start?: number,
  ) {
    setCalendarFocus((previous) => ({
      start,
      create: start !== undefined,
      date: start !== undefined ? dateKey(start, zone) : undefined,
      taskId,
      planId,
      projectId,
      request: (previous.request || 0) + 1,
    }));
    setPage('calendar');
  }
  function recordCalendarPlan(p: Plan, reviewDate?: string) {
    const schedule = p.schedule;
    // oxlint-disable-next-line react/react-compiler -- This event may follow a suspended tab.
    const minute = Math.floor(Date.now() / 60000) * 60000;
    const slot =
      schedule.kind === 'timed'
        ? {
            start: Date.parse(schedule.start),
            end: Math.min(Date.parse(schedule.end), minute),
          }
        : null;
    openEntry(undefined, {
      taskId: p.taskId || undefined,
      planId: p.id,
      interval: slot && slot.end > slot.start ? slot : undefined,
      recordDate:
        reviewDate ||
        (schedule.kind === 'all-day' && schedule.startDate < today
          ? schedule.startDate
          : undefined),
      pending: reviewDate ? p : undefined,
    });
  }
  async function finishCurrent(entry?: Entry) {
    const ended = await stop(entry);
    if (isMobile && ended && !ended.description.trim()) openEntry(ended);
  }
  async function showQuick(asWindow = true) {
    if (!demoRef.current) await flushRunningDraft();
    if (page !== 'quick') quickReturn.current = page;
    setPage('quick');
    if (asWindow) await getPlatform().host?.compact(true);
  }
  async function leaveQuick() {
    if (compactRef.current) await getPlatform().host?.compact(false);
    setPage(quickReturn.current);
  }
  async function saveQuick(command: QuickAction) {
    if (!demoRef.current) await flushRunningDraft();
    return change(
      (ws, local) => {
        return runQuickAction(ws, local, command);
      },
      tr('快捷记录已保存'),
      false,
      false,
      command.kind === 'note'
        ? false
        : {
            running: true,
            probes: [command.kind === 'stop' ? command.entryId : command.id],
          },
    );
  }
  const systemBack = useEffectEvent(async () => {
    if (busy) return;
    if (dismissOverlayOnBack(document)) return;
    await flushRunningDraft();
    if (page !== 'today') {
      setPage(
        page === 'conflicts'
          ? conflictsReturn
          : page === 'records'
            ? recordsParent
            : page === 'settings' || page === 'categories'
              ? 'more'
              : ['review', 'day-review'].includes(page)
                ? 'analytics'
                : 'today',
      );
      return;
    }
    await flushRemindersBeforeQuit();
    await getPlatform().navigation?.background();
  });
  const systemBackError = useEffectEvent((error: unknown) =>
    notify(localizeMessage(error), true),
  );
  useEffect(
    () =>
      getPlatform().navigation?.onBack(
        () => systemBack(),
        (error) => systemBackError(error),
      ),
    [],
  );
  useNativeQuickEntry(
    state,
    demo,
    zone,
    now,
    async (request) => {
      if (busy || demoRef.current) return false;
      if (
        (request.kind === 'stop' || request.kind === 'habit-stop') &&
        request.entryId
      ) {
        if (
          hasUnsavedChanges(window) ||
          document.querySelector(
            '[role="dialog"]:not([data-closed]),[role="alertdialog"]:not([data-closed])',
          )
        )
          return false;
        await flushRunningDraft();
        const latest = await readRecordingView();
        const target = latest.workspace.entries.find(
          (e) => e.id === request.entryId,
        );
        if (
          latest.workspace.manifest.workspaceId !== request.workspaceId ||
          !target ||
          target.deletedAt ||
          target.endedAt ||
          (request.kind === 'habit-stop' &&
            target.habitId !== request.habitId) ||
          (request.expectedStart &&
            target.startedAt !== request.expectedStart) ||
          (request.kind === 'stop' &&
            target.createdOnDeviceId !== latest.deviceId &&
            !request.expectedStart)
        ) {
          setState(latest);
          notify(tr('小组件上的计时已变化，请重新选择。'), true);
          return true;
        }
        if (
          latest.conflicts.some(
            (c) => c.collection === 'entries' && c.entityId === target.id,
          )
        ) {
          setState(latest);
          openConflicts(target.id);
          return true;
        }
        stateRef.current = latest;
        setState(latest);
        const saved = await timer.stop(target, Date.parse(request.at));
        return saved ? true : 'review';
      }
      if (request.kind.startsWith('habit-')) {
        const { handleHabitWidgetAction } =
          await import('@/lib/platform/habit-widget-actions');
        return handleHabitWidgetAction(request, {
          onError: (text) => notify(text, true),
          blocked:
            hasUnsavedChanges(window) ||
            !!document.querySelector('[role="dialog"]'),
          flush: flushRunningDraft,
          save: (apply) => change((_, local) => apply(local)),
          port: getPlatform().quickEntry!,
          zone,
          i18n: { tr, duration, dateTime, message: localizeMessage },
        });
      }
      if (
        hasUnsavedChanges(window) ||
        document.querySelector('[role="dialog"]')
      ) {
        notify(tr('请先保存或关闭当前编辑，再点击桌面快捷入口'));
        return false;
      }
      await flushRunningDraft();
      if (request.kind === 'habits') {
        setFocusedHabit(request.habitId || undefined);
        setPage('habits');
        return true;
      }
      if (request.kind === 'start' || request.kind === 'stop') {
        const { runWidgetRequest } = await import('@/lib/widget-actions');
        // A restored or newly joined workspace must never receive an old action.
        const latest = await readRecordingView();
        if (latest.workspace.manifest.workspaceId !== request.workspaceId) {
          setState(latest);
          notify(tr('工作区已变化，请重新打开快捷记录'), true);
          return true;
        }
        stateRef.current = latest;
        try {
          let changed = false;
          await change(
            async (_, local) => {
              changed = !!(await runWidgetRequest(local, request))?.changed;
            },
            undefined,
            false,
            false,
            { running: true, probes: [request.id] },
          );
          if (changed) notify(tr('快捷记录已保存'));
          setPage('today');
        } catch (error) {
          // Do not leave a rejected template blocking later widget actions.
          if (
            !error ||
            typeof error !== 'object' ||
            !('code' in error) ||
            !['template.changed', 'timer.stale'].includes(String(error.code))
          )
            throw error;
        }
        return true;
      }
      if (request.kind === 'timers') {
        setSelectedDate(today);
        setPage('today');
        return true;
      }
      if (request.kind === 'statistics') {
        const day = dateKey(Date.now(), zone);
        analyticsState.openDistribution(day, day);
        setPage('analytics');
        return true;
      }
      if (request.kind === 'manual') {
        openEntry(undefined, { recordDate: dateKey(Date.now(), zone) });
        return true;
      }
      if (request.kind === 'calendar' || request.kind === 'new-plan') {
        setCalendarFocus((previous) => ({
          create: request.kind === 'new-plan',
          date: dateKey(Date.now(), zone),
          request: (previous.request || 0) + 1,
        }));
        setPage('calendar');
        return true;
      }
      if (request.kind === 'new-task') {
        openTask(undefined, undefined, true);
        return true;
      }
      if (request.kind === 'notes') {
        setNoteRequest({ all: true });
        setPage('notes');
        return true;
      }
      await showQuick(false);
      setQuickRequest((value) => value + 1);
      if (request.kind === 'note') setQuickNoteFocus((value) => value + 1);
      return true;
    },
    (error) => notify(localizeMessage(error), true),
    busy,
    !!shortStop || entryEditor.editing !== undefined,
  );
  const categoryOptions = [
    { value: 'none', label: tr('未分类'), icon: <Folder size={16} /> },
    ...(w?.categories.filter((c) => !c.archivedAt) || []).map((c) => ({
      value: c.id,
      label: categoryPath(w!, c.id),
      icon: <CategoryIcon category={c} size={16} />,
    })),
  ];
  const categoryFilterOptions = [
    { value: 'all', label: tr('所有分类'), icon: <Shapes size={16} /> },
    { value: 'none', label: tr('未分类'), icon: <Folder size={16} /> },
    ...(w?.categories || []).map((c) => ({
      value: c.id,
      label: categoryPath(w!, c.id) + (c.archivedAt ? tr('（已归档）') : ''),
      icon: <CategoryIcon category={c} size={16} />,
    })),
  ];
  function openRecords(
    category = 'all',
    tag = 'all',
    range: { from: string; to: string } | null = null,
  ) {
    if (isMobile) void preloadPage('records');
    if (page !== 'records') setRecordsReturn({ page, scope: navigationScope });
    recordsView.applyFilter(category, tag, range);
    setPage('records');
  }
  function openInterval(interval: TimeInterval) {
    const clipped = { ...interval, end: Math.min(interval.end, Date.now()) };
    if (clipped.end <= clipped.start) {
      notify(tr('请选择已经发生的日期和时间'), true);
      return;
    }
    openEntry(undefined, { interval: clipped });
  }
  usePageScroll(
    page,
    navigationScope,
    page === 'records' ? recordsView.recordFilterKey : '',
  );
  const demoLoading = useRef(false);
  async function toggleDemo() {
    if (demoLoading.current) return;
    demoLoading.current = true;
    try {
      if (demoRef.current) {
        const saved = await readState();
        demoRef.current = false;
        setDemo(false);
        setState(saved);
      } else {
        const { loadDemoWorkspace } = await import('@/lib/demo');
        const s = initialState();
        s.workspace = await loadDemoWorkspace();
        demoRef.current = true;
        setDemo(true);
        setState(s);
      }
      setSelectedDate(today);
      setPage('today');
      setNotice(null);
    } catch (error) {
      notify(localizeMessage(error), true);
    } finally {
      demoLoading.current = false;
    }
  }
  const desktop = useDesktop({
    onCompact: (enabled) => {
      const wasCompact = compactRef.current;
      compactRef.current = enabled;
      setCompact(enabled);
      if (enabled) {
        if (page !== 'quick') quickReturn.current = page;
        setPage('quick');
      } else if (wasCompact && !quickDirty.current)
        setPage(quickReturn.current);
    },
    running: !!active && !demo,
    label:
      active && !demo
        ? duration(now - Date.parse(timer.displayStart || active.startedAt)) +
          (active.description ? ' · ' + active.description : tr(' · 正在计时'))
        : tr('准备记录'),
    status: githubSync.status,
    onError: (message) => notify(message, true),
    onAction: async (command) => {
      if (command === 'quit') {
        const checkDrafts = () => {
          if (quickDirty.current) {
            setPage('quick');
            throw new Error(tr('快捷记录有未保存的内容，请先保存或清空后退出'));
          }
          if (hasUnsavedChanges(window))
            throw new Error(tr('请先保存或取消当前编辑，再退出应用。'));
        };
        checkDrafts();
        if (!demoRef.current) await flushRunningDraft();
        await flushRemindersBeforeQuit();
        // Editing can continue while the asynchronous flush is in progress.
        checkDrafts();
        await getPlatform().host?.quit();
        return;
      }
      if (!stateRef.current) throw new Error(tr('工作区正在打开，请稍后重试'));
      if (command === 'compact') {
        await showQuick();
        return;
      }
      if (demoRef.current)
        throw new Error(tr('请先返回我的数据，再使用菜单栏记录'));
      if (command === 'quick-add') {
        openEntry();
        return;
      }
      await action(async () => {
        // A CLI operation may have changed the shared timer since the last
        // render. Stop the current timer while preserving any unsaved UI draft.
        const current = await readRecordingView();
        stateRef.current = current;
        setState(current);
        const entries = current.workspace.entries.filter(
          (e) => !e.endedAt && !e.deletedAt,
        );
        if (command === 'start') await timer.begin(undefined, entries);
        if (command === 'stop') {
          if (!entries.length) throw new Error(tr('当前没有正在计时的记录'));
          await stop(undefined, Date.now(), entries);
        }
        if (command === 'sync') {
          await githubSync.syncNow(
            githubSync.credential.token,
            githubSync.credential.remembered,
          );
          setState(await readRecordingView(true));
          notify(tr('已确认同步到仓库'));
        }
      });
    },
  });
  const dirty = useMemo(() => (state ? workspaceDirty(state) : false), [state]);
  const openToolEntry = useEffectEvent(() => openEntry());
  useEffect(() => {
    const context = (
      document as Document & {
        modelContext?: {
          registerTool: (
            tool: unknown,
            options: { signal: AbortSignal },
          ) => unknown;
        };
      }
    ).modelContext;
    if (!context?.registerTool) return;
    const controller = new AbortController();
    const tools = [
      {
        name: 'timeflow_read_summary',
        title: tr('查看时间汇总'),
        description: tr('读取当前工作区指定日期范围的实际时间分析。'),
        inputSchema: {
          type: 'object',
          properties: { from: { type: 'string' }, to: { type: 'string' } },
          required: ['from', 'to'],
          additionalProperties: false,
        },
        annotations: { readOnlyHint: true, untrustedContentHint: true },
        execute: async (input: unknown) => {
          if (
            !input ||
            typeof input !== 'object' ||
            !('from' in input) ||
            !('to' in input) ||
            typeof input.from !== 'string' ||
            typeof input.to !== 'string'
          )
            throw new Error(tr('日期格式为 YYYY-MM-DD'));
          if (!stateRef.current) throw new Error(tr('工作区尚未加载'));
          if (
            !/^\d{4}-\d{2}-\d{2}$/.test(input.from) ||
            !/^\d{4}-\d{2}-\d{2}$/.test(input.to)
          )
            throw new Error(tr('日期格式为 YYYY-MM-DD'));
          const snapshot = stateRef.current.workspace.entryWindow
            ? await readState()
            : stateRef.current;
          const ws = snapshot.workspace;
          const reportZone =
            ws.preferences.timezoneMode === 'fixed'
              ? ws.preferences.fixedTimeZone
              : systemZone();
          const r = await loadReport(ws, input.from, input.to, reportZone, {
            excludedIds: snapshot.conflicts
              .filter((c) => c.collection === 'entries')
              .map((c) => c.entityId),
          });
          return {
            from: r.from,
            to: r.to,
            timeZone: r.timeZone,
            totalSeconds: r.totalMs / 1000,
            coverageSeconds: r.coveredMs / 1000,
            entryCount: r.count,
          };
        },
      },
      {
        name: 'timeflow_open_add_entry',
        title: tr('打开补记表单'),
        description: tr(
          '打开时间记录补记表单，不创建记录；用户填写并保存后才创建。',
        ),
        inputSchema: {
          type: 'object',
          properties: {},
          additionalProperties: false,
        },
        annotations: { readOnlyHint: false },
        execute: async () => {
          openToolEntry();
          return { status: 'form_opened' };
        },
      },
    ];
    for (const tool of tools) {
      // Experimental browser API: partial implementations may throw either
      // synchronously or via rejection; tool registration is best-effort.
      try {
        void Promise.resolve(
          context.registerTool(tool, { signal: controller.signal }),
        ).catch(() => {});
      } catch {}
    }
    return () => controller.abort();
  }, [zone, tr]);
  // Loading an archive must not unmount retained editors. A draft can
  // outlive multiple transitions between a recent view and the full view.
  const contentPage = needHistory ? null : page;
  if (!state || !w)
    return (
      <main className="loading-workspace">
        <BrandMark size={48} />
        <h1>LifeLog</h1>
        <p id="loading-workspace-status" aria-live="polite">
          {notice?.text ||
            (indexProgress
              ? tr(
                  '正在检查本机记录… 已完成 {{done}} / {{total}} 个月',
                  indexProgress,
                )
              : tr('正在打开本机工作区…'))}
        </p>
        {!notice?.text && indexProgress && (
          <progress
            aria-labelledby="loading-workspace-status"
            value={indexProgress.done}
            max={indexProgress.total}
          />
        )}
        {indexProgress && <TemporaryTimer />}
      </main>
    );
  const waiting = waitingForRecent(state, syncing);
  const cat = (id: string | null) => w.categories.find((c) => c.id === id);
  const entryActions = (e: Entry): EntryAction[] =>
    e.deletedAt
      ? [
          {
            label: tr('恢复记录'),
            icon: RotateCcw,
            run: () =>
              void action(() =>
                change(
                  async (ws) => {
                    await runOperation(
                      updateEntryProgram(ws, e.id, { deletedAt: null }),
                    );
                  },
                  tr('记录已恢复'),
                  false,
                  false,
                  byEntryId(e),
                ),
              ),
          },
        ]
      : [
          ...(e.endedAt
            ? [
                {
                  label: tr('再做一次'),
                  repeat: true,
                  icon: Play,
                  run: () =>
                    void action(async () => {
                      const { repeatEntryProgram } =
                        await import('@/lib/entry-organizer');
                      await timer.begin(
                        (ws, local, at, original) => {
                          const source = original.entries.find(
                            (row) => row.id === e.id,
                          );
                          if (!source || source.deletedAt || !source.endedAt)
                            throw new Error(tr('记录不存在'));
                          return repeatEntryProgram(
                            { ...ws, entries: [source] },
                            e.id,
                            local.deviceId,
                            zone,
                            at,
                            local.conflicts,
                          );
                        },
                        undefined,
                        { ...byEntryId(e), running: true },
                      );
                    }),
                },
                {
                  label: tr('保存为模板'),
                  icon: Shapes,
                  run: () =>
                    setTemplateRequest({
                      workspaceId: w.manifest.workspaceId,
                      history: clone(e),
                    }),
                },
                {
                  label: tr('拆分记录'),
                  icon: Scissors,
                  run: () =>
                    setOrganizer({
                      kind: 'split',
                      entries: [clone(e)],
                      workspaceId: w.manifest.workspaceId,
                    }),
                },
              ]
            : []),
          { label: tr('编辑记录'), icon: Pencil, run: () => openEntry(e) },
          {
            label: tr('删除记录'),
            icon: Trash2,
            destructive: true,
            run: () =>
              void action(() =>
                change(
                  async (ws) => {
                    await runOperation(
                      updateEntryProgram(ws, e.id, {
                        deletedAt: new Date().toISOString(),
                      }),
                    );
                  },
                  tr('已移到回收站，可在所有记录中恢复'),
                  false,
                  false,
                  byEntryId(e),
                ),
              ),
          },
        ];
  const rowActions = (e: Entry) => (
    <EntryActions disabled={busy} actions={entryActions(e)} />
  );
  const statusInHeader =
    isMobile &&
    (['today', 'analytics', 'notes', 'more'].includes(page) ||
      mobileSection(page) === 'plan');
  const mobileStatus = (
    <button
      className="mobile-sync-status"
      onClick={() =>
        state.conflicts.length ? openConflicts() : setPage('settings')
      }
    >
      <RefreshCw size={12} className={syncing ? 'spin' : ''} />
      {busy || draftId
        ? tr('正在保存…')
        : syncing
          ? tr('同步中')
          : state.conflicts.length
            ? tr('有同步冲突')
            : state.remote
              ? dirty
                ? tr('待同步')
                : tr('已同步')
              : tr('本机保存')}
    </button>
  );
  return (
    <SidebarProvider
      className={compact ? 'quick-window' : undefined}
      style={{ '--sidebar-width': '236px' } as CSSProperties}
    >
      <Sidebar
        navigationTitle={tr('工作区导航')}
        navigationDescription={tr('选择页面，或切换示例与我的数据。')}
      >
        <SidebarContent
          className="timeflow-sidebar-content"
          tabIndex={0}
          aria-label={tr('工作区导航')}
        >
          <div className="brand">
            <BrandMark />
            LifeLog
            <SidebarNavigationButton
              className="sidebar-close md:hidden"
              aria-label={tr('关闭导航')}
            >
              <X size={18} />
            </SidebarNavigationButton>
          </div>
          <div className="nav-caption">
            {demo ? tr('示例工作区') : tr('我的工作区')}
          </div>
          <nav className="sidebar-nav">
            {/* Only the desktop app can turn Quick Record into a floating
             * window; on the web it would just duplicate Today and Notes. */}
            {getPlatform().host && (
              <SidebarNavigationButton
                onClick={() => void action(() => showQuick())}
              >
                <ArrowUpRight size={19} />
                {tr('快捷记录')}
              </SidebarNavigationButton>
            )}
            <SidebarNavigationButton
              onClick={() => setSearchRequest((request) => request + 1)}
            >
              <Search size={19} />
              {tr('全局搜索')}
            </SidebarNavigationButton>
            {nav.map((n, index) => (
              <div key={n.id}>
                {(index === 0 ||
                  index === 3 ||
                  index === 7 ||
                  index === 10) && (
                  <div className="sidebar-group-label">
                    {index === 0
                      ? tr('记录')
                      : index === 3
                        ? tr('计划导航')
                        : index === 7
                          ? tr('回顾')
                          : tr('管理')}
                  </div>
                )}
                <SidebarNavigationButton
                  className={page === n.id ? 'active' : ''}
                  key={n.id}
                  onPointerEnter={() => void preloadPage(n.id)}
                  onFocus={() => void preloadPage(n.id)}
                  onPointerDown={() => void preloadPage(n.id)}
                  onClick={() => {
                    if (n.id === 'records') openRecords();
                    else if (n.id === 'conflicts') openConflicts();
                    else {
                      setFocusedTask(null);
                      if (n.id === 'calendar') setCalendarFocus({});
                      setPage(n.id);
                    }
                    setNotice(null);
                  }}
                >
                  <n.icon size={19} />
                  {n.label}
                  {n.id === 'conflicts' && state.conflicts.length > 0 && (
                    <span className="nav-count">{conflictItems.length}</span>
                  )}
                </SidebarNavigationButton>
              </div>
            ))}
          </nav>
          <div className="nav-caption">{tr('我的分类')}</div>
          <div className="sidebar-categories">
            {w.categories
              .filter((c) => !c.archivedAt)
              .slice(0, 6)
              .map((c) => (
                <SidebarNavigationButton
                  key={c.id}
                  onClick={() => openRecords(c.id)}
                >
                  <span style={{ background: c.color }} />
                  {c.name}
                </SidebarNavigationButton>
              ))}
          </div>
        </SidebarContent>
        <div className="sidebar-footer">
          <SidebarNavigationButton onClick={() => void toggleDemo()}>
            <Sparkles size={16} />
            {demo ? tr('返回我的数据') : tr('体验示例数据')}
            <ArrowUpRight size={14} />
          </SidebarNavigationButton>
          <div className="local-status">
            <span className="status-dot" />
            {tr('本地优先 · 自由流动')}
          </div>
          <span className="version-label">
            {versionLabel(
              getPlatform().navigation
                ? getPlatform().kind.toUpperCase()
                : getPlatform().kind === 'desktop'
                  ? 'DESKTOP'
                  : 'WEB',
              appVersion,
            )}
          </span>
        </div>
      </Sidebar>
      <main
        className={
          'workspace' + (active || page === 'today' ? ' has-mobile-timer' : '')
        }
        data-page={page}
        data-compact-header={statusInHeader || undefined}
        data-platform={getPlatform().kind}
      >
        <header className="topbar">
          <div>
            <div className="mobile-brand">
              <BrandMark size={27} />
              <span>LifeLog</span>
            </div>
            <div className="flex items-center gap-2">
              {isMobile &&
                [
                  'settings',
                  'conflicts',
                  'categories',
                  'records',
                  'review',
                  'day-review',
                ].includes(page) && (
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={tr('返回上一级')}
                    onClick={() =>
                      setPage(
                        page === 'conflicts'
                          ? conflictsReturn
                          : page === 'records'
                            ? recordsParent
                            : ['review', 'day-review'].includes(page)
                              ? 'analytics'
                              : 'more',
                      )
                    }
                  >
                    <ChevronLeft size={20} />
                  </Button>
                )}
              <h1>
                {page === 'more'
                  ? tr('更多')
                  : isMobile && page === 'today'
                    ? tr('记录')
                    : isMobile && mobileSection(page) === 'plan'
                      ? tr('计划导航')
                      : isMobile && page === 'notes'
                        ? tr('随记')
                        : isMobile && page === 'analytics'
                          ? tr('统计')
                          : page === 'quick'
                            ? tr('快捷记录')
                            : page === 'today'
                              ? tr('今天，专注当下')
                              : nav.find((n) => n.id === page)?.label}
              </h1>
              {statusInHeader && mobileStatus}
            </div>
            <p className="muted">
              {page === 'today'
                ? new Intl.DateTimeFormat(locale, {
                    timeZone: zone,
                    year: 'numeric',
                    month: 'long',
                    day: 'numeric',
                    weekday: 'long',
                  }).format(now)
                : page === 'review'
                  ? tr('对照计划与真实投入，逐步找到适合自己的节奏。')
                  : page === 'calendar'
                    ? tr('把要做的事放进日历，按实际发生的时间记录。')
                    : page === 'notes'
                      ? tr('随手留下文字，以后按日期或内容查找。')
                      : page === 'tasks'
                        ? tr('安排要做的事，积累每次真实投入。')
                        : page === 'analytics'
                          ? tr('读懂每一段投入的方向。')
                          : page === 'categories'
                            ? tr('用颜色与图标，让记录一目了然。')
                            : page === 'conflicts'
                              ? tr('不同版本留在这里，由你决定何时处理。')
                              : page === 'habits'
                                ? tr('一点一滴，留下持续的生活记录。')
                                : page === 'settings'
                                  ? tr('你的数据，始终由你掌握。')
                                  : tr('每一个片段，都是时间的足迹。')}
            </p>
          </div>
          <div className="top-actions">
            {isMobile && page === 'today' && (
              <div ref={setHomeToolbar} className="home-layout-action" />
            )}
            <WorkspaceSearch
              key={'search:' + String(demo) + w.manifest.workspaceId}
              state={state}
              zone={zone}
              now={now}
              openRequest={searchRequest}
              download={githubSync.download}
              onSelect={(result) => {
                if (result.conflict) {
                  openConflicts(result.id);
                  return;
                }
                if (result.kind === 'entry') {
                  const entry = w.entries.find((e) => e.id === result.id);
                  if (entry) openEntry(entry);
                  else if (w.entryWindow)
                    void action(async () => {
                      const store = getPlatform().workspace;
                      const found = store.entry
                        ? await store.entry(state, result.id)
                        : (
                            await readState({
                              withBaseline: false,
                              withJoinBackups: false,
                            })
                          ).workspace.entries.find((e) => e.id === result.id);
                      if (!found || stateRef.current !== state)
                        throw new Error(tr('记录有变化，请重新搜索'));
                      openEntry(found);
                    });
                } else if (result.kind === 'habit') {
                  setFocusedHabit(result.id);
                  setPage('habits');
                } else if (result.kind === 'project') {
                  setFocusedProject(result.id);
                  setPage('projects');
                } else if (result.kind === 'task') openTask(result.id);
                else if (result.kind === 'plan') {
                  if (result.targetId) openCalendar(undefined, result.targetId);
                  else
                    notify(
                      tr('暂无可定位的重复实例，请在日历查看此规则。'),
                      true,
                    );
                } else {
                  setPage('notes');
                  setNoteRequest({ id: result.id });
                }
              }}
            />
            <ReminderCenter
              openRequest={reminderRequest}
              setWidgetPrivacy={async (privacy) => {
                await change(
                  (ws, local) => {
                    if (ws.manifest.workspaceId !== w.manifest.workspaceId)
                      throw new Error(tr('工作区已变化，请重新打开快捷记录'));
                    local.widgetSettings = { ...local.widgetSettings, privacy };
                  },
                  undefined,
                  false,
                  false,
                  {},
                );
              }}
              onPendingChange={setPendingReminders}
              completeReminder={async (request) => {
                let completed = false;
                await change(async (_, local) => {
                  completed = await runReminderTask(local, request, zone);
                });
                if (!completed)
                  notify(tr('待办或提醒已变化，请在应用内确认'), true);
                return completed;
              }}
              key={String(demo) + w.manifest.workspaceId}
              state={state}
              now={now}
              zone={zone}
              demo={demo}
              openPlan={(id) => openCalendar(undefined, id)}
              onTimer={(item, command) =>
                void action(async () => {
                  const clicked = Date.now();
                  await flushRunningDraft();
                  const current = stateRef.current;
                  if (
                    !current ||
                    current.workspace.manifest.workspaceId !==
                      w.manifest.workspaceId
                  )
                    throw new Error(tr('当前计时已变化，请重新选择'));
                  const target = overtimeTarget(
                    current.workspace,
                    current.conflicts,
                    item,
                  );
                  if (command === 'edit')
                    entryEditor.correctTime(target, clicked);
                  else if (command === 'end') await stop(target, clicked);
                  else {
                    await timer.focusTimer(target.id);
                    setPage('today');
                    setPinnedDate(null);
                  }
                })
              }
              openReview={(date) => {
                setSelectedDate(date);
                setPage('day-review');
              }}
              openHabit={(id) => {
                setFocusedHabit(id);
                setPage('habits');
              }}
              openTask={openTask}
            />
            <button className="pill" onClick={() => setPage('settings')}>
              <Globe2 size={14} />
              {w.preferences.timezoneMode === 'auto' ? tr('自动 · ') : ''}
              {zone}
            </button>
            <Button
              className="header-sync"
              variant="outline"
              onClick={() => {
                if (state.conflicts.length) openConflicts();
                else if (state.remote && !demo) void doSync();
                else setPage('settings');
              }}
              disabled={syncing}
            >
              <RefreshCw size={15} className={syncing ? 'spin' : ''} />
              <span>
                {syncing
                  ? tr('同步中')
                  : state.conflicts.length
                    ? tr('有同步冲突')
                    : state.remote
                      ? dirty
                        ? tr('待同步')
                        : tr('已同步')
                      : tr('连接仓库')}
              </span>
            </Button>
          </div>
        </header>
        {!demo && !compact && !restoring && (
          <TemporaryTimer
            key={waiting ? 'preparing' : w.manifest.workspaceId}
            workspaceId={waiting ? undefined : w.manifest.workspaceId}
            onParallel={(id) =>
              setNotice({
                text: tr('新计时与原有计时同时进行。'),
                error: false,
                temporaryTimerId: id,
              })
            }
          />
        )}
        {githubSync.download && (
          <DownloadNotice
            progress={githubSync.download}
            running={syncing}
            ready={!!state.historyProgress?.ready}
          />
        )}
        {ahead && (
          <section className="overlap-notice">
            {tr(
              '记录时间比本机快了一分钟以上，请检查设备时钟。可以手动修改起止时间。',
            )}
            <Button
              variant="outline"
              onClick={() =>
                ahead.endedAt
                  ? openEntry(ahead)
                  : entryEditor.correctTime(ahead, Date.now())
              }
            >
              {tr('修正时间')}
            </Button>
          </section>
        )}
        {state.historyRemaining &&
        ['today', 'calendar', 'analytics'].includes(page) ? (
          <p className="microcopy" aria-live="polite">
            {tr('还有 {{count}} 条历史数据待同步，仅显示本机结果。', {
              count: state.historyRemaining,
            })}
          </p>
        ) : null}
        {localDay.error && (
          <p className="notice error" role="alert">
            {localDay.error}
          </p>
        )}
        {(needHistory || localDay.loading) && (
          <p className="microcopy" aria-live="polite">
            {tr('正在打开本机工作区…')}
          </p>
        )}
        {retainedPages.includes('quick') && (
          <div hidden={page !== 'quick'}>
            <QuickRecord
              key={(demo ? 'demo:' : '') + w.manifest.workspaceId}
              state={state}
              zone={zone}
              now={now}
              visible={page === 'quick'}
              compact={compact}
              canCompact={!!getPlatform().host}
              save={saveQuick}
              leave={leaveQuick}
              openCompact={() => showQuick()}
              onDirty={markQuickDirty}
              requestKey={quickRequest}
              focusNoteRequest={quickNoteFocus}
              openStatistics={async (category) => {
                await getPlatform().host?.compact(false);
                analyticsState.openDistribution(
                  today,
                  today,
                  category || 'all',
                );
                setPage('analytics');
              }}
            />
          </div>
        )}
        <div className="mobile-page-controls">
          {mobileSection(page) === 'plan' && (
            <fieldset className="mobile-page-tabs" aria-label={tr('计划分区')}>
              {[
                { id: 'calendar', label: tr('日历') },
                { id: 'tasks', label: tr('待办导航') },
                { id: 'projects', label: tr('长期任务') },
                { id: 'habits', label: tr('目标与习惯') },
              ].map((item) => (
                <button
                  key={item.id}
                  aria-pressed={page === item.id}
                  onClick={() => navigatePage(item.id)}
                >
                  {item.label}
                </button>
              ))}
            </fieldset>
          )}
          {mobileSection(page) === 'analytics' && (
            <fieldset className="mobile-page-tabs" aria-label={tr('统计分区')}>
              <button
                aria-pressed={page === 'analytics'}
                onClick={() => setPage('analytics')}
              >
                {tr('时间分析')}
              </button>
              <button
                aria-pressed={page === 'review'}
                onClick={() => setPage('review')}
              >
                {tr('计划复盘')}
              </button>
              <button
                aria-pressed={page === 'day-review'}
                onClick={() => setPage('day-review')}
              >
                {tr('每日回顾')}
              </button>
            </fieldset>
          )}
          {!statusInHeader && mobileStatus}
        </div>
        {demo && (
          <div className="notice demo">
            <Sparkles size={17} />
            <span>
              {isMobile
                ? tr('示例模式')
                : tr(
                    '正在体验独立示例，修改不会影响你的真实记录，也不会同步到仓库。',
                  )}
            </span>
            <button onClick={() => void toggleDemo()}>
              {isMobile ? tr('退出示例') : tr('返回我的数据 ')}
              <ArrowRight size={14} />
            </button>
          </div>
        )}
        {notice &&
          !waitingForReview &&
          (!notice.segment ||
            canCompleteSegment(w, notice.segment, state.conflicts)) &&
          createPortal(
            <div
              className={
                'notice notice-floating ' +
                (notice.error
                  ? 'error'
                  : notice.calendarDate
                    ? 'success'
                    : 'success notice-transient') +
                (compact ? ' quick-window-notice' : '') +
                (active || page === 'today' ? ' has-mobile-timer-notice' : '')
              }
            >
              {notice.error ? (
                <AlertCircle size={18} />
              ) : (
                <CircleCheck size={18} />
              )}
              {notice.error ? (
                <span role="alert" aria-live="assertive">
                  {localizeMessage(notice.text)}
                </span>
              ) : (
                <output aria-live="polite">
                  {localizeMessage(notice.text)}
                </output>
              )}
              {notice.temporaryTimerId && (
                <button
                  type="button"
                  className="complete-segment"
                  disabled={busy}
                  onClick={() => {
                    const id = notice.temporaryTimerId!;
                    void action(async () => {
                      await timer.focusTimer(id);
                      setPage('today');
                      setPinnedDate(null);
                      setNotice(null);
                    });
                  }}
                >
                  {tr('查看计时')}
                </button>
              )}
              {notice.segment && (
                <button
                  type="button"
                  className="complete-segment"
                  disabled={busy}
                  onClick={() => {
                    const segment = notice.segment!;
                    void action(() =>
                      change(async (ws, s) => {
                        await runOperation(
                          completeSegmentProgram(ws, segment, s.conflicts),
                        );
                      }, tr('本次日程已完成，实际计时保持独立')),
                    );
                  }}
                >
                  {tr('标记完成')}
                </button>
              )}
              {notice.undo && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    void action(async () => {
                      await flushRunningDraft();
                      const { undoEntryEdit } =
                        await import('@/lib/entry-organizer');
                      await change(
                        (ws, s) => {
                          if (
                            !s.entryUndo ||
                            s.entryUndo.at !== notice.undo?.at ||
                            s.entryUndo.after[0]?.id !==
                              notice.undo.after[0]?.id
                          )
                            throw new Error(
                              tr(
                                '这条记录已在其他位置修改，请关闭后重新打开，避免覆盖',
                              ),
                            );
                          return undoEntryEdit(ws, s);
                        },
                        tr('已撤销保存'),
                        false,
                        false,
                        undoScope(notice.undo),
                      );
                    })
                  }
                >
                  {tr('撤销保存')}
                </button>
              )}
              {notice.calendarDate && (
                <button
                  onClick={() => {
                    const date = notice.calendarDate!;
                    const previous = calendarMemory.get(navigationScope);
                    rememberCalendar({
                      date,
                      view: previous?.view || 'day',
                      actual: previous?.actual ?? true,
                      trash: false,
                    });
                    setCalendarFocus({});
                    setNotice(null);
                    setPage('calendar');
                  }}
                >
                  {tr('查看日历')}
                </button>
              )}
              <button
                aria-label={tr('关闭提示')}
                onClick={() => setNotice(null)}
              >
                <X size={16} />
              </button>
            </div>,
            document.body,
          )}
        {state.conflicts.length > 0 && page !== 'conflicts' && (
          <div className="notice error">
            <AlertCircle size={17} />
            <span>
              {conflictItems.length}{' '}
              {tr(' 处同步冲突需要处理，双方内容已保留。')}
            </span>
            <button onClick={() => openConflicts()}>{tr('比较并解决')}</button>
          </div>
        )}
        {contentPage === 'conflicts' && (
          <ConflictList
            key={navigationScope + ':' + conflictRequest.request}
            conflicts={state.conflicts}
            focusedEntity={conflictRequest.entityId}
            disabled={busy || syncing}
            onReview={(id) =>
              void action(async () => {
                const latest = await transact((s) =>
                  refreshConflictCandidates(s, id),
                );
                setState(latest);
                setReviewConflict(
                  latest.conflicts.find((c) => c.id === id) || null,
                );
              })
            }
          />
        )}
        {contentPage === 'more' && (
          <MoreWorkspace
            demo={demo}
            conflictCount={conflictItems.length}
            navigate={setPage}
            openConflicts={() => openConflicts()}
            openLanguage={() => setLanguageOpen(true)}
            openReminders={() => setReminderRequest((n) => n + 1)}
            toggleDemo={() => void toggleDemo()}
          />
        )}
        {contentPage === 'habits' && (
          <HabitsWorkspace
            key={navigationScope + ':' + (focusedHabit || '')}
            state={state}
            zone={zone}
            now={now}
            change={change}
            stop={stop}
            openEntry={openEntry}
            showConflicts={openConflicts}
            initialId={focusedHabit}
            schedule={setSchedulingHabit}
            guardStart={timer.begin}
            displayStart={timer.displayStart}
          />
        )}
        {contentPage === 'projects' && (
          <ProjectsWorkspace
            key={focusedProject || 'all'}
            state={state}
            zone={zone}
            now={now}
            initialId={focusedProject}
            change={change}
            start={(id) => startProject(id)}
            record={(id) => openEntry(undefined, { projectId: id })}
            schedule={(id) => openCalendar(undefined, undefined, id)}
            newTask={(id) => openTask(undefined, id)}
            openTask={openTask}
            openEntry={openEntry}
            exportFile={(name, contents) =>
              download(name, contents, 'text/csv;charset=utf-8')
            }
          />
        )}
        {contentPage === 'day-review' && (
          <DailyReview
            pending={{
              change,
              logPlan: recordCalendarPlan,
              reschedule: setRescheduling,
            }}
            state={state}
            date={selectedDate || today}
            today={today}
            zone={zone}
            now={analyticsState.snapshotAt}
            setDate={setSelectedDate}
            openEntry={openEntry}
            showConflicts={openConflicts}
            openNotes={(date, id) => {
              setNoteRequest({ date, id });
              setPage('notes');
            }}
            logTime={() => {
              const date = selectedDate || today;
              const bounds = rangeBounds(date, date, zone);
              const end = Math.min(bounds.end, Date.now());
              openInterval({
                start: Math.max(bounds.start, end - 3600000),
                end,
              });
            }}
          />
        )}
        {contentPage === 'review' && (
          <PlanReview
            state={state}
            zone={zone}
            now={now}
            openPlan={(p) => openCalendar(undefined, p.id)}
            exportFile={(name, contents) =>
              download(name, contents, 'text/csv;charset=utf-8')
            }
          />
        )}
        {contentPage === 'calendar' && (
          <CalendarWorkspace
            key={
              w.manifest.workspaceId +
              ':' +
              (calendarFocus.taskId || '') +
              ':' +
              (calendarFocus.planId || '') +
              ':' +
              (calendarFocus.request || 0)
            }
            state={state}
            now={now}
            zone={zone}
            initialTaskId={calendarFocus.taskId}
            initialStart={calendarFocus.start}
            initialPlanId={calendarFocus.planId}
            initialProjectId={calendarFocus.projectId}
            initialCreate={calendarFocus.create}
            initialDate={calendarFocus.date}
            navigationState={calendarMemory.get(navigationScope)}
            onNavigationChange={rememberCalendar}
            change={change}
            startPlan={startCalendarPlan}
            openTask={openTask}
            addRecord={recordCalendarPlan}
            openEntry={(e) => openEntry(e)}
            showConflicts={openConflicts}
          />
        )}
        {rescheduling && (
          <CalendarWorkspace
            key={navigationScope + ':reschedule:' + rescheduling.id}
            editorOnly
            reviewPlan={rescheduling}
            state={state}
            now={now}
            zone={zone}
            change={change}
            startPlan={startCalendarPlan}
            openTask={openTask}
            addRecord={recordCalendarPlan}
            openEntry={openEntry}
            showConflicts={openConflicts}
            onEditorClose={() => setRescheduling(null)}
            onSaved={() => setRescheduling(null)}
          />
        )}
        {schedulingHabit && (
          <CalendarWorkspace
            key={navigationScope + ':habit-plan:' + schedulingHabit}
            editorOnly
            initialHabitId={schedulingHabit}
            state={state}
            now={now}
            zone={zone}
            change={change}
            startPlan={startCalendarPlan}
            openTask={openTask}
            addRecord={recordCalendarPlan}
            openEntry={openEntry}
            showConflicts={openConflicts}
            onEditorClose={() => setSchedulingHabit(null)}
            onSaved={() => {
              setSchedulingHabit(null);
              notify(tr('已安排'));
            }}
          />
        )}
        {schedulingTask && (
          <CalendarWorkspace
            key={navigationScope + ':schedule:' + schedulingTask}
            editorOnly
            initialTaskId={schedulingTask}
            state={state}
            now={now}
            zone={zone}
            change={change}
            startPlan={startCalendarPlan}
            openTask={openTask}
            addRecord={recordCalendarPlan}
            openEntry={openEntry}
            showConflicts={openConflicts}
            onEditorClose={() => setSchedulingTask(null)}
            onSaved={(schedule) => {
              setSchedulingTask(null);
              setNotice({
                text: tr('已安排'),
                error: false,
                calendarDate:
                  schedule.kind === 'timed'
                    ? dateKey(schedule.start, zone)
                    : schedule.startDate,
              });
            }}
          />
        )}
        {retainedPages.includes('notes') && (
          <div hidden={page !== 'notes'}>
            <DailyNotes
              key={(demo ? 'demo:' : '') + w.manifest.workspaceId}
              state={state}
              focusRequest={noteRequest}
              today={today}
              zone={zone}
              change={change}
              exportText={exportFile}
              showConflicts={openConflicts}
            />
          </div>
        )}
        {contentPage === 'tasks' && (
          <TasksWorkspace
            key={taskRequest}
            scheduleTask={setSchedulingTask}
            initialTaskId={focusedTask}
            initialProjectId={taskProject}
            initialCreate={taskCreate}
            navigationState={taskMemory.get(navigationScope)}
            onNavigationChange={rememberTasks}
            state={state}
            zone={zone}
            now={now}
            displayStart={timer.displayStart}
            change={change}
            startTask={startTask}
            stopTask={stop}
            openEntry={openEntry}
            addRecord={(id) => openEntry(undefined, { taskId: id })}
            openTasks={() => openTask()}
          />
        )}
        {contentPage === 'today' && (
          <TodayWorkspace
            homeToolbar={homeToolbar}
            homeDock={homeDock}
            manageTemplates={() =>
              setTemplateRequest({ workspaceId: w.manifest.workspaceId })
            }
            state={
              localDay.workspace && localDay.workspace !== w
                ? { ...state, workspace: localDay.workspace }
                : state
            }
            demo={demo}
            isMobile={isMobile}
            busy={busy}
            zone={zone}
            now={now}
            today={today}
            selectedDate={selectedDate || today}
            setSelectedDate={setSelectedDate}
            timer={timer}
            finishCurrent={finishCurrent}
            pendingReminders={pendingReminders}
            categoryOptions={categoryOptions}
            change={change}
            action={action}
            setPage={setPage}
            navigatePage={navigatePage}
            openCalendar={openCalendar}
            openConflicts={openConflicts}
            openEntry={openEntry}
            openInterval={openInterval}
            openRecords={openRecords}
            openTask={openTask}
            toggleDemo={toggleDemo}
            setReminderRequest={setReminderRequest}
            setSchedulingHabit={setSchedulingHabit}
            setSchedulingTask={setSchedulingTask}
            cat={cat}
            taskLink={taskLink}
            rowActions={rowActions}
          />
        )}
        {contentPage === 'records' && (
          <RecordsWorkspace
            state={state}
            isMobile={isMobile}
            busy={busy}
            zone={zone}
            now={now}
            view={recordsView}
            categoryFilterOptions={categoryFilterOptions}
            change={change}
            action={action}
            openEntry={openEntry}
            openRecords={openRecords}
            exportFile={exportFile}
            setOrganizer={setOrganizer}
            cat={cat}
            taskLink={taskLink}
            rowActions={rowActions}
            entryActions={entryActions}
          />
        )}
        {contentPage === 'analytics' && (
          <AnalyticsWorkspace
            workspace={analyticsState.workspace ?? w}
            zone={zone}
            today={today}
            analytics={analyticsState}
            categoryOptions={categoryFilterOptions}
            openEntry={openEntry}
            openRecords={openRecords}
            openTask={openTask}
            openDay={(date) => {
              setSelectedDate(date);
              setPage('day-review');
            }}
            exportFile={exportFile}
          />
        )}
        {contentPage === 'categories' && (
          <CategoriesWorkspace
            workspace={w}
            onEditCategory={(category) =>
              openCategory(
                category,
                category ? {} : { color: nextCategoryColor(w) },
              )
            }
            onOpenRecords={(category, tag) => openRecords(category, tag)}
            onToggleArchive={(c) =>
              void action(() =>
                change(
                  (ws) => {
                    const target = ws.categories.find((x) => x.id === c.id);
                    if (!target) return;
                    target.archivedAt = target.archivedAt
                      ? null
                      : new Date().toISOString();
                    target.updatedAt = new Date().toISOString();
                  },
                  c.archivedAt
                    ? tr('分类已恢复')
                    : tr('分类已归档，历史记录保留'),
                ),
              )
            }
            onAddTag={(name) =>
              change((ws) => {
                ensureTags(ws, [name]);
              }, tr('标签已添加'))
            }
          />
        )}
        {contentPage === 'settings' && (
          <SettingsWorkspace
            state={state}
            demo={demo}
            busy={busy}
            zone={zone}
            today={today}
            conflictCount={conflictItems.length}
            desktopPath={desktop.dataPath}
            githubSync={githubSync}
            sync={syncConnection}
            change={change}
            action={action}
            notify={notify}
            exportFile={download}
            openConflicts={() => openConflicts()}
            beforeReplace={flushRunningDraft}
            onRestoring={setRestoring}
            onReplaced={(next, options) => {
              if (options?.exitDemo) {
                demoRef.current = false;
                setDemo(false);
              }
              setState(next);
            }}
          />
        )}
        {isMobile && !compact && (
          <MobileNavigation
            page={page}
            planPage={lastPlanPage}
            navigate={navigatePage}
            active={active}
            displayStart={timer.displayStart}
            clockFrozenAt={timer.clockFrozenAt}
            count={timer.running.length}
            description={description}
            busy={busy}
            stop={() => void action(finishCurrent)}
            homeActions={<div ref={setHomeDock} />}
          />
        )}
        {reviewConflict && (
          <ConflictReview
            conflict={reviewConflict}
            state={state}
            zone={zone}
            onClose={() => setReviewConflict(null)}
            onSave={async (id, decision, expected) => {
              let resolved = false;
              const latest = await transact(
                (s) => {
                  resolved = applyConflict(s, id, decision, expected);
                },
                { withBaseline: true },
              );
              setState(latest);
              if (resolved)
                notify(
                  latest.conflicts.length
                    ? tr('已保存选择，其他冲突仍保留在列表中')
                    : latest.remote && latest.autoSync !== false
                      ? tr('已保存选择，将按自动同步设置继续同步')
                      : tr('已保存选择'),
                );

              return resolved;
            }}
          />
        )}
        <Dialog open={languageOpen} onOpenChange={setLanguageOpen}>
          <DialogContent closeLabel={tr('关闭')} className="language-dialog">
            <DialogTitle>{tr('语言与外观')}</DialogTitle>
            <DialogDescription>
              {tr('语言与外观偏好仅保存在此设备，不随工作区同步。')}
            </DialogDescription>
            {languageOpen && <AppearanceSettings />}
          </DialogContent>
        </Dialog>
        {entryEditor.editing !== undefined && (
          <EntryEditorDialog
            workspace={localDay.workspace ?? w}
            conflicts={state.conflicts}
            busy={busy}
            editor={entryEditor}
          />
        )}
        {templateRequest &&
          templateRequest.workspaceId === w.manifest.workspaceId && (
            <TemplateManager
              state={state}
              begin={timer.begin}
              zone={zone}
              now={now}
              change={change}
              history={templateRequest.history}
              onClose={() => setTemplateRequest(null)}
            />
          )}
        {organizer && organizer.workspaceId === w.manifest.workspaceId && (
          <EntryOrganizer
            key={organizer.entries.map((e) => e.id).join(',') + organizer.kind}
            request={organizer}
            workspace={w}
            conflicts={state.conflicts}
            zone={zone}
            onClose={() => setOrganizer(null)}
            onSave={async (edit, expected) => {
              const { organizeEntries } = await import('@/lib/entry-organizer');
              if (
                !demo &&
                (edit.kind === 'bulk' ||
                  (edit.kind === 'merge' && edit.ids.length > 2))
              ) {
                await timer.flushRunningDraft();
                const original = await readState();
                await githubSync.review({
                  kind: 'organize',
                  count: edit.ids.length,
                  original,
                });
              }
              await change(
                (ws, s) => {
                  if (ws.manifest.workspaceId !== organizer.workspaceId)
                    throw new Error(tr('所选记录已变化，请重新打开整理窗口'));
                  return organizeEntries(ws, s, edit, expected);
                },
                tr('整理已保存，可撤销上次整理'),
                false,
                false,
                { ids: edit.ids },
              );
              recordsView.clearSelection();
            }}
          />
        )}
        {categoryEditor.categoryOpen && (
          <CategoryEditorDialog
            workspace={w}
            busy={busy}
            editor={categoryEditor}
          />
        )}
        {githubSync.pending && (
          <WorkspaceReviewDialog {...githubSync.pending} />
        )}
        <AlertDialog
          open={!!confirm}
          onOpenChange={(open) => {
            if (!open) setConfirm(null);
          }}
        >
          <AlertDialogContent>
            <AlertDialogTitle>{confirm?.title}</AlertDialogTitle>
            <AlertDialogDescription>{confirm?.text}</AlertDialogDescription>
            <AlertDialogFooter>
              <AlertDialogCancel>{tr('取消')}</AlertDialogCancel>
              <AlertDialogAction
                disabled={busy}
                onClick={() =>
                  void action(async () => {
                    await confirm?.run();
                    setConfirm(null);
                  })
                }
              >
                {confirm?.actionLabel || tr('确认')}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
        {(timer.composer || timer.selection) && (
          <TimerDialogs
            timer={timer}
            state={state}
            zone={zone}
            busy={busy}
            action={action}
          />
        )}
        <ShortTimerDialog
          request={shortStop}
          title={shortStop ? timer.remoteEntryName(shortStop.entry) : ''}
          deviceId={state.deviceId}
          zone={zone}
          busy={busy}
          onKeep={timer.dismissShortStop}
          onDiscard={(request) =>
            void action(async () => {
              timer.dismissShortStop();
              await request.commit('discard');
            })
          }
          onSave={(request) =>
            void action(async () => {
              timer.dismissShortStop();
              const ended = await request.commit('keep');
              if (isMobile && ended && !ended.description.trim())
                openEntry(ended);
            })
          }
        />
      </main>
    </SidebarProvider>
  );
}

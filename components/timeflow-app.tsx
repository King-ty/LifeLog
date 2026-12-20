'use client';
import { EditorDialog, EditorCancel } from '@/components/editor-dialog';
import { useI18n } from '@/components/i18n-provider';
import { LanguageSettings } from '@/components/language-settings';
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
  type ReactNode,
} from 'react';
import {
  Sidebar,
  SidebarContent,
  SidebarProvider,
} from '@/components/ui/sidebar';
import { Button } from '@/components/ui/button';
import { SidebarNavigationButton } from '@/components/sidebar-navigation-button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Switch } from '@/components/ui/switch';
import { useGithubSync } from '@/hooks/use-github-sync';
import { useDesktop } from '@/hooks/use-desktop';
import { getPlatform } from '@/lib/platform';
import { reconnectRemote } from '@/lib/github-connection';
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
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
  Table,
  TableHeader,
  TableBody,
  TableRow,
  TableHead,
  TableCell,
} from '@/components/ui/table';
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
  Square,
  Plus,
  CircleCheck,
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  Trash2,
  Pencil,
  Scissors,
  Download,
  Upload,
  RefreshCw,
  Search,
  Tag as TagIcon,
  Sparkles,
  Target,
  Folder,
  Archive,
  RotateCcw,
  AlertCircle,
  Check,
  Terminal,
  GitBranch,
  GitCompareArrows,
  X,
  ArrowRight,
  ChevronDown,
  Languages,
  Bell,
  Database,
} from 'lucide-react';
import {
  readState,
  mutateWorkspace,
  transact,
  applyConflict,
  backup,
  parseBackup,
  initialState,
  type LocalState,
  remoteKey,
  workspaceDirty,
  restoreBackupState,
} from '@/lib/browser-store';
import { readBackupImport } from '@/lib/backup-import';
import {
  addEntry,
  updateEntry,
  ensureTags,
  uid,
  clone,
  validateWorkspace,
  report,
  dateKey,
  timeLabel,
  localInput,
  periodRange,
  rangeBounds,
  shiftDate,
  systemZone,
  categoryIncludes,
  canonical,
  csv,
  COLORS,
  ICONS,
  type Workspace,
  type Entry,
  type Category,
} from '@/lib/core';
import { CategoryIcon, Picker, Field } from '@/components/timeflow-controls';
import { ColorPicker } from '@/components/color-picker';
import { TimeDistribution } from '@/components/time-distribution';
import { materializePlan, getPlan } from '@/lib/recurrence';
import { flushRemindersBeforeQuit } from '@/lib/reminder-scheduler';
import { recordPlan } from '@/lib/plans';
import type { Plan } from '@/lib/core';
import { LiveDuration } from '@/components/live-duration';
import { TodayAgenda } from '@/components/today-agenda';
import type { CalendarNavigation } from '@/components/calendar-workspace';
import type { TaskNavigation } from '@/components/tasks-workspace';
import { ProjectPicker } from '@/components/project-picker';
import { useNativeQuickEntry } from '@/hooks/use-native-quick-entry';
import { completeReminderTask } from '@/lib/reminder-actions';
import { applyQuickAction, type QuickAction } from '@/lib/quick-actions';
import { hasUnsavedChanges } from '@/lib/unsaved-warning';
import { recordTask } from '@/lib/tasks';
import { dismissOverlayOnBack } from '@/lib/ui-back';
import {
  unrecordedIntervals,
  wholeMinuteInterval,
  overlapDetails,
  resolveEntryInput,
  type TimeInterval,
} from '@/lib/entry-intervals';
import { floorMinute, planTimerStop } from '@/lib/entry-time';

const ConflictReview = deferredPanel<
  import('react').ComponentProps<
    typeof import('@/components/conflict-review').ConflictReview
  >
>(() =>
  import('@/components/conflict-review').then((module) => ({
    default: module.ConflictReview,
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
const LocalBackups = deferredPanel<
  import('react').ComponentProps<
    typeof import('@/components/local-backups').LocalBackups
  >
>(() =>
  import('@/components/local-backups').then((module) => ({
    default: module.LocalBackups,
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
const PlanReview = deferredPanel<
  import('react').ComponentProps<
    typeof import('@/components/plan-review').PlanReview
  >
>(() =>
  import('@/components/plan-review').then((module) => ({
    default: module.PlanReview,
  })),
);
const InsightCharts = deferredPanel<
  import('react').ComponentProps<
    typeof import('@/components/insight-charts').InsightCharts
  >
>(() =>
  import('@/components/insight-charts').then((module) => ({
    default: module.InsightCharts,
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
const GitHubSetupGuide = deferredPanel<{ provider: 'github' | 'gitee' }>(() =>
  import('@/components/github-setup-guide').then((module) => ({
    default: module.GitHubSetupGuide,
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
  habits: HabitsWorkspace,
  analytics: InsightCharts,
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
function Empty({
  title,
  text,
  action,
}: {
  title: string;
  text: string;
  action?: ReactNode;
}) {
  return (
    <div className="empty-state">
      <Clock3 size={31} />
      <strong>{title}</strong>
      <p>{text}</p>
      {action}
    </div>
  );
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

  const iconNames: Record<string, string> = {
    code: tr('代码'),
    book: tr('书本'),
    heart: tr('生活'),
    coffee: tr('咖啡'),
    briefcase: tr('工作'),
    pencil: tr('写作'),
    dumbbell: tr('运动'),
    music: tr('音乐'),
    plane: tr('旅行'),
    sparkles: tr('灵感'),
    target: tr('目标'),
    folder: tr('文件夹'),
  };
  const nav = [
    { id: 'today', icon: Clock3, label: tr('今天') },
    { id: 'records', icon: List, label: tr('所有记录') },
    { id: 'notes', icon: NotebookPen, label: tr('每日随手记') },
    { id: 'calendar', icon: CalendarDays, label: tr('日历') },
    { id: 'tasks', icon: CircleCheck, label: tr('待办任务') },
    { id: 'projects', icon: Folder, label: tr('长期任务') },
    { id: 'habits', icon: Target, label: tr('习惯') },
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
  const [timerDetails, setTimerDetails] = useState(false);
  const [entryDetails, setEntryDetails] = useState(false);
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
  const [schedulingTask, setSchedulingTask] = useState<string | null>(null);
  const [noteRequest, setNoteRequest] = useState<{
    all?: boolean;
    id?: string;
    date?: string;
  } | null>(null);
  const [compact, setCompact] = useState(false);
  const compactRef = useRef(false);
  const quickReturn = useRef('today');
  const quickDirty = useRef(false);
  const markQuickDirty = useCallback((value: boolean) => {
    quickDirty.current = value;
  }, []);
  const [pendingReminders, setPendingReminders] = useState(0);
  const [analysisView, setAnalysisView] = useState('stack');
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
  const [state, setState] = useState<LocalState | null>(null),
    [page, setPage] = useState('today'),
    [focusedTask, setFocusedTask] = useState<string | null>(null),
    [calendarFocus, setCalendarFocus] = useState<{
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
      calendarDate?: string;
    } | null>(null),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!notice || notice.error || notice.calendarDate) return;
    const timer = setTimeout(() => {
      setNotice((current) => (current === notice ? null : current));
    }, 6000);
    return () => clearTimeout(timer);
  }, [notice]);
  const githubSync = useGithubSync(state, demo);
  const syncing = githubSync.phase.phase === 'running' || !!state?.syncOwner;
  const [selectedDate, setSelectedDate] = useState(''),
    [description, setDescription] = useState(''),
    [categoryId, setCategoryId] = useState('none'),
    [projectId, setProjectId] = useState('none'),
    [tagsInput, setTagsInput] = useState('');
  const [recordCategory, setRecordCategory] = useState('all');
  const [recordTag, setRecordTag] = useState('all');
  const [selectingRecords, setSelectingRecords] = useState(false);
  const [recordsReturn, setRecordsReturn] = useState({
    page: 'today',
    scope: navigationScope,
  });
  const recordsParent =
    recordsReturn.scope === navigationScope ? recordsReturn.page : 'today';
  const [search, setSearch] = useState(''),
    [filterCategory, setFilterCategory] = useState('all'),
    [filterTag, setFilterTag] = useState('all'),
    [recordMode, setRecordMode] = useState('active'),
    [period, setPeriod] = useState('week'),
    [customFrom, setCustomFrom] = useState(''),
    [customTo, setCustomTo] = useState('');
  const [recordRange, setRecordRange] = useState<{
    from: string;
    to: string;
  } | null>(null);
  const [allowOverlap, setAllowOverlap] = useState(false);
  const [entrySelection, setEntrySelection] = useState<string[]>([]);
  const [organizer, setOrganizer] = useState<OrganizerRequest | null>(null);
  const [organizerScope, setOrganizerScope] = useState(navigationScope);
  if (organizerScope !== navigationScope) {
    setOrganizerScope(navigationScope);
    setOrganizer(null);
  }
  const selectionScope = JSON.stringify([
    search,
    recordCategory,
    recordTag,
    recordMode,
    recordRange,
    page,
    navigationScope,
  ]);
  const [previousSelectionScope, setPreviousSelectionScope] =
    useState(selectionScope);
  if (previousSelectionScope !== selectionScope) {
    setPreviousSelectionScope(selectionScope);
    setEntrySelection([]);
    setSelectingRecords(false);
  }
  const [showAllGaps, setShowAllGaps] = useState(false);
  const [editing, setEditing] = useState<Entry | null | undefined>(undefined),
    [entryForm, setEntryForm] = useState({
      projectId: 'none',
      displayZone: 'UTC',
      description: '',
      start: '',
      end: '',
      categoryId: 'none',
      tags: '',
      taskId: 'none',
      planId: 'none',
      habitId: 'none',
    });
  const [categoryForm, setCategoryForm] = useState<Category | null>(null),
    [categoryOpen, setCategoryOpen] = useState(false),
    [formError, setFormError] = useState('');
  const [confirm, setConfirm] = useState<{
      title: string;
      text: string;
      actionLabel?: string;
      run: () => Promise<void>;
    } | null>(null),
    [shortStop, setShortStop] = useState<Entry | null>(null),
    [token, setToken] = useState(''),
    [rememberToken, setRememberToken] = useState(true),
    [remoteForm, setRemoteForm] = useState({
      provider: 'github' as 'github' | 'gitee',
      owner: '',
      repo: '',
      branch: 'main',
    }),
    [fixedZone, setFixedZone] = useState('Asia/Shanghai'),
    [newTag, setNewTag] = useState('');
  const credentialKey = JSON.stringify([
    githubSync.credential.key,
    githubSync.credential.remembered,
  ]);
  const [previousCredentialKey, setPreviousCredentialKey] =
    useState(credentialKey);
  if (previousCredentialKey !== credentialKey) {
    setPreviousCredentialKey(credentialKey);
    setRememberToken(githubSync.credential.remembered);
  }
  const suggestedRemote = reconnectRemote(state);
  const formRemote = remoteForm;
  const reconnecting =
    !!suggestedRemote && remoteKey(formRemote) === remoteKey(suggestedRemote);
  const savedFormCredential = githubSync.hasCredentialFor(formRemote);
  const draftRef = useRef<{
      id: string;
      expected: Entry;
      text: string;
      categoryId: string;
      projectId: string;
      tags: string;
      version: number;
    } | null>(null),
    draftVersion = useRef(0);
  const [draftId, setDraftId] = useState<string | null>(null);
  const [editorZone, setEditorZone] = useState('UTC');
  const [editorInterval, setEditorInterval] = useState<TimeInterval | null>(
    null,
  );
  const dragStart = useRef<number | null>(null),
    importInput = useRef<HTMLInputElement>(null),
    activeSave = useRef<ReturnType<typeof setTimeout> | null>(null),
    draftWrite = useRef<Promise<void> | null>(null);
  function notify(text: string, error = false) {
    setNotice({ text, error });
  }
  const reportWorkspaceError = useEffectEvent((e: unknown) =>
    notify(localizeMessage(e), true),
  );
  useEffect(() => {
    const loader = workspaceRefresh(
      readState,
      (s) => {
        if (!demoRef.current) setState(s);
      },
      reportWorkspaceError,
    );
    const refresh = (saved?: LocalState) => {
      if (!demoRef.current) loader.refresh(saved);
    };
    refresh();
    const interval = setInterval(() => {
      if (getPlatform().lifecycle.active())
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
  const zone =
    w?.preferences.timezoneMode === 'fixed'
      ? w.preferences.fixedTimeZone
      : sysZone;
  const today = dateKey(now, zone);
  if (w && !selectedDate) setSelectedDate(today);
  const connectionKey = JSON.stringify([
    remoteKey(state?.remote || null),
    state?.linkedRemoteKey,
  ]);
  const [previousConnectionKey, setPreviousConnectionKey] = useState('');
  if (connectionKey !== previousConnectionKey) {
    setPreviousConnectionKey(connectionKey);
    setRemoteForm(
      state?.remote ||
        reconnectRemote(state) || {
          provider: 'github',
          owner: '',
          repo: '',
          branch: 'main',
        },
    );
    setToken('');
  }
  const workspaceZone = w?.preferences.fixedTimeZone;
  const [previousWorkspaceZone, setPreviousWorkspaceZone] = useState<string>();
  if (workspaceZone !== previousWorkspaceZone) {
    setPreviousWorkspaceZone(workspaceZone);
    if (workspaceZone) setFixedZone(workspaceZone);
  }
  const active = w?.entries.find(
    (e) =>
      !e.deletedAt && !e.endedAt && e.createdOnDeviceId === state?.deviceId,
  );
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
  async function change(
    fn: (workspace: Workspace, state: LocalState) => void,
    message?: string,
    forceBackup = false,
    deferSync = false,
  ) {
    try {
      let next: LocalState;
      if (demoRef.current) {
        next = clone(stateRef.current!);
        fn(next.workspace, next);
        validateWorkspace(next.workspace);
        next.revision++;
        setState(next);
      } else {
        next = await mutateWorkspace(fn, { forceBackup, deferSync });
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
  function exportFile(name: string, contents: string, type?: string) {
    void action(() => download(name, contents, type));
  }
  const tagNames = (s: string) =>
    s
      .split(/[,，]/)
      .map((t) => t.trim())
      .filter(Boolean);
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
  async function startTask(id: string) {
    await change((ws, local) => {
      recordTask(
        ws,
        id,
        {
          startedAt: new Date().toISOString(),
          endedAt: null,
          timeZone: zone,
          source: 'timer',
        },
        local.deviceId,
      );
    }, tr('已开始任务计时'));
  }
  function taskLink(entry: Entry) {
    const task = w?.tasks.find((t) => t.id === entry.taskId);
    const plan = w?.plans.find((p) => p.id === entry.planId);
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
  function openCalendar(taskId?: string, planId?: string, projectId?: string) {
    setCalendarFocus((previous) => ({
      taskId,
      planId,
      projectId,
      request: (previous.request || 0) + 1,
    }));
    setPage('calendar');
  }
  async function startCalendarPlan(id: string) {
    await change((ws, local) => {
      recordPlan(
        ws,
        id,
        {
          startedAt: new Date().toISOString(),
          endedAt: null,
          timeZone: zone,
          source: 'timer',
        },
        local.deviceId,
      );
    }, tr('已开始日程计时'));
    setPage('today');
  }
  function recordCalendarPlan(p: Plan) {
    const schedule = p.schedule;
    // oxlint-disable-next-line react/react-compiler -- addRecord is a user event; read the live clock after possible app suspension.
    if (schedule.kind === 'timed' && Date.parse(schedule.start) < Date.now()) {
      const interval = {
        start: Date.parse(schedule.start),
        end: Math.min(
          Date.parse(schedule.end),
          // oxlint-disable-next-line react/react-compiler -- This clock read occurs in the addRecord event handler.
          Math.floor(Date.now() / 60000) * 60000,
        ),
      };
      if (interval.end > interval.start) {
        openEntry(
          undefined,
          localInput(interval.start, zone),
          localInput(interval.end, zone),
          interval,
          p.taskId || undefined,
          p.id,
        );
        return;
      }
    }
    openEntry(
      undefined,
      undefined,
      undefined,
      undefined,
      p.taskId || undefined,
      p.id,
    );
  }
  async function start() {
    const id = uid();
    const workspaceId = stateRef.current!.workspace.manifest.workspaceId;
    const startedAt = new Date().toISOString();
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
        },
      });
    }, tr('已开始计时，记录已保存到本机'));
  }
  function clearRunningInputs() {
    draftRef.current = null;
    setDraftId(null);
    setDescription('');
    setCategoryId('none');
    setProjectId('none');
    setTagsInput('');
  }
  async function stop(entry = active, shortChoice?: 'round-up' | 'discard') {
    if (!entry) return;
    const nowMs = Date.now();
    const plan = planTimerStop(entry, nowMs);
    if (plan.kind === 'short' && !shortChoice) {
      setShortStop(entry);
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
        : plan.kind === 'short'
          ? plan.roundUpAt
          : new Date(nowMs).toISOString();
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
  async function finishCurrent() {
    const ended = await stop();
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
    return change((ws, local) => {
      applyQuickAction(ws, local, command);
    }, tr('快捷记录已保存'));
  }
  function saveRunning(
    text: string,
    cat: string,
    tags: string,
    project = projectId,
  ) {
    if (!active) return;
    if (activeSave.current) clearTimeout(activeSave.current);
    const draft = {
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
  useNativeQuickEntry(
    state,
    demo,
    zone,
    now,
    async (request) => {
      if (busy || demoRef.current) return false;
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
        const { applyWidgetRequest } = await import('@/lib/widget-actions');
        // A restored or newly joined workspace must never receive an old action.
        const latest = await readState();
        if (latest.workspace.manifest.workspaceId !== request.workspaceId) {
          setState(latest);
          notify(tr('工作区已变化，请重新打开快捷记录'), true);
          return true;
        }
        await change(
          (_, local) => applyWidgetRequest(local, request),
          tr('快捷记录已保存'),
        );
      }
      if (request.kind === 'statistics') {
        const day = dateKey(Date.now(), zone);
        setAnalysisView('distribution');
        setFilterCategory('all');
        setFilterTag('all');
        setPeriod('custom');
        setCustomFrom(day);
        setCustomTo(day);
        setPage('analytics');
        return true;
      }
      if (request.kind === 'manual') {
        openEntry(
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          dateKey(Date.now(), zone),
        );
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
  );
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
      draftRef.current = null;
      setEditing(undefined);
    } catch (e) {
      setFormError(localizeMessage(e));
    } finally {
      setBusy(false);
    }
  }
  function openCategory(category?: Category) {
    setFormError('');
    const at = new Date().toISOString();
    setCategoryForm(
      category
        ? clone(category)
        : {
            id: uid(),
            name: '',
            color: COLORS[0],
            icon: ICONS[0],
            style: 'soft',
            parentId: null,
            createdAt: at,
            updatedAt: at,
            archivedAt: null,
          },
    );
    setCategoryOpen(true);
  }
  async function saveCategory() {
    if (busy) return;
    setBusy(true);
    try {
      if (!categoryForm?.name.trim()) throw new Error(tr('请填写分类名称'));
      const c = {
        ...categoryForm,
        name: categoryForm.name.trim(),
        updatedAt: new Date().toISOString(),
      };
      await change((ws) => {
        if (
          ws.categories.some(
            (x) =>
              x.id !== c.id && x.name === c.name && x.parentId === c.parentId,
          )
        )
          throw new Error(tr('该层级已经有同名分类'));
        const i = ws.categories.findIndex((x) => x.id === c.id);
        if (i < 0) ws.categories.push(c);
        else ws.categories[i] = c;
      }, tr('分类已保存'));
      setCategoryOpen(false);
    } catch (e) {
      setFormError(localizeMessage(e));
    } finally {
      setBusy(false);
    }
  }
  const todayReport = useMemo(
    () =>
      w
        ? report(w, selectedDate || today, selectedDate || today, zone, {
            excludedIds: state?.conflicts
              .filter((c) => c.collection === 'entries')
              .map((c) => c.entityId),
          })
        : null,
    [w, selectedDate, today, zone, state?.conflicts],
  );
  const analysisNow = Math.floor(now / 60000) * 60000;
  const analysisExcludedIds = useMemo(
    () =>
      state?.conflicts
        .filter((c) => c.collection === 'entries')
        .map((c) => c.entityId) || [],
    [state?.conflicts],
  );
  const analysisRange =
    period === 'custom'
      ? { from: customFrom || today, to: customTo || today }
      : periodRange(period, zone, new Date(now));
  const analysisTaskKey = JSON.stringify([
    w?.manifest.workspaceId,
    analysisRange.from,
    analysisRange.to,
    zone,
    filterCategory,
    filterTag,
  ]);
  const [shownAnalysisTasks, setShownAnalysisTasks] = useState({
    key: analysisTaskKey,
    limit: 50,
  });
  const analysisTaskLimit =
    shownAnalysisTasks.key === analysisTaskKey ? shownAnalysisTasks.limit : 50;
  const analysisClockKey = page + ':' + analysisTaskKey;
  const [analysisClock, setAnalysisClock] = useState({
    workspace: w,
    minute: analysisNow,
    key: analysisClockKey,
    value: now,
  });
  const resampleAnalysis =
    analysisClock.workspace !== w ||
    analysisClock.minute !== analysisNow ||
    analysisClock.key !== analysisClockKey;
  if (resampleAnalysis)
    setAnalysisClock({
      workspace: w,
      minute: analysisNow,
      key: analysisClockKey,
      value: now,
    });
  const analysisSnapshotAt = resampleAnalysis ? now : analysisClock.value;
  const { analytics, analysisError } = useMemo(() => {
    try {
      return {
        analytics:
          w && page === 'analytics'
            ? report(w, analysisRange.from, analysisRange.to, zone, {
                categoryId:
                  filterCategory === 'all' ? undefined : filterCategory,
                tagId: filterTag === 'all' ? undefined : filterTag,
                excludedIds: analysisExcludedIds,
                endAt: analysisSnapshotAt,
              })
            : null,
        analysisError: '',
      };
    } catch (e) {
      return {
        analytics: null,
        analysisError: localizeMessage(e),
      };
    }
  }, [
    w,
    page,
    analysisRange.from,
    analysisRange.to,
    zone,
    filterCategory,
    filterTag,
    analysisSnapshotAt,
    analysisExcludedIds,
    localizeMessage,
  ]);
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
    setRecordCategory(category);
    setRecordTag(tag);
    setSearch('');
    setRecordMode('active');
    setRecordRange(range);
    setPage('records');
  }
  const dayBounds = useMemo(
    () => rangeBounds(selectedDate || today, selectedDate || today, zone),
    [selectedDate, today, zone],
  );
  const gaps = useMemo(
    () =>
      w && page === 'today'
        ? unrecordedIntervals(w.entries, dayBounds.start, dayBounds.end, now)
            .map(wholeMinuteInterval)
            .filter((i): i is TimeInterval => !!i)
        : [],
    [w, page, dayBounds, now],
  );
  const hourSlots = Array.from(
    { length: Math.ceil((dayBounds.end - dayBounds.start) / 3600000) },
    (_, i) => ({
      start: dayBounds.start + i * 3600000,
      end: Math.min(dayBounds.end, dayBounds.start + (i + 1) * 3600000),
    }),
  );
  function openInterval(interval: TimeInterval) {
    const clipped = wholeMinuteInterval({
      ...interval,
      end: Math.min(interval.end, now),
    });
    if (!clipped) {
      notify(tr('这段时间还未发生，或不足一分钟'), true);
      return;
    }
    openEntry(
      undefined,
      localInput(clipped.start, zone),
      localInput(clipped.end, zone),
      clipped,
    );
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
  const recordBounds = useMemo(
    () =>
      recordRange ? rangeBounds(recordRange.from, recordRange.to, zone) : null,
    [recordRange, zone],
  );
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
  const dayEntries = useMemo(
    () =>
      w?.entries
        .filter(
          (e) =>
            !e.deletedAt &&
            Date.parse(e.startedAt) < dayBounds.end &&
            (e.endedAt ? Date.parse(e.endedAt) : now) > dayBounds.start,
        )
        .sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt)) ||
      [],
    [w?.entries, dayBounds, now],
  );
  const records = useMemo(
    () =>
      page === 'records'
        ? w?.entries
            .filter(
              (e) =>
                (recordMode === 'trash' ? !!e.deletedAt : !e.deletedAt) &&
                (recordMode !== 'incomplete' || !e.description.trim()) &&
                (!search ||
                  e.description.toLowerCase().includes(search.toLowerCase())) &&
                (recordCategory === 'all' ||
                  categoryIncludes(w, recordCategory, e.categoryId)) &&
                (recordTag === 'all' || e.tagIds.includes(recordTag)) &&
                (!recordBounds ||
                  (e.endedAt &&
                    Date.parse(e.startedAt) < recordBounds.end &&
                    Date.parse(e.endedAt) > recordBounds.start &&
                    !state?.conflicts.some(
                      (c) => c.collection === 'entries' && c.entityId === e.id,
                    ))),
            )
            .sort(
              (a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt),
            ) || []
        : [],
    [
      w,
      page,
      recordMode,
      search,
      recordCategory,
      recordTag,
      recordBounds,
      state?.conflicts,
    ],
  );
  const recordFilterKey = JSON.stringify([
    w?.manifest.workspaceId,
    recordMode,
    search,
    recordCategory,
    recordTag,
    recordBounds,
    zone,
  ]);
  usePageScroll(
    page,
    navigationScope,
    page === 'records' ? recordFilterKey : '',
  );
  const [shownRecords, setShownRecords] = useState({
    key: recordFilterKey,
    limit: 100,
  });
  const recordLimit =
    shownRecords.key === recordFilterKey ? shownRecords.limit : 100;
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
        const { demoWorkspace } = await import('@/lib/demo');
        const s = initialState();
        s.workspace = demoWorkspace();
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
  async function importFile(file: Pick<File, 'size' | 'text'>) {
    try {
      if (demoRef.current)
        throw new Error(tr('示例模式不能替换真实工作区，请先返回我的数据'));
      const parsed = await readBackupImport(file);
      setConfirm({
        title: tr('导入这个工作区？'),
        text: tr(
          '将载入 {{entries}} 条记录、{{tasks}} 项任务、{{plans}} 项日程、{{notes}} 条随手记、{{habits}} 个习惯和 {{habitLogs}} 条打卡。先保存当前数据备份，再替换本机工作区；仓库连接会断开。',
          {
            entries: parsed.workspace.entries.length,
            tasks: parsed.workspace.tasks.length,
            plans: parsed.workspace.plans.length,
            notes: parsed.workspace.notes.length,
            habits: parsed.workspace.habits.length,
            habitLogs: parsed.workspace.habitLogs.length,
          },
        ),
        run: async () => {
          await flushRunningDraft();
          const original = await readState();
          await download(
            'lifelog-real-before-import.json',
            JSON.stringify(backup(original), null, 2),
          );
          const next = await transact(
            (s) => {
              if (s.syncOwner || s.revision !== original.revision)
                throw new Error(tr('本机数据在导入期间变化，请重新备份后重试'));
              restoreBackupState(s, {
                format: 'timeflow-backup',
                version: 1,
                workspace: parsed.workspace,
                recovery: parsed.recovery,
              });
            },
            { forceBackup: true },
          );
          demoRef.current = false;
          setDemo(false);
          setState(next);
          notify(tr('导入完成；请重新连接对应仓库'));
        },
      });
    } catch (e) {
      notify(localizeMessage(e), true);
    }
  }
  async function restoreLocalSnapshot(raw: string) {
    if (demoRef.current) throw new Error(tr('请先返回我的数据'));
    const parsed = parseBackup(JSON.parse(raw));
    setConfirm({
      title: tr('恢复这个历史版本？'),
      text: tr(
        '将恢复 {{entries}} 条记录、{{tasks}} 项任务、{{plans}} 项日程、{{notes}} 条随手记、{{habits}} 个习惯和 {{habitLogs}} 条打卡。当前数据会先保存为新的本机快照，恢复后需重新连接数据仓库。',
        {
          entries: parsed.workspace.entries.length,
          tasks: parsed.workspace.tasks.length,
          plans: parsed.workspace.plans.length,
          notes: parsed.workspace.notes.length,
          habits: parsed.workspace.habits.length,
          habitLogs: parsed.workspace.habitLogs.length,
        },
      ),
      run: async () => {
        if (demoRef.current) throw new Error(tr('请先返回我的数据'));
        await flushRunningDraft();
        const original = await readState();
        const next = await transact(
          (s) => {
            if (s.syncOwner || s.revision !== original.revision)
              throw new Error(tr('本机记录在恢复期间变化，请重试'));
            restoreBackupState(s, {
              format: 'timeflow-backup',
              version: 1,
              workspace: parsed.workspace,
              recovery: parsed.recovery,
            });
          },
          { forceBackup: true },
        );
        setState(next);
        notify(
          tr('已恢复历史版本；恢复前的数据也已保留为快照，请重新连接仓库'),
        );
      },
    });
  }
  async function doSync() {
    if (demo) {
      notify(tr('示例模式不连接仓库，请先返回自己的工作区'), true);
      return;
    }
    try {
      await githubSync.syncNow(token, rememberToken);
      setState(await readState());
      notify(tr('已确认同步到仓库'));
    } catch (e) {
      setState(await readState());
      notify(localizeMessage(e), true);
    }
  }
  async function saveRemoteForm() {
    if (!state) return;
    if (!remoteForm.owner || !remoteForm.repo || !remoteForm.branch)
      throw new Error(tr('请完整填写连接配置'));
    const remote = { ...formRemote };
    const expected = {
      workspaceId: state.workspace.manifest.workspaceId,
      connectionRevision: state.connectionRevision || 0,
    };
    const run = async () => {
      if (reconnecting) setConfirm(null);
      setState(
        await githubSync.saveConnection(remote, token, rememberToken, expected),
      );
      setToken('');
      if (reconnecting) {
        try {
          await githubSync.syncNow('', rememberToken);
          notify(tr('已重新连接并同步；原自动同步设置保持不变'));
        } finally {
          setState(await readState());
        }
      } else {
        notify(tr('连接已保存；开启自动同步且令牌可用时将自动连接'));
      }
    };
    if (reconnecting) {
      setConfirm({
        title: tr('重新连接这个仓库？'),
        actionLabel: tr('连接并同步'),
        text: tr(
          '将连接 {{repository}}（{{branch}}），合并本机恢复的数据与仓库现有记录。同一条记录不同的修改会保留双方版本供选择，不会直接用备份覆盖仓库。',
          {
            repository: `${remote.owner}/${remote.repo}`,
            branch: remote.branch,
          },
        ),
        run,
      });
    } else await run();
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
        ? duration(now - Date.parse(active.startedAt)) +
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
        const current = await readState();
        setState(current);
        if (command === 'start') await start();
        if (command === 'stop') {
          const entry = current.workspace.entries.find(
            (e) =>
              !e.deletedAt &&
              !e.endedAt &&
              e.createdOnDeviceId === current.deviceId,
          );
          if (!entry) throw new Error(tr('当前没有正在计时的记录'));
          await stop(entry);
        }
        if (command === 'sync') {
          await githubSync.syncNow(
            githubSync.credential.token,
            githubSync.credential.remembered,
          );
          setState(await readState());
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
          const ws = stateRef.current.workspace;
          const reportZone =
            ws.preferences.timezoneMode === 'fixed'
              ? ws.preferences.fixedTimeZone
              : systemZone();
          const r = report(ws, input.from, input.to, reportZone, {
            excludedIds: stateRef.current.conflicts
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
      try {
        void Promise.resolve(
          context.registerTool(tool, { signal: controller.signal }),
        ).catch(() => {});
      } catch {}
    }
    return () => controller.abort();
  }, [zone, tr]);
  if (!state || !w)
    return (
      <main className="loading-workspace">
        <BrandMark size={48} />
        <h1>LifeLog</h1>
        <p>{notice?.text || tr('正在打开本机工作区…')}</p>
      </main>
    );
  const cat = (id: string | null) => w.categories.find((c) => c.id === id);
  const selectedEntryPlan = getPlan(w, entryForm.planId);
  const statCards = (
    r: ReturnType<typeof report>,
    labels = [tr('已记录时间'), tr('记录片段'), tr('时间覆盖')],
  ) => (
    <div className="stats-grid">
      {[
        { label: labels[0], value: duration(r.totalMs), icon: Clock3 },
        {
          label: labels[1],
          value: tr('记录数量', { count: r.count }),
          icon: List,
        },
        { label: labels[2], value: duration(r.coveredMs), icon: CircleCheck },
      ].map((s) => (
        <div className="stat" key={s.label}>
          <div className="flex justify-between muted">
            {s.label}
            <s.icon size={17} />
          </div>
          <strong>{s.value}</strong>
        </div>
      ))}
    </div>
  );
  const distribution = (r: ReturnType<typeof report>) => (
    <TimeDistribution
      report={r}
      onSelect={(id) =>
        openRecords(
          page === 'analytics' && filterCategory !== 'all'
            ? filterCategory
            : id,
          page === 'analytics' ? filterTag : 'all',
          { from: r.from, to: r.to },
        )
      }
      onAll={() =>
        openRecords(
          page === 'analytics' ? filterCategory : 'all',
          page === 'analytics' ? filterTag : 'all',
          { from: r.from, to: r.to },
        )
      }
    />
  );
  const entryActions = (e: Entry): EntryAction[] =>
    e.deletedAt
      ? [
          {
            label: tr('恢复记录'),
            icon: RotateCcw,
            run: () =>
              void action(() =>
                change((ws) => {
                  updateEntry(ws, e.id, { deletedAt: null });
                }, tr('记录已恢复')),
              ),
          },
        ]
      : [
          ...(e.endedAt
            ? [
                {
                  label: tr('再做一次'),
                  icon: Play,
                  run: () =>
                    void action(async () => {
                      const { repeatEntry } =
                        await import('@/lib/entry-organizer');
                      await change((ws, local) => {
                        repeatEntry(
                          ws,
                          e.id,
                          local.deviceId,
                          zone,
                          new Date().toISOString(),
                          local.conflicts,
                        );
                      }, tr('已开启新的计时，原记录保持不变'));
                      setPage('today');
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
                change((ws) => {
                  updateEntry(ws, e.id, {
                    deletedAt: new Date().toISOString(),
                  });
                }, tr('已移到回收站，可在所有记录中恢复')),
              ),
          },
        ];
  const rowActions = (e: Entry) => (
    <EntryActions disabled={busy} actions={entryActions(e)} />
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
            <SidebarNavigationButton
              onClick={() => void action(() => showQuick())}
            >
              <ArrowUpRight size={19} />
              {tr('快捷记录')}
            </SidebarNavigationButton>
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
            {getPlatform().navigation
              ? getPlatform().kind.toUpperCase() + ' ' + appVersion
              : getPlatform().kind === 'desktop'
                ? 'DESKTOP ' + appVersion
                : 'WEB ' + appVersion}
          </span>
        </div>
      </Sidebar>
      <main
        className={
          'workspace' + (active || page === 'today' ? ' has-mobile-timer' : '')
        }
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
                              : page === 'settings'
                                ? tr('你的数据，始终由你掌握。')
                                : tr('每一个片段，都是时间的足迹。')}
            </p>
          </div>
          <div className="top-actions">
            <WorkspaceSearch
              key={'search:' + String(demo) + w.manifest.workspaceId}
              state={state}
              zone={zone}
              now={now}
              openRequest={searchRequest}
              onSelect={(result) => {
                if (result.conflict) {
                  openConflicts(result.id);
                  return;
                }
                if (result.kind === 'entry') {
                  const entry = w.entries.find((e) => e.id === result.id);
                  if (entry) openEntry(entry);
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
              onPendingChange={setPendingReminders}
              completeReminder={async (request) => {
                let completed = false;
                await change((_, local) => {
                  completed = completeReminderTask(local, request, zone);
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
                setAnalysisView('distribution');
                setFilterCategory(category || 'all');
                setFilterTag('all');
                setPeriod('custom');
                setCustomFrom(today);
                setCustomTo(today);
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
                { id: 'habits', label: tr('习惯') },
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
        {notice && (
          <div
            className={
              'notice ' +
              (notice.error
                ? 'error'
                : notice.calendarDate
                  ? 'success'
                  : 'success notice-transient')
            }
            role={notice.error ? 'alert' : 'status'}
          >
            {notice.error ? (
              <AlertCircle size={18} />
            ) : (
              <CircleCheck size={18} />
            )}
            <span>{localizeMessage(notice.text)}</span>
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
            <button aria-label={tr('关闭提示')} onClick={() => setNotice(null)}>
              <X size={16} />
            </button>
          </div>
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
        {page === 'conflicts' && (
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
        {page === 'more' && (
          <div className="more-workspace">
            <section className="more-panel" aria-label={tr('快捷记录')}>
              <button
                className="more-row"
                onClick={() => void action(() => showQuick(false))}
              >
                <ArrowUpRight size={21} />
                <span>
                  <strong>{tr('快捷记录')}</strong>
                  <small>{tr('计时与随手记，集中在一个入口')}</small>
                </span>
                <ChevronRight size={18} />
              </button>
            </section>
            <section className="more-panel" aria-label={tr('管理')}>
              <button
                className="more-row"
                onClick={() => setPage('categories')}
              >
                <Shapes size={21} />
                <span>
                  <strong>{tr('分类与标签')}</strong>
                  <small>{tr('颜色、图标与常用分类')}</small>
                </span>
                <ChevronRight size={18} />
              </button>
              <button className="more-row" onClick={() => setPage('settings')}>
                <Database size={21} />
                <span>
                  <strong>{tr('同步与数据')}</strong>
                  <small>{tr('仓库连接、导出与备份恢复')}</small>
                </span>
                <ChevronRight size={18} />
              </button>
              <button className="more-row" onClick={() => openConflicts()}>
                <GitCompareArrows size={21} />
                <span>
                  <strong>{tr('冲突列表')}</strong>
                  <small>{tr('保留不同版本，随时比较和处理')}</small>
                </span>
                {conflictItems.length > 0 && (
                  <b
                    className="conflict-count"
                    aria-label={tr('待处理 {{count}} 项', {
                      count: conflictItems.length,
                    })}
                  >
                    {conflictItems.length}
                  </b>
                )}
                <ChevronRight size={18} />
              </button>
            </section>
            <section className="more-panel" aria-label={tr('偏好设置')}>
              <button
                className="more-row"
                onClick={() => setLanguageOpen(true)}
              >
                <Languages size={21} />
                <span>
                  <strong>{tr('界面语言')}</strong>
                  <small>{tr('中英双语，可跟随系统')}</small>
                </span>
                <ChevronRight size={18} />
              </button>
              <button
                className="more-row"
                onClick={() => setReminderRequest((n) => n + 1)}
              >
                <Bell size={21} />
                <span>
                  <strong>{tr('提醒中心')}</strong>
                  <small>{tr('通知权限与提醒记录')}</small>
                </span>
                <ChevronRight size={18} />
              </button>
            </section>
            <section className="more-panel">
              <button className="more-row" onClick={() => void toggleDemo()}>
                <Sparkles size={21} />
                <span>
                  <strong>
                    {demo ? tr('返回我的数据') : tr('体验示例数据')}
                  </strong>
                  <small>{tr('示例与真实记录独立保存')}</small>
                </span>
                <ChevronRight size={18} />
              </button>
            </section>
            <div className="more-about">
              <BrandMark size={38} />
              <strong>LifeLog</strong>
              <span>{appVersion}</span>
              <p>{tr('本地优先 · 自由流动')}</p>
            </div>
          </div>
        )}
        {page === 'habits' && (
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
          />
        )}
        {page === 'projects' && (
          <ProjectsWorkspace
            key={focusedProject || 'all'}
            state={state}
            zone={zone}
            now={now}
            initialId={focusedProject}
            change={change}
            start={async (id) => {
              await change((ws, s) => {
                const p = ws.projects.find((p) => p.id === id);
                if (!p || p.deletedAt)
                  throw new Error(tr('项目已删除或不存在'));
                addEntry(
                  ws,
                  {
                    projectId: id,
                    description: p.name,
                    startedAt: new Date().toISOString(),
                    endedAt: null,
                    timeZone: zone,
                    source: 'timer',
                  },
                  s.deviceId,
                );
              }, tr('已开始计时，记录已保存到本机'));
              setPage('today');
            }}
            record={(id) =>
              openEntry(
                undefined,
                undefined,
                undefined,
                undefined,
                undefined,
                undefined,
                id,
              )
            }
            schedule={(id) => openCalendar(undefined, undefined, id)}
            newTask={(id) => openTask(undefined, id)}
            openTask={openTask}
            openEntry={openEntry}
            exportFile={(name, contents) =>
              download(name, contents, 'text/csv;charset=utf-8')
            }
          />
        )}
        {page === 'day-review' && (
          <DailyReview
            state={state}
            date={selectedDate || today}
            today={today}
            zone={zone}
            now={analysisSnapshotAt}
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
        {page === 'review' && (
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
        {page === 'calendar' && (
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
        {page === 'tasks' && (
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
            change={change}
            startTask={startTask}
            stopTask={stop}
            openEntry={openEntry}
            addRecord={(id) =>
              openEntry(undefined, undefined, undefined, undefined, id)
            }
            openTasks={() => openTask()}
          />
        )}
        {page === 'today' && (
          <div className="dashboard home-dashboard">
            <aside className="side-stack today-analysis">
              <section className="panel">
                <div className="panel-title">
                  <h2>{tr('每日时间分布')}</h2>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={tr('管理分类')}
                    onClick={() => setPage('categories')}
                  >
                    <ArrowUpRight size={18} />
                  </Button>
                </div>
                <div className="date-nav">
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={tr('前一天')}
                    onClick={() => setSelectedDate(shiftDate(selectedDate, -1))}
                  >
                    <ChevronLeft size={16} />
                  </Button>
                  <Input
                    type="date"
                    aria-label={tr('统计日期')}
                    max={today}
                    value={selectedDate}
                    onChange={(e) => {
                      if (e.target.value) setSelectedDate(e.target.value);
                    }}
                  />
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={tr('后一天')}
                    disabled={selectedDate >= today}
                    onClick={() => setSelectedDate(shiftDate(selectedDate, 1))}
                  >
                    <ChevronRight size={16} />
                  </Button>
                  {selectedDate !== today && (
                    <Button
                      className="home-return-today"
                      variant="ghost"
                      onClick={() => setSelectedDate(today)}
                    >
                      {tr('今天')}
                    </Button>
                  )}
                </div>
                <p className="home-chart-caption">{tr('仅统计已结束的记录')}</p>
                {todayReport && distribution(todayReport)}
              </section>
              <div className="small-note">
                <Globe2 size={17} />
                <p>
                  {tr('时间随你转换')}
                  <br />
                  <span>{tr('当前按 {{zone}} 显示', { zone })}</span>
                </p>
              </div>
            </aside>
            <div>
              <section className={'timer-card ' + (active ? 'is-running' : '')}>
                <div className="timer-label">
                  <span
                    className={
                      'size-2 rounded-full ' +
                      (active
                        ? 'bg-emerald-500 animate-pulse'
                        : 'bg-indigo-400')
                    }
                  />
                  {active
                    ? tr('正在记录 · ') +
                      timeLabel(active.startedAt, zone) +
                      tr(' 开始')
                    : tr('准备开始一段新的投入')}
                  <span className="timer-shortcut">
                    {active ? tr('已自动保存') : tr('随时记录')}
                  </span>
                </div>
                <div className="timer-digits timer-clock">
                  {active ? (
                    <LiveDuration starts={[active.startedAt]} seconds />
                  ) : (
                    duration(0, true)
                  )}
                </div>
                <input
                  className="timer-input"
                  aria-label={tr('正在做什么')}
                  placeholder={tr('正在做什么？也可以稍后填写')}
                  value={description}
                  onChange={(e) => {
                    setDescription(e.target.value);
                    saveRunning(e.target.value, categoryId, tagsInput);
                  }}
                />
                {(active?.taskId || active?.planId) && (
                  <p className="task-timer-link">{taskLink(active)}</p>
                )}
                <div className="timer-meta">
                  <Picker
                    value={categoryId}
                    onChange={(v) => {
                      setCategoryId(v);
                      saveRunning(description, v, tagsInput);
                    }}
                    options={categoryOptions}
                    label={tr('计时分类')}
                    icon={<Folder size={16} />}
                  />
                  <button
                    className="timer-details-toggle"
                    aria-expanded={timerDetails}
                    aria-controls="timer-details"
                    onClick={() => setTimerDetails(!timerDetails)}
                  >
                    {tr('标签与关联')}
                    <ChevronDown size={15} />
                  </button>
                </div>
                <div
                  id="timer-details"
                  className="timer-details"
                  hidden={isMobile && !timerDetails}
                >
                  <ProjectPicker
                    workspace={w}
                    value={projectId}
                    onChange={(v) => {
                      setProjectId(v);
                      saveRunning(description, categoryId, tagsInput, v);
                    }}
                  />
                  <div className="tag-input">
                    <TagIcon size={15} />
                    <input
                      aria-label={tr('计时标签')}
                      placeholder={tr('添加标签，用逗号分隔')}
                      value={tagsInput}
                      onChange={(e) => {
                        setTagsInput(e.target.value);
                        saveRunning(description, categoryId, e.target.value);
                      }}
                    />
                  </div>
                </div>
                <div className="timer-bottom">
                  <div className="timer-actions">
                    <Button
                      className="timer-calendar"
                      variant="outline"
                      onClick={() => openCalendar()}
                    >
                      <CalendarDays size={17} />
                      {tr('日历安排')}
                    </Button>
                    <Button variant="outline" onClick={() => openEntry()}>
                      <Plus size={17} />
                      {tr('补记')}
                    </Button>
                    <Button
                      className="primary"
                      disabled={busy}
                      onClick={() =>
                        void action(active ? finishCurrent : start)
                      }
                    >
                      {active ? (
                        <Square size={17} fill="currentColor" />
                      ) : (
                        <Play size={17} fill="currentColor" />
                      )}
                      {active ? tr('结束计时') : tr('开始计时')}
                    </Button>
                  </div>
                </div>
              </section>
              <TodayAgenda
                compact={isMobile}
                state={state}
                zone={zone}
                now={now}
                change={change}
                openPlan={(id) => openCalendar(undefined, id)}
                startPlan={startCalendarPlan}
                pending={pendingReminders}
                reminders={() => setReminderRequest((n) => n + 1)}
              />
              {!!w.habits?.some((h) => !h.archivedAt && !h.deletedAt) && (
                <HabitsWorkspace
                  compact
                  state={state}
                  zone={zone}
                  now={now}
                  change={change}
                  stop={stop}
                  openEntry={openEntry}
                  showConflicts={openConflicts}
                  openHabits={() => navigatePage('habits')}
                  schedule={setSchedulingHabit}
                />
              )}
              {!isMobile && (
                <TasksWorkspace
                  scheduleTask={setSchedulingTask}
                  compact
                  state={state}
                  zone={zone}
                  now={now}
                  change={change}
                  startTask={startTask}
                  stopTask={stop}
                  openEntry={openEntry}
                  addRecord={(id) =>
                    openEntry(undefined, undefined, undefined, undefined, id)
                  }
                  openTasks={() => openTask()}
                />
              )}
              {!isMobile &&
                todayReport &&
                statCards(todayReport, [
                  selectedDate === today ? tr('今日已记录') : tr('当日已记录'),
                  tr('记录片段'),
                  tr('时间覆盖'),
                ])}
              <Button
                variant="outline"
                className="daily-review-entry-link"
                onClick={() => setPage('day-review')}
              >
                <NotebookPen size={17} />
                {tr('回顾这一天')}
              </Button>
              <section className="panel timeline-panel">
                <div className="panel-title">
                  <div className="flex items-center gap-3">
                    <h2>{tr('时间轴')}</h2>
                    <span className="subtle-count">
                      {isMobile && todayReport
                        ? duration(todayReport.totalMs)
                        : tr('记录数量', { count: dayEntries.length })}
                    </span>
                  </div>
                  <Button variant="outline" onClick={() => openEntry()}>
                    <Plus size={16} />
                    {tr('补记一段')}
                  </Button>
                  <Button
                    className="mobile-history-link"
                    variant="ghost"
                    onClick={() => openRecords()}
                  >
                    {tr('所有记录')}
                    <ChevronRight size={16} />
                  </Button>
                </div>

                <div
                  className="day-strip"
                  aria-label={tr('选择时间区间进行补记')}
                  onPointerCancel={() => {
                    dragStart.current = null;
                  }}
                >
                  {hourSlots.map((slot, index) => {
                    const covered = dayEntries.find(
                      (e) =>
                        Date.parse(e.startedAt) < slot.end &&
                        (e.endedAt ? Date.parse(e.endedAt) : now) > slot.start,
                    );
                    const future = slot.start >= now;
                    const label = timeLabel(slot.start, zone);
                    return (
                      <button
                        key={slot.start}
                        disabled={future}
                        title={
                          label +
                          (future
                            ? tr('，尚未发生')
                            : covered
                              ? tr('，已有记录，重叠需确认')
                              : tr('，可补记'))
                        }
                        onPointerDown={() => {
                          dragStart.current = index;
                        }}
                        onPointerUp={() => {
                          if (dragStart.current === null) return;
                          const first =
                              hourSlots[Math.min(dragStart.current, index)],
                            last =
                              hourSlots[Math.max(dragStart.current, index)];
                          dragStart.current = null;
                          openInterval({ start: first.start, end: last.end });
                        }}
                        onClick={(event) => {
                          if (event.detail === 0) openInterval(slot);
                        }}
                      >
                        <span>{index % 3 === 0 ? label.slice(0, 2) : ''}</span>
                        <i
                          style={{
                            background: covered
                              ? cat(covered.categoryId)?.color || '#9aa4b7'
                              : undefined,
                          }}
                        />
                      </button>
                    );
                  })}
                </div>
                <p className="microcopy">
                  {tr(
                    '彩色为已有记录，浅色为空白。可点击或拖选时段；重叠记录保存前需确认。',
                  )}
                </p>
                <div className="gap-section">
                  <div className="panel-title">
                    <strong>{tr('未记录时段')}</strong>
                    <span className="muted">{tr('仅显示已过去的时间')}</span>
                  </div>
                  {gaps.length ? (
                    <div className="gap-list">
                      {(showAllGaps
                        ? gaps
                        : gaps.slice(isMobile ? -1 : -4)
                      ).map((gap) => (
                        <button
                          key={gap.start}
                          onClick={() => openInterval(gap)}
                        >
                          <Plus size={14} />
                          <span>
                            {timeLabel(gap.start, zone)} —{' '}
                            {gap.end === dayBounds.end
                              ? '24:00'
                              : timeLabel(gap.end, zone)}
                          </span>
                          <small>{duration(gap.end - gap.start)}</small>
                        </button>
                      ))}
                      {gaps.length > (isMobile ? 1 : 4) && (
                        <Button
                          variant="link"
                          onClick={() => setShowAllGaps(!showAllGaps)}
                        >
                          {showAllGaps
                            ? tr('收起')
                            : tr('查看全部 ') + gaps.length + tr(' 个时段')}
                        </Button>
                      )}
                    </div>
                  ) : (
                    <p className="muted">
                      {tr('这一天没有可补记的整分钟空白时段。')}
                    </p>
                  )}
                </div>
                {dayEntries.length ? (
                  <div className="timeline">
                    {dayEntries.map((e) => (
                      <article className="timeline-row" key={e.id}>
                        <div className="timeline-time">
                          {timeLabel(e.startedAt, zone)}
                          <span>
                            {e.endedAt
                              ? timeLabel(e.endedAt, zone)
                              : tr('进行中')}
                          </span>
                        </div>
                        <div
                          className="timeline-point"
                          style={{
                            background: cat(e.categoryId)?.color || '#9aa4b7',
                          }}
                        />
                        <div className="timeline-detail">
                          <button
                            className="entry-title timeline-open-entry"
                            onClick={() => openEntry(e)}
                            aria-label={
                              tr('编辑记录') +
                              ': ' +
                              (e.description || tr('待补充内容'))
                            }
                          >
                            {e.description || (
                              <span className="incomplete">
                                {tr('待补充内容')}
                              </span>
                            )}
                          </button>
                          <div className="entry-meta">
                            <button
                              className="category-badge"
                              onClick={() =>
                                openRecords(e.categoryId || 'none')
                              }
                              style={{ color: cat(e.categoryId)?.color }}
                            >
                              {categoryPath(w, e.categoryId)}
                            </button>
                            {taskLink(e)}
                            {e.tagIds.map((id) => (
                              <button
                                className="tag-chip"
                                key={id}
                                onClick={() => openRecords('all', id)}
                              >
                                #{w.tags.find((t) => t.id === id)?.name}
                              </button>
                            ))}
                          </div>
                        </div>
                        <div className="entry-duration">
                          {duration(
                            (e.endedAt ? Date.parse(e.endedAt) : now) -
                              Date.parse(e.startedAt),
                          )}
                          {!e.endedAt && (
                            <Button
                              size="sm"
                              variant="secondary"
                              onClick={() => void action(() => stop(e))}
                            >
                              {tr('结束')}
                            </Button>
                          )}
                        </div>
                        {rowActions(e)}
                      </article>
                    ))}
                  </div>
                ) : (
                  <Empty
                    title={tr('从第一段记录开始')}
                    text={tr('点击开始，或补记已经完成的事情。')}
                    action={
                      !demo && (
                        <Button
                          variant="link"
                          onClick={() => void toggleDemo()}
                        >
                          {tr('先看看示例 ')}
                          <ArrowUpRight size={14} />
                        </Button>
                      )
                    }
                  />
                )}
              </section>
            </div>
          </div>
        )}
        {page === 'records' && (
          <>
            <div className="entry-organizer-toolbar">
              {isMobile && recordMode !== 'trash' && !selectingRecords && (
                <Button
                  variant="outline"
                  onClick={() => setSelectingRecords(true)}
                >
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
                          w.entries.filter((e) =>
                            entrySelection.includes(e.id),
                          ),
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
                          w.entries.filter((e) =>
                            entrySelection.includes(e.id),
                          ),
                        ),
                        workspaceId: w.manifest.workspaceId,
                      })
                    }
                  >
                    {tr('合并记录')}
                  </Button>
                  {(entrySelection.length > 0 ||
                    (isMobile && selectingRecords)) && (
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
                      const { undoEntryEdit } =
                        await import('@/lib/entry-organizer');
                      await change(
                        (ws, s) => {
                          undoEntryEdit(ws, s);
                        },
                        tr('已撤销上次整理'),
                        true,
                      );
                    })
                  }
                >
                  <RotateCcw size={15} />
                  {tr('撤销上次整理')}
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
                        checked
                          ? [...ids, id]
                          : ids.filter((value) => value !== id),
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
                                  text:
                                    e.description ||
                                    timeLabel(e.startedAt, zone),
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
                              {e.endedAt
                                ? timeLabel(e.endedAt, zone)
                                : tr('进行中')}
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
                                  (cat(e.categoryId)?.color || '#9aa4b7') +
                                  '12',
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
        )}
        {page === 'analytics' && (
          <>
            <div className="section-toolbar">
              <Tabs
                className="analysis-period-tabs"
                hidden={analysisView === 'year'}
                value={period}
                onValueChange={(v) => setPeriod(String(v))}
              >
                <TabsList>
                  <TabsTrigger value="day">{tr('今天')}</TabsTrigger>
                  <TabsTrigger value="week">{tr('本周')}</TabsTrigger>
                  <TabsTrigger value="month">{tr('本月')}</TabsTrigger>
                  <TabsTrigger value="custom">{tr('自定义')}</TabsTrigger>
                </TabsList>
              </Tabs>
              {analysisView !== 'year' && period === 'custom' && (
                <>
                  <Input
                    type="date"
                    aria-label={tr('分析开始日期')}
                    value={customFrom || today}
                    onChange={(e) => setCustomFrom(e.target.value)}
                  />
                  <span>{tr('至')}</span>
                  <Input
                    type="date"
                    aria-label={tr('分析结束日期')}
                    value={customTo || today}
                    onChange={(e) => setCustomTo(e.target.value)}
                  />
                </>
              )}
              <Picker
                label={tr('分析分类')}
                value={filterCategory}
                onChange={setFilterCategory}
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
                label={tr('分析标签')}
                icon={<TagIcon size={16} />}
                value={filterTag}
                onChange={setFilterTag}
                options={[
                  { value: 'all', label: tr('所有标签') },
                  ...w.tags.map((t) => ({ value: t.id, label: '#' + t.name })),
                ]}
              />
              <Button
                variant="outline"
                hidden={analysisView === 'year'}
                onClick={() =>
                  analytics &&
                  exportFile(
                    'lifelog-report.json',
                    JSON.stringify(
                      {
                        ...analytics,
                        entries: undefined,
                        definitionVersion: 1,
                        generatedAt: new Date().toISOString(),
                        filters: {
                          categoryId: filterCategory,
                          tagId: filterTag,
                        },
                      },
                      null,
                      2,
                    ),
                  )
                }
              >
                <Download size={16} />
                {tr('导出分析')}
              </Button>
            </div>
            {analysisError ? (
              <div className="notice error">
                {localizeMessage(analysisError)}
              </div>
            ) : (
              analytics && (
                <>
                  {analysisView !== 'year' && statCards(analytics)}
                  <InsightCharts
                    view={analysisView}
                    setView={setAnalysisView}
                    workspace={w}
                    current={analytics}
                    period={period}
                    now={analysisSnapshotAt}
                    category={filterCategory}
                    tag={filterTag}
                    excludedIds={analysisExcludedIds}
                    openEntry={openEntry}
                    openDay={(date) => {
                      setSelectedDate(date);
                      setPage('day-review');
                    }}
                    exportFile={exportFile}
                  />
                  <details
                    className="panel insight-secondary"
                    hidden={analysisView === 'year'}
                  >
                    <summary>{tr('标签与任务投入')}</summary>
                    <h3>{tr('标签投入')}</h3>
                    {analytics.tags
                      .filter((t) => t.totalMs)
                      .map((t) => (
                        <button
                          className="tag-stat"
                          key={t.id}
                          onClick={() =>
                            openRecords(filterCategory, t.id, analysisRange)
                          }
                        >
                          <span>#{t.name}</span>
                          <strong>{duration(t.totalMs)}</strong>
                        </button>
                      ))}
                    <p className="microcopy">
                      {tr('多标签可重复归属，各标签时长不可直接相加。')}
                    </p>
                    {!!analytics.tasks.length && (
                      <section className="panel task-analysis">
                        <div className="panel-title">
                          <h2>{tr('任务投入')}</h2>
                          <span className="muted">
                            {tr('所选时段内的实际用时')}
                          </span>
                        </div>
                        {analytics.tasks
                          .slice(0, analysisTaskLimit)
                          .map((t) => (
                            <div className="task-analysis-row" key={t.id}>
                              <button onClick={() => openTask(t.id)}>
                                {t.title}
                                {t.deletedAt ? tr('（已删除）') : ''}
                              </button>
                              <strong>{duration(t.totalMs)}</strong>
                            </div>
                          ))}
                        {analytics.tasks.length > analysisTaskLimit && (
                          <Button
                            variant="outline"
                            className="mt-4"
                            onClick={() =>
                              setShownAnalysisTasks({
                                key: analysisTaskKey,
                                limit: analysisTaskLimit + 50,
                              })
                            }
                          >
                            {tr('查看更多，剩余 {{count}} 条', {
                              count: analytics.tasks.length - analysisTaskLimit,
                            })}
                          </Button>
                        )}
                      </section>
                    )}
                  </details>
                  <div
                    className="analysis-footnote"
                    hidden={analysisView === 'year'}
                  >
                    <CircleCheck size={16} />
                    <span>
                      {tr('按 ')}
                      {zone} {tr(' 统计已结束记录。重叠时长')}{' '}
                      {duration(analytics.overlapMs)}
                      {tr('，时间覆盖已去重。进行中与未解决冲突不计入。')}
                    </span>
                  </div>
                </>
              )
            )}
          </>
        )}
        {page === 'categories' && (
          <>
            <div className="taxonomy-guide">
              <p>
                <strong>{tr('分类')}</strong>
                {tr(
                  '表示主要归属，例如工作、学习；一条记录选择一个分类，可设置颜色、图标和层级。',
                )}
              </p>
              <p>
                <strong>{tr('标签')}</strong>
                {tr(
                  '表示多个维度，例如项目名、阅读、会议；一条记录可以有多个标签。记录时选择或填写，点击下方分类／标签可查看对应记录。',
                )}
              </p>
            </div>
            <div className="section-toolbar">
              <span className="muted">
                {w.categories.filter((c) => !c.archivedAt).length}{' '}
                {tr('个使用中的分类')}
              </span>
              <Button
                className="primary ml-auto"
                onClick={() => openCategory()}
              >
                <Plus size={16} />
                {tr('新建分类')}
              </Button>
            </div>
            <div className="category-grid">
              {w.categories.map((c) => (
                <article
                  className={
                    'category-card ' + (c.archivedAt ? 'archived' : '')
                  }
                  key={c.id}
                >
                  <div className="flex justify-between">
                    <CategoryIcon category={c} size={24} />
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={tr('编辑分类 ') + c.name}
                      onClick={() => openCategory(c)}
                    >
                      <Pencil size={16} />
                    </Button>
                  </div>
                  <h2>
                    <button
                      className="category-title-link"
                      onClick={() => openRecords(c.id)}
                    >
                      {c.name}
                    </button>
                    {c.archivedAt && (
                      <span className="subtle-count">{tr('已归档')}</span>
                    )}
                  </h2>
                  <p className="muted">
                    {
                      w.entries.filter(
                        (e) =>
                          categoryIncludes(w, c.id, e.categoryId) &&
                          !e.deletedAt,
                      ).length
                    }{' '}
                    {tr('条记录（含子分类）')}
                    {c.parentId ? ' · ' + categoryPath(w, c.parentId) : ''}
                  </p>
                  <div className="category-card-footer">
                    <Button variant="link" onClick={() => openRecords(c.id)}>
                      {tr('查看记录')}
                      <ArrowRight size={14} />
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="ml-auto"
                      onClick={() =>
                        void action(() =>
                          change(
                            (ws) => {
                              const target = ws.categories.find(
                                (x) => x.id === c.id,
                              )!;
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
                    >
                      {c.archivedAt ? (
                        <RotateCcw size={14} />
                      ) : (
                        <Archive size={14} />
                      )}{' '}
                      {c.archivedAt ? tr('恢复') : tr('归档')}
                    </Button>
                  </div>
                </article>
              ))}
            </div>
            <section className="panel tags-panel">
              <div className="panel-title">
                <h2>{tr('标签')}</h2>
                <span className="muted">{tr('一个记录可以有多个标签')}</span>
              </div>
              <div className="tag-cloud">
                {w.tags.map((t) => (
                  <button
                    className="large-tag"
                    key={t.id}
                    onClick={() => openRecords('all', t.id)}
                    aria-label={tr('查看标签') + t.name + tr('的记录')}
                  >
                    #{t.name}
                    <small>
                      {
                        w.entries.filter(
                          (e) => !e.deletedAt && e.tagIds.includes(t.id),
                        ).length
                      }
                    </small>
                  </button>
                ))}
                {!w.tags.length && (
                  <span className="muted">
                    {tr('记录时添加标签，或在这里新建。')}
                  </span>
                )}
              </div>
              <form
                className="inline-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  void action(async () => {
                    if (!newTag.trim()) return;
                    await change((ws) => {
                      ensureTags(ws, [newTag]);
                    }, tr('标签已添加'));
                    setNewTag('');
                  });
                }}
              >
                <Input
                  aria-label={tr('新标签名称')}
                  placeholder={tr('新标签名称')}
                  value={newTag}
                  onChange={(e) => setNewTag(e.target.value)}
                />
                <Button type="submit" variant="outline">
                  <Plus size={16} />
                  {tr('添加标签')}
                </Button>
              </form>
            </section>
          </>
        )}
        {page === 'settings' && (
          <div className="settings-grid">
            <div className="analysis-stack">
              <section className="panel">
                <div className="panel-title">
                  <h2 className="flex gap-2 items-center">
                    <GitBranch size={19} />
                    {tr('Git 仓库同步')}
                  </h2>
                  <span className="pill">
                    {state.nativeRemoteUrl
                      ? tr('标准 Git 已配置')
                      : state.remote
                        ? tr('已配置')
                        : tr('未连接')}
                  </span>
                </div>
                <p className="muted leading-7">
                  {tr(
                    '连接已有分支的私有仓库，记录以独立 JSON 文件保存。首次连接会自动合并本机与仓库记录，并在本机保留合并前的恢复副本。',
                  )}
                </p>
                {state.nativeRemoteUrl && (
                  <output className="microcopy">
                    {tr(
                      '此工作区使用 CLI 配置的 Git 仓库。可运行 timeflow sync；在这里保存连接会更换同步仓库。',
                    )}
                  </output>
                )}
                {suggestedRemote && (
                  <div
                    className="microcopy mt-4"
                    // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- This status contains block paragraphs; output only permits phrasing content.
                    role="status"
                  >
                    <strong>{tr('可重新连接之前的仓库')}</strong>
                    <p>
                      {tr(
                        '已填入 {{repository}}（{{branch}}）。确认连接前只保存到本机，不会自动同步。',
                        {
                          repository: `${suggestedRemote.owner}/${suggestedRemote.repo}`,
                          branch: suggestedRemote.branch,
                        },
                      )}
                    </p>
                  </div>
                )}
                <Field label={tr('仓库服务')}>
                  <select
                    value={remoteForm.provider}
                    onChange={(e) => {
                      setRemoteForm({
                        ...remoteForm,
                        provider: e.target.value as 'github' | 'gitee',
                      });
                      setToken('');
                    }}
                  >
                    <option value="github">GitHub</option>
                    <option value="gitee">Gitee</option>
                  </select>
                </Field>
                <GitHubSetupGuide
                  key={remoteForm.provider}
                  provider={remoteForm.provider}
                />
                <div className="form-grid mt-5">
                  <Field label={tr('仓库所有者')}>
                    <Input
                      placeholder={tr('仓库所有者或组织地址')}
                      value={remoteForm.owner}
                      onChange={(e) =>
                        setRemoteForm({
                          ...remoteForm,
                          owner: e.target.value.trim(),
                        })
                      }
                    />
                  </Field>
                  <Field label={tr('仓库名称')}>
                    <Input
                      placeholder="my-time-data"
                      value={remoteForm.repo}
                      onChange={(e) =>
                        setRemoteForm({
                          ...remoteForm,
                          repo: e.target.value.trim(),
                        })
                      }
                    />
                  </Field>
                  <Field label={tr('分支')}>
                    <Input
                      value={remoteForm.branch}
                      onChange={(e) =>
                        setRemoteForm({
                          ...remoteForm,
                          branch: e.target.value.trim(),
                        })
                      }
                    />
                  </Field>
                  <Field
                    label={
                      remoteForm.provider === 'gitee'
                        ? tr('访问令牌（projects 权限）')
                        : tr('访问令牌（Contents 读写权限）')
                    }
                  >
                    <Input
                      type="password"
                      autoComplete="off"
                      placeholder={
                        savedFormCredential
                          ? tr('已保存令牌，留空即可复用')
                          : tr('粘贴令牌后保存连接')
                      }
                      value={token}
                      onChange={(e) => setToken(e.target.value)}
                    />
                  </Field>
                </div>
                <output className="microcopy mt-3">
                  {savedFormCredential
                    ? tr(
                        '此仓库已有可用的本机令牌。留空会复用，填写新令牌会替换；清除请使用下方按钮。',
                      )
                    : tr(
                        '未找到此仓库的本机令牌，请填写后保存连接。其他仓库的令牌不会自动套用。',
                      )}
                </output>
                <div className="auto-sync-settings">
                  <div className="auto-sync-switch-row">
                    <div>
                      <strong id="auto-sync-label">{tr('自动同步')}</strong>
                      <p className="microcopy">
                        {tr(
                          '打开应用、回到前台、开始或结束计时及保存修改后自动同步。离线先存本机，恢复联网后重试。',
                        )}
                      </p>
                    </div>
                    <Switch
                      aria-labelledby="auto-sync-label"
                      checked={state.autoSync !== false}
                      disabled={demo}
                      onCheckedChange={(enabled) =>
                        void action(async () => {
                          setState(
                            await transact((s) => {
                              s.autoSync = enabled;
                            }),
                          );
                        })
                      }
                    />
                  </div>
                  <label className="remember-token-label">
                    <input
                      type="checkbox"
                      checked={rememberToken}
                      disabled={demo}
                      onChange={(e) => setRememberToken(e.target.checked)}
                    />
                    <span>
                      {tr('记住此设备的令牌，重新打开后也能自动同步')}
                    </span>
                  </label>
                  <p className="microcopy">
                    {getPlatform().navigation
                      ? tr(
                          '令牌保存在设备安全存储中；取消勾选后仅本次运行有效。令牌不会进入记录、数据仓库或备份。',
                        )
                      : getPlatform().kind === 'desktop'
                        ? tr(
                            '点击“保存连接”应用此选项。勾选后令牌保存在系统钥匙串；不勾选仅在本次运行中使用。可随时清除，不会进入记录文件、数据仓库或备份。',
                          )
                        : tr(
                            '点击“保存连接”应用此选项。令牌保存在当前浏览器，可随时清除；不会进入数据仓库或备份。共享设备建议不勾选。',
                          )}
                  </p>
                  {getPlatform().kind === 'desktop' && (
                    <p className="microcopy">
                      {tr(
                        '关闭窗口后应用留在菜单栏或系统托盘，计时和自动同步继续；选择“退出 TimeFlow”可完全退出。',
                      )}
                    </p>
                  )}
                  {(githubSync.credential.token || savedFormCredential) && (
                    <Button
                      variant="link"
                      onClick={() =>
                        void action(async () => {
                          await githubSync.clearCredential();
                          setToken('');
                          setRememberToken(false);
                          notify(tr('已清除本机令牌，记录仍保留'));
                        })
                      }
                    >
                      {tr('清除已保存的令牌')}
                    </Button>
                  )}
                  <output className="auto-sync-status">
                    {localizeMessage(githubSync.status)}
                  </output>
                </div>
                <div className="button-row">
                  <Button
                    variant="outline"
                    disabled={demo || syncing}
                    onClick={() => void action(saveRemoteForm)}
                  >
                    {reconnecting ? tr('重新连接并同步') : tr('保存连接')}
                  </Button>
                  <Button
                    className="primary"
                    disabled={demo || syncing || !state.remote}
                    onClick={() => void doSync()}
                  >
                    <RefreshCw size={16} className={syncing ? 'spin' : ''} />
                    {syncing ? tr('同步中…') : tr('立即同步')}
                  </Button>
                </div>
                <div className="sync-details">
                  <span className="status-dot" />
                  {tr('本机已保存 ·')}{' '}
                  {state.lastSyncedAt
                    ? tr('上次同步 ') +
                      new Date(state.lastSyncedAt).toLocaleString()
                    : tr('尚未备份到远端')}
                  {state.flight && (
                    <p className="text-amber-700">
                      {state.flight.upload && !state.flight.upload.commit
                        ? tr(
                            '已准备 {{done}} / {{total}} 项修改，中断后可继续；完成后统一发布。',
                            {
                              done: state.flight.upload.next,
                              total: state.flight.upload.total,
                            },
                          )
                        : tr('上次提交结果待确认，下次同步会先核查。')}
                    </p>
                  )}
                </div>
                {state.autoBlocked &&
                  /工作区|更换数据仓库/.test(state.autoBlocked) && (
                    <Button
                      variant="outline"
                      disabled={demo || syncing}
                      onClick={() =>
                        setConfirm({
                          title: tr('合并本机与这个仓库？'),
                          text: tr(
                            '保留两边记录，以仓库身份继续同步。本机会自动保存合并前的恢复副本；同一条记录有冲突时保留两个版本供你选择。',
                          ),
                          run: async () => {
                            await githubSync.syncNow(
                              token,
                              rememberToken,
                              true,
                            );
                            setState(await readState());
                            notify(tr('已合并并同步到仓库'));
                          },
                        })
                      }
                    >
                      {tr('合并本机与仓库')}
                    </Button>
                  )}
                {!!state.joinBackups?.length && (
                  <Button
                    variant="link"
                    onClick={() => {
                      const snapshot = state.joinBackups!.at(-1)!;
                      exportFile(
                        'lifelog-before-join.json',
                        JSON.stringify(
                          {
                            format: 'timeflow-backup',
                            version: 1,
                            workspace: snapshot.workspace,
                          },
                          null,
                          2,
                        ),
                      );
                    }}
                  >
                    {tr('导出最近一次合并前的副本')}
                  </Button>
                )}
                <Button
                  variant="link"
                  disabled={demo || !state.remote || syncing}
                  onClick={() =>
                    setConfirm({
                      title: tr('从仓库载入数据？'),
                      text: tr(
                        '先下载当前完整备份，然后以仓库内容替换本机工作区。请确认已经保存正确的仓库配置。',
                      ),
                      run: async () => {
                        setState(
                          await githubSync.loadRemote(
                            token,
                            rememberToken,
                            (original) =>
                              download(
                                'lifelog-before-remote.json',
                                JSON.stringify(backup(original), null, 2),
                              ),
                          ),
                        );
                        notify(tr('已载入远端工作区'));
                      },
                    })
                  }
                >
                  {tr('从仓库载入已有工作区 ')}
                  <ArrowRight size={14} />
                </Button>
              </section>
              <section className="panel">
                <button className="more-row" onClick={() => openConflicts()}>
                  <GitCompareArrows size={21} />
                  <span>
                    <strong>{tr('冲突列表')}</strong>
                    <small>
                      {tr('待处理 {{count}} 项', {
                        count: conflictItems.length,
                      })}
                    </small>
                  </span>
                  <ChevronRight size={18} />
                </button>
              </section>
              <LocalBackups
                disabled={demo || busy || syncing}
                demo={demo}
                onRestore={restoreLocalSnapshot}
                onExport={download}
                onError={(message) => notify(message, true)}
              />
              <section className="panel">
                <div className="panel-title">
                  <h2>{tr('数据出口')}</h2>
                  <Download size={19} />
                </div>
                <p className="muted">
                  {tr(
                    '完整备份包含日程、随手记、任务、记录、长期任务、习惯与打卡、分类外观、标签、删除标记与冲突信息。CSV 用于表格分析。',
                  )}
                </p>
                <div className="button-row">
                  <Button
                    variant="outline"
                    onClick={() =>
                      exportFile(
                        'lifelog-backup-' + today + '.json',
                        JSON.stringify(backup(state), null, 2),
                      )
                    }
                  >
                    <Download size={16} />
                    {tr('完整 JSON 备份')}
                  </Button>
                  <Button
                    variant="outline"
                    onClick={() =>
                      exportFile(
                        'lifelog-records.csv',
                        csv(w, undefined, zone),
                        'text/csv;charset=utf-8',
                      )
                    }
                  >
                    <Download size={16} />
                    {tr('导出 CSV')}
                  </Button>
                  <Button
                    variant="outline"
                    disabled={demo}
                    onClick={() => {
                      const pick = getPlatform().importFile;
                      if (!pick) {
                        importInput.current?.click();
                        return;
                      }
                      void action(async () => {
                        const contents = await pick();
                        if (contents !== null)
                          await importFile({
                            size: new Blob([contents]).size,
                            text: async () => contents,
                          });
                      });
                    }}
                  >
                    <Upload size={16} />
                    {tr('导入备份')}
                  </Button>
                  <input
                    ref={importInput}
                    className="hidden"
                    type="file"
                    accept=".json,application/json"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) void importFile(file);
                      e.target.value = '';
                    }}
                  />
                </div>
              </section>
            </div>
            <aside className="analysis-stack">
              <LanguageSettings />
              <section className="panel">
                <div className="panel-title">
                  <h2>{tr('时区与旅行')}</h2>
                  <Globe2 size={19} />
                </div>
                <Field label={tr('显示和报表时区')}>
                  <Picker
                    label={tr('时区模式')}
                    icon={<Globe2 size={16} />}
                    value={w.preferences.timezoneMode}
                    onChange={(v) =>
                      void action(() =>
                        change((ws) => {
                          ws.preferences.timezoneMode = v as 'auto' | 'fixed';
                        }),
                      )
                    }
                    options={[
                      { value: 'auto', label: tr('自动跟随当前设备') },
                      { value: 'fixed', label: tr('固定时区') },
                    ]}
                  />
                </Field>
                {w.preferences.timezoneMode === 'fixed' && (
                  <form
                    className="mt-4"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void action(() =>
                        change((ws) => {
                          ws.preferences.fixedTimeZone = fixedZone;
                        }, tr('固定时区已更新')),
                      );
                    }}
                  >
                    <Field label={tr('IANA 时区名称')}>
                      <Input
                        value={fixedZone}
                        onChange={(e) => setFixedZone(e.target.value)}
                        placeholder="Asia/Shanghai"
                      />
                    </Field>
                    <Button type="submit" variant="outline" className="mt-3">
                      {tr('保存时区')}
                    </Button>
                  </form>
                )}
                <div className="timezone-value">{zone}</div>
                <p className="microcopy">
                  {tr(
                    '返回应用时重新检测系统时区。显示时间自动换算，原始时间点和实际时长不变。',
                  )}
                </p>
              </section>
              <section className="panel">
                <div className="panel-title">
                  <h2>{tr('本地存储')}</h2>
                  <CircleCheck size={19} />
                </div>
                <p className="muted leading-7">
                  {getPlatform().navigation
                    ? tr(
                        '记录保存在此 App 的沙盒文件中。卸载应用会移除本机数据，请定期同步或导出完整备份。',
                      )
                    : getPlatform().kind === 'desktop'
                      ? tr(
                          '记录保存在本机 JSON 文件中，桌面 App 与 CLI 共用同一份记录。CLI 的修改会自动出现在应用中，请定期同步或导出备份。',
                        )
                      : tr(
                          '记录先保存在当前浏览器。清除站点数据会移除尚未备份的内容，请定期同步或导出。',
                        )}
                </p>
                {getPlatform().kind === 'desktop' && (
                  <p className="microcopy">
                    {tr(
                      '从 Web 迁移：先在原页面同步，再连接同一个数据仓库；也可导入完整 JSON 备份。',
                    )}
                  </p>
                )}
                {getPlatform().navigation ? null : getPlatform().kind ===
                  'desktop' ? (
                  <p className="microcopy break-all" data-desktop-path>
                    {tr('数据目录：')}
                    {desktop.dataPath || tr('正在读取…')}
                  </p>
                ) : (
                  <Button
                    variant="outline"
                    className="mt-4"
                    onClick={() =>
                      void action(async () => {
                        const ok = await navigator.storage?.persist?.();
                        notify(
                          ok
                            ? tr('已获得浏览器持久化存储许可')
                            : tr(
                                '浏览器未授予持久化许可，数据仍可使用，请保持备份',
                              ),
                        );
                      })
                    }
                  >
                    {tr('申请持久化存储')}
                  </Button>
                )}
              </section>
              <section className="panel">
                <div className="panel-title">
                  <h2>{tr('命令行也能分析')}</h2>
                  <Terminal size={19} />
                </div>
                <pre className="cli-preview">
                  {tr('timeflow start --text "阅读"')}
                  <br />
                  timeflow stop
                  <br />
                  timeflow report --week
                  <br />
                  timeflow sync
                </pre>
                <p className="microcopy">
                  {getPlatform().navigation
                    ? tr(
                        '手机与电脑 CLI 通过同一数据仓库同步，支持查询、导出和分析。',
                      )
                    : getPlatform().kind === 'desktop'
                      ? tr(
                          '桌面 App 与 CLI 默认共用本机工作区，既能在窗口中操作，也能在终端中记录、查询、导出、分析和同步。',
                        )
                      : tr(
                          'Web 与 CLI 共享数据和统计核心，通过数据仓库同步记录。桌面 App 还可以与 CLI 共用本机文件。',
                        )}
                </p>
              </section>
            </aside>
          </div>
        )}
        {isMobile && !compact && (
          <MobileNavigation
            page={page}
            planPage={lastPlanPage}
            navigate={navigatePage}
            active={active}
            count={
              w.entries.filter(
                (e) =>
                  !e.deletedAt &&
                  !e.endedAt &&
                  e.createdOnDeviceId === state.deviceId,
              ).length
            }
            description={description}
            busy={busy}
            stop={() => void action(finishCurrent)}
            homeActions={
              <div className="mobile-record-actions">
                <Button
                  className="mobile-record-primary"
                  disabled={busy}
                  aria-label={active ? tr('结束计时') : tr('开始计时')}
                  onClick={() => void action(active ? finishCurrent : start)}
                >
                  {active ? (
                    <Square size={16} fill="currentColor" />
                  ) : (
                    <Play size={16} fill="currentColor" />
                  )}
                  <span className="mobile-record-label">
                    {active && (
                      <small>
                        <LiveDuration starts={[active.startedAt]} seconds />
                      </small>
                    )}
                    <span>{active ? tr('结束计时') : tr('开始计时')}</span>
                  </span>
                </Button>
                <Button variant="outline" onClick={() => openEntry()}>
                  <Plus size={17} />
                  {tr('补记')}
                </Button>
              </div>
            }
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
                { forceBackup: true },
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
            <DialogTitle>{tr('界面语言')}</DialogTitle>
            <DialogDescription>
              {tr('语言偏好仅保存在此设备，不随工作区同步。')}
            </DialogDescription>
            <LanguageSettings />
          </DialogContent>
        </Dialog>
        <EditorDialog
          open={editing !== undefined && !editing?.deletedAt}
          value={JSON.stringify(entryForm)}
          busy={busy}
          onClose={() => setEditing(undefined)}
        >
          <DialogContent closeLabel={tr('关闭')} className="editor-dialog">
            <DialogTitle>
              {editing ? tr('编辑记录') : tr('补记一段时间')}
            </DialogTitle>
            <DialogDescription>
              {tr('时间按 ')}
              {editorZone}{' '}
              {tr(
                '输入。默认优先选择未记录时段；重叠可确认后保存。内容、分类和标签都可以随时补充。',
              )}
            </DialogDescription>
            {editorOffsetNote && (
              <p className="microcopy">{editorOffsetNote}</p>
            )}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void saveEntry();
              }}
            >
              <fieldset disabled={busy} aria-busy={busy}>
                <Field label={tr('做了什么')}>
                  <Textarea
                    // oxlint-disable-next-line jsx-a11y/no-autofocus -- Focus the primary field only inside a user-opened dialog; the dialog restores prior focus.
                    autoFocus
                    placeholder={tr('例如：阅读论文，整理研究笔记')}
                    value={entryForm.description}
                    onChange={(e) =>
                      setEntryForm({
                        ...entryForm,
                        description: e.target.value,
                      })
                    }
                  />
                </Field>
                <div className="form-grid">
                  <Field label={tr('开始时间')}>
                    <Input
                      type="datetime-local"
                      value={entryForm.start}
                      onChange={(e) =>
                        setEntryForm({ ...entryForm, start: e.target.value })
                      }
                      required
                    />
                  </Field>
                  <Field
                    label={
                      editing && !editing.endedAt
                        ? tr('正在计时')
                        : tr('结束时间')
                    }
                  >
                    <Input
                      type="datetime-local"
                      value={entryForm.end}
                      disabled={!!editing && !editing.endedAt}
                      onChange={(e) =>
                        setEntryForm({ ...entryForm, end: e.target.value })
                      }
                      required
                    />
                  </Field>
                </div>
                {editorOverlap.totalMs > 0 && (
                  <div
                    className="overlap-notice"
                    // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- This status contains block paragraphs; output only permits phrasing content.
                    role="status"
                  >
                    <p>
                      {tr('与 ')}
                      {editorOverlap.count} {tr(' 条已有记录重叠')}{' '}
                      {duration(editorOverlap.totalMs)}。
                      {editorTimeChanged
                        ? tr('可以调整时间，或确认这是同时进行的活动。')
                        : tr('仅编辑内容会保留原有重叠时段。')}
                    </p>
                    {editorTimeChanged && (
                      <label>
                        <input
                          type="checkbox"
                          checked={allowOverlap}
                          onChange={(e) => setAllowOverlap(e.target.checked)}
                        />
                        {tr('允许重叠记录（累计时长会分别计入）')}
                      </label>
                    )}
                  </div>
                )}
                <Field label={tr('分类')}>
                  <div className="category-quick-picks">
                    <button
                      type="button"
                      aria-pressed={entryForm.categoryId === 'none'}
                      className={
                        entryForm.categoryId === 'none' ? 'selected' : ''
                      }
                      onClick={() =>
                        setEntryForm({ ...entryForm, categoryId: 'none' })
                      }
                    >
                      {tr('未分类')}
                    </button>
                    {w.categories
                      .filter(
                        (c) => !c.archivedAt || c.id === entryForm.categoryId,
                      )
                      .map((c) => (
                        <button
                          type="button"
                          key={c.id}
                          style={
                            { '--category-color': c.color } as CSSProperties
                          }
                          aria-pressed={entryForm.categoryId === c.id}
                          className={
                            entryForm.categoryId === c.id ? 'selected' : ''
                          }
                          onClick={() =>
                            setEntryForm({ ...entryForm, categoryId: c.id })
                          }
                        >
                          <CategoryIcon category={c} size={16} />
                          {categoryPath(w, c.id)}
                        </button>
                      ))}
                  </div>
                </Field>
                <button
                  type="button"
                  className="entry-details-toggle"
                  aria-expanded={entryDetails}
                  aria-controls="entry-extra-fields"
                  onClick={() => setEntryDetails(!entryDetails)}
                >
                  {tr('标签与关联')}
                  <ChevronDown size={16} />
                </button>
                <div
                  id="entry-extra-fields"
                  className="entry-extra-fields"
                  hidden={isMobile && !entryDetails}
                >
                  <Field label={tr('关联任务（可选）')}>
                    <Picker
                      value={entryForm.taskId}
                      onChange={(taskId) =>
                        setEntryForm({
                          ...entryForm,
                          taskId,
                          ...(!editing && taskId !== 'none'
                            ? {
                                projectId:
                                  w.tasks.find((t) => t.id === taskId)
                                    ?.projectId || 'none',
                              }
                            : {}),
                        })
                      }
                      label={tr('记录关联任务')}
                      icon={<CircleCheck size={16} />}
                      options={[
                        { value: 'none', label: tr('不关联任务') },
                        ...w.tasks
                          .filter(
                            (t) => !t.deletedAt || t.id === entryForm.taskId,
                          )
                          .map((t) => ({
                            value: t.id,
                            label:
                              t.title +
                              (t.deletedAt
                                ? tr('（已删除）')
                                : t.completedAt
                                  ? tr('（已完成）')
                                  : ''),
                          })),
                      ]}
                    />
                  </Field>
                  <Field label={tr('长期任务')}>
                    <ProjectPicker
                      workspace={w}
                      value={entryForm.projectId}
                      onChange={(projectId) =>
                        setEntryForm({ ...entryForm, projectId })
                      }
                    />
                  </Field>
                  {!!w.habits?.length && (
                    <Field label={tr('关联习惯')}>
                      <Picker
                        label={tr('关联习惯')}
                        value={entryForm.habitId}
                        onChange={(habitId) =>
                          setEntryForm({ ...entryForm, habitId })
                        }
                        icon={<Target size={16} />}
                        options={[
                          { value: 'none', label: tr('不关联习惯') },
                          ...w.habits
                            .filter(
                              (h) =>
                                h.kind === 'duration' &&
                                ((!h.deletedAt && !h.archivedAt) ||
                                  h.id === entryForm.habitId),
                            )
                            .map((h) => ({
                              value: h.id,
                              label: h.name,
                              icon: (
                                <CategoryIcon
                                  category={{
                                    icon: h.icon,
                                    color: h.color,
                                    style: 'soft',
                                  }}
                                  size={16}
                                />
                              ),
                            })),
                        ]}
                      />
                    </Field>
                  )}
                  <Field label={tr('关联日程（可选）')}>
                    <Picker
                      value={entryForm.planId}
                      label={tr('记录关联日程')}
                      icon={<CalendarDays size={16} />}
                      onChange={(planId) => {
                        const plan = getPlan(w, planId);
                        setEntryForm({
                          ...entryForm,
                          planId,
                          ...(!editing && plan
                            ? { projectId: plan.projectId || 'none' }
                            : {}),
                          ...(plan?.taskId && entryForm.taskId === 'none'
                            ? { taskId: plan.taskId }
                            : {}),
                        });
                      }}
                      options={[
                        { value: 'none', label: tr('不关联日程') },
                        ...[
                          ...w.plans,
                          ...(selectedEntryPlan &&
                          !w.plans.some((p) => p.id === selectedEntryPlan.id)
                            ? [selectedEntryPlan]
                            : []),
                        ]
                          .filter(
                            (p) => !p.deletedAt || p.id === entryForm.planId,
                          )
                          .map((p) => ({
                            value: p.id,
                            label:
                              p.title + (p.deletedAt ? tr('（已取消）') : ''),
                          })),
                      ]}
                    />
                  </Field>
                  <Field label={tr('标签')}>
                    <Input
                      placeholder={tr('用逗号分隔，如：阅读, 研究')}
                      value={entryForm.tags}
                      onChange={(e) =>
                        setEntryForm({ ...entryForm, tags: e.target.value })
                      }
                    />
                    <small className="muted">
                      {tr('可以填写多个标签，按项目、活动等维度筛选和分析。')}
                    </small>
                    {w.tags.length > 0 && (
                      <div className="tag-suggestions">
                        {w.tags.slice(0, 12).map((tag) => (
                          <button
                            type="button"
                            key={tag.id}
                            aria-pressed={tagNames(entryForm.tags).includes(
                              tag.name,
                            )}
                            onClick={() => {
                              const names = tagNames(entryForm.tags);
                              setEntryForm({
                                ...entryForm,
                                tags: (names.includes(tag.name)
                                  ? names.filter((name) => name !== tag.name)
                                  : [...names, tag.name]
                                ).join(', '),
                              });
                            }}
                          >
                            #{tag.name}
                          </button>
                        ))}
                      </div>
                    )}
                  </Field>
                </div>
                {formError && (
                  <p role="alert" className="form-error">
                    {localizeMessage(formError)}
                  </p>
                )}
                <div className="form-footer">
                  <EditorCancel disabled={busy} />
                  <Button type="submit" className="primary">
                    <Check size={17} />
                    {busy ? tr('正在保存…') : tr('保存记录')}
                  </Button>
                </div>
              </fieldset>
            </form>
          </DialogContent>
        </EditorDialog>
        <Dialog
          open={!!editing?.deletedAt}
          onOpenChange={(open) => {
            if (!open) setEditing(undefined);
          }}
        >
          <DialogContent closeLabel={tr('关闭')} className="editor-dialog">
            <DialogTitle>{tr('回收站')}</DialogTitle>
            <DialogDescription>
              {tr('这条时间记录已删除，恢复后可继续编辑。')}
              {!!editing?.extensions?.['timeflow.entryEdit'] && (
                <span className="overlap-notice">
                  {tr(
                    '此记录参与过拆分或合并，单独恢复可能与现有片段重叠。要恢复整组，请使用“撤销上次整理”或历史备份。',
                  )}
                </span>
              )}
            </DialogDescription>
            <p style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
              {editing?.description || tr('未填写说明')}
            </p>
            <p className="muted">
              {entryForm.start.replace('T', ' ')} —{' '}
              {editing?.endedAt
                ? entryForm.end.replace('T', ' ')
                : tr('计时中')}{' '}
              · {entryForm.displayZone}
            </p>
            <p className="muted">
              {categoryPath(w, editing?.categoryId || null)} {entryForm.tags}
            </p>
            {formError && (
              <p role="alert" className="form-error">
                {formError}
              </p>
            )}
            <Button
              disabled={busy}
              onClick={() =>
                void action(async () => {
                  if (!editing) return;
                  try {
                    await change((ws) => {
                      const current = ws.entries.find(
                        (e) => e.id === editing.id,
                      );
                      if (canonical(current) !== canonical(editing))
                        throw new Error(
                          tr(
                            '这条记录已在其他位置修改，请关闭后重新打开，避免覆盖',
                          ),
                        );
                      updateEntry(ws, editing.id, { deletedAt: null });
                    }, tr('记录已恢复'));
                    setEditing(undefined);
                  } catch (e) {
                    setFormError(localizeMessage(e));
                  }
                })
              }
            >
              <RotateCcw size={16} />
              {tr('恢复记录')}
            </Button>
          </DialogContent>
        </Dialog>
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
              await change(
                (ws, s) => {
                  if (ws.manifest.workspaceId !== organizer.workspaceId)
                    throw new Error(tr('所选记录已变化，请重新打开整理窗口'));
                  organizeEntries(ws, s, edit, expected);
                },
                tr('整理已保存，可撤销上次整理'),
                true,
              );
              setEntrySelection([]);
            }}
          />
        )}
        <EditorDialog
          open={categoryOpen}
          value={JSON.stringify(categoryForm)}
          busy={busy}
          onClose={() => setCategoryOpen(false)}
        >
          <DialogContent closeLabel={tr('关闭')} className="editor-dialog">
            <DialogTitle>{tr('分类外观')}</DialogTitle>
            <DialogDescription>
              {tr('颜色、图标和样式会同步用于选择器、时间轴及分析。')}
            </DialogDescription>
            {categoryForm && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void saveCategory();
                }}
              >
                <fieldset disabled={busy} aria-busy={busy}>
                  <div className="category-preview">
                    <CategoryIcon category={categoryForm} size={26} />
                    <strong>{categoryForm.name || tr('新分类')}</strong>
                  </div>
                  <Field label={tr('分类名称')}>
                    <Input
                      value={categoryForm.name}
                      onChange={(e) =>
                        setCategoryForm({
                          ...categoryForm,
                          name: e.target.value,
                        })
                      }
                      required
                    />
                  </Field>
                  <div className="form-grid">
                    <ColorPicker
                      value={categoryForm.color}
                      onChange={(color) =>
                        setCategoryForm({ ...categoryForm, color })
                      }
                    />
                    <Field label={tr('图标')}>
                      <Picker
                        value={categoryForm.icon}
                        onChange={(v) =>
                          setCategoryForm({ ...categoryForm, icon: v })
                        }
                        options={ICONS.map((icon) => ({
                          value: icon,
                          label: iconNames[icon],
                          icon: (
                            <CategoryIcon
                              category={{ ...categoryForm, icon }}
                              size={17}
                            />
                          ),
                        }))}
                        label={tr('分类图标')}
                      />
                    </Field>
                  </div>
                  <div className="form-grid">
                    <Field label={tr('样式')}>
                      <Picker
                        value={categoryForm.style}
                        onChange={(v) =>
                          setCategoryForm({
                            ...categoryForm,
                            style: v as Category['style'],
                          })
                        }
                        options={[
                          {
                            value: 'soft',
                            label: tr('柔和背景'),
                            icon: (
                              <CategoryIcon
                                category={{ ...categoryForm, style: 'soft' }}
                                size={17}
                              />
                            ),
                          },
                          {
                            value: 'outline',
                            label: tr('描边'),
                            icon: (
                              <CategoryIcon
                                category={{ ...categoryForm, style: 'outline' }}
                                size={17}
                              />
                            ),
                          },
                          {
                            value: 'solid',
                            label: tr('实心'),
                            icon: (
                              <CategoryIcon
                                category={{ ...categoryForm, style: 'solid' }}
                                size={17}
                              />
                            ),
                          },
                        ]}
                        label={tr('分类样式')}
                      />
                    </Field>
                    <Field label={tr('上级分类')}>
                      <Picker
                        value={categoryForm.parentId || 'none'}
                        onChange={(v) =>
                          setCategoryForm({
                            ...categoryForm,
                            parentId: v === 'none' ? null : v,
                          })
                        }
                        options={[
                          {
                            value: 'none',
                            label: tr('无上级分类'),
                            icon: <Folder size={16} />,
                          },
                          ...w.categories
                            .filter((c) => c.id !== categoryForm.id)
                            .map((c) => ({
                              value: c.id,
                              label: c.name,
                              icon: <CategoryIcon category={c} size={16} />,
                            })),
                        ]}
                        label={tr('上级分类')}
                      />
                    </Field>
                  </div>
                  {formError && (
                    <p role="alert" className="form-error">
                      {localizeMessage(formError)}
                    </p>
                  )}
                  <div className="form-footer">
                    <EditorCancel disabled={busy} />
                    <Button type="submit" className="primary">
                      {busy ? tr('正在保存…') : tr('保存分类')}
                    </Button>
                  </div>
                </fieldset>
              </form>
            )}
          </DialogContent>
        </EditorDialog>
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
                {confirm?.actionLabel || tr('备份并继续')}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
        <AlertDialog
          open={!!shortStop}
          onOpenChange={(open) => {
            if (!open) setShortStop(null);
          }}
        >
          <AlertDialogContent>
            <AlertDialogTitle>{tr('记录时间太短')}</AlertDialogTitle>
            <AlertDialogDescription>
              {tr(
                '这段计时不足 1 分钟。LifeLog 按分钟记录时间，可以减少多设备时间差带来的重叠。你可以继续计时、补足到 1 分钟，或放弃这条记录。',
              )}
            </AlertDialogDescription>
            <AlertDialogFooter>
              <AlertDialogCancel disabled={busy}>
                {tr('继续计时')}
              </AlertDialogCancel>
              <Button
                variant="outline"
                disabled={busy}
                onClick={() =>
                  void action(async () => {
                    const target = shortStop;
                    setShortStop(null);
                    if (target) await stop(target, 'discard');
                  })
                }
              >
                {tr('放弃记录')}
              </Button>
              <AlertDialogAction
                disabled={busy}
                onClick={() =>
                  void action(async () => {
                    const target = shortStop;
                    setShortStop(null);
                    if (!target) return;
                    const ended = await stop(target, 'round-up');
                    if (isMobile && ended && !ended.description.trim())
                      openEntry(ended);
                  })
                }
              >
                {tr('补足到 1 分钟')}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </main>
    </SidebarProvider>
  );
}

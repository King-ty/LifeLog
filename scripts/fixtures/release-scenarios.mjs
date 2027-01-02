import assert from 'node:assert/strict';
import { mock } from 'node:test';

// Observe each mutation immediately, including the persisted files. The
// fixture owns the clock and identity source, never a real user's store.
export async function compareWorkspace(load) {
  const core = await load('core');
  const { initialState } = await load('local-state');
  const { applyQuickAction } = await load('quick-actions');
  const { entryEditPreview, organizeEntries, undoEntryEdit } =
    await load('entry-organizer');
  const { buildFileCatalog, selectFiles } = await load('file-entries');
  const { restoreDifferences } = await load('restore-review');
  const { planTimerStop } = await load('entry-time');
  const { reminderItems } = await load('reminders');
  const templates = await load('activity-templates');
  const projects = await load('projects');
  const notes = await load('notes');
  const tasks = await load('tasks');
  const plans = await load('plans');
  const series = await load('recurrence');
  const habits = await load('habits');
  const progress = await load('habit-progress');
  const { goalResult } = await load('time-goals');
  const { goalReminders } = await load('goal-reminders');
  const { fileChange, needsStaging } = await load('github-upload');
  const { adjustedWindow } = await load('sync-batches');
  const { archiveBlob, readArchive } = await load('archive-backup');
  const now = Date.parse('2026-03-09T09:00:00.123Z');
  const at = new Date(now).toISOString();
  const day = '2026-03-08';
  const zone = 'America/New_York';
  let id = 0;
  const observations = {};
  function record(name, value) {
    assert.ok(!Object.hasOwn(observations, name), name);
    // Compare JSON semantics, including updatedAt, tombstones and extensions.
    observations[name] = JSON.parse(JSON.stringify({ value }));
    return value;
  }
  function rejected(name, action) {
    let reason;
    try {
      action();
    } catch (error) {
      reason = error.code || error.message;
    }
    assert.ok(reason, name);
    record('reject ' + name, reason);
  }
  mock.timers.enable({ apis: ['Date'], now });
  const ids = mock.method(
    globalThis.crypto,
    'randomUUID',
    () => '00000000-0000-4000-8000-' + String(++id).padStart(12, '0'),
  );
  try {
    const state = initialState(),
      w = state.workspace,
      device = state.deviceId;
    const files = (name) => {
      const data = core.toFiles(w);
      record(
        'files ' + name,
        Object.fromEntries(
          Object.entries(data).map(([key, json]) => [key, JSON.parse(json)]),
        ),
      );
      return data;
    };
    files('empty');
    const project = record(
      'project',
      projects.addProject(
        w,
        { name: 'Synthetic', notes: '示例', defaultWeeklyBudgetMinutes: 150 },
        device,
      ),
    );
    const projectId = project.id;
    record('budget', projects.setProjectBudget(w, projectId, day, 120, device));
    record(
      'project edit',
      projects.updateProject(w, projectId, {
        notes: 'revised',
        totalBudgetMinutes: 360,
      }),
    );
    const bounds = (a, b) => ({
      startedAt: a,
      endedAt: b,
      timeZone: zone,
      description: 'synthetic',
      projectId,
    });
    const earlier = bounds(
      '2026-02-28T23:45:00.321Z',
      '2026-03-01T00:35:00.789Z',
    );
    const entry = record(
      'backfill',
      core.addEntry(
        w,
        {
          ...earlier,
          tags: ['x', 'y', 'x'],
          extensions: { test: { future: true } },
        },
        device,
      ),
    );
    record('edit', core.updateEntry(w, entry.id, { description: '跨月' }));
    const base = core.clone(w);
    rejected('reversed', () =>
      core.addEntry(core.clone(w), bounds(at, earlier.startedAt), device),
    );
    const split = {
      kind: 'split',
      ids: [entry.id],
      at: '2026-03-01T00:00:00.000Z',
      timeZone: 'UTC',
    };
    record('preview', await entryEditPreview(w, split));
    assert.deepEqual(w, base);
    const parts = record('split', await organizeEntries(w, state, split));
    const chosen = parts.map((p) => p.id);
    record(
      'bulk',
      await organizeEntries(w, state, {
        kind: 'bulk',
        ids: chosen,
        tags: { mode: 'replace', names: ['a', 'b'] },
      }),
    );
    record(
      'merge',
      await organizeEntries(w, state, { kind: 'merge', ids: chosen }),
    );
    await undoEntryEdit(w, state);
    files('undo');
    const workspaceId = w.manifest.workspaceId;
    const quick = (name, request) => {
      record(name, applyQuickAction(w, state, request));
      record(name + ' retry', applyQuickAction(w, state, request));
    };
    const open = (when) => ({
      id: core.uid(),
      kind: 'start',
      workspaceId,
      input: bounds(when, null),
    });
    const first = open('2026-03-08T06:30:00.000Z');
    quick('start', first);
    const other = open('2026-03-08T06:45:00.100Z');
    quick('parallel', other);
    const change = {
      ...open('2026-03-08T07:05:00.000Z'),
      kind: 'switch',
      stopId: first.id,
      expectedStart: first.input.startedAt,
    };
    quick('switch', change);
    const stop = (e, when) => ({
      kind: 'stop',
      id: core.uid(),
      entryId: e.id,
      expectedStart: e.input.startedAt,
      workspaceId,
      at: when,
      timeZone: zone,
    });
    const short = stop(change, '2026-03-08T07:05:30.001Z');
    rejected('short', () => applyQuickAction(w, state, short));
    quick('keep seconds', { ...short, shortChoice: 'keep' });
    quick('stop sibling', stop(other, '2026-03-08T07:15:00.000Z'));
    quick('note', {
      kind: 'note',
      id: core.uid(),
      workspaceId,
      text: 'ABC 中文',
      date: day,
    });
    for (const delta of [
      -60001, -60000, -1, 0, 1, 29999, 30000, 59999, 60000, 60001,
    ])
      record('clock ' + delta, planTimerStop({ startedAt: at }, now + delta));
    files('switch');
    // v0.5.0 allocates a throwaway UUID before using the caller's note ID.
    // Start the next independent input range after comparing every saved ID.
    assert.ok(id < 100);
    id = 100;
    const note = record('new note', notes.addNote(w, day, '记录', device));
    record(
      'note edit',
      notes.updateNote(w, note.id, { date: '2026-03-09', text: 'changed' }),
    );
    record('note trash', notes.updateNote(w, note.id, { deletedAt: at }));
    record('note restore', notes.updateNote(w, note.id, { deletedAt: null }));
    record(
      'template',
      templates.saveTemplate(w, state, {
        name: 'Start',
        description: 'Template',
        categoryId: w.categories[0].id,
        projectId,
        taskId: null,
        habitId: null,
        tagIds: [],
      }),
    );
    const task = record(
      'task',
      tasks.addTask(
        w,
        {
          title: 'Weekly',
          plannedDate: day,
          repeat: { frequency: 'weekly', until: null },
          timeZone: zone,
          projectId,
        },
        device,
      ),
    );
    record(
      'task edit',
      tasks.updateTask(w, task.id, { estimateMinutes: 60, notes: 'updated' }),
    );
    record('recurring completion', tasks.completeTask(w, task.id, at));
    const block = {
      title: 'Afternoon',
      schedule: {
        kind: 'timed',
        start: '2026-03-08T18:00:00.000Z',
        end: '2026-03-08T19:00:00.000Z',
        timeZone: zone,
      },
      projectId,
    };
    const work = tasks.addTask(
      w,
      { title: 'Slot', plannedDate: day, projectId },
      device,
    );
    const slot = record(
      'task to plan',
      plans.arrangeTask(w, work.id, block, device),
    );
    rejected('double booking', () =>
      plans.arrangeTask(w, work.id, block, device),
    );
    record('plan outcome', plans.setPlanOutcome(w, slot.id, 'completed', at));
    // Task scheduling derives the stable slot ID directly in Rust. The old
    // client first assigned a random one, then replaced it with the same ID.
    assert.equal(slot.id, 'task-slot-' + work.id);
    assert.ok(id < 200);
    id = 200;
    const plan = record(
      'plan',
      plans.addPlan(
        w,
        {
          title: 'Series',
          schedule: { kind: 'all-day', startDate: day, endDate: '2026-03-09' },
        },
        device,
      ),
    );
    const seq = record(
      'series',
      series.createSeries(w, plan, {
        frequency: 'weekly',
        until: '2026-05-01',
      }),
    );
    const expanded = record(
      'expand',
      series.expandedPlans(w, day, '2026-04-02'),
    );
    const found = expanded.find((p) => p.occurrence?.seriesId === seq.id);
    assert.ok(found);
    record(
      'occurrence edit',
      series.editOccurrence(w, found.id, { title: 'Once' }, 'this'),
    );
    for (const view of [
      'today',
      'upcoming',
      'all',
      'deleted',
      'inbox',
      'completed',
    ])
      record('tasks ' + view, tasks.taskList(w, view, day, { zone }));
    const future = expanded
      .filter((p) => p.occurrence?.seriesId === seq.id)
      .at(-1);
    record(
      'future edit',
      series.editOccurrence(w, future.id, { title: 'Future' }, 'future'),
    );
    record('edited series', series.expandedPlans(w, day, '2026-05-02'));
    files('schedule');
    for (const kind of ['check', 'quantity', 'duration']) {
      const h = record(
        'habit ' + kind,
        habits.addHabit(
          w,
          {
            name: 'Habit ' + kind,
            kind,
            startDate: '2026-01-01',
            goal: {
              period: 'day',
              target: kind === 'check' ? 1 : 10,
              weekdays: habits.ALL_WEEKDAYS,
              daysPerWeek: null,
            },
          },
          device,
        ),
      );
      const input = { date: day, timeZone: zone };
      record(
        'revise ' + kind,
        habits.updateHabit(
          w,
          h.id,
          { name: 'Changed ' + kind },
          {
            target: kind === 'check' ? 1 : 20,
            period: 'day',
            weekdays: habits.ALL_WEEKDAYS,
            daysPerWeek: null,
          },
          day,
        ),
      );
      record('pause ' + kind, habits.pauseHabit(w, h.id, '2026-02-15', true));
      record('resume ' + kind, habits.pauseHabit(w, h.id, '2026-02-17', false));
      if (kind === 'duration') {
        habits.updateHabit(w, h.id, { progressReminder: true });
        const running = core.clone(w);
        const start = '2026-03-09T08:35:00.000Z';
        habits.startHabit(running, h.id, device, 'UTC', start);
        for (const delta of [-1, 0, 1])
          record(
            'running goal ' + delta,
            goalReminders(running, Date.parse(start) + 1200000 + delta, 'UTC'),
          );
      }
      record(
        'skip ' + kind,
        habits.addHabitLog(w, h.id, { ...input, status: 'skipped' }, device),
      );
      record(
        'increment ' + kind,
        habits.addHabitLog(w, h.id, { ...input, amount: 2 }, device),
      );
      const version = habits.habitDayVersion(w, h.id, day);
      record(
        'set ' + kind,
        habits.setHabitTotal(
          w,
          h.id,
          day,
          zone,
          kind === 'check' ? 0 : 5.25,
          device,
          version,
        ),
      );
      record(
        'summary ' + kind,
        progress.habitStatistics(
          h,
          '2026-03-02',
          day,
          progress.habitIndex(w, '2026-03-02', day),
          '2026-03-09',
        ),
      );
    }
    for (const region of [
      zone,
      'Asia/Shanghai',
      'UTC',
      'Asia/Kathmandu',
      'Australia/Lord_Howe',
    ]) {
      for (const d of ['2024-02-29', '2026-03-08', '2026-11-01'])
        record('bounds ' + region + d, core.rangeBounds(d, d, region));
      record(
        'report ' + region,
        core.report(w, '2026-02-28', '2026-03-10', region, { endAt: now }),
      );
      record(
        'projects ' + region,
        projects.projectReport(w, '2026-02-28', '2026-03-10', region, now, []),
      );
      record(
        'reminders ' + region,
        reminderItems(w, now, region, [], region, true),
      );
    }
    for (const value of [5, 10, 15, 20, 25]) {
      record(
        'range ' + value,
        goalResult({ bound: 'range', target: 10, upper: 20 }, value),
      );
    }
    for (const ms of [0, 3.99, 4, 8, 12, 12.01, 100]) {
      for (const size of [1, 16, 256])
        record(
          'window ' + size + ' ' + ms,
          await adjustedWindow(size, size, ms),
        );
    }
    for (const count of [0, 1, 99, 100, 101]) {
      record(
        'stage ' + count,
        await needsStaging(
          Array.from({ length: count }, (_, idx) =>
            fileChange('fixture/' + idx, '中'),
          ),
        ),
      );
    }
    const catalog = record('catalog', buildFileCatalog(w));
    for (const offset of [-1, 0, 1]) {
      const start = Date.parse(split.at) + offset;
      record(
        'file range ' + offset,
        selectFiles(catalog, {
          range: { start, end: start + 1 },
          running: true,
        }),
      );
    }
    const snapshot = files('final');
    record('reload', core.fromFiles(snapshot));
    const local = core.clone(w),
      remote = core.clone(w);
    notes.updateNote(local, note.id, { text: 'mine' });
    notes.updateNote(remote, note.id, { deletedAt: at });
    record('conflict', core.mergeWorkspaces(w, local, remote));
    record('restore preview', restoreDifferences(local, remote));
    record('ids issued', id);
    const archive = await archiveBlob(state);
    const readFiles = async (blob) => {
      const parsed = await readArchive(blob);
      return core.toFiles(parsed.workspace);
    };
    assert.deepEqual(await readFiles(archive), snapshot);
    return { observations, archive, readFiles, snapshot };
  } finally {
    ids.mock.restore();
    mock.timers.reset();
  }
}

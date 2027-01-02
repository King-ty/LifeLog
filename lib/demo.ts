import { addHabitProgram, addHabitLogProgram, ALL_WEEKDAYS } from './habits.ts';
import {
  createWorkspace,
  addEntryProgram,
  uid,
  type Workspace,
} from './core.ts';
import { run, runInline, type Operation } from './operation.ts';
import { addProjectProgram, setProjectBudgetProgram } from './projects.ts';
import { addTaskProgram, updateTaskProgram } from './tasks.ts';
import { addNoteProgram } from './notes.ts';
import {
  createSeriesProgram,
  occurrence,
  materializePlan,
} from './recurrence.ts';
import { addPlanProgram } from './plans.ts';
import {
  dateKey,
  shiftDate,
  systemZone,
  zonedInputToISO,
  validDate,
} from './core.ts';
function* demoProgram(): Operation<Workspace> {
  const w = createWorkspace(),
    device = uid(),
    now = Date.now();
  const activities = [
    ['阅读论文，整理研究笔记', 1, ['研究', '阅读']],
    ['完成项目界面与交互设计', 0, ['LifeLog', '设计']],
    ['散步，听一集播客', 2, ['运动']],
    ['咖啡与午间休息', 3, []],
    ['实现同步接口，补充测试', 0, ['LifeLog', '开发']],
  ] as const;
  for (let d = 13; d >= 0; d--) {
    let cursor = now - d * 86400000 - 6 * 3600000;
    for (const [i, a] of activities.entries()) {
      const mins = [50, 95, 35, 25, 80][i] + (d % 3) * 5;
      yield* addEntryProgram(
        w,
        {
          description: a[0],
          categoryId: w.categories[a[1]].id,
          tags: [...a[2]],
          startedAt: new Date(cursor).toISOString(),
          endedAt: new Date(cursor + mins * 60000).toISOString(),
          timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
          source: i % 2 ? 'timer' : 'manual',
        },
        device,
      );
      cursor += (mins + 12) * 60000;
    }
  }
  const today = dateKey(now, systemZone());
  const design = yield* addTaskProgram(
    w,
    {
      title: '完善 LifeLog 界面设计',
      plannedDate: today,
      estimateMinutes: 240,
      categoryId: w.categories[0].id,
      tags: ['LifeLog', '设计'],
      notes: '先梳理操作流程，再打磨任务与记录之间的跳转。',
    },
    device,
  );
  const designEntries = w.entries
    .filter((e) => e.description === activities[1][0])
    .slice(-2);
  for (const e of designEntries) e.taskId = design.id;
  yield* addTaskProgram(
    w,
    {
      title: '整理明天要读的论文',
      plannedDate: today,
      repeat: { frequency: 'weekdays', until: null },
      timeZone: systemZone(),
      estimateMinutes: 30,
      categoryId: w.categories[1].id,
      tags: ['研究'],
    },
    device,
  );
  yield* addTaskProgram(
    w,
    {
      title: '完成阅读笔记',
      plannedDate: shiftDate(today, 1),
      deadlineDate: shiftDate(today, 3),
      estimateMinutes: 90,
      categoryId: w.categories[1].id,
      tags: ['阅读'],
    },
    device,
  );
  yield* addTaskProgram(
    w,
    {
      title: '预约本周运动时间',
      plannedDate: shiftDate(today, -1),
      categoryId: w.categories[2].id,
    },
    device,
  );
  yield* addTaskProgram(
    w,
    {
      title: '试试每周一次的时间复盘',
      notes: '先放在收集箱，想清楚后再安排。',
    },
    device,
  );
  const walk = yield* addTaskProgram(
    w,
    {
      title: '散步并听一期播客',
      plannedDate: today,
      estimateMinutes: 35,
      categoryId: w.categories[2].id,
      tags: ['运动'],
    },
    device,
  );
  w.entries.filter((e) => e.description === activities[2][0]).at(-1)!.taskId =
    walk.id;
  yield* updateTaskProgram(w, walk.id, {
    completedAt: new Date(now).toISOString(),
  });
  yield* addNoteProgram(
    w,
    today,
    '今天想到：先把小事记下来，晚点再决定要不要变成任务。',
    device,
  );
  yield* addNoteProgram(
    w,
    today,
    `周末想找一本关于时间管理的书。
也可以顺便整理这一周的阅读摘记。`,
    device,
  );
  yield* addNoteProgram(
    w,
    shiftDate(today, -2),
    '一边散步一边想到的界面细节：常用操作尽量放在第一屏。',
    device,
  );
  const zone = systemZone();
  const schedule = (day: string, from: string, to: string) => ({
    kind: 'timed' as const,
    start: zonedInputToISO(day + 'T' + from, zone),
    end: zonedInputToISO(day + 'T' + to, zone),
    timeZone: zone,
  });
  yield* addPlanProgram(
    w,
    {
      title: '梳理下一版界面',
      schedule: schedule(today, '10:00', '11:30'),
      taskId: design.id,
      categoryId: w.categories[0].id,
      tags: ['LifeLog'],
    },
    device,
  );
  yield* addPlanProgram(
    w,
    {
      title: '项目讨论',
      schedule: schedule(today, '15:00', '16:00'),
      categoryId: w.categories[0].id,
      notes: '确认本周要完成的几个小目标。',
    },
    device,
  );
  yield* addPlanProgram(
    w,
    {
      title: '阅读与整理笔记',
      schedule: schedule(shiftDate(today, 1), '09:30', '11:00'),
      categoryId: w.categories[1].id,
      tags: ['阅读'],
    },
    device,
  );
  yield* addPlanProgram(
    w,
    {
      title: '周末短途出行',
      schedule: {
        kind: 'all-day',
        startDate: shiftDate(today, 3),
        endDate: shiftDate(today, 5),
      },
      categoryId: w.categories[2].id,
    },
    device,
  );
  const lastDesign = designEntries.at(-1)!;
  const practiced = yield* addPlanProgram(
    w,
    {
      title: '界面设计实践',
      schedule: {
        kind: 'timed',
        start: lastDesign.startedAt,
        end: lastDesign.endedAt!,
        timeZone: zone,
      },
      taskId: design.id,
      categoryId: w.categories[0].id,
    },
    device,
  );
  lastDesign.planId = practiced.id;
  const recurring = yield* addPlanProgram(
    w,
    {
      title: '晨间阅读 · 重复日程示例',
      schedule: schedule(shiftDate(today, -6), '08:00', '08:30'),
      categoryId: w.categories[1].id,
      reminder: { minutesBefore: 10, timeZone: zone },
    },
    device,
  );
  const series = yield* createSeriesProgram(w, recurring, {
    frequency: 'daily',
    until: null,
  });
  w.plans = w.plans.filter((p) => p.id !== recurring.id);
  const yesterday = occurrence(series, shiftDate(today, -1))!;
  materializePlan(w, yesterday.id);
  yield* addEntryProgram(
    w,
    {
      description: '读完这一章，顺手整理摘记',
      planId: yesterday.id,
      categoryId: w.categories[1].id,
      timeZone: zone,
      startedAt:
        yesterday.schedule.kind === 'timed' ? yesterday.schedule.start : '',
      endedAt: new Date(
        Date.parse(
          yesterday.schedule.kind === 'timed' ? yesterday.schedule.start : '',
        ) +
          45 * 60000,
      ).toISOString(),
    },
    device,
  );
  const thesis = yield* addProjectProgram(
    w,
    {
      name: '完成论文',
      notes: '每周留出专门时间，逐步完成阅读、提纲和初稿。',
      color: '#6a72e8',
      totalBudgetMinutes: 6000,
      defaultWeeklyBudgetMinutes: 480,
    },
    device,
  );
  const app = yield* addProjectProgram(
    w,
    {
      name: '制作 LifeLog',
      notes: '让记录、计划和复盘成为日常习惯。',
      color: '#20a997',
      totalBudgetMinutes: 12000,
      defaultWeeklyBudgetMinutes: 1200,
    },
    device,
  );
  yield* setProjectBudgetProgram(w, thesis.id, today, 600, device);
  for (const collection of [w.entries, w.tasks, w.plans, w.planSeries])
    for (const item of collection) {
      if (item.categoryId === w.categories[0].id) item.projectId = app.id;
      else if (item.categoryId === w.categories[1].id)
        item.projectId = thesis.id;
    }
  // Give archive views real past content in the isolated sample workspace.
  for (const years of [1, 2]) {
    const day = `${Number(today.slice(0, 4)) - years}${today.slice(4)}`;
    if (!validDate(day)) continue;
    const startedAt = zonedInputToISO(`${day}T09:00`, systemZone());
    yield* addEntryProgram(
      w,
      {
        description: '往年今日 · 阅读与整理',
        categoryId: w.categories[1].id,
        tags: ['回顾'],
        startedAt,
        endedAt: new Date(Date.parse(startedAt) + 3600000).toISOString(),
        timeZone: systemZone(),
        source: 'manual',
      },
      device,
    );
    yield* addNoteProgram(
      w,
      day,
      '给未来的自己：留一点时间阅读，也记下今天的小发现。',
      device,
    );
  }
  const readingHabit = yield* addHabitProgram(
    w,
    {
      name: '每日阅读',
      kind: 'duration',
      startDate: shiftDate(today, -27),
      icon: 'book',
      color: '#ed9c49',
      projectId: thesis.id,
      categoryId: w.categories[1].id,
      timeOfDay: 'evening',
      goal: {
        period: 'day',
        target: 30,
        weekdays: ALL_WEEKDAYS,
        daysPerWeek: null,
      },
    },
    device,
  );
  for (const entry of w.entries)
    if (entry.description === activities[0][0]) entry.habitId = readingHabit.id;
  const exerciseHabit = yield* addHabitProgram(
    w,
    {
      name: '每周运动',
      kind: 'check',
      startDate: shiftDate(today, -27),
      icon: 'dumbbell',
      color: '#2aa898',
      timeOfDay: 'daytime',
      goal: {
        period: 'week',
        target: 1,
        weekdays: ALL_WEEKDAYS,
        daysPerWeek: 3,
      },
    },
    device,
  );
  const waterHabit = yield* addHabitProgram(
    w,
    {
      name: '喝水',
      kind: 'quantity',
      unit: '杯',
      step: 1,
      startDate: shiftDate(today, -27),
      icon: 'coffee',
      color: '#4f9fc7',
      goal: {
        period: 'day',
        target: 6,
        weekdays: ALL_WEEKDAYS,
        daysPerWeek: null,
      },
    },
    device,
  );
  for (let offset = 20; offset >= 0; offset--) {
    const date = shiftDate(today, -offset);
    if (offset % 3 === 1)
      yield* addHabitLogProgram(
        w,
        exerciseHabit.id,
        { date, timeZone: zone },
        device,
      );
    if (offset % 5 !== 0)
      yield* addHabitLogProgram(
        w,
        waterHabit.id,
        { date, timeZone: zone, amount: offset ? 3 + (offset % 5) : 2 },
        device,
      );
  }
  return w;
}

export function demoWorkspace() {
  return runInline(demoProgram());
}
export function loadDemoWorkspace() {
  return run(demoProgram());
}

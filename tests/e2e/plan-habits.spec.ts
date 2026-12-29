import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  addManualEntry,
  button,
  openApp,
  pickOption,
  TEST_TODAY,
  waitForMidMinute,
} from './helpers';

/** Fixed morning time today so new events never straddle midnight in CI. */
async function setPlanStart(dialog: Locator, hhmm: string) {
  await dialog.getByLabel('开始时间：日期').fill(TEST_TODAY);
  await dialog.getByLabel('开始时间：时间').fill(hhmm);
}

async function nav(page: Page, label: string | RegExp) {
  await page
    .locator('.sidebar-nav')
    .getByRole('button', { name: label })
    .click();
}

async function stopShortTimer(page: Page) {
  await expect(button(page, '结束计时').first()).toBeVisible();
  await button(page, '结束计时').first().click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog.getByText('记录时间太短')).toBeVisible();
  await dialog.getByRole('button', { name: '保留实际时长' }).click();
  await expect(dialog).toBeHidden();
}

test.describe('待办', () => {
  test('快速添加、计划日期快捷键、视图切换、完成与重开、编辑与删除恢复', async ({
    page,
  }) => {
    await openApp(page);
    await nav(page, /^待办/);

    const quick = page.getByRole('textbox', { name: '快速添加待办' });
    await quick.fill('买牛奶');
    await quick.press('Enter');
    await expect(
      page.getByRole('button', { name: '买牛奶', exact: true }),
    ).toBeVisible();

    await button(page, '新建待办').click();
    let dialog = page.getByRole('dialog');
    await dialog.getByLabel('待办名称').fill('写季度总结');
    await dialog.getByRole('button', { name: '明天', exact: true }).click();
    await dialog.getByRole('button', { name: '保存待办' }).click();
    await expect(dialog).toBeHidden();

    await page.getByRole('tab', { name: '即将安排' }).click();
    await expect(
      page.getByRole('button', { name: '写季度总结', exact: true }),
    ).toBeVisible();

    await page.getByRole('tab', { name: '收集箱' }).click();
    await expect(page.getByText('这里还没有待办')).toBeVisible();
    // Quick-add on 今天 plans for today; completing moves it to 已完成.
    await page.getByRole('tab', { name: '今天', exact: true }).click();
    await page
      .getByRole('button', { name: /^完成(待办|任务)：买牛奶$/ })
      .click();
    await page.getByRole('tab', { name: '已完成' }).click();
    await expect(
      page.getByRole('button', { name: '买牛奶', exact: true }),
    ).toBeVisible();
    await page
      .getByRole('button', { name: /^重新打开(待办|任务)：买牛奶$/ })
      .click();
    await page.getByRole('tab', { name: '今天', exact: true }).click();
    await expect(
      page.getByRole('button', { name: '买牛奶', exact: true }),
    ).toBeVisible();

    await page.getByRole('tab', { name: '全部待办' }).click();
    await page.getByRole('button', { name: '写季度总结', exact: true }).click();
    const detail = page.getByRole('dialog');
    await expect(detail.getByText('待办详情与每次实际投入')).toBeVisible();
    await detail.getByRole('button', { name: '编辑', exact: true }).click();
    dialog = page.getByRole('dialog');
    await dialog.getByLabel('待办名称').fill('写季度总结（改）');
    await dialog.getByRole('button', { name: '保存待办' }).click();
    // Saving an edit opened from the detail view returns to the detail dialog.
    await expect(
      page
        .getByRole('dialog')
        .getByRole('heading', { name: '写季度总结（改）' }),
    ).toBeVisible();
    await page
      .getByRole('dialog')
      .getByRole('button', { name: '关闭', exact: true })
      .click();
    await expect(page.getByRole('dialog')).toBeHidden();
    await expect(
      page.getByRole('button', { name: '写季度总结（改）', exact: true }),
    ).toBeVisible();

    await page
      .getByRole('button', { name: '写季度总结（改）', exact: true })
      .click();
    dialog = page.getByRole('dialog');
    await dialog.getByRole('button', { name: '删除待办' }).click();
    const confirmDelete = page.getByRole('alertdialog');
    if (await confirmDelete.count())
      await confirmDelete.getByRole('button').last().click();
    await expect(dialog).toBeHidden();
    await page.getByRole('tab', { name: '回收站' }).click();
    await expect(
      page.getByRole('button', { name: '写季度总结（改）', exact: true }),
    ).toBeVisible();
    await button(page, '恢复').click();
    await page.getByRole('tab', { name: '全部待办' }).click();
    await expect(
      page.getByRole('button', { name: '写季度总结（改）', exact: true }),
    ).toBeVisible();
  });

  test('安排待办到日历并从待办开始计时，结束计时不自动完成待办', async ({
    page,
  }) => {
    await openApp(page);
    await nav(page, /^待办/);
    const quick = page.getByRole('textbox', { name: '快速添加待办' });
    await quick.fill('准备评审');
    await quick.press('Enter');

    await page.locator('button[title="安排到日历"]').first().click();
    const schedule = page.getByRole('dialog');
    await expect(schedule).toBeVisible();
    await schedule.getByRole('button', { name: /保存/ }).click();
    await expect(schedule).toBeHidden();
    await expect(page.getByText('已安排时段')).toBeVisible();

    await waitForMidMinute(page);
    await button(page, '开始').first().click();
    await button(page, '结束').first().click();
    const shortStop = page.getByRole('alertdialog');
    await expect(shortStop.getByText('记录时间太短')).toBeVisible();
    await shortStop.getByRole('button', { name: '保留实际时长' }).click();
    await expect(shortStop).toBeHidden();

    await nav(page, /^待办/);
    await page.getByRole('tab', { name: '全部待办' }).click();
    await expect(
      page.getByRole('button', { name: /^完成(待办|任务)：准备评审$/ }),
    ).toBeVisible();
  });
});

test.describe('日历与日程', () => {
  test('月历跨月记录仅计入覆盖的日期，切换实际记录后可进入当天明细', async ({
    page,
  }) => {
    await openApp(page);
    await addManualEntry(page, {
      text: '跨月阅读',
      start: '2026-08-31T23:30',
      end: '2026-09-01T00:30',
    });
    await addManualEntry(page, {
      text: '睡前散步',
      start: '2026-09-01T23:00',
      end: '2026-09-02T00:00',
    });
    await nav(page, '日历');
    await page.getByRole('tab', { name: '月', exact: true }).click();
    const count = (day: string) =>
      page
        .locator('.cal-month-days article')
        .filter({ has: button(page, '查看 ' + day) })
        .locator('.cal-more');
    await expect(count('2026-08-31')).toHaveText('1 条记录');
    await expect(count('2026-09-01')).toHaveText('2 条记录');
    await expect(count('2026-09-02')).toHaveCount(0);
    const actual = page.getByRole('checkbox', { name: '显示实际记录' });
    await actual.uncheck();
    await expect(count('2026-09-01')).toHaveCount(0);
    await actual.check();
    await count('2026-09-01').click();
    await expect(page.locator('.cal-event.is-actual')).toHaveCount(2);
    await expect(
      page.locator('.cal-event.is-actual', { hasText: '跨月阅读' }),
    ).toBeVisible();
  });

  test('日／周／月切换、新建定时与全天日程、完成与跳过、取消与恢复', async ({
    page,
  }) => {
    await openApp(page);
    await nav(page, '日历');
    await expect(page.getByRole('tab', { name: '周' })).toHaveAttribute(
      'data-active',
      /.*/,
    );

    await button(page, '新建日程').click();
    let dialog = page.getByRole('dialog');
    await dialog.getByLabel('做什么').fill('团队周会');
    await setPlanStart(dialog, '09:00');
    await dialog.getByRole('button', { name: '30 分钟', exact: true }).click();
    await dialog.getByRole('button', { name: '保存日程' }).click();
    await expect(dialog).toBeHidden();
    await expect(
      page.locator('.cal-event', { hasText: '团队周会' }),
    ).toBeVisible();

    await button(page, '新建日程').click();
    dialog = page.getByRole('dialog');
    await dialog.getByLabel('做什么').fill('全天休假');
    await dialog.getByRole('checkbox', { name: '全天' }).check();
    await dialog.getByRole('button', { name: '保存日程' }).click();
    await expect(dialog).toBeHidden();
    await expect(
      page.locator('.cal-all-day', { hasText: '全天休假' }).first(),
    ).toBeVisible();

    await page.locator('.cal-event', { hasText: '团队周会' }).click();
    dialog = page.getByRole('dialog');
    await dialog.getByRole('button', { name: /^完成日程：/ }).click();
    await dialog.getByRole('button', { name: '关闭', exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(
      page.locator('.cal-event', { hasText: /团队周会.*已完成/ }),
    ).toBeVisible();

    await page.locator('.cal-event', { hasText: '团队周会' }).click();
    dialog = page.getByRole('dialog');
    await dialog.getByRole('button', { name: '重新打开', exact: true }).click();
    await dialog.getByRole('button', { name: /^跳过日程：/ }).click();
    await dialog.getByRole('button', { name: '关闭', exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(
      page.locator('.cal-event', { hasText: /团队周会.*已跳过/ }),
    ).toBeVisible();

    await page.locator('.cal-event', { hasText: '团队周会' }).click();
    dialog = page.getByRole('dialog');
    await dialog.getByRole('button', { name: '取消日程' }).click();
    const confirm = page.getByRole('alertdialog');
    if (await confirm.count()) await confirm.getByRole('button').last().click();
    await expect(dialog).toBeHidden();
    await button(page, '已取消日程').click();
    await expect(page.getByText('团队周会')).toBeVisible();
    await button(page, '恢复').click();
    await button(page, '返回日历').click();
    await expect(
      page.locator('.cal-event', { hasText: '团队周会' }),
    ).toBeVisible();

    await page.getByRole('tab', { name: '日', exact: true }).click();
    await expect(
      page.locator('.cal-event', { hasText: '团队周会' }),
    ).toBeVisible();
    await page.getByRole('tab', { name: '月', exact: true }).click();
    await expect(page.getByText('团队周会').first()).toBeVisible();
  });

  test('重复日程：仅这一次修改不影响其他天，整组修改同步生效', async ({
    page,
  }) => {
    await openApp(page);
    await nav(page, '日历');
    await button(page, '新建日程').click();
    let dialog = page.getByRole('dialog');
    await dialog.getByLabel('做什么').fill('晨间阅读');
    await setPlanStart(dialog, '08:00');
    await pickOption(page, '重复频率', '每天');
    await dialog.getByRole('button', { name: '30 分钟', exact: true }).click();
    await dialog.getByRole('button', { name: '保存日程' }).click();
    await expect(dialog).toBeHidden();
    await expect
      .poll(() => page.locator('.cal-event', { hasText: '晨间阅读' }).count())
      .toBeGreaterThanOrEqual(2);

    await page.locator('.cal-event', { hasText: '晨间阅读' }).first().click();
    dialog = page.getByRole('dialog');
    await dialog.getByRole('button', { name: '编辑／改期' }).click();
    await pickOption(page, '修改范围', '仅这一次');
    await dialog.getByLabel('做什么').fill('晨间阅读（单日改）');
    await dialog.getByRole('button', { name: '保存日程' }).click();
    await expect(dialog).toBeHidden();
    await expect(
      page.locator('.cal-event', { hasText: '晨间阅读（单日改）' }),
    ).toHaveCount(1);
    expect(
      await page.locator('.cal-event', { hasText: '晨间阅读' }).count(),
    ).toBeGreaterThanOrEqual(2);

    await page
      .locator('.cal-event', { hasText: '晨间阅读' })
      .filter({ hasNotText: '单日改' })
      .first()
      .click();
    dialog = page.getByRole('dialog');
    await dialog.getByRole('button', { name: '编辑／改期' }).click();
    await pickOption(page, '修改范围', '整组日程');
    await dialog.getByLabel('做什么').fill('每日晨读');
    await dialog.getByRole('button', { name: '保存日程' }).click();
    await expect(dialog).toBeHidden();
    expect(
      await page.locator('.cal-event', { hasText: '每日晨读' }).count(),
    ).toBeGreaterThanOrEqual(2);
    await expect(
      page.locator('.cal-event', { hasText: '晨间阅读（单日改）' }),
    ).toHaveCount(1);
  });
});

test.describe('长期任务与习惯', () => {
  test('长期任务：新建含预算、从长期任务计时并累计投入、归档', async ({
    page,
  }) => {
    await openApp(page);
    await nav(page, '长期任务');
    await button(page, '新建长期任务').first().click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('名称').fill('写书');
    await dialog.getByLabel('总预算（小时）').fill('10');
    await dialog.getByLabel('默认周预算（小时）').fill('2');
    await dialog.getByRole('button', { name: '保存', exact: true }).click();
    await expect(dialog).toBeHidden();

    const card = page.locator('.project-card', { hasText: '写书' });
    await expect(card).toBeVisible();
    await waitForMidMinute(page);
    await card.getByRole('button', { name: '开始计时' }).click();
    await stopShortTimer(page);

    await nav(page, '长期任务');
    await expect(card).toContainText('1 分钟');
    await card.getByRole('button', { name: '归档', exact: true }).click();
    await expect(card).toHaveCount(0);
    await pickOption(page, '长期任务状态', '已归档');
    await expect(
      page.locator('.project-card', { hasText: '写书' }),
    ).toBeVisible();
  });

  test('长期任务：编辑已有记录选待办时自动带出长期任务，已有归属不被覆盖', async ({
    page,
  }) => {
    await openApp(page);
    for (const name of ['项目甲', '项目乙']) {
      await nav(page, '长期任务');
      await button(page, '新建长期任务').first().click();
      const dialog = page.getByRole('dialog');
      await dialog.getByLabel('名称').fill(name);
      await dialog.getByRole('button', { name: '保存', exact: true }).click();
      await expect(dialog).toBeHidden();
    }
    for (const [title, project] of [
      ['甲的待办', '项目甲'],
      ['乙的待办', '项目乙'],
    ]) {
      await nav(page, /^待办/);
      await button(page, '新建待办').click();
      const dialog = page.getByRole('dialog');
      await dialog.getByLabel('待办名称').fill(title);
      await pickOption(page, '长期任务', project);
      await dialog.getByRole('button', { name: '保存待办' }).click();
      await expect(dialog).toBeHidden();
    }

    await nav(page, '今天');
    await addManualEntry(page, {
      text: '无归属记录',
      start: `${TEST_TODAY}T08:00`,
      end: `${TEST_TODAY}T08:30`,
    });
    await addManualEntry(page, {
      text: '已有归属记录',
      start: `${TEST_TODAY}T08:30`,
      end: `${TEST_TODAY}T09:00`,
    });

    const editEntry = async (text: string) => {
      await nav(page, '所有记录');
      await page
        .getByRole('row', { name: new RegExp(text) })
        .getByRole('button', { name: '编辑记录' })
        .click();
      const dialog = page.getByRole('dialog');
      await dialog.getByRole('button', { name: '标签与关联' }).click();
      return dialog;
    };
    const projectPicker = (dialog: Locator) =>
      dialog.getByRole('combobox', { name: '长期任务', exact: true });

    // Give 已有归属记录 a project first.
    let dialog = await editEntry('已有归属记录');
    await pickOption(page, '长期任务', '项目甲');
    await dialog.getByRole('button', { name: '保存记录' }).click();
    await expect(dialog).toBeHidden();

    // No project yet: picking a todo fills in its project.
    dialog = await editEntry('无归属记录');
    await pickOption(page, '记录关联待办', '甲的待办');
    await expect(projectPicker(dialog)).toContainText('项目甲');
    await dialog.getByRole('button', { name: '保存记录' }).click();
    await expect(dialog).toBeHidden();

    // Existing project is kept when picking a todo from another project.
    dialog = await editEntry('已有归属记录');
    await pickOption(page, '记录关联待办', '乙的待办');
    await expect(projectPicker(dialog)).toContainText('项目甲');
    await dialog.getByRole('button', { name: '保存记录' }).click();
    await expect(dialog).toBeHidden();

    await nav(page, '长期任务');
    await expect(
      page.locator('.project-card', { hasText: '项目甲' }),
    ).toContainText('1 小时');
    await expect(
      page.locator('.project-card', { hasText: '项目乙' }),
    ).not.toContainText('30 分钟');
  });

  test('习惯：完成打卡与撤销、数量累计、时长关联计时、详情与归档', async ({
    page,
  }) => {
    await openApp(page);
    await nav(page, '目标与习惯');
    await button(page, '习惯打卡').click();

    const createHabit = async (
      name: string,
      kind: '完成一次' | '累计数量' | '累计时长',
      target?: { amount: string; unit?: string },
    ) => {
      await button(page, '新建习惯').first().click();
      const dialog = page.getByRole('dialog');
      await dialog.getByLabel('名称').fill(name);
      if (kind !== '完成一次') {
        await dialog.getByRole('combobox', { name: '打卡方式' }).click();
        await page.getByRole('option', { name: kind, exact: true }).click();
      }
      if (target) {
        await dialog.getByLabel(/每日目标量|每周目标量/).fill(target.amount);
        if (target.unit) await dialog.getByLabel('单位').fill(target.unit);
      }
      await dialog
        .getByRole('button', {
          name: kind === '累计时长' ? '保存目标' : '保存习惯',
        })
        .click();
      await expect(dialog).toBeHidden();
      return page.locator('.habit-card', { hasText: name });
    };

    const meditate = await createHabit('冥想', '完成一次');
    await meditate.getByRole('button', { name: '完成', exact: true }).click();
    await expect(meditate).toHaveClass(/is-complete/);
    await page
      .locator('main')
      .getByRole('button', { name: '撤销', exact: true })
      .click();
    await expect(meditate).not.toHaveClass(/is-complete/);

    const water = await createHabit('喝水', '累计数量', {
      amount: '6',
      unit: '杯',
    });
    await water.getByRole('button', { name: /1 杯/ }).click();
    await expect(water).toContainText('1 杯 / 6 杯');

    const reading = await createHabit('阅读', '累计时长', { amount: '30' });
    await waitForMidMinute(page);
    await reading.getByRole('button', { name: '计时', exact: true }).click();
    await reading.getByRole('button', { name: '结束', exact: true }).click();
    const habitShortStop = page.getByRole('alertdialog');
    await expect(habitShortStop.getByText('记录时间太短')).toBeVisible();
    await habitShortStop.getByRole('button', { name: '保留实际时长' }).click();
    await expect(habitShortStop).toBeHidden();
    await nav(page, '目标与习惯');
    await button(page, '时间目标').click();
    await expect(reading).toContainText('1 分钟 / 30 分钟');

    await button(page, '习惯打卡').click();
    await meditate.getByRole('button', { name: /详情/ }).click();
    const habitDetail = page.getByRole('dialog');
    await habitDetail
      .getByRole('button', { name: '归档', exact: true })
      .click();
    await expect(
      habitDetail.getByRole('button', { name: '取消归档' }),
    ).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(habitDetail).toBeHidden();
    await pickOption(page, '状态', '已归档');
    await expect(
      page.locator('.habit-card', { hasText: '冥想' }),
    ).toBeVisible();
  });
});

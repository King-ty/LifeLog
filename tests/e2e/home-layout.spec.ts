import { test, expect } from '@playwright/test';
import {
  openApp,
  button,
  addManualEntry,
  expectNoHorizontalOverflow,
} from './helpers';

test('手机首页时间盘置顶，日分布与日程调整顺序和折叠后重开保留偏好', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openApp(page);
  await addManualEntry(page, {
    text: '通勤',
    start: '2026-09-21T08:00',
    end: '2026-09-21T09:00',
  });
  await addManualEntry(page, {
    text: '听英语',
    start: '2026-09-21T08:30',
    end: '2026-09-21T09:00',
    allowOverlap: true,
  });
  const card = page.locator('.timer-card'),
    daily = page.locator('.today-analysis'),
    agenda = page.locator('[data-module="agenda"]');
  const top = async (item: typeof card) => (await item.boundingBox())!.y;
  expect(await top(agenda)).toBeLessThan(await top(card));
  expect(await top(daily)).toBeLessThan(await top(agenda));
  await expect(page.locator('.timer-clock')).toHaveCount(0);
  await expectNoHorizontalOverflow(page);
  await page.getByLabel('正在做什么').fill('在路上');
  await button(page, '开始计时').click();
  await expect(button(page, '结束计时')).toBeVisible();
  await button(page, '调整首页布局').click();
  await button(page, '上移即将开始的日程').click();
  await button(page, '隐藏时间轴').click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: '完成', exact: true })
    .click();
  await button(page, '即将开始的日程').click();
  await page.reload();
  await expect(button(page, '即将开始的日程')).toHaveAttribute(
    'aria-expanded',
    'false',
  );
  await expect(page.locator('.timeline-panel')).toHaveCount(0);
  await expect(page.getByLabel('正在做什么')).toHaveValue('在路上');
  expect(await top(agenda)).toBeLessThan(await top(daily));
  await expectNoHorizontalOverflow(page);
  await button(page, '调整首页布局').click();
  await button(page, '恢复默认布局').click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: '完成', exact: true })
    .click();
  await expect(page.locator('.timeline-panel')).toBeVisible();
});

test('时间盘切日不改变今日安排，计时状态和日程变更分别刷新', async ({
  page,
}) => {
  await openApp(page);
  const nav = page.locator('.sidebar-nav');
  await nav.getByRole('button', { name: '日历', exact: true }).click();
  await button(page, '新建日程').click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('做什么').fill('下午讨论');
  await dialog.getByLabel('开始时间：日期').fill('2026-09-21');
  await dialog.getByLabel('开始时间：时间').fill('14:00');
  await dialog.getByRole('button', { name: '30 分钟', exact: true }).click();
  await button(page, '保存日程').click();
  await expect(dialog).toBeHidden();
  await nav.getByRole('button', { name: '今天', exact: true }).click();
  const agenda = page.locator('.today-agenda');
  const plan = page.locator('.today-analysis .day-dial-face [data-kind=plan]');
  await expect(agenda).toContainText('下午讨论');
  await expect(plan).toHaveCount(1);
  await button(page, '前一天').first().click();
  await expect(plan).toHaveCount(0);
  await expect(agenda).toContainText('下午讨论');
  await page.locator('.home-return-today').click();
  await expect(plan).toHaveCount(1);
  await agenda.getByRole('button', { name: '开始日程：下午讨论' }).click();
  await expect(agenda).toContainText('仍在计时');
  await page.clock.fastForward(65000);
  await button(page, '结束计时').first().click();
  await expect(agenda).not.toContainText('仍在计时');
  await expect(
    page.locator('.timeline .task-record-link').filter({ hasText: '下午讨论' }),
  ).toBeVisible();
  await button(page, '完成日程：下午讨论').click();
  await expect(agenda.locator('.agenda-description')).toContainText('已完成');
});

test('今日待办改名和完成后，列表、完成数与关联名称同步更新', async ({
  page,
}) => {
  await openApp(page);
  const tasks = page.locator('.tasks-compact');
  const quick = tasks.getByPlaceholder('今天想完成什么？');
  await quick.fill('整理草稿');
  await quick.press('Enter');
  const row = tasks.locator('.task-row');
  await expect(row).toContainText('整理草稿');
  await row.getByRole('button', { name: '开始', exact: true }).click();
  await expect(button(page, '结束计时').first()).toBeVisible();
  await page.clock.fastForward(65000);
  await button(page, '结束计时').first().click();
  const link = page.locator('.timeline .task-record-link');
  await expect(link).toHaveText('整理草稿');
  await row.locator('.task-title').click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: '编辑', exact: true }).click();
  await dialog.getByLabel('待办名称').fill('核对草稿');
  await dialog.getByRole('button', { name: '保存待办' }).click();
  await dialog.getByRole('button', { name: '关闭', exact: true }).click();
  await expect(link).toHaveText('核对草稿');
  await expect(row).toContainText('核对草稿');
  await row
    .getByRole('button', { name: /^完成(待办|任务)：核对草稿$/ })
    .click();
  await expect(row).toHaveCount(0);
  await expect(tasks).toContainText(/今日完成\s*1/);
  await expect(link).toHaveText('核对草稿');
});

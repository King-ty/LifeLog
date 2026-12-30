import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { openApp, addManualEntry, button } from './helpers';

test('跨午夜的两行分别显示当天与完整时长，修改始终写同一条', async ({
  page,
}) => {
  await openApp(page);
  await addManualEntry(page, {
    text: '跨日睡眠',
    start: '2026-09-20T23:00',
    end: '2026-09-21T07:00',
  });
  const row = page.locator('.timeline-row').filter({ hasText: '跨日睡眠' });
  await expect(row).toContainText('当天 7 小时 · 共 8 小时');
  const dialog = page.getByRole('dialog');
  await row.locator('.timeline-open-entry').click();
  await dialog.getByLabel('做了什么').fill('跨日睡眠 1');
  await button(page, '保存记录').click();
  await expect(dialog).toBeHidden();
  await button(page, '前一天').first().click();
  await expect(row).toContainText('当天 1 小时 · 共 8 小时');
  await expect(row).toContainText('跨日睡眠 1');
  await row.locator('.timeline-open-entry').click();
  await dialog.getByLabel('做了什么').fill('跨日睡眠 2');
  await button(page, '保存记录').click();
  await expect(dialog).toBeHidden();
  await page.locator('.home-return-today').click();
  await expect(row).toContainText('跨日睡眠 2');
  await button(page, '所有记录').click();
  await expect(page.getByRole('row', { name: /跨日睡眠/ })).toHaveCount(1);
});

test('分类排行可以按全天、已过去和投入切换占比', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-09-21T18:00:00+08:00'));
  await page.goto('/');
  await expect(page.locator('.timer-clock')).toBeVisible();
  await addManualEntry(page, {
    text: '阅读时段',
    start: '2026-09-21T00:00',
    end: '2026-09-21T06:00',
  });

  await button(page, '分类占比').click();
  const rank = page.locator('.ranking .rank-row').first();
  await expect(rank).toContainText('25.0%');
  await button(page, '已过去时间').click();
  await expect(rank).toContainText('33.3%');
  await button(page, '已记录投入').click();
  await expect(rank).toContainText('100.0%');
  await expect(page.locator('.rank-foot')).toContainText('未记录12 小时');
  await expect(page.locator('.rank-foot')).toContainText('当日剩余6 小时');
});

test('概览两模块排序、隐藏、恢复，三种分母与明细和导出一致', async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date('2026-09-21T18:00:00+08:00'));
  await page.goto('/');
  await expect(page.locator('.timer-clock')).toBeVisible();
  await addManualEntry(page, {
    text: '阅读时段',
    start: '2026-09-21T00:00',
    end: '2026-09-21T06:00',
  });
  const openAnalysis = async () => {
    await page
      .locator('.sidebar-nav')
      .getByRole('button', { name: '时间分析' })
      .click();
    await page.getByRole('tab', { name: '今天', exact: true }).click();
  };
  await openAnalysis();
  await expect(button(page, '综合概览')).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  const overview = page.locator('.insight-overview');
  const order = () =>
    overview
      .locator('[data-module]')
      .evaluateAll((list) => list.map((el) => el.getAttribute('data-module')));
  expect(await order()).toEqual(['trend', 'ranking']);
  const rank = overview.locator('.rank-row').first();
  await expect(rank).toContainText('100.0%');
  await button(page, '已过去时间').click();
  await expect(rank).toContainText('33.3%');
  await button(page, '全天时间').click();
  await expect(rank).toContainText('25.0%');
  await expect(overview.locator('.rank-foot')).toContainText('未记录12 小时');
  await expect(overview.locator('.rank-foot')).toContainText('当日剩余6 小时');
  await rank.click();
  await expect(page.locator('.insight-entry').first()).toContainText(
    '阅读时段',
  );
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    button(page, '导出分析').click(),
  ]);
  const data = JSON.parse(await readFile(await download.path(), 'utf8'));
  expect(data).toMatchObject({
    basis: 'calendar',
    denominatorMs: 86400000,
    totalMs: 21600000,
    coveredMs: 21600000,
    timeZone: 'Asia/Shanghai',
    filters: { categoryId: 'all', tagId: 'all' },
  });
  expect(data.entries).toBeUndefined();
  await button(page, '调整统计布局').click();
  await button(page, '上移分类时长排行').click();
  await button(page, '隐藏每日投入趋势').click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: '完成', exact: true })
    .click();
  await expect(overview.locator('[data-module]')).toHaveCount(1);
  await page.reload();
  await openAnalysis();
  await expect(overview.locator('[data-module]')).toHaveCount(1);
  await expect(rank).toContainText('25.0%');
  await button(page, '调整统计布局').click();
  await button(page, '显示每日投入趋势').click();
  await expect.poll(order).toEqual(['ranking', 'trend']);
  await button(page, '恢复默认布局').click();
  await expect.poll(order).toEqual(['trend', 'ranking']);
});

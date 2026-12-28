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

  const rank = page.locator('.ranking .rank-row').first();
  await expect(rank).toContainText('25.0%');
  await button(page, '已过去时间').click();
  await expect(rank).toContainText('33.3%');
  await button(page, '已记录投入').click();
  await expect(rank).toContainText('100.0%');
  await expect(page.locator('.rank-foot')).toContainText('未记录12 小时');
  await expect(page.locator('.rank-foot')).toContainText('当日剩余6 小时');
});

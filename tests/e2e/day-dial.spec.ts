import { test, expect } from '@playwright/test';
import {
  openApp,
  button,
  addManualEntry,
  expectNoHorizontalOverflow,
} from './helpers';
test('时间盘默认开启，分类切换保留日期和计时状态，重开沿用本机选择', async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 800 });
  await openApp(page);
  await addManualEntry(page, {
    text: '晨读',
    start: '2026-09-21T07:00',
    end: '2026-09-21T08:00',
  });
  await expect(button(page, '时间盘')).toHaveAttribute('aria-pressed', 'true');
  const dial = page.locator('.day-dial-face');
  await expect(dial.locator('.dial-tick')).toHaveCount(24);
  await expect(dial.locator('path[data-kind=actual]')).toHaveCount(1);
  await expect(page.locator('.dial-summary')).toContainText('累计投入1 小时');
  await button(page, '开始计时').click();
  await button(page, '前一天').click();
  const date = page.getByLabel('统计日期');
  const previous = await date.inputValue();
  await button(page, '分类占比').click();
  await expect(dial).toHaveCount(0);
  await expect(date).toHaveValue(previous);
  await expect(button(page, '结束计时')).toBeVisible();
  await page.reload();
  await expect(button(page, '分类占比')).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(button(page, '结束计时')).toBeVisible();
  await button(page, '时间盘').click();
  await expect(dial).toBeVisible();
  await expectNoHorizontalOverflow(page);
});

import { test, expect } from '@playwright/test';
import { openApp, button, addManualEntry } from './helpers';

test('搜索先近后远，快速输入只保留最终关键词，打开过去记录无需变更日期', async ({
  page,
}) => {
  await openApp(page);
  await addManualEntry(page, {
    text: '近两月阅读',
    start: '2026-09-19T11:00',
    end: '2026-09-19T12:00',
  });
  await addManualEntry(page, {
    text: '旧年阅读',
    start: '2022-03-12T08:30',
    end: '2022-03-12T09:15',
  });
  await page.reload();
  await expect(page.locator('.timer-clock')).toBeVisible();
  await button(page, '全局搜索').last().click();
  const input = page.getByRole('searchbox');
  const results = page.locator('.workspace-search-result');
  await input.fill('近两月');
  await input.fill('阅读');
  await input.fill('旧年');
  await expect(results).toHaveCount(1);
  await expect(results).toContainText('旧年阅读');
  await input.fill('不存在的词');
  await expect(page.locator('.workspace-search-empty')).toBeVisible();
  await input.fill('阅读');
  await expect(results).toHaveCount(2);
  await results.filter({ hasText: '旧年阅读' }).click();
  await expect(page.getByLabel('做了什么')).toHaveValue('旧年阅读');
  await expect(page.getByLabel('开始时间', { exact: true })).toHaveValue(
    '2022-03-12T08:30',
  );
  await page.keyboard.press('Escape');
  await expect(page.getByLabel('统计日期', { exact: true })).toHaveValue(
    '2026-09-21',
  );
});

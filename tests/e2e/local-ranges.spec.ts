import { expect, test } from '@playwright/test';
import { createWorkspace, addEntry, uid } from '../../lib/core';
import { home, loadPlans } from './plan-scenarios';
import { button } from './helpers';

test('历史日期、日历与统计完全离线读取，切日和编辑不读取整库', async ({
  page,
  context,
}, info) => {
  const w = createWorkspace();
  for (const [day, title] of [
    ['2014-03-01', '合成阅读'],
    ['2014-03-02', '合成跑步'],
    ['2024-02-15', '其他月份'],
  ]) {
    addEntry(
      w,
      {
        description: title,
        startedAt: day + 'T00:00:00Z',
        endedAt: day + 'T01:00:00Z',
        timeZone: 'UTC',
      },
      uid(),
    );
  }
  await loadPlans(page, w);
  const nav = async (name: string) =>
    page
      .locator('.sidebar-nav')
      .getByRole('button', { name, exact: true })
      .click();
  // Cache the JS chunks before taking the browser completely offline.
  await nav('日历');
  await expect(page.getByLabel('跳转日历日期')).toBeVisible();
  await nav('时间分析');
  await expect(page.getByRole('tab', { name: '自定义' })).toBeVisible();
  await home(page);
  await page.evaluate(() => {
    const all = Object.getOwnPropertyDescriptor(
      IDBObjectStore.prototype,
      'getAll',
    )!.value as IDBObjectStore['getAll'];
    IDBObjectStore.prototype.getAll = function (...args) {
      if (this.name === 'entries' && args[0] == null && !args[1])
        document.documentElement.dataset.fullRead = 'true';
      return all.apply(this, args);
    };
    const byIndex = Object.getOwnPropertyDescriptor(
      IDBIndex.prototype,
      'getAll',
    )!.value as IDBIndex['getAll'];
    IDBIndex.prototype.getAll = function (...args) {
      if (this.name === 'byMonth')
        document.documentElement.dataset.monthRead = 'true';
      return byIndex.apply(this, args);
    };
  });
  const remote: string[] = [];
  page.on('request', (request) => {
    if (['fetch', 'xhr'].includes(request.resourceType()))
      remote.push(request.resourceType());
  });
  await context.setOffline(true);
  const date = page.getByLabel('统计日期');
  await date.fill('2014-03-01');
  const rows = page.locator('.timeline');
  await expect(rows).toContainText('合成阅读');
  await expect(rows).not.toContainText('合成跑步');
  await date.fill('2024-02-15');
  await date.fill('2014-03-02');
  await expect(rows).toContainText('合成跑步');
  await rows.locator('.timeline-open-entry').click();
  await page.getByRole('dialog').getByLabel('做了什么').fill('合成跑步调整');
  await button(page, '保存记录').click();
  await expect(rows).toContainText('合成跑步调整');
  await page.screenshot({ path: info.outputPath('offline-history.png') });
  await nav('日历');
  await page.getByRole('tab', { name: '日', exact: true }).click();
  await page.getByLabel('跳转日历日期').fill('2014-03-02');
  await expect(page.locator('.calendar-workspace')).toContainText(
    '合成跑步调整',
  );
  await nav('时间分析');
  await page.getByRole('tab', { name: '自定义' }).click();
  await page.getByLabel('分析结束日期').fill('2014-03-02');
  await page.getByLabel('分析开始日期').fill('2014-03-01');
  await expect(page.getByText('2 小时', { exact: true }).first()).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-month-read', 'true');
  await expect(page.locator('html')).not.toHaveAttribute(
    'data-full-read',
    'true',
  );
  expect(remote).toEqual([]);
});

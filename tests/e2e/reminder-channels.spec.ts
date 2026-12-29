import { test, expect } from '@playwright/test';
import { button, openApp } from './helpers';
import { scheduledWorkspace, loadPlans, exported } from './plan-scenarios';
import {
  syntheticNotifications,
  notices,
  reminderSettings,
} from './reminder-device';

test.use({ serviceWorkers: 'block' });
test('待确认通知默认关闭，本机选择跨重开生效，离线处理后不再投递', async ({
  page,
  context,
}, info) => {
  await syntheticNotifications(page);
  const w = scheduledWorkspace(['回顾的合成日程'], '01:15', '01:45');
  await loadPlans(page, w);
  await reminderSettings(page);
  const toggle = (name: string) =>
    page.getByRole('switch', { name, exact: true });
  await expect(toggle('待确认日程')).not.toBeChecked();
  await expect(toggle('时间目标')).toBeChecked();
  await toggle('时间目标').click();
  await expect(toggle('时间目标')).not.toBeChecked();
  await button(page, '开启通知').click();
  await expect(button(page, '关闭通知')).toBeVisible();
  expect(await notices(page)).toHaveLength(0);
  await toggle('待确认日程').click();
  await expect.poll(() => notices(page)).toHaveLength(1);
  await page
    .getByRole('dialog')
    .screenshot({ path: info.outputPath('channels.png') });
  expect((await notices(page))[0].body).toContain('待确认日程');
  await page.reload();
  await expect(page.locator('.timer-clock')).toBeVisible();
  await reminderSettings(page);
  await expect(toggle('时间目标')).not.toBeChecked();
  await expect(toggle('待确认日程')).toBeChecked();
  await button(page, '返回提醒').click();
  await page
    .locator('.reminder-item-link', { hasText: '回顾的合成日程' })
    .click();
  await expect(page.locator('.pending-plans')).toBeVisible();
  await context.setOffline(true);
  await page
    .locator('.pending-plans')
    .getByRole('button', { name: '标记完成' })
    .click();
  await expect(page.locator('.pending-plans')).toBeHidden();
  await context.setOffline(false);
  await page
    .locator('.top-actions')
    .getByRole('button', { name: /提醒/ })
    .click();
  await expect(page.locator('.reminder-row')).toHaveCount(0);
  await button(page, '关闭').click();
  expect(await notices(page)).toHaveLength(0);
  const saved = await exported(page);
  expect(JSON.stringify(saved)).not.toContain('channels');
  expect(saved.plans[0].outcome?.status).toBe('completed');
});
test('拒绝系统授权不会打开通知总开关，也不会丢失分类型设置', async ({
  page,
}) => {
  await syntheticNotifications(page, 'denied');
  await openApp(page);
  await reminderSettings(page);
  const task = page.getByRole('switch', { name: '待办' });
  await task.click();
  await button(page, '开启通知').click();
  await expect(page.locator('.reminder-alert')).toBeVisible();
  await expect(button(page, '开启通知')).toBeVisible();
  await expect(task).not.toBeChecked();
  expect(await notices(page)).toHaveLength(0);
});

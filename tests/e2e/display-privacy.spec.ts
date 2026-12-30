import { expect, test } from '@playwright/test';
import { button } from './helpers';
import { scheduledWorkspace, loadPlans, exported } from './plan-scenarios';
import {
  notices,
  reminderSettings,
  syntheticNotifications,
} from './reminder-device';

test.use({ serviceWorkers: 'block' });
test('通知和小组件可单独设置，本机重开保留，导出不带展示偏好', async ({
  page,
}, info) => {
  await syntheticNotifications(page);
  await loadPlans(page, scheduledWorkspace(['合成私密标题'], '01:10', '01:50'));
  await reminderSettings(page);
  const option = (field: string, mode: string) =>
    page
      .getByRole('group', { name: field, exact: true })
      .getByRole('button', { name: mode, exact: true });
  for (const field of ['系统通知', '小组件'])
    await expect(option(field, '完整')).toHaveAttribute('aria-pressed', 'true');
  await option('系统通知', '隐私').click();
  await expect(option('系统通知', '隐私')).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await option('小组件', '简洁').click();
  await expect(option('小组件', '简洁')).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await page.reload();
  await expect(page.locator('.timer-clock')).toBeVisible();
  await reminderSettings(page);
  await expect(option('小组件', '简洁')).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(option('系统通知', '隐私')).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await page.getByRole('switch', { name: '待确认日程' }).click();
  await button(page, '开启通知').click();
  await expect.poll(() => notices(page)).toHaveLength(1);
  expect(await notices(page)).toEqual([
    { title: 'LifeLog', body: '打开 LifeLog 查看提醒' },
  ]);
  await option('小组件', '隐私').click();
  await expect(option('小组件', '隐私')).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await page
    .getByRole('dialog')
    .screenshot({ path: info.outputPath('privacy.png') });
  await button(page, '关闭').click();
  const portable = await exported(page);
  expect(portable.plans[0].title).toBe('合成私密标题');
  expect(JSON.stringify(portable)).not.toMatch(/widgetSettings|privacy/);
});

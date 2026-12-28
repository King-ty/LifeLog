import { expect, test } from '@playwright/test';
import { button, fillDialogDateTime } from './helpers';

test('午夜跟随今天，已打开的表单与固定历史日期均不跳动', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-09-21T23:56:00+08:00') });
  await page.goto('/');
  const date = page.getByLabel('统计日期', { exact: true });
  await expect(date).toHaveValue('2026-09-21');
  await button(page, '补记').first().click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('做了什么').fill('before midnight');
  const start = dialog.getByLabel('开始时间', { exact: true });
  const before = await start.inputValue();
  await page.clock.fastForward('06:00');
  await expect(start).toHaveValue(before);
  await expect(dialog.getByLabel('做了什么')).toHaveValue('before midnight');
  await dialog.getByRole('button', { name: '保存记录' }).click();
  await expect(dialog).toBeHidden();
  await expect(date).toHaveValue('2026-09-22');
  await button(page, '前一天').first().click();
  await page.clock.fastForward(24 * 60 * 60 * 1000);
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(date).toHaveValue('2026-09-21');
  await page.locator('.home-return-today').click();
  await expect(date).toHaveValue('2026-09-23');
  await button(page, '补记').first().click();
  await expect(start).toHaveValue(/^2026-09-23T/);
});

test('设备回拨后结束计时会打开可修改的起止时间，取消保留计时', async ({
  page,
}) => {
  const instant = new Date('2026-09-21T10:15:37+08:00');
  await page.clock.install({ time: instant });
  await page.goto('/');
  await button(page, '开始计时').first().click();
  await expect(button(page, '结束计时').first()).toBeVisible();
  await page.clock.setSystemTime(new Date('2026-09-21T10:10:00+08:00'));
  await page.reload();
  await expect(button(page, '修正时间')).toBeVisible();
  await button(page, '结束计时').first().click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByLabel('结束时间', { exact: true })).toBeEnabled();
  await dialog.getByRole('button', { name: '取消', exact: true }).click();
  await expect(button(page, '结束计时').first()).toBeVisible();
  await button(page, '修正时间').click();
  await fillDialogDateTime(page, '开始时间', '2026-09-21T09:00');
  await fillDialogDateTime(page, '结束时间', '2026-09-21T10:00');
  await dialog.getByRole('button', { name: '保存记录' }).click();
  await expect(dialog).toBeHidden();
  await page.reload();
  await expect(button(page, '开始计时').first()).toBeVisible();
  await expect(button(page, '修正时间')).toHaveCount(0);
});

test('倒退 30 秒仍不保存负时长，保留建议的结束秒数，只修正开始也能保存', async ({
  page,
}) => {
  const at = Date.parse('2026-09-21T10:15:37+08:00');
  await page.clock.setFixedTime(at);
  await page.goto('/');
  await button(page, '开始计时').first().click();
  await expect(button(page, '结束计时').first()).toBeVisible();
  await page.clock.setFixedTime(at - 30000);
  await button(page, '结束计时').first().click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByLabel('结束时间', { exact: true })).toBeEnabled();
  await expect(button(page, '修正时间')).toHaveCount(0);
  await fillDialogDateTime(page, '开始时间', '2026-09-21T10:12');
  await dialog.getByRole('button', { name: '保存记录' }).click();
  await expect(dialog).toBeHidden();
  await page.reload();
  await expect(button(page, '开始计时').first()).toBeVisible();
});

import { expect, test } from '@playwright/test';
import { addManualEntry, button } from './helpers';

test('补记保留完整三小时空档，另一标签页填入后重新检测重叠', async ({
  page,
}) => {
  const at = new Date('2026-09-21T15:00:00+08:00');
  await page.clock.setFixedTime(at);
  await page.goto('/');
  await expect(page.locator('.timer-clock')).toBeVisible();
  await addManualEntry(page, {
    text: 'First interval',
    start: '2026-09-21T11:00',
    end: '2026-09-21T12:00',
  });
  await button(page, '补记').first().click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByLabel('开始时间', { exact: true })).toHaveValue(
    '2026-09-21T12:00',
  );
  await expect(dialog.getByLabel('结束时间', { exact: true })).toHaveValue(
    '2026-09-21T15:00',
  );
  await dialog.getByLabel('做了什么').fill('Second interval');
  const other = await page.context().newPage();
  await other.goto('/');
  await expect(other.locator('.timer-clock')).toBeVisible();
  await addManualEntry(other, {
    text: 'Other tab',
    start: '2026-09-21T13:00',
    end: '2026-09-21T14:00',
  });
  await other.close();
  await page.bringToFront();
  await dialog.getByRole('button', { name: '保存记录' }).click();
  await expect(dialog.locator('.form-error')).toContainText(
    /已有记录|其他位置修改/,
  );
  await expect(dialog.getByLabel('做了什么')).toHaveValue('Second interval');
  await page.reload();
  await button(page, '所有记录').first().click();
  await expect(page.getByRole('row', { name: /Other tab/ })).toBeVisible();
  await expect(page.getByRole('row', { name: /Second interval/ })).toHaveCount(
    0,
  );
});

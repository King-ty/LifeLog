import { test, expect } from '@playwright/test';
import {
  openApp,
  addManualEntry,
  button,
  TEST_TODAY,
  expectNoHorizontalOverflow,
} from './helpers';

test('联动默认关闭，能双向修改和整体撤销，补记保存后关闭', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openApp(page);
  const at = (v: string) => TEST_TODAY + 'T' + v;
  const dialog = page.getByRole('dialog');
  for (const [text, start, end] of [
    ['早读', '08:00', '08:30'],
    ['早餐', '08:30', '09:00'],
  ]) {
    await addManualEntry(page, { text, start: at(start), end: at(end) });
    await expect(dialog).toBeHidden();
  }
  const row = (text: string) =>
    page.locator('.timeline-row').filter({ hasText: text });
  await row('早读').locator('.timeline-open-entry').click();
  await dialog.getByLabel('结束时间', { exact: true }).fill(at('08:42'));
  const link = dialog.getByRole('checkbox', { name: /同时调整下一条/ });
  await expect(link).not.toBeChecked();
  await link.check();
  await expect(dialog.getByText(/条已有记录重叠/)).toBeHidden();
  await expectNoHorizontalOverflow(page);
  await page.screenshot({
    path: info.outputPath('link-next.png'),
    animations: 'disabled',
  });
  await button(page, '保存记录').click();
  await expect(dialog).toBeHidden();
  for (const text of ['早餐', '早读'])
    await expect(row(text)).toContainText('08:42');
  await button(page, '撤销保存').click();
  for (const text of ['早餐', '早读'])
    await expect(row(text)).toContainText('08:30');
  await row('早餐').locator('.timeline-open-entry').click();
  await dialog.getByLabel('开始时间', { exact: true }).fill(at('08:25'));
  await dialog.getByRole('checkbox', { name: /同时调整上一条/ }).check();
  await button(page, '保存记录').click();
  await expect(dialog).toBeHidden();
  await page.reload();
  for (const text of ['早餐', '早读'])
    await expect(row(text)).toContainText('08:25');
});

import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { openApp, addManualEntry, button, TEST_TODAY } from './helpers';

test('恢复前列出三条移出和随记变化，取消无损，跨标签页修改后必须重新比较', async ({
  page,
}, info) => {
  await openApp(page);
  await button(page, '每日随手记').click();
  await page.getByLabel('随手记内容').fill('备份时的随记');
  await button(page, '保存一条').click();
  await expect(page.getByText('备份时的随记')).toBeVisible();
  await button(page, '数据与设置').click();
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    button(page, '导出备份').click(),
  ]);
  const buffer = await readFile(await file.path());
  await button(page, '每日随手记').click();
  await button(page, '编辑').first().click();
  await page
    .getByRole('textbox')
    .filter({ hasText: '备份时的随记' })
    .fill('更新后的随记');
  await button(page, '保存修改').click();
  await expect(page.getByText('更新后的随记').first()).toBeVisible();
  await page
    .locator('.sidebar-nav')
    .getByRole('button', { name: '今天' })
    .click();
  for (const h of [6, 7, 8])
    await addManualEntry(page, {
      text: '后续记录 ' + h,
      start: TEST_TODAY + 'T0' + h + ':00',
      end: TEST_TODAY + 'T0' + h + ':20',
    });
  await button(page, '数据与设置').click();
  const load = () =>
    page.locator('input[type="file"]').setInputFiles({
      name: 'synthetic.json',
      mimeType: 'application/json',
      buffer,
    });
  await load();
  const dialog = page.getByRole('alertdialog');
  const removed = dialog.locator('[data-kind="removed"]');
  await expect(removed).toContainText('3');
  await expect(dialog.locator('[data-kind="changed"]')).toContainText('1');
  await expect(dialog.locator('.conflict-list-row')).toHaveCount(4);
  await removed.click();
  await expect(dialog.locator('.conflict-list-row')).toHaveCount(3);
  await removed.click();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(dialog).toBeVisible();
  await expect
    .poll(() =>
      dialog.evaluate((el) => {
        const box = el.getBoundingClientRect();
        return (
          box.left >= 0 &&
          box.right <= window.innerWidth &&
          box.bottom <= window.innerHeight
        );
      }),
    )
    .toBe(true);
  expect(
    await dialog.evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBeLessThanOrEqual(1);
  await page.screenshot({ path: info.outputPath('review-mobile.png') });
  await dialog.getByRole('button', { name: /更新后的随记/ }).click();
  await expect(dialog.getByText('备份时的随记', { exact: true })).toBeVisible();
  await expect(dialog.getByText('更新后的随记', { exact: true })).toBeVisible();
  await expect(dialog.getByRole('button', { name: '比较并解决' })).toHaveCount(
    0,
  );
  await page.screenshot({ path: info.outputPath('detail-mobile.png') });
  await dialog.getByRole('button', { name: '取消' }).click();
  await expect(dialog).toBeHidden();
  await page.setViewportSize({ width: 1280, height: 860 });
  await load();
  await expect(removed).toContainText('3');
  const other = await page.context().newPage();
  await openApp(other);
  await addManualEntry(other, {
    text: '另一标签页新增',
    start: TEST_TODAY + 'T09:00',
    end: TEST_TODAY + 'T09:10',
  });
  await page.bringToFront();
  await expect(
    dialog.getByRole('button', { name: '备份并继续' }),
  ).toBeVisible();
  await dialog.getByRole('button', { name: '备份并继续' }).click();
  await expect(dialog.getByRole('alert')).toContainText('请重新比较');
  await dialog.getByRole('button', { name: '重新比较' }).click();
  await expect(removed).toContainText('4');
  await other.close();
  await dialog.getByRole('button', { name: '取消' }).click();
  await button(page, '所有记录').click();
  await expect(page.getByRole('row', { name: /另一标签页新增/ })).toBeVisible();
  await expect(page.getByRole('row', { name: /后续记录/ })).toHaveCount(3);
});

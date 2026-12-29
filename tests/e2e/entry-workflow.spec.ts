import { test, expect } from '@playwright/test';
import { addManualEntry, button, expectNoHorizontalOverflow } from './helpers';

test('手机补记填满三小时，点击分类不保存；起止、置顶和安全撤销', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.clock.install({ time: new Date('2026-09-21T15:00:00+08:00') });
  await page.goto('/');
  await expect(page.locator('.mobile-record-primary')).toBeVisible();
  await addManualEntry(page, {
    text: '午餐',
    start: '2026-09-21T11:00',
    end: '2026-09-21T12:00',
  });
  await button(page, '补记').click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByLabel('做了什么')).not.toBeFocused();
  const start = dialog.getByLabel('开始时间', { exact: true }),
    end = dialog.getByLabel('结束时间', { exact: true });
  await expect(start).toHaveValue('2026-09-21T12:00');
  await expect(end).toHaveValue('2026-09-21T15:00');
  await expect(dialog.locator('.editor-elapsed')).toContainText('3 小时');
  await dialog.getByRole('button', { name: '全部分类' }).click();
  await dialog.getByRole('button', { name: '置顶学习' }).click();
  await dialog.getByRole('button', { name: '学习', exact: true }).click();
  await expect(dialog).toBeVisible();
  await end.fill('2026-09-21T14:30');
  await expect(dialog.locator('.editor-elapsed')).toContainText(
    '2 小时 30 分钟',
  );
  await expectNoHorizontalOverflow(page);
  await dialog.getByRole('button', { name: '保存记录' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.locator('.timeline-row')).toHaveCount(2);
  await button(page, '撤销保存').click();
  await expect(page.locator('.timeline-row')).toHaveCount(1);
  await page.reload();
  await expect(page.locator('.timer-card .common-cell').first()).toContainText(
    '学习',
  );
  await page.locator('.timeline-open-entry').first().click();
  await dialog.getByLabel('做了什么').fill('修改午餐');
  await dialog.getByRole('button', { name: '保存记录' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.locator('.timeline-row')).toContainText('修改午餐');
  await button(page, '撤销保存').click();
  await expect(page.locator('.timeline-row')).not.toContainText('修改午餐');
  await expect(page.locator('.timeline-row')).toContainText('午餐');
});

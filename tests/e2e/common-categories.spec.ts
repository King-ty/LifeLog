import { expect, test } from '@playwright/test';
import { button, openApp } from './helpers';

test('常用分类置顶在计时和补记一致，刷新后仍生效且点选不会提交', async ({
  page,
}) => {
  await openApp(page);
  const card = page.locator('.timer-card .common-categories').first();
  await card.getByRole('button', { name: '全部分类' }).click();
  await card.getByRole('button', { name: '置顶学习', exact: true }).click();
  await expect(card.locator('.common-cell').first()).toContainText('学习');
  await page.reload();
  await expect(card.locator('.common-cell').first()).toContainText('学习');
  await button(page, '补记').first().click();
  const dialog = page.getByRole('dialog');
  const first = dialog.locator('.common-cell').first();
  await expect(first).toContainText('学习');
  await first.getByRole('button', { name: '学习', exact: true }).click();
  await expect(
    first.getByRole('button', { name: '学习', exact: true }),
  ).toHaveAttribute('aria-pressed', 'true');
  await expect(dialog).toBeVisible();
});

import { expect, test, type Page } from '@playwright/test';
import { button, openApp, pickOption } from './helpers';

async function openGoals(page: Page) {
  await page
    .locator('.sidebar-nav')
    .getByRole('button', { name: /习惯/ })
    .click();
}
test('分类及标签目标用同一计时入口，卡片切换和重启保留计时', async ({
  page,
}) => {
  await openApp(page);
  await openGoals(page);
  for (const source of ['按分类累计', '按标签累计']) {
    await button(page, '新建习惯').first().click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('名称').fill('阅读 · ' + source);
    await pickOption(page, '打卡方式', '累计时长');
    await pickOption(page, '统计来源', source);
    if (source === '按分类累计') await pickOption(page, '目标分类', '学习');
    else await dialog.getByLabel('目标标签').fill('读书');
    await dialog.getByRole('button', { name: '保存习惯' }).click();
    await expect(dialog).toBeHidden();
  }
  const card = page.locator('.habit-card', { hasText: '阅读 · 按标签累计' });
  await expect(card).toContainText('#读书');
  await expect(page.locator('.habit-list')).toHaveAttribute(
    'data-style',
    'color',
  );
  await card.getByRole('button', { name: '计时', exact: true }).click();
  await expect(
    card.getByRole('button', { name: '结束', exact: true }),
  ).toBeVisible();
  await button(page, '聚焦清单').click();
  await expect(
    card.getByRole('button', { name: '结束', exact: true }),
  ).toBeVisible();
  await page.reload();
  await openGoals(page);
  await expect(page.locator('.habit-list')).toHaveAttribute(
    'data-style',
    'focus',
  );
  await expect(
    card.getByRole('button', { name: '结束', exact: true }),
  ).toBeVisible();
  await button(page, '彩色卡片').click();
  await expect(page.locator('.habit-card')).toHaveCount(2);
  await page.screenshot({
    path: test.info().outputPath('goals.png'),
    fullPage: true,
  });
});

test('区间输入检查上下限，保存后显示完整范围', async ({ page }) => {
  await openApp(page);
  await openGoals(page);
  await button(page, '新建习惯').first().click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('名称').fill('睡眠');
  await pickOption(page, '打卡方式', '累计时长');
  await pickOption(page, '目标范围', '区间');
  await dialog.getByLabel('下限（分钟）').fill('420');
  await dialog.getByLabel('上限（分钟）').fill('400');
  await dialog.getByRole('button', { name: '保存习惯' }).click();
  await expect(dialog).toContainText('上限必须大于下限');
  await dialog.getByLabel('上限（分钟）').fill('540');
  await dialog.getByRole('button', { name: '保存习惯' }).click();
  await expect(dialog).toBeHidden();
  const card = page.locator('.habit-card', { hasText: '睡眠' });
  await expect(card).toContainText('7 小时 – 9 小时');
  await expect(card).toContainText('尚未达到下限');
});

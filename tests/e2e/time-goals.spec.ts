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
    await button(page, '新建时间目标').first().click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('名称').fill('阅读 · ' + source);
    await pickOption(page, '统计来源', source);
    if (source === '按分类累计') await pickOption(page, '目标分类', '学习');
    else await dialog.getByLabel('目标标签').fill('读书');
    await dialog.getByRole('button', { name: '保存目标' }).click();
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
  await button(page, '新建时间目标').first().click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('名称').fill('睡眠');
  await pickOption(page, '目标范围', '区间');
  await dialog.getByLabel('下限（分钟）').fill('420');
  await dialog.getByLabel('上限（分钟）').fill('400');
  await dialog.getByRole('button', { name: '保存目标' }).click();
  await expect(dialog).toContainText('上限必须大于下限');
  await dialog.getByLabel('上限（分钟）').fill('540');
  await dialog.getByRole('button', { name: '保存目标' }).click();
  await expect(dialog).toBeHidden();
  const card = page.locator('.habit-card', { hasText: '睡眠' });
  await expect(card).toContainText('7 小时 – 9 小时');
  await expect(card).toContainText('尚未达到下限');
});

test('目标跨过门槛时更新进度，用户可以继续计时', async ({ page }) => {
  await openApp(page);
  await openGoals(page);
  await button(page, '新建时间目标').first().click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('名称').fill('速读');
  await dialog.getByLabel('每日目标量').fill('1');
  await dialog.getByRole('checkbox', { name: '达标时提醒我' }).check();
  await dialog.getByRole('button', { name: '保存目标' }).click();
  await expect(dialog).toBeHidden();
  const row = page.locator('.habit-card', { hasText: '速读' });
  await row.getByRole('button', { name: '计时', exact: true }).click();
  const stop = row.getByRole('button', { name: '结束', exact: true });
  await expect(stop).toBeVisible();
  await expect(row).not.toHaveClass(/is-complete/);
  await page.clock.fastForward(62000);
  await expect(row).toHaveClass(/is-complete/);
  await expect(row).toContainText('含进行中的计时');
  await expect(stop).toBeVisible();
  await stop.click();
  await expect(row).not.toContainText('含进行中的计时');
  await expect(row).toHaveClass(/is-complete/);
});

test('分开和合并显示复用同一次打卡，撤销后重载仍记住选择', async ({ page }) => {
  await openApp(page);
  await openGoals(page);
  await expect(button(page, '时间目标')).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await button(page, '习惯打卡').click();
  await button(page, '新建习惯').first().click();
  const d = page.getByRole('dialog');
  await d.getByLabel('名称').fill('伸展');
  await d.getByRole('button', { name: '保存习惯' }).click();
  await expect(d).toBeHidden();
  const row = page.locator('.habit-card', { hasText: '伸展' });
  await row.getByRole('button', { name: '完成', exact: true }).click();
  await expect(row).toHaveClass(/is-complete/);
  await button(page, '时间目标').click();
  await expect(row).toHaveCount(0);
  await button(page, '合并显示').click();
  await expect(row).toHaveCount(1);
  await expect(row).toHaveClass(/is-complete/);
  await page
    .locator('.habit-undo')
    .getByRole('button', { name: '撤销' })
    .click();
  await expect(row).not.toHaveClass(/is-complete/);
  await page.reload();
  await openGoals(page);
  await expect(button(page, '分开显示')).toBeVisible();
  await expect(row).not.toHaveClass(/is-complete/);
});

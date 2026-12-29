import { expect, test } from '@playwright/test';
import { button, openApp, expectNoHorizontalOverflow } from './helpers';

test('多项计时只切换指定活动，撤销和折叠保持其他活动', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openApp(page);
  const card = page.locator('.timer-card');
  const description = card.getByLabel('正在做什么', { exact: true });
  await description.fill('通勤');
  await button(page, '开始计时').click();
  await expect(button(page, '结束计时')).toBeVisible();
  await expect(card).toHaveAttribute('data-density', 'regular');
  for (const text of ['听英语', '阅读', '很长的名字'.repeat(10)]) {
    await page.clock.fastForward(3000);
    await card.getByRole('button', { name: '新增并行计时' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('下一项活动').fill(text);
    await dialog.getByRole('button', { name: '同时计时' }).click();
    await expect(dialog).toBeHidden();
    await expect(description).toHaveValue(text);
    await expect(card).toHaveAttribute('data-density', 'compact');
  }
  await expect(card.locator('.timer-parallel-row')).toHaveCount(2);
  await page.setViewportSize({ width: 320, height: 680 });
  await expectNoHorizontalOverflow(page);
  await page.clock.fastForward(61000);
  await button(page, '另有 1 项计时').click();
  await expect(
    card.locator('.timer-parallel-row').filter({ hasText: '通勤' }),
  ).toContainText('00:01:');
  await expect(card.locator('.timer-parallel-row')).toHaveCount(3);
  await expectNoHorizontalOverflow(page);
  await page.clock.fastForward(90000);
  const row = card.locator('.timer-parallel-row').filter({ hasText: '通勤' });
  await row.getByRole('button', { name: '切换活动' }).click();
  await page.getByLabel('下一项活动').fill('工作');
  await button(page, '结束该项并切换').click();
  await expect(description).toHaveValue('工作');
  await expect(row).toHaveCount(0);
  await button(page, '撤销切换').click();
  await expect(row).toHaveCount(1);
  await row.getByRole('button', { name: '结束', exact: true }).click();
  await expect(row).toHaveCount(0);
  await page.reload();
  await expect(card.locator('.timer-parallel-row')).toHaveCount(2);
  await expect(card).toContainText('听英语');
});

test('五秒跨分钟切换先确认，保留时按点击瞬间提交', async ({ page }) => {
  await openApp(page);
  await page.clock.setFixedTime(new Date('2026-09-21T10:15:58+08:00'));
  await page.getByLabel('正在做什么').fill('上课');
  await button(page, '开始计时').click();
  await button(page, '切换活动').click();
  await page.getByLabel('下一项活动').fill('课间');
  await page.clock.setFixedTime(new Date('2026-09-21T10:16:03+08:00'));
  await button(page, '结束该项并切换').click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('上课');
  await expect(dialog).toContainText('本机');
  await page.clock.setFixedTime(new Date('2026-09-21T10:18:03+08:00'));
  await dialog.getByRole('button', { name: '保留实际时长' }).click();
  await expect(page.getByLabel('正在做什么')).toHaveValue('课间');
  await expect(page.locator('.timer-clock')).toHaveText('00:02:00');
  await button(page, '所有记录').click();
  await expect(page.getByRole('row', { name: /上课/ })).toContainText(
    '不足 1 分钟',
  );
});

test('小屏连续短计时确认显示目标和秒数，提示不遮挡选择', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 610 });
  await openApp(page);
  const title = '合成测试'.repeat(18);
  await page.getByLabel('正在做什么').fill(title);
  await button(page, '开始计时').click();
  await expect(page.locator('.notice-floating')).toBeVisible();
  await page.clock.fastForward(3100);
  await button(page, '结束计时').click();
  const prompt = page.getByRole('alertdialog');
  await expect(prompt).toContainText(title);
  await expect(prompt).toContainText(/00:00:0[3-5]/);
  await expect(page.locator('.notice-floating')).toBeHidden();
  await expectNoHorizontalOverflow(page);
  expect(await prompt.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
    true,
  );
  await prompt.getByRole('button', { name: '继续计时' }).click();
  await expect(prompt).toBeHidden();
  await expect(page.getByLabel('正在做什么')).toHaveValue(title);
  await button(page, '结束计时').click();
  await prompt.getByRole('button', { name: '保留实际时长' }).click();
  await expect(page.locator('.notice-floating')).toBeVisible();
});

test('保留短于一秒的有效记录时不显示零时长', async ({ page }) => {
  await openApp(page);
  await page.clock.setFixedTime(new Date('2026-09-21T10:30:01.100+08:00'));
  await page.getByLabel('正在做什么').fill('快速检查');
  await button(page, '开始计时').click();
  await expect(button(page, '结束计时')).toBeVisible();
  await page.clock.setFixedTime(new Date('2026-09-21T10:30:01.520+08:00'));
  await button(page, '结束计时').click();
  const prompt = page.getByRole('alertdialog');
  await expect(prompt).toContainText('时长 不足 1 秒');
  await expect(prompt).not.toContainText('00:00:00');
  await prompt.getByRole('button', { name: '保留实际时长' }).click();
  await expect(button(page, '开始计时')).toBeVisible();
});

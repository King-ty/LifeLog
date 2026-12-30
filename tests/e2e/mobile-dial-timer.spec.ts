import { expect, test } from '@playwright/test';
import { button, expectNoHorizontalOverflow, openApp } from './helpers';

test('手机首页只有一个活动秒表，滚动、切日、切换分布、折叠和隐藏后仍可编辑', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openApp(page);
  const center = page.locator('.dial-live-center .mobile-live-timer');
  const dock = page.locator('.mobile-dock .mobile-live-timer');
  const only = page.locator('.mobile-live-timer');
  await expect(page.locator('.dial-caption')).toHaveText('今日剩余');
  await page.screenshot({ path: info.outputPath('idle.png') });
  await button(page, '开始计时').click();
  await expect(center).toBeVisible();
  await center.click();
  const input = page.getByLabel('正在做什么');
  await expect(input).toBeFocused();
  await input.fill('合成阅读');
  await input.blur();
  await page.clock.fastForward(65000);
  await expect(dock).toContainText('合成阅读');
  await expect(dock).toContainText('00:01:');
  await expect(only).toHaveCount(1);
  await page.screenshot({ path: info.outputPath('dock.png') });
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect(center).toContainText('合成阅读');
  await expect(only).toHaveCount(1);
  await page.screenshot({ path: info.outputPath('active.png') });
  await button(page, '前一天').first().click();
  await expect(dock).toContainText('合成阅读');
  await page.locator('.home-return-today').click();
  await expect(center).toBeVisible();
  await button(page, '每日时间分布').click();
  await expect(dock).toBeVisible();
  await button(page, '每日时间分布').click();
  await expect(center).toBeVisible();
  await button(page, '分类占比').click();
  await expect(dock).toBeVisible();
  await page.reload();
  await expect(button(page, '分类占比')).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(dock).toContainText('合成阅读');
  await button(page, '时间盘').click();
  await expect(center).toBeVisible();
  await button(page, '调整首页布局').click();
  const dialog = page.getByRole('dialog');
  for (const name of [
    '每日时间分布',
    '即将开始的日程',
    '时间轴',
    '今日习惯',
    '每日回顾',
  ]) {
    await dialog
      .getByRole('button', { name: '隐藏' + name, exact: true })
      .click();
  }
  await dialog.getByRole('button', { name: '完成', exact: true }).click();
  await page.reload();
  await expect(page.locator('.module-block')).toHaveCount(0);
  await expect(dock).toContainText('合成阅读');
  await button(page, '调整首页布局').click();
  await button(page, '恢复默认布局').click();
  await dialog.getByRole('button', { name: '完成', exact: true }).click();
  await expect(center).toContainText('合成阅读');
  await expectNoHorizontalOverflow(page);
  await button(page, '结束计时').click();
  await expect(only).toHaveCount(0);
  await expect(page.locator('.timeline')).toContainText('合成阅读');
});

test('英语窄屏跨日后计时继续，过长描述不挤掉操作', async ({ page }, info) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await page.addInitScript(() =>
    localStorage.setItem('timeflow-ui-language-v1', 'en'),
  );
  await page.clock.install({ time: new Date('2026-09-21T23:59:40+08:00') });
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await page.locator('.timer-input').fill('Reading and study '.repeat(7));
  await page.locator('.mobile-record-primary').click();
  await page.clock.fastForward(62000);
  await page.evaluate(() => window.scrollTo(0, 0));
  const center = page.locator('.dial-live-center .mobile-live-timer');
  await expect(center).toContainText('00:01:');
  const label = center.locator('strong');
  expect(
    await label.evaluate((el) => el.scrollHeight <= el.clientHeight + 1),
  ).toBe(true);
  await expectNoHorizontalOverflow(page);
  await page.screenshot({ path: info.outputPath('active-en.png') });
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await expect(page.locator('.mobile-dock .mobile-live-timer')).toContainText(
    'Reading',
  );
  await expectNoHorizontalOverflow(page);
});

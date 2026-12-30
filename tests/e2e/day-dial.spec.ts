import { test, expect } from '@playwright/test';
import {
  openApp,
  button,
  addManualEntry,
  expectNoHorizontalOverflow,
} from './helpers';
test('时间盘默认开启，分类切换保留日期和计时状态，重开沿用本机选择', async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 800 });
  await openApp(page);
  await addManualEntry(page, {
    text: '晨读',
    start: '2026-09-21T07:00',
    end: '2026-09-21T08:00',
  });
  await expect(button(page, '时间盘')).toHaveAttribute('aria-pressed', 'true');
  const dial = page.locator('.day-dial-face');
  await expect(dial.locator('.dial-tick')).toHaveCount(24);
  await expect(dial.locator('path[data-kind=actual]')).toHaveCount(1);
  await expect(page.locator('.dial-summary')).toContainText('累计投入1 小时');
  await button(page, '开始计时').click();
  await button(page, '前一天').click();
  const date = page.getByLabel('统计日期');
  const previous = await date.inputValue();
  await button(page, '分类占比').click();
  await expect(dial).toHaveCount(0);
  await expect(date).toHaveValue(previous);
  await expect(button(page, '结束计时')).toBeVisible();
  await page.reload();
  await expect(button(page, '分类占比')).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(button(page, '结束计时')).toBeVisible();
  await button(page, '时间盘').click();
  await expect(dial).toBeVisible();
  await expectNoHorizontalOverflow(page);
});

test('仅实际重叠区间分层，键盘可展开并行详情并查看累计与覆盖时长', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openApp(page);
  await addManualEntry(page, {
    text: '通勤',
    start: '2026-09-21T08:00',
    end: '2026-09-21T09:00',
  });
  await addManualEntry(page, {
    text: '听英语',
    start: '2026-09-21T08:30',
    end: '2026-09-21T09:00',
    allowOverlap: true,
  });
  const card = page.locator('.timer-card'),
    daily = page.locator('.today-analysis'),
    agenda = page.locator('[data-module="agenda"]');
  const top = async (item: typeof card) => (await item.boundingBox())!.y;
  expect(await top(agenda)).toBeLessThan(await top(card));
  expect(await top(daily)).toBeLessThan(await top(agenda));
  await expect(page.locator('.timer-clock')).toHaveCount(0);
  await expect(button(page, '时间盘')).toHaveAttribute('aria-pressed', 'true');
  await expect(
    daily.locator('path[data-kind="actual"][data-count="1"]'),
  ).toHaveCount(1);
  const overlap = daily.locator('path[data-kind="actual"][data-count="2"]');
  await expect(overlap).toHaveCount(2);
  await expect(daily.locator('.dial-details')).toHaveCount(0);
  await overlap.first().press('Enter');
  await expect(daily.locator('.dial-details button')).toHaveCount(2);
  await expect(daily.locator('.dial-details')).toContainText('通勤');
  await expect(daily.locator('.dial-details')).toContainText('听英语');
  await expect(daily.locator('.dial-summary')).toContainText(
    '累计投入1 小时 30 分钟',
  );
  await expect(daily.locator('.dial-summary')).toContainText('时间覆盖1 小时');
  await expectNoHorizontalOverflow(page);
  await page.screenshot({
    path: info.outputPath('home-mobile.png'),
    fullPage: true,
  });
  await overlap.first().press('Space');
  await expect(daily.locator('.dial-details')).toHaveCount(0);
});

test('时间盘空档、实际、未来与日程四类入口，计划对照不改变实际时长', async ({
  page,
}, info) => {
  await openApp(page);
  await addManualEntry(page, {
    text: '早课',
    start: '2026-09-21T08:00',
    end: '2026-09-21T09:00',
  });
  const face = page.locator('.day-dial-face');
  const dialog = page.getByRole('dialog');
  await face.locator('[data-kind=actual]').first().press('Enter');
  await expect(dialog.getByLabel('做了什么')).toHaveValue('早课');
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await face.locator('[data-kind=gap]').first().press('Enter');
  await expect(dialog.getByLabel('开始时间', { exact: true })).toHaveValue(
    '2026-09-21T00:00',
  );
  await expect(dialog.getByLabel('结束时间', { exact: true })).toHaveValue(
    '2026-09-21T08:00',
  );
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  const box = (await face.boundingBox())!;
  await page.mouse.click(box.x + box.width * 0.2, box.y + box.height / 2);
  await expect(dialog.getByLabel('开始时间：时间')).toHaveValue(/^1[78]:/);
  await dialog.getByLabel('做什么').fill('晚间散步');
  await dialog.getByLabel('开始时间：时间').fill('18:00');
  await button(page, '保存日程').click();
  await expect(dialog).toBeHidden();
  await page
    .locator('.sidebar-nav')
    .getByRole('button', { name: '今天', exact: true })
    .click();
  await face.locator('[data-kind=plan]').first().press('Enter');
  await expect(dialog).toContainText('晚间散步');
  await dialog.getByRole('button', { name: '关闭', exact: true }).click();
  await page
    .locator('.sidebar-nav')
    .getByRole('button', { name: '今天', exact: true })
    .click();
  await page.clock.fastForward(10 * 3600000);
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(face.locator('[data-kind=plan]')).toHaveCount(0);
  await page.getByLabel('计划对照').check();
  await expect(face.locator('[data-kind=plan]')).toHaveCount(1);
  await expect(page.locator('.dial-plans')).toContainText('未关联记录');
  await expect(page.locator('.dial-summary')).toContainText('累计投入1 小时');
  await page.screenshot({
    path: info.outputPath('home-desktop.png'),
    fullPage: true,
  });
});

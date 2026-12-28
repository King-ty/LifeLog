import { test, expect } from '@playwright/test';
import {
  openApp,
  button,
  addManualEntry,
  expectNoHorizontalOverflow,
} from './helpers';

test('手机首页计时器置顶，日分布与日程调整顺序和折叠后重开保留偏好', async ({
  page,
}) => {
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
  expect(await top(card)).toBeLessThan(await top(daily));
  expect(await top(daily)).toBeLessThan(await top(agenda));
  await expectNoHorizontalOverflow(page);
  await page.getByLabel('正在做什么').fill('在路上');
  await button(page, '开始计时').click();
  await expect(button(page, '结束计时')).toBeVisible();
  await button(page, '调整首页布局').click();
  await button(page, '上移即将开始的日程').click();
  await button(page, '隐藏时间轴').click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: '完成', exact: true })
    .click();
  await button(page, '即将开始的日程').click();
  await page.reload();
  await expect(button(page, '即将开始的日程')).toHaveAttribute(
    'aria-expanded',
    'false',
  );
  await expect(page.locator('.timeline-panel')).toHaveCount(0);
  await expect(page.getByLabel('正在做什么')).toHaveValue('在路上');
  expect(await top(agenda)).toBeLessThan(await top(daily));
  await expectNoHorizontalOverflow(page);
  await button(page, '调整首页布局').click();
  await button(page, '恢复默认布局').click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: '完成', exact: true })
    .click();
  await expect(page.locator('.timeline-panel')).toBeVisible();
});

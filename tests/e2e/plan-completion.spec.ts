import { expect, test } from '@playwright/test';
import { button, TEST_TODAY } from './helpers';
import { exported, loadPlans, scheduledWorkspace } from './plan-scenarios';

test('计划一小时，首段 45 分钟，关闭提示后可继续，第二次明确确认才完成', async ({
  page,
}, info) => {
  const w = scheduledWorkspace(['分段整理'], '02:00', '03:00');
  await loadPlans(page, w);
  const set = (hm: string) =>
    page.clock.setFixedTime(new Date(TEST_TODAY + 'T' + hm + ':00+08:00'));
  const start = async () => {
    await button(page, '日历').click();
    await page.locator('.cal-event.is-plan', { hasText: '分段整理' }).click();
    await page
      .getByRole('dialog')
      .getByRole('button', { name: '开始计时' })
      .click();
    await expect(button(page, '结束计时')).toBeVisible();
  };
  const end = async () => {
    await button(page, '结束计时').click();
    await expect(page.locator('.notice-floating')).toContainText('分段整理');
    await expect(page.locator('.complete-segment')).toBeVisible();
  };
  await set('10:01');
  await start();
  await set('10:46');
  await end();
  await page.screenshot({ path: info.outputPath('saved-segment.png') });
  await button(page, '关闭提示').click();
  const first = await exported(page);
  expect(first.entries.length).toBe(1);
  expect(first.entries[0].planId).toBe(w.plans[0].id);
  expect(
    Date.parse(first.entries[0].endedAt!) -
      Date.parse(first.entries[0].startedAt),
  ).toBe(45 * 60000);
  expect(first.plans[0].outcome).toBeFalsy();
  await set('10:48');
  await start();
  await set('11:03');
  await end();
  await button(page, '标记完成').click();
  await expect(page.locator('.complete-segment')).toBeHidden();
  const final = await exported(page);
  expect(final.plans[0].outcome?.status).toBe('completed');
  expect(final.entries.map((e) => e.planId)).toEqual([
    w.plans[0].id,
    w.plans[0].id,
  ]);
  expect(final.entries).toContainEqual(first.entries[0]);
});

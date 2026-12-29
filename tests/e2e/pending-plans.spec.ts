import { expect, test } from '@playwright/test';
import { addEntry, uid } from '../../lib/core';
import { button, expectNoHorizontalOverflow, TEST_TODAY } from './helpers';
import { exported, loadPlans, scheduledWorkspace } from './plan-scenarios';

test('每日回顾逐项确认，补记、关联、完成、改期、跳过可独立处理', async ({
  page,
}, info) => {
  const w = scheduledWorkspace(
    ['补记提纲', '关联阅读', '确认提交', '改期午间', '跳过归档'],
    '01:00',
    '01:20',
  );
  const before = addEntry(
    w,
    {
      description: '已有的读书记录',
      startedAt: TEST_TODAY + 'T00:11:00Z',
      endedAt: TEST_TODAY + 'T00:29:00Z',
      timeZone: 'Asia/Shanghai',
    },
    uid(),
  );
  await loadPlans(page, w);
  const nav = () =>
    page
      .locator('.sidebar-nav')
      .getByRole('button', { name: '每日回顾' })
      .click();
  await nav();
  const section = page.locator('.pending-plans');
  const row = (name: string) => section.locator('article', { hasText: name });
  const act = (name: string, action: string) =>
    row(name).getByRole('button', { name: action, exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(section.locator('article')).toHaveCount(5);
  await expectNoHorizontalOverflow(page);
  await section.screenshot({ path: info.outputPath('daily-actions.png') });
  await act('关联阅读', '关联已有记录');
  await row('关联阅读')
    .getByRole('button', { name: /已有的读书记录/ })
    .click();
  await expect(row('关联阅读')).toHaveCount(0);
  await act('确认提交', '标记完成');
  await expect(row('确认提交')).toHaveCount(0);
  await act('跳过归档', '跳过');
  await expect(row('跳过归档')).toHaveCount(0);
  await act('改期午间', '改期');
  await expect(dialog.getByLabel('做什么')).toHaveValue('改期午间');
  await dialog.getByLabel('开始时间：时间').fill('12:00');
  await dialog.getByRole('button', { name: '保存日程' }).click();
  await expect(dialog).toBeHidden();
  await expect(row('改期午间')).toHaveCount(0);
  await act('补记提纲', '补记实际');
  await expect(dialog.getByLabel('做了什么')).toHaveValue('补记提纲');
  await expect(dialog.getByLabel('开始时间', { exact: true })).toHaveValue(
    TEST_TODAY + 'T09:00',
  );
  await button(page, '保存记录').click();
  await expect(dialog).toBeHidden();
  await expect(section).toBeHidden();
  const result = await exported(page);
  expect(result.entries).toHaveLength(2);
  expect(result.entries.find((e) => e.id === before.id)).toMatchObject({
    startedAt: before.startedAt,
    endedAt: before.endedAt,
    description: before.description,
    planId: w.plans[1].id,
  });
  expect(result.entries.find((e) => e.id !== before.id)?.planId).toBe(
    w.plans[0].id,
  );
  const outcome = (index: number) =>
    result.plans.find((p) => p.id === w.plans[index].id)!;
  expect(outcome(2).outcome?.status).toBe('completed');
  expect(outcome(4).outcome?.status).toBe('skipped');
  expect(outcome(3).schedule).toMatchObject({
    start: TEST_TODAY + 'T04:00:00.000Z',
  });
  expect(outcome(0).outcome).toBeFalsy();
  await nav();
  await expect(section).toHaveCount(0);
});

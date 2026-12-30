import { test, expect } from '@playwright/test';
import {
  button,
  fillDialogDateTime,
  TEST_TODAY,
  expectNoHorizontalOverflow,
} from './helpers';
import {
  scheduledWorkspace,
  loadPlans,
  exported,
  home,
} from './plan-scenarios';

test('计时可从多个相交日程选择，解除关联不影响计时和描述', async ({
  page,
}, info) => {
  const w = scheduledWorkspace(['画结构图', '校对示例']);
  await loadPlans(page, w);
  await page.getByLabel('正在做什么').fill('保留此描述');
  await page
    .locator('.common-grid')
    .getByRole('button', { name: '工作', exact: true })
    .first()
    .click();
  await button(page, '开始计时').click();
  const choices = page.locator('.plan-suggestions');
  await expect(choices).toContainText('画结构图');
  await expect(choices).toContainText('校对示例');
  await expectNoHorizontalOverflow(page);
  await page.screenshot({ path: info.outputPath('plan-link.png') });
  await choices.getByRole('button', { name: /校对示例/ }).click();
  await expect(button(page, '解除关联')).toBeVisible();
  const before = await exported(page);
  expect(before.entries[0]).toMatchObject({
    description: '保留此描述',
    endedAt: null,
    planId: w.plans[1].id,
  });
  await home(page);
  await button(page, '解除关联').click();
  await expect(button(page, '解除关联')).toBeHidden();
  await expect(choices).toBeHidden();
  const after = await exported(page);
  expect(after.entries[0]).toMatchObject({
    id: before.entries[0].id,
    description: '保留此描述',
    endedAt: null,
    startedAt: before.entries[0].startedAt,
    planId: null,
  });
});
test('忽略本次推荐，编辑时再关联，补记时间不随日程变化', async ({ page }) => {
  const w = scheduledWorkspace(['复盘提纲']);
  await loadPlans(page, w);
  await button(page, '补记').first().click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('做了什么').fill('整理小节');
  await fillDialogDateTime(page, '开始时间', TEST_TODAY + 'T09:42');
  await fillDialogDateTime(page, '结束时间', TEST_TODAY + 'T09:49');
  await dialog
    .locator('.common-grid')
    .getByRole('button', { name: '工作', exact: true })
    .click();
  await expect(dialog.locator('.plan-suggestions')).toContainText('复盘提纲');
  await button(page, '忽略这次建议').click();
  await expect(dialog.locator('.plan-suggestions')).toBeHidden();
  await button(page, '保存记录').click();
  await expect(dialog).toBeHidden();
  const before = await exported(page);
  expect(before.entries[0].planId).toBeNull();
  await button(page, '所有记录').click();
  await page
    .getByRole('row', { name: /整理小节/ })
    .getByRole('button', { name: '编辑记录' })
    .click();
  await dialog
    .locator('.plan-suggestions')
    .getByRole('button', { name: /复盘提纲/ })
    .click();
  await expect(dialog.getByLabel('做了什么')).toHaveValue('整理小节');
  await button(page, '保存记录').click();
  await expect(dialog).toBeHidden();
  const after = await exported(page);
  expect(after.entries[0]).toMatchObject({
    id: before.entries[0].id,
    description: '整理小节',
    endedAt: before.entries[0].endedAt,
    startedAt: before.entries[0].startedAt,
    planId: w.plans[0].id,
  });
});

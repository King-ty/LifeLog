import { expect, test } from '@playwright/test';
import { addEntry, createWorkspace, uid } from '../../lib/core';
import { button, TEST_TODAY } from './helpers';
import { exported, loadPlans } from './plan-scenarios';
import { reminderSettings, syntheticNotifications } from './reminder-device';

test.use({ serviceWorkers: 'block' });
test('超时只提醒，分类覆盖与三种操作各自指向一项计时', async ({
  page,
}, info) => {
  await syntheticNotifications(page);
  const w = createWorkspace();
  const add = (description: string, hm: string, category: number) =>
    addEntry(
      w,
      {
        description,
        source: 'timer',
        categoryId: w.categories[category].id,
        startedAt: TEST_TODAY + 'T' + hm + ':00Z',
        endedAt: null,
        timeZone: 'Asia/Shanghai',
      },
      uid(),
    );
  const keep = add('继续第一项', '01:19', 1),
    stop = add('结束第二项', '01:50', 0),
    edit = add('修正第三项', '01:11', 2),
    early = add('保持原样', '01:50', 1);
  await loadPlans(page, w);
  await reminderSettings(page);
  const toggle = page.getByRole('switch', { name: '超时提醒' });
  await expect(toggle).not.toBeChecked();
  await toggle.click();
  await page.getByLabel('默认时长（分钟）').fill('30');
  await page.getByLabel('添加分类规则').selectOption({ label: '工作' });
  await page.getByLabel('工作时长（分钟）').fill('5');
  await button(page, '保存超时设置').click();
  await expect(page.getByText('超时设置已保存到本机')).toBeVisible();
  await button(page, '返回提醒').click();
  const rows = page.locator('.reminder-row');
  await expect(rows).toHaveCount(3);
  await expect(page.getByRole('dialog')).not.toContainText('保持原样');
  await page
    .getByRole('dialog')
    .screenshot({ path: info.outputPath('timer-actions.png') });
  const select = (text: string, name: string) =>
    rows
      .filter({ hasText: text })
      .getByRole('button', { name, exact: true })
      .click();
  await select('继续第一项', '继续计时');
  await expect(rows).toHaveCount(2);
  await select('结束第二项', '结束计时');
  await expect(page.getByRole('dialog')).toBeHidden();
  await page
    .locator('.top-actions')
    .getByRole('button', { name: /提醒/ })
    .click();
  await expect(rows).toHaveCount(1);
  await select('修正第三项', '修改结束时间');
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByLabel('做了什么')).toHaveValue('修正第三项');
  await dialog
    .getByLabel('结束时间', { exact: true })
    .fill(TEST_TODAY + 'T09:40');
  await dialog.getByRole('checkbox', { name: /允许重叠记录/ }).check();
  await button(page, '保存记录').click();
  await expect(dialog).toBeHidden();
  const saved = await exported(page);
  const end = (id: string) => saved.entries.find((e) => e.id === id)!.endedAt;
  expect(end(keep.id)).toBeNull();
  expect(end(early.id)).toBeNull();
  expect(end(stop.id)).toContain(TEST_TODAY + 'T02:');
  expect(end(edit.id)).toBe(TEST_TODAY + 'T01:40:00.000Z');
  expect(JSON.stringify(saved)).not.toContain('overtime');
});

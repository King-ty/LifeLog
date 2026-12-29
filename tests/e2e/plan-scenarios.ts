import { expect, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { createWorkspace, uid, type Workspace } from '../../lib/core';
import { addPlan } from '../../lib/plans';
import { button, openApp, TEST_TODAY } from './helpers';

export function scheduledWorkspace(
  titles: string[],
  from = '01:30',
  to = '02:30',
) {
  const workspace = createWorkspace();
  const device = uid();
  for (const title of titles)
    addPlan(
      workspace,
      {
        title,
        categoryId: workspace.categories[0].id,
        schedule: {
          kind: 'timed',
          start: TEST_TODAY + 'T' + from + ':00Z',
          end: TEST_TODAY + 'T' + to + ':00Z',
          timeZone: 'Asia/Shanghai',
        },
      },
      device,
    );
  return workspace;
}

export async function home(page: Page) {
  await page
    .locator('.sidebar-nav')
    .getByRole('button', { name: '今天', exact: true })
    .click();
  await expect(page.locator('.timer-clock').first()).toBeVisible();
}
export async function loadPlans(page: Page, workspace: Workspace) {
  await openApp(page);
  await button(page, '数据与设置').click();
  await page.locator('input[type="file"]').setInputFiles({
    name: 'synthetic.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(workspace)),
  });
  const dialog = page.getByRole('alertdialog');
  await dialog.getByRole('button', { name: '备份并继续' }).click();
  await expect(dialog).toBeHidden();
  await home(page);
}
export async function exported(page: Page): Promise<Workspace> {
  await button(page, '数据与设置').click();
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    button(page, '导出备份').click(),
  ]);
  return JSON.parse(await readFile(await file.path(), 'utf8')).workspace;
}

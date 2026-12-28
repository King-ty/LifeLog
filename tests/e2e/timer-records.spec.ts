import { expect, test } from '@playwright/test';
import {
  addManualEntry,
  button,
  clockSeconds,
  openApp,
  readClockSeconds,
  setRecordMode,
  waitForMidMinute,
} from './helpers';

test.describe('计时与记录', () => {
  test('计时从 0 起跳、短计时弹窗定格，继续后可保留实际时长', async ({
    page,
  }) => {
    await openApp(page);
    await waitForMidMinute(page);
    await page.getByLabel('正在做什么').fill('晨间专注');
    await button(page, '开始计时').click();
    await expect(button(page, '结束计时')).toBeVisible();
    expect(await readClockSeconds(page)).toBeLessThanOrEqual(2);

    await page.waitForTimeout(1200);
    await button(page, '结束计时').click();
    const dialog = page.getByRole('alertdialog');
    await expect(dialog.getByText('记录时间太短')).toBeVisible();
    const frozen = await page.locator('.timer-clock').innerText();
    await page.waitForTimeout(2200);
    expect(await page.locator('.timer-clock').innerText()).toBe(frozen);

    await dialog.getByRole('button', { name: '继续计时' }).click();
    await expect(dialog).toBeHidden();
    await expect
      .poll(async () =>
        clockSeconds(await page.locator('.timer-clock').innerText()),
      )
      .toBeGreaterThan(clockSeconds(frozen));

    await button(page, '结束计时').click();
    await dialog.getByRole('button', { name: '保留实际时长' }).click();
    await expect(button(page, '开始计时')).toBeVisible();

    await button(page, '所有记录').click();
    const row = page.getByRole('row', { name: /晨间专注/ });
    await expect(row).toContainText('不足 1 分钟');
    await expect(row).not.toContainText('秒');
  });

  test('放弃短计时后不计入记录，再次计时重新从 0 起跳', async ({ page }) => {
    await openApp(page);
    await waitForMidMinute(page);
    await button(page, '开始计时').click();
    await page.waitForTimeout(1500);
    await button(page, '结束计时').click();
    await page
      .getByRole('alertdialog')
      .getByRole('button', { name: '放弃记录' })
      .click();
    await expect(page.getByText('已放弃这段不足 1 分钟的计时')).toBeVisible();

    await waitForMidMinute(page);
    await button(page, '开始计时').click();
    await expect(button(page, '结束计时')).toBeVisible();
    expect(await readClockSeconds(page)).toBeLessThanOrEqual(2);
    await button(page, '结束计时').click();
    await page
      .getByRole('alertdialog')
      .getByRole('button', { name: '放弃记录' })
      .click();
    await expect(button(page, '开始计时')).toBeVisible();

    await button(page, '所有记录').click();
    await expect(page.locator('table tbody tr')).toHaveCount(0);
  });

  test('模态弹窗打开时浮动提示仍在可访问树中且可关闭', async ({ page }) => {
    await openApp(page);
    await waitForMidMinute(page);
    await button(page, '开始计时').click();
    await page.waitForTimeout(1200);
    await button(page, '结束计时').click();
    await page
      .getByRole('alertdialog')
      .getByRole('button', { name: '放弃记录' })
      .click();
    const notice = page
      .getByRole('status')
      .filter({ hasText: '已放弃这段不足 1 分钟的计时' });
    await expect(notice).toBeVisible();

    await button(page, '补记').first().click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await expect(notice).toBeVisible();
    expect(
      await notice.evaluate((el) => !el.closest('[aria-hidden="true"]')),
    ).toBe(true);
    await page
      .locator('.notice-floating button[aria-label="关闭提示"]')
      .click();
    await expect(notice).toBeHidden();
  });

  test('补记拒绝零时长、重叠需确认后才保存', async ({ page }) => {
    await openApp(page);
    await button(page, '补记').first().click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('做了什么').fill('阅读论文');
    await dialog
      .getByLabel('开始时间', { exact: true })
      .fill('2026-09-18T09:00');
    await dialog
      .getByLabel('结束时间', { exact: true })
      .fill('2026-09-18T09:00');
    await dialog.getByRole('button', { name: '保存记录' }).click();
    await expect(dialog.locator('.form-error')).toContainText(
      '结束时间必须晚于开始时间',
    );

    await dialog
      .getByLabel('结束时间', { exact: true })
      .fill('2026-09-18T09:30');
    await dialog.getByRole('button', { name: '保存记录' }).click();
    await expect(dialog).toBeHidden();

    await button(page, '补记').first().click();
    await dialog.getByLabel('做了什么').fill('查阅资料');
    await dialog
      .getByLabel('开始时间', { exact: true })
      .fill('2026-09-18T09:15');
    await dialog
      .getByLabel('结束时间', { exact: true })
      .fill('2026-09-18T09:45');
    await dialog.getByRole('button', { name: '保存记录' }).click();
    await expect(dialog.locator('.form-error')).toContainText(
      '这段时间已有记录',
    );
    await expect(page.locator('.notice.error')).toHaveCount(0);
    await dialog.getByRole('checkbox', { name: /允许重叠记录/ }).check();
    await dialog.getByRole('button', { name: '保存记录' }).click();
    await expect(dialog).toBeHidden();

    await button(page, '所有记录').click();
    await expect(page.locator('table tbody tr')).toHaveCount(2);
    await expect(page.getByRole('row', { name: /阅读论文/ })).toContainText(
      '30 分钟',
    );
    await expect(page.getByRole('row', { name: /查阅资料/ })).toContainText(
      '30 分钟',
    );
  });

  test('编辑记录、删除进回收站并恢复', async ({ page }) => {
    await openApp(page);
    await addManualEntry(page, {
      text: '写周报',
      start: '2026-09-18T10:00',
      end: '2026-09-18T10:30',
    });
    await button(page, '所有记录').click();
    const row = page.getByRole('row', { name: /写周报/ });
    await row.getByRole('button', { name: '编辑记录' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('做了什么').fill('写周报（已修改）');
    await dialog.getByRole('button', { name: '保存记录' }).click();
    await expect(dialog).toBeHidden();
    await expect(
      page.getByRole('row', { name: /写周报（已修改）/ }),
    ).toBeVisible();

    await page
      .getByRole('row', { name: /写周报（已修改）/ })
      .getByRole('button', { name: '删除记录' })
      .click();
    await expect(page.locator('table tbody tr')).toHaveCount(0);

    await setRecordMode(page, '回收站');
    await page
      .getByRole('row', { name: /写周报（已修改）/ })
      .getByRole('button', { name: '恢复记录' })
      .click();
    await expect(page.getByText('记录已恢复')).toBeVisible();

    await setRecordMode(page, '全部记录');
    await expect(
      page.getByRole('row', { name: /写周报（已修改）/ }),
    ).toBeVisible();
  });

  test('批量整理修改分类，合并相邻记录为一条', async ({ page }) => {
    await openApp(page);
    await addManualEntry(page, {
      text: '查资料',
      start: '2026-09-18T13:00',
      end: '2026-09-18T13:20',
    });
    await addManualEntry(page, {
      text: '查资料',
      start: '2026-09-18T13:20',
      end: '2026-09-18T13:40',
    });
    await button(page, '所有记录').click();
    await button(page, '选择当前显示记录（最多 100 条）').click();
    await button(page, '批量整理').click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByText('批量整理')).toBeVisible();
    await dialog.getByRole('combobox', { name: '修改分类' }).click();
    await page.getByRole('option', { name: '学习', exact: true }).click();
    await dialog.getByRole('button', { name: '确认整理' }).click();
    await expect(dialog).toBeHidden();
    await expect(page.locator('table tbody tr')).toHaveCount(2);
    await expect(
      page.locator('table tbody tr').filter({ hasText: '学习' }),
    ).toHaveCount(2);

    await button(page, '选择当前显示记录（最多 100 条）').click();
    await button(page, '合并记录').click();
    await expect(dialog.getByText('合并记录')).toBeVisible();
    await dialog.getByRole('button', { name: '确认整理' }).click();
    await expect(dialog).toBeHidden();
    await expect(page.locator('table tbody tr')).toHaveCount(1);
    await expect(page.locator('table tbody tr').first()).toContainText(
      '40 分钟',
    );
  });
});

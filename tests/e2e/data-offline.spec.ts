import { readArchive } from '../../lib/archive-backup';
import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { addManualEntry, button, openApp } from './helpers';

test.describe('数据与离线', () => {
  test('记录与随手记在刷新后保留', async ({ page }) => {
    await openApp(page);
    await addManualEntry(page, {
      text: '持久化测试记录',
      start: '2026-09-18T14:00',
      end: '2026-09-18T14:45',
    });
    await button(page, '每日随手记').click();
    await page.getByLabel('随手记内容').fill('今天想到的一个点子');
    await button(page, '保存一条').click();
    await expect(page.getByText(/随手记已保存到本机/)).toBeVisible();

    await page.reload();
    await button(page, '每日随手记').click();
    await expect(page.getByText('今天想到的一个点子')).toBeVisible();
    await button(page, '所有记录').click();
    await expect(
      page.getByRole('row', { name: /持久化测试记录/ }),
    ).toContainText('45 分钟');
  });

  test('导出 ZIP 和 CSV，删除记录后通过 ZIP 备份恢复', async ({ page }) => {
    await openApp(page);
    await addManualEntry(page, {
      text: '备份恢复测试',
      start: '2026-09-18T15:00',
      end: '2026-09-18T16:00',
    });
    await button(page, '数据与设置').click();

    const [zipDownload] = await Promise.all([
      page.waitForEvent('download'),
      button(page, '导出备份').click(),
    ]);
    expect(zipDownload.suggestedFilename()).toMatch(/\.zip$/);
    const backupBytes = await readFile(await zipDownload.path());
    const parsed = await readArchive(new Blob([new Uint8Array(backupBytes)]));
    expect(parsed.workspace.manifest.format).toBe('timelog');
    expect(
      parsed.workspace.entries.some((e) => e.description === '备份恢复测试'),
    ).toBe(true);

    const [csvDownload] = await Promise.all([
      page.waitForEvent('download'),
      button(page, '导出 CSV').click(),
    ]);
    const csvText = await readFile(await csvDownload.path(), 'utf8');
    expect(csvText).toContain('备份恢复测试');

    await button(page, '所有记录').click();
    await page
      .getByRole('row', { name: /备份恢复测试/ })
      .getByRole('button', { name: '删除记录' })
      .click();
    await expect(page.locator('table tbody tr')).toHaveCount(0);

    await button(page, '数据与设置').click();
    await page.locator('input[type="file"]').setInputFiles({
      name: zipDownload.suggestedFilename(),
      mimeType: 'application/zip',
      buffer: backupBytes,
    });
    const confirm = page.getByRole('alertdialog');
    await expect(confirm.getByText('恢复这份备份？')).toBeVisible();
    // Importing downloads a safety copy of the current workspace first.
    const [safetyCopy] = await Promise.all([
      page.waitForEvent('download'),
      confirm.getByRole('button', { name: '导出备份并恢复' }).click(),
    ]);
    expect(safetyCopy.suggestedFilename()).toContain('before-import');
    const safety = await readArchive(
      new Blob([new Uint8Array(await readFile(await safetyCopy.path()))]),
    );
    expect(safety.workspace.entries[0].deletedAt).toBeTruthy();
    await confirm.getByRole('button', { name: '已保存，继续' }).click();
    await expect(confirm).toBeHidden();

    await button(page, '所有记录').click();
    await expect(page.getByRole('row', { name: /备份恢复测试/ })).toContainText(
      '1 小时',
    );
  });

  test('断网时仍能计时并在离线刷新后保留，恢复联网后页面正常', async ({
    page,
    context,
  }) => {
    await openApp(page);
    // Wait until the service worker controls the page so offline reload works.
    await page.waitForFunction(async () => {
      if (!('serviceWorker' in navigator)) return false;
      await navigator.serviceWorker.ready;
      return !!navigator.serviceWorker.controller;
    });

    await context.setOffline(true);
    await page.getByLabel('正在做什么').fill('断网计时');
    await button(page, '开始计时').click();
    await expect(button(page, '结束计时')).toBeVisible();
    await button(page, '结束计时').click();
    await page
      .getByRole('alertdialog')
      .getByRole('button', { name: '保留实际时长' })
      .click();
    await expect(button(page, '开始计时')).toBeVisible();

    await page.reload();
    await expect(page.locator('.timer-clock')).toBeVisible();
    await button(page, '所有记录').click();
    await expect(page.getByRole('row', { name: /断网计时/ })).toContainText(
      '1 分钟',
    );

    await context.setOffline(false);
    await page.reload();
    await button(page, '所有记录').click();
    await expect(page.getByRole('row', { name: /断网计时/ })).toBeVisible();
  });
});

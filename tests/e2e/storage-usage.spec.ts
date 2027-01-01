import { readFile } from 'node:fs/promises';
import { test, expect } from '@playwright/test';
import {
  openApp,
  button,
  addManualEntry,
  expectNoHorizontalOverflow,
} from './helpers';

test('设置分列本机数据、缓存和备份，清理后断网仍可打开旧记录', async ({
  page,
  context,
}, info) => {
  await openApp(page);
  await addManualEntry(page, {
    text: '留在本机的旧记录',
    start: '2012-03-01T10:00',
    end: '2012-03-01T11:00',
  });
  await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open('timeflow-github-cache-v1', 1);
      req.onupgradeneeded = () => req.result.createObjectStore('cache');
      req.onerror = () => reject(req.error);
      req.onsuccess = () => resolve(req.result);
    });
    const tx = db.transaction('cache', 'readwrite');
    tx.objectStore('cache').put(
      { key: 'synthetic', blobs: [['body-id', 'cache'.repeat(400)]] },
      'snapshot',
    );
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error);
    });
    db.close();
  });
  await page
    .locator('.sidebar-nav')
    .getByRole('button', { name: '数据与设置', exact: true })
    .click();
  const storage = page.getByRole('region', { name: '存储空间用量' });
  const values = storage.locator('dd');
  await expect(values).toHaveCount(3);
  // 2,000 UTF-16 characters plus the 7-byte object ID.
  await expect(values.nth(1)).toHaveText('3.9 KiB');
  await context.setOffline(true);
  await button(page, '完整检查').click();
  await expect(values.nth(0)).toHaveText(/[0-9] (?:B|KiB|MiB)$/);
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    button(page, '导出 CSV').click(),
  ]);
  expect(await readFile(await file.path(), 'utf8')).toContain(
    '留在本机的旧记录',
  );
  await context.setOffline(false);
  const data = await values.nth(0).innerText(),
    backups = await values.nth(2).innerText();
  await button(page, '清理缓存').click();
  await expect(values.nth(1)).toHaveText('0 B');
  await expect(values.nth(0)).toHaveText(data);
  await expect(values.nth(2)).toHaveText(backups);
  await expect(storage.locator('output')).toContainText('已清理');
  await page.setViewportSize({ width: 360, height: 780 });
  await storage.scrollIntoViewIfNeeded();
  await expectNoHorizontalOverflow(page);
  await storage.screenshot({ path: info.outputPath('local-storage.png') });
  await page.setViewportSize({ width: 1200, height: 810 });
  await context.setOffline(true);
  await button(page, '全局搜索').last().click();
  await page.getByRole('searchbox').fill('留在本机的旧记录');
  await page.locator('.workspace-search-result').click();
  await expect(page.getByLabel('做了什么')).toHaveValue('留在本机的旧记录');
});

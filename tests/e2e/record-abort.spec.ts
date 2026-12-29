import { expect, test } from '@playwright/test';
import { button, openApp } from './helpers';

test('结束计时写入中断时提示失败，重开后仍可结束原计时', async ({ page }) => {
  const faults: string[] = [];
  page.on('pageerror', (error) => faults.push(error.name));
  await openApp(page);
  const start = button(page, '开始计时').first();
  const stop = button(page, '结束计时').first();
  await start.click();
  await expect(stop).toBeVisible();
  await page.clock.fastForward(65000);
  await page.evaluate(() => {
    // A successful request still belongs to an uncommitted transaction.
    const put = Object.getOwnPropertyDescriptor(IDBObjectStore.prototype, 'put')
      ?.value as IDBObjectStore['put'];
    IDBObjectStore.prototype.put = function (...args) {
      const write = put.apply(this, args);
      if (this.name === 'entries') {
        IDBObjectStore.prototype.put = put;
        write.addEventListener('success', () => this.transaction.abort());
      }
      return write;
    };
  });
  await stop.click();
  await expect(
    page.getByText('保存失败：本机存储不足或事务被中断').first(),
  ).toBeVisible();
  await expect(stop).toBeVisible();
  await page.reload();
  await expect(stop).toBeVisible();
  await stop.click();
  await expect(start).toBeVisible();
  await page.reload();
  await expect(start).toBeVisible();
  expect(faults).toEqual([]);
});

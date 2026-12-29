// Run after "npm run build" via "node --experimental-strip-types
// scripts/verify-archive.mjs --browser". Disposable Chromium profile only.
import { preview } from 'vite';
import { chromium } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { readArchive } from '../lib/archive-backup.ts';

export async function verifyBrowserArchive({ file, count, hash, checksum }) {
  const browser = await chromium.launch({ headless: true });
  let server;
  try {
    server = await preview({
      preview: { host: '127.0.0.1', port: 0, open: false },
      logLevel: 'error',
    });
    const address = server.httpServer.address();
    assert.ok(address && typeof address === 'object');
    const page = await browser.newPage({
      locale: 'zh-CN',
      timezoneId: 'Asia/Shanghai',
      serviceWorkers: 'block',
    });
    page.setDefaultTimeout(300000);
    page.on('pageerror', (e) => console.error(e.name));
    page.on('crash', () => console.error('chromium renderer exited'));
    const button = (name) => page.getByRole('button', { name, exact: true });
    const start = performance.now();
    const times = {};
    function mark(step) {
      times[step] = Math.round(performance.now() - start);
      console.log(step, times[step]);
    }
    const response = await page.goto('http://127.0.0.1:' + address.port + '/');
    assert.equal(response?.status(), 200);
    await button('数据与设置').click({ timeout: 15000 });
    mark('open');
    await page.locator('input[type=file]').setInputFiles(file);
    mark('selected');
    const dialog = page.getByRole('alertdialog');
    await dialog.getByRole('button', { name: '直接恢复' }).waitFor();
    assert.ok(
      (await dialog.innerText()).replaceAll(',', '').includes(String(count)),
    );
    mark('preview');
    await dialog.getByRole('button', { name: '直接恢复' }).click();
    await dialog.waitFor({ state: 'hidden' });
    await button('导出备份').waitFor();
    mark('replace');
    await page.reload();
    await button('数据与设置').click();
    const [download] = await Promise.all([
      page.waitForEvent('download', { timeout: 300000 }),
      button('导出备份').click(),
    ]);
    const path = await download.path();
    mark('exportAfterReload');
    const result = await readArchive(new Blob([await readFile(path)]));
    assert.equal(result.workspace.entries.length, count);
    assert.equal(checksum(result.workspace.entries), hash);
    console.log('Browser archive round trip verified', count);
  } finally {
    await browser.close();
    if (server) {
      server.httpServer.closeAllConnections();
      server.httpServer.close();
    }
  }
}

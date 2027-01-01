import { expect, test } from '@playwright/test';
import { addManualEntry, button, openApp } from './helpers';

test('使用相对地址加载可缓存的 Wasm 核心', async ({ page }) => {
  const response = page.waitForResponse((r) => r.url().endsWith('.wasm'));
  await openApp(page);
  const wasm = await response;
  expect(wasm.ok()).toBeTruthy();
  expect(new URL(wasm.url()).origin).toBe(new URL(page.url()).origin);
  const installed = await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.ready;
    const response = await fetch(
      new URL('lifelog-build.json', registration.scope),
    );
    const manifest: { files: { path: string }[] } = await response.json();
    const file = manifest.files.find((file) => file.path.endsWith('.wasm'));
    if (!file) return false;
    return !!(await caches.match(new URL(file.path, registration.scope)));
  });
  expect(installed).toBeTruthy();
});

test('浏览器禁止 Wasm 时仍可记录并统计投入', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'WebAssembly', { value: undefined });
  });
  await openApp(page);
  await addManualEntry(page, {
    text: '合成时段',
    start: '2026-09-21T00:00',
    end: '2026-09-21T06:00',
  });
  await button(page, '分类占比').click();
  await expect(page.locator('.ranking .rank-row').first()).toContainText(
    '25.0%',
  );
});

import { expect, type Page, test } from '@playwright/test';
import { addManualEntry, button, openApp } from './helpers';

async function recordAndCheckShare(page: Page) {
  await addManualEntry(page, {
    text: '合成时段',
    start: '2026-09-21T00:00',
    end: '2026-09-21T06:00',
  });
  await button(page, '分类占比').click();
  await expect(page.locator('.ranking .rank-row').first()).toContainText(
    '25.0%',
  );
}

test('使用相对地址加载可缓存的 Wasm 核心', async ({ page }) => {
  // Observe the real module in this isolated page. A successful download or
  // an entry in Cache Storage alone does not show which rules handled a write.
  await page.addInitScript(() => {
    const calls = new Set<string>();
    Object.defineProperty(window, 'observedCoreCalls', { value: calls });
    const prototype = WebAssembly.Instance.prototype;
    const descriptor = Object.getOwnPropertyDescriptor(prototype, 'exports');
    Object.defineProperty(prototype, 'exports', {
      ...descriptor,
      get() {
        if (!descriptor?.get) throw new Error('WebAssembly.Instance.exports');
        const raw = descriptor.get.call(this) as WebAssembly.Exports;
        if (!raw.lifelog_abi) return raw;
        const observed = { ...raw };
        for (const name of [
          'replica_archive_page',
          'clock_parse',
          'rule_run',
          'coverage_begin',
        ]) {
          const run = raw[name];
          if (typeof run !== 'function') continue;
          observed[name] = (...args: unknown[]) => {
            const result = Reflect.apply(run, undefined, args);
            calls.add(name);
            return result;
          };
        }
        return observed;
      },
    });
  });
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

  // Discard startup probes. The following calls must come from user actions.
  const observed = () =>
    page.evaluate(() =>
      Array.from(Reflect.get(window, 'observedCoreCalls') as Set<string>),
    );
  await expect.poll(observed).toContain('replica_archive_page');
  await page.evaluate(() =>
    (Reflect.get(window, 'observedCoreCalls') as Set<string>).clear(),
  );
  await recordAndCheckShare(page);
  expect(await observed()).toEqual(
    expect.arrayContaining(['rule_run', 'clock_parse', 'coverage_begin']),
  );
});

test('浏览器禁止 Wasm 时仍可记录并统计投入', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'WebAssembly', { value: undefined });
  });
  await openApp(page);
  await recordAndCheckShare(page);
});

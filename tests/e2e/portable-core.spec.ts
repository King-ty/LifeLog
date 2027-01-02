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
        if (!raw.rule_prepare) return raw;
        const observed = { ...raw };
        let pointer = 0,
          length = 0;
        for (const name of ['rule_prepare', 'clock_parse', 'rule_run']) {
          const run = raw[name];
          if (typeof run !== 'function') continue;
          observed[name] = (...args: unknown[]) => {
            if (name === 'rule_run' && pointer && length) {
              const memory = raw.memory as WebAssembly.Memory;
              const text = new TextDecoder().decode(
                new Uint8Array(memory.buffer, pointer, length),
              );
              calls.add(JSON.parse(text).op);
            }
            const result = Reflect.apply(run, undefined, args);
            if (name === 'rule_prepare') {
              pointer = Number(result);
              length = Number(args[0]);
            }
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
  await expect.poll(observed).toContain('replicaPolicy');
  await expect.poll(observed).toContain('agendaPolicy');
  await page.evaluate(() =>
    (Reflect.get(window, 'observedCoreCalls') as Set<string>).clear(),
  );
  await recordAndCheckShare(page);
  expect(await observed()).toEqual(
    expect.arrayContaining([
      'rule_run',
      'clock_parse',
      'entryWrite',
      'coverage',
      'breakdown',
    ]),
  );
});

test('核心未就绪时拒绝打开工作区，重试加载后可正常记录', async ({ page }) => {
  await page.addInitScript(() => {
    if (sessionStorage.getItem('core-disabled')) return;
    sessionStorage.setItem('core-disabled', 'once');
    Object.defineProperty(window, 'WebAssembly', { value: undefined });
    IDBFactory.prototype.open = () => {
      sessionStorage.setItem('opened-before-core', 'yes');
      throw new Error('unexpected_storage_access');
    };
  });
  await page.clock.install({ time: new Date('2026-09-21T10:00:00+08:00') });
  await page.goto('/');
  await expect(page.getByRole('alert')).toContainText('无法加载 LifeLog 核心');
  await expect(page.locator('.timer-clock')).toHaveCount(0);
  expect(
    await page.evaluate(() => sessionStorage.getItem('opened-before-core')),
  ).toBeNull();
  await button(page, '重试').click();
  await expect(page.locator('.timer-clock').first()).toBeVisible();
  await recordAndCheckShare(page);
});

test('不完整的 Wasm 不会启动业务功能', async ({ page }) => {
  await page.route('**/*.wasm', (route) =>
    route.fulfill({
      contentType: 'application/wasm',
      // Valid empty module. Fetch and compilation succeed, ABI checks fail.
      body: Buffer.from([0, 97, 115, 109, 1, 0, 0, 0]),
    }),
  );
  await page.goto('/');
  await expect(page.getByRole('alert')).toContainText('无法加载 LifeLog 核心');
  await expect(button(page, '重试')).toBeEnabled();
  await expect(page.locator('.timer-clock')).toHaveCount(0);
});

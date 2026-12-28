import { expect, test } from '@playwright/test';
import {
  button,
  expectNoHorizontalOverflow,
  openApp,
  pickOption,
} from './helpers';

const nav = (page: import('@playwright/test').Page, label: string) =>
  page.locator('.sidebar-nav').getByRole('button', { name: label }).click();

const isDark = (page: import('@playwright/test').Page) =>
  page.evaluate(() => document.documentElement.classList.contains('dark'));

const themeColor = (page: import('@playwright/test').Page) =>
  page.evaluate(() =>
    document.querySelector('meta[name="theme-color"]')?.getAttribute('content'),
  );

test.describe('appearance theme', () => {
  test('follows the system scheme by default and reacts to OS changes', async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: 'dark' });
    await openApp(page);
    expect(await isDark(page)).toBe(true);
    expect(await themeColor(page)).toBe('#151a2b');

    await page.emulateMedia({ colorScheme: 'light' });
    await expect.poll(() => isDark(page)).toBe(false);
    expect(await themeColor(page)).toBe('#504bd6');
  });

  test('manual choice applies immediately and survives reload', async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: 'light' });
    await openApp(page);
    expect(await isDark(page)).toBe(false);

    await nav(page, '数据与设置');
    await expect(page.locator('[data-theme-settings]')).toBeVisible();
    await pickOption(page, '外观', '深色');
    expect(await isDark(page)).toBe(true);
    expect(await themeColor(page)).toBe('#151a2b');

    // Reload lands back on Today; the stored dark preference must still apply.
    await page.reload();
    await expect(page.locator('.timer-clock')).toBeVisible();
    expect(await isDark(page)).toBe(true);

    // Switching back to light overrides a dark OS preference too.
    await page.emulateMedia({ colorScheme: 'dark' });
    await nav(page, '数据与设置');
    await pickOption(page, '外观', '浅色');
    expect(await isDark(page)).toBe(false);
  });

  test('dark mode renders main workspaces without white surfaces or overflow', async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: 'dark' });
    await openApp(page);
    expect(await isDark(page)).toBe(true);

    for (const label of [
      '今天',
      '所有记录',
      '日历',
      '时间分析',
      '数据与设置',
    ]) {
      await nav(page, label);
      await expectNoHorizontalOverflow(page);
      const surfaces = await page.evaluate(() => {
        // Resolve any CSS color syntax (rgb, oklab, color-mix) via canvas.
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 1;
        const ctx = canvas.getContext('2d')!;
        const lum = (color: string) => {
          ctx.clearRect(0, 0, 1, 1);
          ctx.fillStyle = color;
          ctx.fillRect(0, 0, 1, 1);
          const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
          if (a < 250) return 0; // translucent overlays are not solid surfaces
          return 0.2126 * r + 0.7152 * g + 0.0722 * b;
        };
        const body = getComputedStyle(document.body).backgroundColor;
        const brightPanels = [...document.querySelectorAll('main *')].filter(
          (node) => {
            const style = getComputedStyle(node);
            const rect = node.getBoundingClientRect();
            if (rect.width < 40 || rect.height < 20) return false;
            if (style.visibility === 'hidden' || style.display === 'none')
              return false;
            const bg = style.backgroundColor;
            if (!bg || bg === 'rgba(0, 0, 0, 0)') return false;
            return lum(bg) > 235;
          },
        ).length;
        return { bodyLum: lum(body), brightPanels };
      });
      expect(surfaces.bodyLum, `${label} body background`).toBeLessThan(60);
      expect(surfaces.brightPanels, `${label} bright surfaces`).toBe(0);
    }
  });
});

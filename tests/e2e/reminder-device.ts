import { expect, type Page } from '@playwright/test';
import { button } from './helpers';

export async function syntheticNotifications(
  page: Page,
  permission: 'granted' | 'denied' = 'granted',
) {
  await page.addInitScript((grant) => {
    const notices: { title: string; body: string }[] = [];
    Object.defineProperty(window, 'syntheticNotices', { value: notices });
    Object.defineProperty(window, 'Notification', {
      value: class {
        static permission = grant;
        static async requestPermission() {
          return grant;
        }
        constructor(title: string, options: { body: string }) {
          notices.push({ title, body: options.body });
        }
      },
      configurable: true,
    });
  }, permission);
}
export async function notices(page: Page) {
  return page.evaluate(
    () =>
      (
        window as unknown as {
          syntheticNotices: { title: string; body: string }[];
        }
      ).syntheticNotices,
  );
}
export async function reminderSettings(page: Page) {
  await page
    .locator('.top-actions')
    .getByRole('button', { name: /提醒/ })
    .click();
  await button(page, '提醒设置').click();
  await expect(page.getByText('本机通知类型')).toBeVisible();
}

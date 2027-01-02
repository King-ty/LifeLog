import { expect, test, type Page } from '@playwright/test';

// Node prepares synthetic archives and fake remotes before opening the page.
// Import once per worker, after Playwright has built the Web artifact. The
// browser still boots its own module, including in startup failure scenarios.
test.beforeAll(async () => {
  await import('../../scripts/test-core.mjs');
});

/** Fixed "today" (Asia/Shanghai, a Monday) used by openApp's clock and date
 * helpers, so a daily series starting today fills the whole week view. */
export const TEST_TODAY = '2026-09-21';

/** Open the app on the Today workspace and wait until the timer is ready.
 * Starts a naturally ticking clock on a Monday morning so tests never depend
 * on the wall-clock time of day (e.g. running just after midnight). */
export async function openApp(page: Page) {
  await page.clock.install({ time: new Date(`${TEST_TODAY}T10:00:00+08:00`) });
  await page.goto('/');
  await expect(
    page
      .locator('.timer-clock:visible, .mobile-record-primary:visible')
      .first(),
  ).toBeVisible();
}

/** Exact-name button (matches aria-label or trimmed visible text). */
export function button(page: Page, name: string) {
  return page.getByRole('button', { name, exact: true });
}

export function clockSeconds(value: string) {
  return value
    .trim()
    .split(':')
    .reduce((sum, part) => sum * 60 + Number(part), 0);
}

export async function readClockSeconds(page: Page) {
  return clockSeconds(await page.locator('.timer-clock').innerText());
}

/** Open a Picker (Base UI Select/Combobox, role="combobox") and choose an option. */
export async function pickOption(
  page: Page,
  triggerLabel: string,
  optionLabel: string,
) {
  await page
    .getByRole('combobox', { name: triggerLabel, exact: true })
    .last()
    .click();
  const option = page.getByRole('option', { name: optionLabel, exact: true });
  await expect(option).toBeVisible();
  await option.click();
}

export async function expectNoHorizontalOverflow(page: Page) {
  const { scrollWidth, innerWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(scrollWidth).toBeLessThanOrEqual(innerWidth + 1);
}

/** Fill a datetime-local input inside the open dialog by its field label. */
export async function fillDialogDateTime(
  page: Page,
  label: string,
  value: string,
) {
  await page.getByRole('dialog').getByLabel(label, { exact: true }).fill(value);
}

/** Create a finished manual entry through the 补记 dialog. */
export async function addManualEntry(
  page: Page,
  entry: { text: string; start: string; end: string; allowOverlap?: boolean },
) {
  await button(page, '补记').first().click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText('补记一段时间')).toBeVisible();
  await dialog.getByLabel('做了什么').fill(entry.text);
  await fillDialogDateTime(page, '开始时间', entry.start);
  await fillDialogDateTime(page, '结束时间', entry.end);
  if (entry.allowOverlap)
    await dialog.getByRole('checkbox', { name: /允许重叠记录/ }).check();
  await dialog.getByRole('button', { name: '保存记录' }).click();
  await expect(dialog).toBeHidden();
}

/** Switch the records list between 全部记录 / 回收站. */
export async function setRecordMode(
  page: Page,
  mode: '全部记录' | '待补充' | '回收站',
) {
  await pickOption(page, '记录状态', mode);
}

export async function quickAddTask(page: Page, title: string) {
  const input = page.getByPlaceholder('今天想完成什么？').first();
  await input.fill(title);
  await input.press('Enter');
  await expect(page.getByText(title, { exact: true }).first()).toBeVisible();
}

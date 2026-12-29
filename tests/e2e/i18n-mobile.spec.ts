import { expect, test } from '@playwright/test';
import {
  button,
  expectNoHorizontalOverflow,
  openApp,
  pickOption,
} from './helpers';

test.describe('多语言', () => {
  test('切换英文按需加载，主要页面无横向溢出，可切回中文', async ({ page }) => {
    await openApp(page);
    await page
      .locator('.sidebar-nav')
      .getByRole('button', { name: '数据与设置' })
      .click();
    await pickOption(page, 'Language / 语言', 'English');
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await expect(
      page.getByRole('heading', { name: 'Data & settings' }),
    ).toBeVisible();
    await expectNoHorizontalOverflow(page);

    const nav = page.locator('.sidebar-nav');
    for (const [label, heading] of [
      ['Today', 'Today, stay focused'],
      ['All entries', 'All entries'],
      ['Tasks', 'Tasks'],
      ['Calendar', 'Calendar'],
      ['Time analysis', 'Time analysis'],
      ['Categories & tags', 'Categories & tags'],
    ] as const) {
      await nav.getByRole('button', { name: label, exact: true }).click();
      await expect(
        page.getByRole('heading', { name: heading, exact: true }).first(),
      ).toBeVisible();
      await expectNoHorizontalOverflow(page);
    }

    await nav
      .getByRole('button', { name: 'Data & settings', exact: true })
      .click();
    await pickOption(page, 'Language / 语言', '简体中文');
    await expect(page.locator('html')).toHaveAttribute('lang', 'zh-CN');
    await expect(
      page.getByRole('heading', { name: '数据与设置' }),
    ).toBeVisible();
  });
});

test.describe('手机布局', () => {
  test.use({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });

  test('计时框置顶、开始并结束计时、随手新建分类补记、底部导航无溢出', async ({
    page,
  }) => {
    await openApp(page);
    const timerTop = await page
      .locator('.timer-card')
      .evaluate((el) => el.getBoundingClientRect().top);
    const chartTop = await page
      .locator('.today-analysis')
      .evaluate((el) => el.getBoundingClientRect().top);
    expect(timerTop).toBeLessThan(chartTop);
    await expectNoHorizontalOverflow(page);

    // WebKit used to collapse the picker label inside the line-clamped select
    // value, showing "未…" instead of "未分类" at phone widths.
    const categoryLabel = page.locator(
      '.timer-meta .picker .picker-option-text',
    );
    await expect(categoryLabel).toHaveText('未分类');
    const truncated = await categoryLabel.evaluate(
      (el) => el.scrollWidth > el.clientWidth,
    );
    expect(truncated).toBe(false);

    await page.getByLabel('正在做什么').fill('手机端计时');
    await button(page, '开始计时').click();
    await expect(button(page, '结束计时')).toBeVisible();
    await button(page, '结束计时').click();
    await page
      .getByRole('alertdialog')
      .getByRole('button', { name: '保留实际时长' })
      .click();
    await expect(button(page, '开始计时')).toBeVisible();

    await button(page, '补记').click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('做了什么').fill('手机端补记');
    await dialog
      .getByLabel('开始时间', { exact: true })
      .fill('2026-09-18T08:00');
    await dialog
      .getByLabel('结束时间', { exact: true })
      .fill('2026-09-18T08:30');
    await dialog.getByRole('button', { name: '新建', exact: true }).click();
    const categoryDialog = page
      .getByRole('dialog')
      .filter({ hasText: '创建并选用' });
    await categoryDialog.getByLabel('分类名称').fill('通勤');
    // A touch context needs an actual tap. Firefox's emulated mouse click in
    // this mode can omit pointerdown and toggle the popup twice.
    const icon = categoryDialog.getByRole('combobox', { name: '分类图标' });
    await icon.tap();
    await page.getByRole('option', { name: '运动', exact: true }).tap();
    await expect(icon).toContainText('运动');
    await categoryDialog.getByRole('button', { name: '创建并选用' }).click();
    await expect(categoryDialog).toBeHidden();
    await dialog.getByRole('button', { name: '保存记录' }).click();
    await expect(dialog).toBeHidden();

    const dock = page.locator('.mobile-dock');
    for (const label of ['计划', '随记', '统计', '更多', '记录']) {
      await dock.getByRole('button', { name: label, exact: true }).click();
      await expectNoHorizontalOverflow(page);
    }
    await expect(page.locator('.timer-clock')).toBeVisible();
  });
});

test('窄屏鼠标和键盘都能在补记中选择分类图标', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openApp(page);
  await button(page, '补记').click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: '新建', exact: true })
    .click();
  const editor = page.getByRole('dialog').filter({ hasText: '创建并选用' });
  await editor.getByLabel('分类名称').fill('通勤');
  const icon = editor.getByRole('combobox', { name: '分类图标' });
  await icon.click({ delay: 80 });
  await page.getByRole('option', { name: '运动', exact: true }).click();
  await expect(icon).toContainText('运动');
  await icon.press('Enter');
  await expect(page.getByRole('listbox')).toBeVisible();
  const option = (name: string) =>
    page.getByRole('option', { name, exact: true });
  await expect(option('运动')).toBeFocused();
  await page.keyboard.press('Home');
  await expect(option('代码')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(option('书本')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(icon).toContainText('书本');
  await expect(page.getByRole('listbox')).toBeHidden();
});

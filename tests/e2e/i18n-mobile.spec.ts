import { expect, test } from '@playwright/test';
import {
  addManualEntry,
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

    async function checkNarrowSettings(label: string) {
      const desktop = page.viewportSize()!;
      const load = button(page, label);
      for (const width of [390, 320]) {
        await page.setViewportSize({ width, height: 780 });
        await expect(load).toBeVisible();
        await expect
          .poll(() =>
            load.evaluate((el) => {
              const box = el.getBoundingClientRect();
              const panel = el.closest('.panel')!.getBoundingClientRect();
              return (
                document.documentElement.scrollWidth <= window.innerWidth + 1 &&
                box.left >= panel.left &&
                box.right <= panel.right &&
                el.scrollHeight <= el.clientHeight + 1
              );
            }),
          )
          .toBe(true);
      }
      await page.setViewportSize(desktop);
    }
    await checkNarrowSettings('Load an existing workspace from the repository');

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
    await checkNarrowSettings('从仓库载入已有工作区');
  });
});

test.describe('手机布局', () => {
  test.use({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });

  test('时间盘置顶、开始并结束计时、随手新建分类补记、底部导航无溢出', async ({
    page,
  }) => {
    await openApp(page);
    const timerTop = await page
      .locator('.timer-card')
      .evaluate((el) => el.getBoundingClientRect().top);
    const chartTop = await page
      .locator('.today-analysis')
      .evaluate((el) => el.getBoundingClientRect().top);
    expect(chartTop).toBeLessThan(timerTop);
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
    await expect(page.locator('.mobile-record-primary')).toBeVisible();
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

test('时间盘按分钟显示，切到英文窄屏仍保留分类名和同步状态', async ({
  page,
}) => {
  await openApp(page);
  await addManualEntry(page, {
    text: '合成练习',
    start: '2026-09-21T08:00',
    end: '2026-09-21T09:31',
  });
  await page.clock.setFixedTime(new Date('2026-09-21T15:37:00+08:00'));
  await page.reload();
  const figure = page.locator('.day-dial .dial-figure');
  const total = page.locator('.day-dial .dial-secondary');
  await expect(figure).toHaveText('8 小时 23 分钟');
  await expect(total).toHaveText('已记录 1 小时 31 分钟');
  await button(page, '数据与设置').click();
  await pickOption(page, 'Language / 语言', 'English');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await page
    .locator('.sidebar-nav')
    .getByRole('button', { name: 'Today', exact: true })
    .click();
  await page.setViewportSize({ width: 320, height: 695 });
  await expect(figure).toHaveText('8 hr 23 min');
  await expect(total).toContainText('1 hr 31 min');
  const category = page.locator('.timer-meta .picker .picker-option-text');
  await expect(category).toHaveText('Uncategorized');
  expect(
    await category.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
  ).toBe(true);
  await expectNoHorizontalOverflow(page);
  await page
    .locator('.mobile-dock')
    .getByRole('button', { name: 'Insights' })
    .click();
  await expect(page.locator('.topbar .mobile-sync-status')).toBeVisible();
  await expect(page.locator('.stats-grid').first()).toContainText(
    '1 hr 31 min',
  );
  await expectNoHorizontalOverflow(page);
  await page.setViewportSize({ width: 390, height: 844 });
  const compare = page
    .locator('.insight-tabs')
    .getByRole('button', { name: 'Compare periods' });
  await expect(compare).toBeVisible();
  const lines = await compare.evaluate((el) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    return new Set(
      Array.from(range.getClientRects(), (rect) => Math.round(rect.y)),
    ).size;
  });
  expect(lines).toBeLessThanOrEqual(2);
  await expectNoHorizontalOverflow(page);
});

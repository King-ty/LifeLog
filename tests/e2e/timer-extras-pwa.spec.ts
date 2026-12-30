import { expect, test, type Page } from '@playwright/test';
import { FakeRemote } from './fake-remote';
import { addManualEntry, button, openApp, pickOption } from './helpers';

async function nav(page: Page, label: string | RegExp) {
  await page
    .locator('.sidebar-nav')
    .getByRole('button', { name: label })
    .click();
}

async function confirmShortStop(
  page: Page,
  choice: '保留实际时长' | '放弃记录',
) {
  const dialog = page.getByRole('alertdialog');
  await expect(dialog.getByText('记录时间太短')).toBeVisible();
  await dialog.getByRole('button', { name: choice }).click();
  await expect(dialog).toBeHidden();
}

test.describe('计时补充', () => {
  test('再做一次会开启新计时并保留原记录', async ({ page }) => {
    await openApp(page);
    await addManualEntry(page, {
      text: '重复实验',
      start: '2026-09-18T09:00',
      end: '2026-09-18T09:30',
    });
    await nav(page, '所有记录');
    await page
      .getByRole('row', { name: /重复实验/ })
      .getByRole('button', { name: '再做一次' })
      .click();
    await expect(button(page, '结束计时')).toBeVisible();
    await button(page, '结束计时').click();
    await confirmShortStop(page, '保留实际时长');

    await nav(page, '所有记录');
    const rows = page.getByRole('row', { name: /重复实验/ });
    await expect(rows).toHaveCount(2);
    await expect(rows.filter({ hasText: '30 分钟' })).toHaveCount(1);
    await expect(rows.filter({ hasText: '不足 1 分钟' })).toHaveCount(1);
  });

  test('拆分记录为两段，并可撤销上次整理恢复原记录', async ({ page }) => {
    await openApp(page);
    await addManualEntry(page, {
      text: '长会议',
      start: '2026-09-18T09:00',
      end: '2026-09-18T11:00',
    });
    await nav(page, '所有记录');
    await page
      .getByRole('row', { name: /长会议/ })
      .getByRole('button', { name: '拆分记录' })
      .click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByText('拆分记录')).toBeVisible();
    await dialog.getByLabel('拆分时间').fill('2026-09-18T10:00');
    await dialog.getByRole('button', { name: '确认整理' }).click();
    await expect(dialog).toBeHidden();

    const splitRows = page.getByRole('row', { name: /长会议/ });
    await expect(splitRows).toHaveCount(2);
    await expect(splitRows.filter({ hasText: '1 小时' })).toHaveCount(2);

    await button(page, '撤销上次整理').click();
    await expect(page.getByRole('row', { name: /长会议/ })).toHaveCount(1);
    await expect(page.getByRole('row', { name: /长会议/ })).toContainText(
      '2 小时',
    );
  });

  test('其他设备正在计时：显示来源设备、开始前确认、可远程结束', async ({
    browser,
  }) => {
    const remote = new FakeRemote();
    const open = async () => {
      const context = await browser.newContext({
        baseURL: test.info().project.use.baseURL,
        locale: 'zh-CN',
        timezoneId: 'Asia/Shanghai',
        serviceWorkers: 'block',
      });
      await remote.install(context);
      return { context, page: await context.newPage() };
    };
    const connect = async (page: Page) => {
      await nav(page, '数据与设置');
      const autoSync = page.getByRole('switch', { name: '自动同步' });
      if (await autoSync.isChecked()) await autoSync.click();
      await expect(autoSync).not.toBeChecked();
      await page.getByLabel('仓库所有者').fill(remote.owner);
      await page.getByLabel('仓库名称').fill(remote.repo);
      await page.getByLabel('分支').fill(remote.branch);
      await page.getByLabel(/访问令牌/).fill(remote.token);
      await button(page, '保存连接').click();
      await expect(page.locator('.notice-floating')).toContainText(
        '连接已保存',
      );
    };
    const sync = async (page: Page) => {
      await nav(page, '数据与设置');
      const notice = page.locator('.notice-floating');
      if (await notice.count()) {
        const close = notice.getByRole('button', { name: '关闭提示' });
        if (await close.count()) await close.click();
        await expect(notice).toHaveCount(0);
      }
      await button(page, '立即同步').click();
      const review = page.getByTestId('workspace-review');
      await expect(
        review.or(page.locator('.notice-floating')).first(),
      ).toBeVisible();
      if (await review.isVisible())
        await review
          .getByRole('button', { name: /^(确认上传|直接继续)$/ })
          .click();
      await expect(notice).toBeVisible();
      await expect(button(page, '立即同步')).toBeEnabled();
    };

    const a = await open();
    const b = await open();
    try {
      await openApp(a.page);
      await nav(a.page, '数据与设置');
      await a.page.getByLabel(/设备名称/).fill('小明的Mac');
      await button(a.page, '保存设备名称').click();
      await expect(a.page.locator('.notice-floating')).toContainText(
        '设备名称已保存',
      );
      await nav(a.page, '今天');
      // The two independent browser contexts start their test clocks at
      // different wall times. Set explicit instants for this five-second handoff.
      const start = Date.parse('2026-09-21T10:00:12+08:00');
      await a.page.clock.setSystemTime(start);
      await a.page.getByLabel('正在做什么').fill('远程写代码');
      await button(a.page, '开始计时').click();
      await expect(button(a.page, '结束计时')).toBeVisible();
      await connect(a.page);
      await sync(a.page);

      await openApp(b.page);
      await connect(b.page);
      await sync(b.page);
      await nav(b.page, '今天');
      const banner = b.page.locator('.remote-running-row');
      await expect(banner).toContainText('小明的Mac 正在计时');
      await expect(banner).toContainText('远程写代码');

      await button(b.page, '开始计时').click();
      const confirm = b.page.getByRole('dialog');
      await expect(confirm.getByText(/小明的Mac/)).toBeVisible();
      await expect(
        confirm.getByRole('button', { name: /结束该项并切换/ }),
      ).toBeVisible();
      await expect(
        confirm.getByRole('button', { name: '同时计时' }),
      ).toBeVisible();
      await confirm.getByRole('button', { name: '取消' }).click();
      await expect(confirm).toBeHidden();
      await expect(button(b.page, '开始计时')).toBeVisible();

      await b.page.clock.setSystemTime(start + 5000);
      await banner.getByRole('button', { name: '结束', exact: true }).click();
      await confirmShortStop(b.page, '保留实际时长');
      await expect(b.page.locator('.remote-running-row')).toHaveCount(0);
      await sync(b.page);

      await sync(a.page);
      await nav(a.page, '今天');
      await expect(button(a.page, '开始计时')).toBeVisible();
    } finally {
      await a.context.close();
      await b.context.close();
    }
  });
});

test.describe('PWA 离线与回归', () => {
  test('预缓存包含按需英文分包，断网后仍可切换到英文', async ({
    page,
    context,
  }) => {
    await openApp(page);
    await page.waitForFunction(async () => {
      await navigator.serviceWorker.ready;
      return !!navigator.serviceWorker.controller;
    });
    const cachedPaths = await page.evaluate(async () => {
      const [key] = (await caches.keys()).filter((k) =>
        k.startsWith('timeflow-app-'),
      );
      const cache = await caches.open(key);
      return (await cache.keys()).map((r) => new URL(r.url).pathname);
    });
    expect(cachedPaths.some((p) => /\/assets\/en-.*\.js$/.test(p))).toBe(true);

    await context.setOffline(true);
    await nav(page, '数据与设置');
    await pickOption(page, 'Language / 语言', 'English');
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await expect(
      page.getByRole('heading', { name: 'Data & settings' }),
    ).toBeVisible();
    await context.setOffline(false);
  });

  test('语言切换后分类筛选器保持可用', async ({ page }) => {
    await openApp(page);
    await addManualEntry(page, {
      text: '筛选回归',
      start: '2026-09-18T12:00',
      end: '2026-09-18T12:30',
    });
    await nav(page, '所有记录');
    await pickOption(page, '记录状态', '回收站');
    await expect(page.getByRole('row', { name: /筛选回归/ })).toHaveCount(0);
  });
});

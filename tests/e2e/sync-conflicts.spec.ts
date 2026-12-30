import { expect, test, type Browser, type Page } from '@playwright/test';
import { addEntry, createWorkspace, toFiles, uid } from '../../lib/core';
import { FakeRemote } from './fake-remote';
import { addManualEntry, button, openApp } from './helpers';

async function openSettings(page: Page) {
  await page
    .locator('.sidebar-nav')
    .getByRole('button', { name: '数据与设置' })
    .click();
  await expect(
    page.getByRole('heading', { name: 'Git 仓库同步' }),
  ).toBeVisible();
}

async function openRecords(page: Page) {
  await page
    .locator('.sidebar-nav')
    .getByRole('button', { name: '所有记录' })
    .click();
  await expect(page.getByRole('heading', { name: /记录明细/ })).toBeVisible();
}

async function connectRepo(
  page: Page,
  remote: FakeRemote,
  options: { provider?: 'github' | 'gitee'; token?: string } = {},
) {
  await openApp(page);
  await openSettings(page);
  // Drive every sync explicitly so multi-device races are deterministic.
  const autoSync = page.getByRole('switch', { name: '自动同步' });
  if (await autoSync.isChecked()) await autoSync.click();
  await expect(autoSync).not.toBeChecked();
  if (options.provider === 'gitee')
    await page.getByLabel('仓库服务').selectOption('gitee');
  await page.getByLabel('仓库所有者').fill(remote.owner);
  await page.getByLabel('仓库名称').fill(remote.repo);
  await page.getByLabel('分支').fill(remote.branch);
  await page.getByLabel(/访问令牌/).fill(options.token ?? remote.token);
  await button(page, '保存连接').click();
  await expect(page.locator('.notice-floating')).toContainText('连接已保存');
}

/** Click 立即同步 and return the resulting floating notice text. */
async function syncNow(page: Page) {
  await openSettings(page);
  // Only the floating notice reports doSync's result; settings also renders
  // inline .notice blocks (e.g. pending conflicts) that stay on the page.
  const existing = page.locator('.notice-floating');
  if (await existing.count()) {
    const close = existing.getByRole('button', { name: '关闭提示' });
    if (await close.count()) await close.click();
    await expect(existing).toHaveCount(0);
  }
  await button(page, '立即同步').click();
  const review = page.getByTestId('workspace-review');
  await expect(
    review.or(page.locator('.notice-floating')).first(),
  ).toBeVisible();
  if (await review.isVisible())
    await review.getByRole('button', { name: /^(确认上传|直接继续)$/ }).click();
  await expect(existing).toBeVisible();
  await expect(button(page, '立即同步')).toBeEnabled();
  return existing.innerText();
}

async function openDevice(browser: Browser, remote: FakeRemote) {
  const context = await browser.newContext({
    baseURL: test.info().project.use.baseURL,
    locale: 'zh-CN',
    timezoneId: 'Asia/Shanghai',
    // Keep mocked API requests routed through Playwright in every engine;
    // WebKit otherwise passes service-worker-forwarded requests to the network.
    serviceWorkers: 'block',
  });
  await remote.install(context);
  const page = await context.newPage();
  return { context, page };
}

async function editEntry(
  page: Page,
  match: RegExp,
  change: { text?: string; category?: string },
) {
  await openRecords(page);
  await page
    .getByRole('row', { name: match })
    .getByRole('button', { name: '编辑记录' })
    .click();
  const dialog = page.getByRole('dialog');
  if (change.text !== undefined)
    await dialog.getByLabel('做了什么').fill(change.text);
  if (change.category)
    await dialog
      .getByRole('button', { name: change.category, exact: true })
      .click();
  await dialog.getByRole('button', { name: '保存记录' }).click();
  await expect(dialog).toBeHidden();
}

async function openFirstConflict(page: Page) {
  await page
    .locator('.sidebar-nav')
    .getByRole('button', { name: /冲突列表/ })
    .click();
  await page
    .getByRole('button', { name: /比较并解决/ })
    .first()
    .click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText('比较并解决冲突')).toBeVisible();
  return dialog;
}

test.describe('多设备同步与冲突（模拟远端）', () => {
  // Two isolated devices with several sync rounds need more than the default
  // 45s on slower CI runners (especially WebKit on Linux).
  test.describe.configure({ timeout: 90_000 });
  test('旧月份尚未到达时同步近期修改、删除及跨设备计时，补齐后历史保持不变', async ({
    browser,
  }, info) => {
    test.setTimeout(180000);
    const remote = new FakeRemote();
    const workspace = createWorkspace();
    const row = (day: string, description: string) =>
      addEntry(
        workspace,
        {
          startedAt: day + 'T00:00:00Z',
          endedAt: day + 'T00:10:00Z',
          timeZone: 'UTC',
          description,
        },
        uid(),
      );
    const edit = row('2026-09-21', '近期编辑对象');
    const remove = row('2026-09-20', '近期删除对象');
    for (let i = 0; i < 17; i++) row('2012-06-02', '旧月份记录' + i);
    remote.seed(toFiles(workspace));
    const old = [...remote.files()].filter(([path]) =>
      path.startsWith('entries/2012/'),
    );
    const blocked = new Set(old.map(([, body]) => FakeRemote.blobOid(body)));
    const desktop = await openDevice(browser, remote),
      phone = await openDevice(browser, remote);
    const a = desktop.page,
      b = phone.page;
    const nav = async (page: Page, name: string) =>
      page
        .locator('.sidebar-nav')
        .getByRole('button', { name, exact: true })
        .click();
    const records = () =>
      [...remote.files()]
        .filter(([path]) => path.startsWith('entries/'))
        .flatMap(([, text]) => JSON.parse(text));
    const remoteRow = (id: string) => records().find((e) => e.id === id);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    try {
      await connectRepo(a, remote);
      await syncNow(a);
      await b.route('**/git/blobs/*', async (route) => {
        if (blocked.has(route.request().url().split('/').at(-1)!)) await gate;
        await route.fallback();
      });
      await connectRepo(b, remote);
      await b.getByRole('switch', { name: '自动同步' }).click();
      const status = b.locator('.download-notice');
      await expect(status).toContainText('2012-06');
      await nav(b, '今天');
      await b.getByLabel('正在做什么').fill('下载期间计时接力');
      await button(b, '开始计时').click();
      await button(b, '确认上传').click();
      await expect
        .poll(() => records().some((e) => e.description === '下载期间计时接力'))
        .toBe(true);
      await syncNow(a);
      await nav(a, '今天');
      const running = a.locator('.remote-running-row');
      await expect(running).toContainText('下载期间计时接力');
      await a.clock.fastForward(300000);
      await running.getByRole('button', { name: '结束', exact: true }).click();
      await expect(running).toHaveCount(0);
      await syncNow(a);
      await b.clock.fastForward(62000);
      await b.evaluate(() => window.dispatchEvent(new Event('online')));
      await expect(button(b, '开始计时')).toBeVisible({ timeout: 20000 });
      await editEntry(b, /近期编辑对象/, { text: '下载期间修改' });
      await expect
        .poll(() => remoteRow(edit.id).description, { timeout: 20000 })
        .toBe('下载期间修改');
      await b
        .getByRole('row', { name: /近期删除对象/ })
        .getByRole('button', { name: '删除记录' })
        .click();
      await expect
        .poll(() => remoteRow(remove.id).deletedAt, { timeout: 20000 })
        .toBeTruthy();
      await expect(status).toContainText('2012-06');
      for (const [path, body] of old)
        expect(remote.files().get(path)).toBe(body);
      await b.screenshot({
        path: info.outputPath('partial-after-handoff.png'),
      });
      release();
      await expect(status).toHaveCount(0, { timeout: 20000 });
      await syncNow(a);
      await openRecords(a);
      await expect(a.getByRole('row', { name: /下载期间修改/ })).toBeVisible();
      await expect(a.getByRole('row', { name: /近期删除对象/ })).toHaveCount(0);
      await expect(
        a.getByRole('row', { name: /下载期间计时接力/ }),
      ).toBeVisible();
      expect(records()).toHaveLength(20);
      for (const [path, body] of old)
        expect(remote.files().get(path)).toBe(body);
      await b.reload();
      await openRecords(b);
      await expect(b.getByRole('row', { name: /下载期间修改/ })).toBeVisible();
      await expect(
        b.getByRole('row', { name: /下载期间计时接力/ }),
      ).toBeVisible();
    } finally {
      release();
      await phone.context.close();
      await desktop.context.close();
    }
  });

  test('随记冲突期间自动传递独立计时，重启后保留双方版本，解决后两端一致', async ({
    browser,
  }, info) => {
    test.setTimeout(150_000);
    const remote = new FakeRemote(),
      a = await openDevice(browser, remote),
      b = await openDevice(browser, remote);
    const nav = async (page: Page, name: string) =>
      page
        .locator('.sidebar-nav')
        .getByRole('button', { name, exact: true })
        .click();
    const files = (prefix: string) =>
      [...remote.files()]
        .filter(([p]) => p.startsWith(prefix + '/'))
        .flatMap(([,text])=>JSON.parse(text));
    try {
      await connectRepo(a.page, remote);
      await nav(a.page, '每日随手记');
      await a.page.getByLabel('随手记内容').fill('同步前的原稿');
      await button(a.page, '保存一条').click();
      await expect(a.page.getByText('同步前的原稿')).toBeVisible();
      await syncNow(a.page);
      await connectRepo(b.page, remote);
      await syncNow(b.page);
      for (const [device, text] of [
        [a, '本机离线草稿'],
        [b, '电脑离线草稿'],
      ] as const) {
        await nav(device.page, '每日随手记');
        await device.context.setOffline(true);
        await button(device.page, '编辑').first().click();
        await device.page
          .getByRole('textbox')
          .filter({ hasText: '同步前的原稿' })
          .fill(text);
        await button(device.page, '保存修改').click();
        await expect(device.page.getByText(text).first()).toBeVisible();
      }
      await b.context.setOffline(false);
      await syncNow(b.page);
      await a.context.setOffline(false);
      expect(await syncNow(a.page)).toContain('冲突');
      const auto = a.page.getByRole('switch', { name: '自动同步' });
      await auto.click();
      await expect(auto).toBeChecked();
      await nav(a.page, '今天');
      await a.page.getByLabel('正在做什么').fill('跨端计时');
      await button(a.page, '开始计时').click();
      await expect
        .poll(() => files('entries')[0]?.description, { timeout: 20000 })
        .toBe('跨端计时');
      expect(files('notes')[0].text).toBe('电脑离线草稿');
      await syncNow(b.page);
      await nav(b.page, '今天');
      const banner = b.page.locator('.remote-running-row');
      await expect(banner).toContainText('跨端计时');
      await b.page.clock.fastForward(180000);
      await banner.getByRole('button', { name: '结束', exact: true }).click();
      await expect(banner).toHaveCount(0);
      await expect(button(b.page, '开始计时')).toBeVisible();
      await syncNow(b.page);
      expect(files('entries')[0].endedAt).toBeTruthy();
      await a.page.clock.fastForward(61000);
      await a.page.evaluate(() => window.dispatchEvent(new Event('online')));
      await expect(button(a.page, '开始计时')).toBeVisible({ timeout: 20000 });
      await openSettings(a.page);
      await auto.click();
      await expect(auto).not.toBeChecked();
      await a.page.reload();
      const dialog = await openFirstConflict(a.page);
      await expect(dialog).toContainText('本机离线草稿');
      await expect(dialog).toContainText('电脑离线草稿');
      await a.page.screenshot({
        path: info.outputPath('note-conflict-after-handoff.png'),
      });
      await dialog.getByRole('button', { name: '保留本机版本' }).click();
      await dialog.getByRole('button', { name: '确认保存结果' }).click();
      await expect(dialog).toBeHidden();
      await openSettings(a.page);
      await a.page.getByLabel(/访问令牌/).fill(remote.token);
      expect(await syncNow(a.page)).toContain('已确认同步到仓库');
      await syncNow(b.page);
      await nav(b.page, '每日随手记');
      await expect(b.page.getByText('本机离线草稿')).toBeVisible();
      expect(files('entries')).toHaveLength(1);
      expect(files('notes')).toHaveLength(1);
    } finally {
      await a.context.close();
      await b.context.close();
    }
  });

  test('两端分别切换同一活动，重连同时保留两个新计时并只提醒一次', async ({
    browser,
  }) => {
    const remote = new FakeRemote(),
      a = await openDevice(browser, remote),
      b = await openDevice(browser, remote);
    const home = async (page: Page) =>
      page
        .locator('.sidebar-nav')
        .getByRole('button', { name: '今天', exact: true })
        .click();
    const initial = Date.parse('2026-09-21T10:01:00+08:00');
    try {
      await connectRepo(a.page, remote);
      await home(a.page);
      await a.page.clock.setFixedTime(initial);
      await a.page.getByLabel('正在做什么').fill('出门');
      await button(a.page, '开始计时').click();
      await expect(button(a.page, '结束计时')).toBeVisible();
      await syncNow(a.page);
      await connectRepo(b.page, remote);
      await syncNow(b.page);
      for (const [device, name, offset] of [
        [a, '阅读', 120],
        [b, '地铁', 145],
      ] as const) {
        await home(device.page);
        await device.page.clock.setFixedTime(initial + offset * 1000);
        await device.context.setOffline(true);
        await button(device.page, '切换活动').click();
        await device.page.getByLabel('下一项活动').fill(name);
        await button(device.page, '结束该项并切换').click();
        await expect(device.page.getByLabel('正在做什么')).toHaveValue(name);
      }
      for (const device of [a, b, a]) {
        await device.context.setOffline(false);
        await device.page.clock.setFixedTime(initial + 200000);
        await syncNow(device.page);
      }
      for (const { page } of [a, b]) {
        await home(page);
        const notice = button(page, '查看并处理');
        await expect(notice).toBeVisible();
        await notice.click();
        await expect(notice).toBeHidden();
        await expect(page.locator('.timer-parallel-row')).toHaveCount(1);
        await page.reload();
        await expect(page.locator('.timer-parallel-row')).toHaveCount(1);
        await expect(notice).toBeHidden();
      }
      const rows = [...remote.files()]
        .filter(([name]) => name.startsWith('entries/'))
        .flatMap(([, raw]) => JSON.parse(raw));
      expect(rows).toHaveLength(3);
      expect(
        rows
          .filter((e) => !e.deletedAt && !e.endedAt)
          .map((e) => e.description)
          .sort((first: string, second: string) =>
            first.localeCompare(second, 'zh-CN'),
          ),
      ).toEqual(['地铁', '阅读']);
      expect(
        Date.parse(rows.find((e) => e.description === '出门').endedAt),
      ).toBe(initial + 120000);
    } finally {
      await a.context.close();
      await b.context.close();
    }
  });

  test('离线电脑的计时由另一端切换，明确并行无需重复确认，重连保留同名计时', async ({
    browser,
  }) => {
    const remote = new FakeRemote();
    const a = await openDevice(browser, remote),
      b = await openDevice(browser, remote);
    const today = async (page: Page) => {
      await page
        .locator('.sidebar-nav')
        .getByRole('button', { name: '今天', exact: true })
        .click();
    };
    const addParallel = async (page: Page) => {
      await button(page, '新增并行计时').click();
      const dialog = page.getByRole('dialog');
      await dialog.getByLabel('下一项活动').fill('听英语');
      await dialog.getByRole('button', { name: '同时计时' }).click();
      await expect(dialog).toBeHidden();
      await expect(page.getByLabel('正在做什么')).toHaveValue('听英语');
    };
    try {
      await connectRepo(a.page, remote);
      await today(a.page);
      await a.page.getByLabel('正在做什么').fill('通勤');
      await button(a.page, '开始计时').click();
      await expect(button(a.page, '结束计时')).toBeVisible();
      await syncNow(a.page);
      await a.context.setOffline(true);
      await connectRepo(b.page, remote);
      await syncNow(b.page);
      await today(b.page);
      await expect(b.page.locator('.remote-running-row')).toContainText('通勤');
      await b.page.clock.fastForward(180000);
      await b.page.getByLabel('正在做什么').fill('工作');
      await button(b.page, '开始计时').click();
      await b.page
        .getByRole('dialog')
        .getByRole('button', { name: /结束该项并切换/ })
        .click();
      await expect(b.page.getByLabel('正在做什么')).toHaveValue('工作');
      await expect(b.page.locator('.remote-running-row')).toHaveCount(0);
      await addParallel(b.page);
      await syncNow(b.page);
      await today(a.page);
      await a.page.clock.fastForward(240000);
      await addParallel(a.page);
      await a.context.setOffline(false);
      await syncNow(a.page);
      await syncNow(b.page);
      for (const { page } of [a, b]) {
        await today(page);
        const card = page.locator('.timer-card');
        await expect(card.locator('.timer-parallel-row')).toHaveCount(2);
        await expect(card).toContainText('工作');
        await expect(card.locator('.timer-parallel-row')).not.toContainText([
          '通勤',
        ]);
        await openRecords(page);
        await expect(page.getByRole('row', { name: /听英语/ })).toHaveCount(2);
        await expect(page.getByRole('row', { name: /通勤/ })).toHaveCount(1);
      }
      const entries = [...remote.files()]
        .filter(([name]) => name.startsWith('entries/'))
        .flatMap(([, json]) => JSON.parse(json));
      expect(entries).toHaveLength(4);
      expect(entries.find((e) => e.description === '通勤').endedAt).toBe(
        entries.find((e) => e.description === '工作').startedAt,
      );
      expect(new Set(entries.map((e) => e.id)).size).toBe(4);
    } finally {
      await a.context.close();
      await b.context.close();
    }
  });
  test('两台设备连接同一 GitHub 仓库，自动合并各自新增的记录', async ({
    browser,
  }) => {
    const remote = new FakeRemote();
    const a = await openDevice(browser, remote);
    const b = await openDevice(browser, remote);
    try {
      await openApp(a.page);
      await addManualEntry(a.page, {
        text: '设备A的记录',
        start: '2026-09-18T09:00',
        end: '2026-09-18T09:30',
      });
      await connectRepo(a.page, remote);
      expect(await syncNow(a.page)).toContain('已确认同步到仓库');
      const remoteFiles = [...remote.files().values()].join('\n');
      expect(remoteFiles).toContain('设备A的记录');

      await connectRepo(b.page, remote);
      expect(await syncNow(b.page)).toContain('已确认同步到仓库');
      await openRecords(b.page);
      await expect(
        b.page.getByRole('row', { name: /设备A的记录/ }),
      ).toBeVisible();

      await addManualEntry(b.page, {
        text: '设备B的记录',
        start: '2026-09-18T10:00',
        end: '2026-09-18T10:45',
      });
      expect(await syncNow(b.page)).toContain('已确认同步到仓库');

      expect(await syncNow(a.page)).toContain('已确认同步到仓库');
      await openRecords(a.page);
      await expect(
        a.page.getByRole('row', { name: /设备A的记录/ }),
      ).toBeVisible();
      await expect(
        a.page.getByRole('row', { name: /设备B的记录/ }),
      ).toBeVisible();

      await a.page
        .locator('.sidebar-nav')
        .getByRole('button', { name: /冲突列表/ })
        .click();
      await expect(a.page.getByText('没有待处理的冲突')).toBeVisible();
    } finally {
      await a.context.close();
      await b.context.close();
    }
  });

  test('同一条记录两端修改不同字段时自动逐字段合并，不产生冲突', async ({
    browser,
  }) => {
    const remote = new FakeRemote();
    const a = await openDevice(browser, remote);
    const b = await openDevice(browser, remote);
    try {
      await openApp(a.page);
      await addManualEntry(a.page, {
        text: '原始标题',
        start: '2026-09-18T11:00',
        end: '2026-09-18T11:30',
      });
      await connectRepo(a.page, remote);
      await syncNow(a.page);
      await connectRepo(b.page, remote);
      await syncNow(b.page);

      await editEntry(a.page, /原始标题/, { text: 'A补充的标题' });
      expect(await syncNow(a.page)).toContain('已确认同步到仓库');

      await editEntry(b.page, /原始标题/, { category: '学习' });
      expect(await syncNow(b.page)).toContain('已确认同步到仓库');
      await openRecords(b.page);
      await expect(
        b.page.getByRole('row', { name: /A补充的标题/ }),
      ).toContainText('学习');

      expect(await syncNow(a.page)).toContain('已确认同步到仓库');
      await openRecords(a.page);
      await expect(
        a.page.getByRole('row', { name: /A补充的标题/ }),
      ).toContainText('学习');
      await b.page
        .locator('.sidebar-nav')
        .getByRole('button', { name: /冲突列表/ })
        .click();
      await expect(b.page.getByText('没有待处理的冲突')).toBeVisible();
    } finally {
      await a.context.close();
      await b.context.close();
    }
  });

  test('同一字段冲突可保留仓库版本；删除与修改冲突需选完整版本', async ({
    browser,
  }) => {
    const remote = new FakeRemote();
    const a = await openDevice(browser, remote);
    const b = await openDevice(browser, remote);
    try {
      await openApp(a.page);
      await addManualEntry(a.page, {
        text: '同字段原始',
        start: '2026-09-18T14:00',
        end: '2026-09-18T14:30',
      });
      await connectRepo(a.page, remote);
      await syncNow(a.page);
      await connectRepo(b.page, remote);
      await syncNow(b.page);

      await editEntry(a.page, /同字段原始/, { text: '仓库侧标题' });
      await syncNow(a.page);
      await editEntry(b.page, /同字段原始/, { text: '本机侧标题' });
      expect(await syncNow(b.page)).toContain('冲突');
      let dialog = await openFirstConflict(b.page);
      await dialog.getByRole('button', { name: '逐字段合并' }).click();
      await dialog.getByRole('radio', { name: '仓库' }).first().check();
      await dialog.getByRole('button', { name: '确认保存结果' }).click();
      await expect(dialog).toBeHidden();
      expect(await syncNow(b.page)).toContain('已确认同步到仓库');
      await openRecords(b.page);
      await expect(
        b.page.getByRole('row', { name: /仓库侧标题/ }),
      ).toBeVisible();
      await expect(b.page.getByRole('row', { name: /本机侧标题/ })).toHaveCount(
        0,
      );

      // Delete on A while B edits the same entry: whole-version choice only.
      await openRecords(a.page);
      expect(await syncNow(a.page)).toContain('已确认同步到仓库');
      await openRecords(a.page);
      await a.page
        .getByRole('row', { name: /仓库侧标题/ })
        .getByRole('button', { name: '删除记录' })
        .click();
      await expect(a.page.locator('table tbody tr')).toHaveCount(0);
      await syncNow(a.page);

      await editEntry(b.page, /仓库侧标题/, { text: '删除后又被修改' });
      await syncNow(b.page);
      dialog = await openFirstConflict(b.page);
      await expect(
        dialog.getByText('删除、身份变化或整组整理冲突需要选择完整版本。'),
      ).toBeVisible();
      await expect(
        dialog.getByRole('button', { name: '逐字段合并' }),
      ).toHaveCount(0);
      await dialog.getByRole('button', { name: '保留本机版本' }).click();
      await dialog.getByRole('button', { name: '确认保存结果' }).click();
      await expect(dialog).toBeHidden();
      expect(await syncNow(b.page)).toContain('已确认同步到仓库');

      expect(await syncNow(a.page)).toContain('已确认同步到仓库');
      await openRecords(a.page);
      await expect(
        a.page.getByRole('row', { name: /删除后又被修改/ }),
      ).toBeVisible();
    } finally {
      await a.context.close();
      await b.context.close();
    }
  });

  test('令牌无效时提示更新令牌，远端不产生提交', async ({ browser }) => {
    const remote = new FakeRemote();
    const a = await openDevice(browser, remote);
    try {
      const headBefore = remote.headSha();
      await connectRepo(a.page, remote, { token: 'wrong-synthetic-token' });
      expect(await syncNow(a.page)).toContain(
        '访问令牌无效或已过期，请更新令牌',
      );
      expect(remote.headSha()).toBe(headBefore);
    } finally {
      await a.context.close();
    }
  });

  test('Gitee 仓库通过分支与多文件提交接口完成双设备同步', async ({
    browser,
  }) => {
    const remote = new FakeRemote();
    const a = await openDevice(browser, remote);
    const b = await openDevice(browser, remote);
    try {
      await openApp(a.page);
      await addManualEntry(a.page, {
        text: 'Gitee同步记录',
        start: '2026-09-18T16:00',
        end: '2026-09-18T16:20',
      });
      await connectRepo(a.page, remote, { provider: 'gitee' });
      expect(await syncNow(a.page)).toContain('已确认同步到仓库');

      await connectRepo(b.page, remote, { provider: 'gitee' });
      expect(await syncNow(b.page)).toContain('已确认同步到仓库');
      await openRecords(b.page);
      await expect(
        b.page.getByRole('row', { name: /Gitee同步记录/ }),
      ).toBeVisible();

      const giteeCalls = remote.requests.filter((r) => r.provider === 'gitee');
      expect(
        giteeCalls.some(
          (r) => r.method === 'GET' && r.path.endsWith('/branches/main'),
        ),
      ).toBe(true);
      expect(
        giteeCalls.some(
          (r) => r.method === 'POST' && r.path.endsWith('/commits'),
        ),
      ).toBe(true);
    } finally {
      await a.context.close();
      await b.context.close();
    }
  });
});

import { test, expect } from '@playwright/test';
import { FakeRemote } from './fake-remote';
import { openApp, button, expectNoHorizontalOverflow } from './helpers';
import { createWorkspace, addEntry, toFiles, uid } from '../../lib/core';

test.use({ serviceWorkers: 'block' });

test('首次下载先用近期数据，历史未齐时可计时并查看缺失月份，完整后才可备份', async ({
  page,
  context,
}, info) => {
  test.setTimeout(90000);
  const remote = new FakeRemote();
  const workspace = createWorkspace();
  const add = (day: string, text: string) =>
    addEntry(
      workspace,
      {
        description: text,
        startedAt: day + 'T00:00:00Z',
        endedAt: day + 'T01:00:00Z',
        timeZone: 'UTC',
      },
      uid(),
    );
  add('2026-09-21', '已到达的近期记录');
  for (let i = 0; i < 16; i++)
    add('2014-03-' + String(i + 1).padStart(2, '0'), '历史记录' + i);
  const files = toFiles(workspace);
  remote.seed(files);
  const old = new Set(
    Object.entries(files)
      .filter(([key]) => key.startsWith('entries/2014/'))
      .map(([, body]) => FakeRemote.blobOid(body)),
  );
  const original = remote.headSha();
  await remote.install(context);
  let release!: () => void;
  const wait = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/git/blobs/*', async (route) => {
    if (old.has(route.request().url().split('/').at(-1)!)) await wait;
    await route.fallback();
  });
  const nav = async (name: string) =>
    page
      .locator('.sidebar-nav')
      .getByRole('button', { name, exact: true })
      .click();
  await openApp(page);
  await nav('数据与设置');
  await page.getByLabel('仓库所有者').fill(remote.owner);
  await page.getByLabel('仓库名称').fill(remote.repo);
  await page.getByLabel('分支').fill(remote.branch);
  await page.getByLabel(/访问令牌/).fill(remote.token);
  await button(page, '保存连接').click();
  const status = page.locator('.download-notice');
  try {
    await expect(status).toContainText('近期数据已就绪');
    await expect(status).toContainText('2014-03');
    await expect(status).not.toContainText('2014-03 至 2014-03');
    await expect(
      page.getByRole('progressbar', { name: '历史数据下载进度' }),
    ).toBeVisible();
    await expect(button(page, '导出备份')).toBeDisabled();
    await nav('时间分析');
    await expect(status).toContainText('统计和搜索仅含本机数据');
    await button(page, '全局搜索').last().click();
    await expect(page.getByRole('dialog')).toContainText('2014-03');
    await page.keyboard.press('Escape');
    await nav('今天');
    await expect(page.locator('.timeline-panel')).toContainText(
      '已到达的近期记录',
    );
    await page.getByLabel('正在做什么').fill('下载中开始');
    await button(page, '开始计时').click();
    // The modal makes the timer controls inaccessible until the user decides.
    const confirmation = page.getByRole('alertdialog', {
      name: '确认上传目标？',
    });
    await expect(confirmation).toBeVisible();
    expect(remote.headSha()).toBe(original);
    await confirmation.getByRole('button', { name: '确认上传' }).click();
    await expect(confirmation).toBeHidden();
    await expect(button(page, '结束计时')).toBeVisible();
    await expect.poll(() => remote.headSha()).not.toEqual(original);
    await expect(status).toContainText('2014-03');
    for (const [path, body] of Object.entries(files))
      if (path.startsWith('entries/2014/'))
        expect(remote.files().get(path)).toBe(body);
    await expectNoHorizontalOverflow(page);
    await page.screenshot({ path: info.outputPath('download-progress.png') });
  } finally {
    release();
  }
  await expect(status).toHaveCount(0);
  await expect.poll(() => remote.headSha()).not.toEqual(original);
  expect(
    [...remote.files()]
      .filter(([path]) => path.startsWith('entries/'))
      .flatMap(([, body]) => JSON.parse(body)),
  ).toHaveLength(18);
  await nav('数据与设置');
  await expect(button(page, '导出备份')).toBeEnabled();
  await page.reload();
  await expect(button(page, '结束计时')).toBeVisible();
});

import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import {
  openApp,
  button,
  addManualEntry,
  expectNoHorizontalOverflow,
} from './helpers';
import { FakeRemote } from './fake-remote';
import { addEntry, createWorkspace, toFiles, uid } from '../../lib/core';
import { readArchive } from '../../lib/archive-backup';

test.use({ serviceWorkers: 'block' });
const settings = async (page: Page) => button(page, '数据与设置').click();
const review = (page: Page) => page.getByTestId('workspace-review');
async function configure(
  page: Page,
  remote: FakeRemote,
  provider = 'github',
  auto = false,
) {
  await settings(page);
  if (!auto) await page.getByRole('switch', { name: '自动同步' }).click();
  if (provider === 'gitee')
    await page.getByLabel('仓库服务').selectOption(provider);
  await page.getByLabel('仓库所有者').fill(remote.owner);
  await page.getByLabel('仓库名称').fill(remote.repo);
  await page.getByLabel('分支').fill(remote.branch);
  await page.getByLabel(/访问令牌/).fill(remote.token);
  await button(page, '保存连接').click();
  await expect(page.locator('.notice-floating')).toContainText('连接已保存');
}
async function add(page: Page, text: string, hour = '10') {
  await addManualEntry(page, {
    text,
    start: '2026-09-18T' + hour + ':00',
    end: '2026-09-18T' + hour + ':30',
  });
}
function remoteWithData() {
  const remote = new FakeRemote();
  const workspace = createWorkspace();
  addEntry(
    workspace,
    {
      description: 'only on remote',
      startedAt: '2026-09-18T06:00:00Z',
      endedAt: '2026-09-18T06:20:00Z',
      timeZone: 'UTC',
    },
    uid(),
  );
  remote.seed(toFiles(workspace));
  return remote;
}
test('自动合并已有数据先提示公开范围，取消和未完成导出均不合并，成功备份后继续', async ({
  page,
  context,
}, info) => {
  const remote = remoteWithData();
  remote.visibility = 'public';
  const initial = remote.headSha();
  await remote.install(context);
  await openApp(page);
  await add(page, 'only on device');
  await configure(page, remote, 'github', true);
  const modal = review(page);
  await expect(modal).toContainText('合并两边已有的数据');
  await expect(modal).toContainText(
    /GitHub.*synthetic-owner.*synthetic-life-data.*main.*公开/,
  );
  await expect(modal).toContainText('任何人都能读取');
  await page.setViewportSize({ width: 350, height: 740 });
  await expectNoHorizontalOverflow(page);
  await page.screenshot({ path: info.outputPath('public-merge.png') });
  await modal.getByText('取消', { exact: true }).click();
  await expect(modal).toBeHidden();
  await page.setViewportSize({ width: 1280, height: 860 });
  await expect(button(page, '立即同步')).toBeEnabled();
  expect(remote.headSha()).toBe(initial);
  await button(page, '立即同步').click();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    modal.getByText('导出备份并继续').click(),
  ]);
  const contents = await readArchive(
    new Blob([new Uint8Array(await readFile(await download.path()))]),
  );
  expect(contents.workspace.entries.map((e) => e.description)).toEqual([
    'only on device',
  ]);
  expect(contents.recovery?.joinBackups).toEqual([]);
  await expect(modal).toContainText('已保存，继续');
  expect(remote.headSha()).toBe(initial);
  await modal.getByText('取消', { exact: true }).click();
  await expect(button(page, '立即同步')).toBeEnabled();
  expect(remote.headSha()).toBe(initial);
  await button(page, '立即同步').click();
  await Promise.all([
    page.waitForEvent('download'),
    modal.getByText('导出备份并继续').click(),
  ]);
  await modal.getByText('已保存，继续').click();
  await expect.poll(() => remote.headSha()).not.toBe(initial);
  expect(
    [...remote.files()]
      .filter(([path]) => path.startsWith('entries/'))
      .flatMap(([, body]) => JSON.parse(body)),
  ).toHaveLength(2);
  await expect(modal).toBeHidden();
});
for (const provider of ['github', 'gitee']) {
  test(
    provider +
      ' 保存连接不上传，私有转公开必须重新确认，公开可继续且同一目标不重复询问',
    async ({ page, context }) => {
      const remote = new FakeRemote();
      await remote.install(context);
      await openApp(page);
      await add(page, 'first');
      await configure(page, remote, provider);
      const modal = review(page);
      await expect(modal).toHaveCount(0);
      expect(remote.requests).toHaveLength(0);
      await button(page, '立即同步').click();
      await expect(modal).toContainText('私有');
      await expect(modal).toContainText(
        provider === 'github' ? 'GitHub' : 'Gitee',
      );
      await expect(modal.getByText('导出备份并继续')).toHaveCount(0);
      await modal
        .getByRole('button', { name: '确认上传', exact: true })
        .click();
      await expect.poll(() => remote.files().has('manifest.json')).toBeTruthy();
      await expect(button(page, '立即同步')).toBeEnabled();
      const before = remote.headSha();
      await button(page, '今天').first().click();
      await add(page, 'second', '11');
      await settings(page);
      remote.visibility = 'public';
      await button(page, '立即同步').click();
      await expect(modal).toContainText('任何人都能读取');
      await modal.getByText('取消', { exact: true }).click();
      await expect(button(page, '立即同步')).toBeEnabled();
      expect(remote.headSha()).toBe(before);
      await button(page, '立即同步').click();
      await modal
        .getByRole('button', { name: '确认上传', exact: true })
        .click();
      await expect.poll(() => remote.headSha()).not.toBe(before);
      await expect(button(page, '立即同步')).toBeEnabled();
      const live = remote.headSha();
      await page.reload();
      await page
        .locator('.sidebar-nav')
        .getByRole('button', { name: '今天' })
        .click();
      await add(page, 'third', '12');
      await settings(page);
      await button(page, '立即同步').click();
      await expect.poll(() => remote.headSha()).not.toBe(live);
      await expect(modal).toHaveCount(0);
      expect(
        [...remote.files()]
          .filter(([path]) => path.startsWith('entries/'))
          .flatMap(([, body]) => JSON.parse(body)),
      ).toHaveLength(3);
    },
  );
}
test('可见性未知时可取消，远端替换时导出失败保持本机内容，可另选直接继续', async ({
  page,
  context,
}) => {
  const remote = remoteWithData();
  remote.visibility = 'unknown';
  await remote.install(context);
  await openApp(page);
  await add(page, 'keep until replaced');
  await configure(page, remote);
  await button(page, '立即同步').click();
  const modal = review(page);
  await expect(modal).toContainText('可见性未确认');
  await modal.getByText('取消', { exact: true }).click();
  await page.getByRole('button', { name: /从仓库载入已有工作区/ }).click();
  await expect(modal).toContainText('替换本机数据');
  await page.evaluate(() => {
    URL.createObjectURL = () => {
      throw new Error('synthetic failed export');
    };
  });
  await modal.getByText('导出备份并继续').click();
  await expect(modal.getByRole('alert')).toBeVisible();
  await modal.getByText('取消', { exact: true }).click();
  await button(page, '所有记录').click();
  await expect(page.getByText('keep until replaced').first()).toBeVisible();
  await settings(page);
  await page.getByRole('button', { name: /从仓库载入已有工作区/ }).click();
  await modal.getByText('直接继续').click();
  await expect(page.locator('.notice-floating')).toContainText(
    '已载入远端工作区',
  );
  await button(page, '所有记录').click();
  await expect(page.getByText('only on remote').first()).toBeVisible();
  await expect(page.getByText('keep until replaced')).toHaveCount(0);
});

test('网页版同步设置仅提供托管仓库并说明本机/直连限制', async ({ page }) => {
  await openApp(page);
  await settings(page);
  await expect(page.getByLabel('连接方式')).toHaveCount(0);
  await expect(
    page.getByText('网页版仅支持 GitHub / Gitee 托管仓库'),
  ).toBeVisible();
  await expect(page.getByLabel('仓库服务')).toBeVisible();
  await expect(page.getByLabel('仓库所有者')).toBeVisible();
  await expect(page.getByLabel(/访问令牌/)).toBeVisible();
});

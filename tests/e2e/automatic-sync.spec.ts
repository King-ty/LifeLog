import { test, expect } from '@playwright/test';
import { FakeRemote } from './fake-remote';
import { openApp, button } from './helpers';

test.use({ serviceWorkers: 'block' });

test('自动同步先本地记录、断网继续、恢复补传，手动模式下保持安静', async ({
  page,
  context,
}) => {
  test.setTimeout(90_000);
  const remote = new FakeRemote();
  await remote.install(context);
  const entries = () =>
    [...remote.files()]
      .filter(([key]) => key.startsWith('entries/'))
      .flatMap(([, raw]) => JSON.parse(raw));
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
  const review = page.getByTestId('workspace-review');
  await expect(review).toContainText('私有');
  await expect(review.getByText('导出备份并继续')).toHaveCount(0);
  await button(page, '确认上传').click();
  await expect.poll(() => remote.files().has('manifest.json')).toBe(true);
  await expect(button(page, '立即同步')).toBeEnabled();
  await nav('今天');
  await page.getByLabel('正在做什么').fill('通勤');
  await button(page, '开始计时').click();
  await expect(button(page, '结束计时')).toBeVisible();
  await expect.poll(() => entries()[0]?.description).toBe('通勤');
  expect(entries()[0].endedAt).toBeNull();
  const id = entries()[0].id;
  await context.setOffline(true);
  await expect.poll(() => page.evaluate(() => navigator.onLine)).toBe(false);
  await page.clock.fastForward(80_000);
  await button(page, '结束计时').click();
  await expect(button(page, '开始计时')).toBeVisible();
  expect(entries()[0].endedAt).toBeNull();
  const count = remote.requests.length;
  await page.clock.fastForward(310_000);
  expect(remote.requests.length).toBe(count);
  await context.setOffline(false);
  await expect.poll(() => entries()[0]?.endedAt).toBeTruthy();
  expect(entries()).toHaveLength(1);
  expect(entries()[0].id).toBe(id);
  await nav('数据与设置');
  await expect(button(page, '立即同步')).toBeEnabled();
  const autoSync = page.getByRole('switch', { name: '自动同步' });
  await autoSync.click();
  await expect(autoSync).not.toBeChecked();
  await nav('今天');
  const before = remote.requests.length;
  await button(page, '开始计时').click();
  await expect(button(page, '结束计时')).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await page.clock.fastForward(310_000);
  await nav('数据与设置');
  await expect(autoSync).not.toBeChecked();
  expect(remote.requests.length).toBe(before);
});

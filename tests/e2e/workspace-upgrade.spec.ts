import { test, expect, type Page } from '@playwright/test';
import { addEntry, encodeDataFile, toFiles, clone } from '../../lib/core';
import { DAY_FEATURE } from '../../lib/entry-path';
import { initialState } from '../../lib/local-state';
import { FakeRemote } from './fake-remote';
import { button, expectNoHorizontalOverflow } from './helpers';

test.use({ serviceWorkers: 'block' });

async function seed(page: Page, repo?: FakeRemote) {
  const state = initialState();
  const w = state.workspace;
  const item = addEntry(
    w,
    {
      description: 'sample timer',
      startedAt: '2026-09-20T23:30:00Z',
      endedAt: null,
      timeZone: 'Asia/Shanghai',
    },
    state.deviceId,
  );
  const files = toFiles({ ...w, entries: [] });
  w.manifest.requiredFeatures = w.manifest.requiredFeatures.filter(
    (f) => f !== DAY_FEATURE,
  );
  files['manifest.json'] = encodeDataFile(w.manifest);
  files['entries/2026/09/' + item.id + '.json'] = encodeDataFile(item);
  const baseline = repo ? clone(w) : null;
  if (repo) {
    repo.seed(files);
    state.remote = {
      provider: 'github',
      owner: repo.owner,
      repo: repo.repo,
      branch: repo.branch,
    };
    state.baselineHead = repo.headSha();
    state.linkedWorkspaceId = w.manifest.workspaceId;
    item.description = 'offline timer';
  }
  await page.route('**/__fixture__', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<html></html>' }),
  );
  await page.goto('/__fixture__');
  await page.evaluate(
    ({ state, baseline }) =>
      new Promise<void>((resolve, reject) => {
        const request = indexedDB.open('timeflow-workspaces-v1', 1);
        request.onupgradeneeded = () => {
          const store = request.result.createObjectStore('state');
          store.put({ ...state, hasBaseline: !!baseline }, 'active');
          if (baseline) store.put(baseline, 'baseline');
        };
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          request.result.close();
          resolve();
        };
      }),
    { state, baseline },
  );
  await page.clock.install({ time: new Date('2026-09-21T10:00:00+08:00') });
  await page.goto('/');
  return item;
}

test('暂缓保留原数据库，批准后保留正在计时的记录，重开不再询问', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 740 });
  const entry = await seed(page);
  await expect(button(page, '立即转换')).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await button(page, '暂不升级').click();
  await expect(button(page, '重新检查工作区')).toBeVisible();
  const read = async (key: string) =>
    page.evaluate(
      (key) =>
        new Promise<{ version: number; id?: string }>((resolve, reject) => {
          const open = indexedDB.open('timeflow-workspaces-v1');
          open.onerror = () => reject(open.error);
          open.onsuccess = () => {
            const db = open.result;
            const req = db.transaction('state').objectStore('state').get(key);
            req.onsuccess = () =>
              resolve({
                version: db.version,
                id: (req.result?.header ?? req.result)?.workspace?.entries[0]
                  ?.id,
              });
            req.onerror = () => reject(req.error);
            db.close();
          };
        }),
      key,
    );
  expect(await read('active')).toEqual({ version: 1, id: entry.id });
  await button(page, '重新检查工作区').click();
  await button(page, '立即转换').click();
  await expect(button(page, '结束计时').first()).toBeVisible();
  expect(await read('before-entry-days-v1')).toEqual({
    version: 3,
    id: entry.id,
  });
  await page.reload();
  await expect(button(page, '结束计时').first()).toBeVisible();
  await expect(button(page, '立即转换')).toHaveCount(0);
  await expectNoHorizontalOverflow(page);
});

test('本机、远端转换与未同步修改的上传分别确认', async ({ page, context }) => {
  const remote = new FakeRemote();
  await remote.install(context);
  const item = await seed(page, remote);
  const before = remote.headSha();
  await expect(page.getByRole('alertdialog')).toContainText('暂停自动同步');
  await button(page, '立即转换').click();
  await expect(button(page, '结束计时').first()).toBeVisible();
  expect(remote.requests).toHaveLength(0);
  await page
    .locator('.sidebar-nav')
    .getByRole('button', { name: '数据与设置' })
    .click();
  await page.getByLabel(/访问令牌/).fill(remote.token);
  await button(page, '立即同步').click();
  const dialog = page.getByTestId('workspace-review');
  await expect(dialog).toContainText('转换远端仓库');
  await expect(dialog).toContainText(remote.repo);
  await expect(dialog).toContainText('1 条记录');
  await dialog.getByRole('button', { name: '取消' }).click();
  expect(remote.headSha()).toBe(before);
  await button(page, '立即同步').click();
  await button(page, '确认转换仓库').click();
  await expect(button(page, '确认上传')).toBeVisible();
  const rows = () =>
    JSON.parse(remote.files().get('entries/2026/09/20.json') ?? '[]');
  expect(rows()).toEqual([
    expect.objectContaining({ id: item.id, description: 'sample timer' }),
  ]);
  await button(page, '确认上传').click();
  await expect
    .poll(rows)
    .toEqual([
      expect.objectContaining({ id: item.id, description: 'offline timer' }),
    ]);
});

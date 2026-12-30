import { test, expect, type Page } from '@playwright/test';
import {
  openApp,
  button,
  expectNoHorizontalOverflow,
  pickOption,
} from './helpers';
import { FakeRemote } from './fake-remote';
import { addEntry, toFiles } from '../../lib/core';
import { initialState } from '../../lib/local-state';
import { archiveBlob } from '../../lib/archive-backup';

test.use({ serviceWorkers: 'block' });

function sample() {
  const state = initialState();
  addEntry(
    state.workspace,
    {
      description: '阅读',
      source: 'timer',
      startedAt: '2026-09-21T01:50:00.000Z',
      endedAt: null,
      timeZone: 'Asia/Shanghai',
    },
    state.deviceId,
  );
  return state;
}
async function preview(page: Page, english = false) {
  const archive = await archiveBlob(sample());
  await openApp(page);
  await button(page, '数据与设置').click();
  if (english) {
    await pickOption(page, 'Language / 语言', 'English');
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  }
  await page.locator('input[type="file"]').setInputFiles({
    name: 'synthetic.zip',
    mimeType: 'application/zip',
    buffer: Buffer.from(await archive.arrayBuffer()),
  });
  const dialog = page.getByRole('alertdialog');
  await expect(dialog.locator('.temporary-timer')).toBeVisible();
  return dialog;
}
const rows = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<
        {
          id: string;
          description: string;
          startedAt: string;
          endedAt: string | null;
        }[]
      >((resolve, reject) => {
        const db = indexedDB.open('timeflow-workspaces-v1');
        db.onerror = () => reject(db.error);
        db.onsuccess = () => {
          const tx = db.result.transaction('entries');
          const read = tx.objectStore('entries').getAll();
          tx.oncomplete = () => {
            db.result.close();
            resolve(read.result.map((row) => row.entry));
          };
          tx.onabort = () => reject(tx.error);
        };
      }),
  );

test('恢复时可提前计时，转入已有计时的工作区后保留两条且只提示一次', async ({
  page,
}, info) => {
  const dialog = await preview(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await button(page, '开始临时计时').click();
  await expect(button(page, '结束临时计时')).toBeVisible();
  await page.clock.fastForward(73000);
  await expect(dialog.locator('.temporary-summary strong')).toContainText(
    '00:01:',
  );
  await expectNoHorizontalOverflow(page);
  await page.screenshot({ path: info.outputPath('restore-running.png') });
  expect(await rows(page)).toHaveLength(0);
  await button(page, '直接恢复').click();
  await expect(dialog).toBeHidden();
  await expect(button(page, '查看计时')).toBeVisible();
  await expect(page.getByText('新计时与原有计时同时进行。')).toBeVisible();
  await expect.poll(() => rows(page)).toHaveLength(2);
  expect((await rows(page)).every((e) => e.endedAt === null)).toBe(true);
  await page.screenshot({ path: info.outputPath('parallel-notice.png') });
  await button(page, '查看计时').click();
  await expect(page.locator('.timer-parallel-row')).toContainText('阅读');
  await page.screenshot({ path: info.outputPath('parallel-home.png') });
  await page.reload();
  await expect(page.locator('.timer-parallel-row')).toContainText('阅读');
  await expect(button(page, '查看计时')).toHaveCount(0);
  await expect(page.locator('.temporary-timer')).toHaveCount(0);
  expect(await rows(page)).toHaveLength(2);
});

test('英文窄屏取消恢复，保留点击结束瞬间的本机短计时', async ({
  page,
}, info) => {
  const dialog = await preview(page, true);
  await page.setViewportSize({ width: 360, height: 780 });
  await button(page, 'Start temporary timer').click();
  await expect(button(page, 'Stop temporary timer')).toBeVisible();
  await page.clock.fastForward(8500);
  await button(page, 'Stop temporary timer').click();
  await expect(button(page, 'Save elapsed time')).toBeVisible();
  await expectNoHorizontalOverflow(page);
  expect(
    await dialog.evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBeLessThanOrEqual(1);
  expect(
    await dialog
      .getByRole('button', { name: 'Export backup and restore' })
      .evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBeLessThanOrEqual(1);
  await page.screenshot({ path: info.outputPath('short-english.png') });
  await page.clock.fastForward(63000);
  await button(page, 'Save elapsed time').click();
  await expect(dialog.getByText(/1 saved locally/)).toBeVisible();
  await button(page, 'Cancel').click();
  await expect(dialog).toBeHidden();
  await expect.poll(() => rows(page)).toHaveLength(1);
  const [entry] = await rows(page);
  expect(entry.description).toBe('');
  const elapsed = Date.parse(entry.endedAt!) - Date.parse(entry.startedAt);
  expect(elapsed).toBeGreaterThanOrEqual(8500);
  expect(elapsed).toBeLessThan(60000);
});

test('预览时另开标签页不会抢先转正，刷新后接回临时计时', async ({
  page,
  context,
}) => {
  await preview(page);
  await button(page, '开始临时计时').click();
  await expect(button(page, '结束临时计时')).toBeVisible();
  const other = await context.newPage();
  await openApp(other);
  await expect(button(other, '开始计时')).toBeVisible();
  expect(await rows(other)).toHaveLength(0);
  await other.close();
  await page.clock.fastForward(125000);
  await page.reload();
  await expect(button(page, '结束计时')).toBeVisible();
  await expect(page.locator('.timer-clock:visible').first()).toContainText(
    '00:02:',
  );
  expect(await rows(page)).toHaveLength(1);
});

test('设备时钟回拨时允许修正起止时间，取消恢复后按修正值保存', async ({
  page,
}, info) => {
  const dialog = await preview(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await button(page, '开始临时计时').click();
  await expect(button(page, '结束临时计时')).toBeVisible();
  await page.clock.setSystemTime(new Date('2026-09-21T09:55:00+08:00'));
  await button(page, '结束临时计时').click();
  const area = dialog.locator('.temporary-timer');
  await expect(area.getByRole('alert')).toContainText(
    '结束时间必须晚于开始时间',
  );
  await area.getByLabel(/开始时间/).fill('2026-09-21T09:40:07');
  await area.getByLabel(/结束时间/).fill('2026-09-21T09:54:03');
  await expectNoHorizontalOverflow(page);
  await expect(area.getByRole('alert')).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('time-correction.png') });
  await area.getByRole('button', { name: '结束计时', exact: true }).click();
  await expect(area.getByText(/已暂存 1 条/)).toBeVisible();
  await button(page, '取消').click();
  await expect.poll(() => rows(page)).toHaveLength(1);
  const [entry] = await rows(page);
  expect(entry.startedAt).toBe('2026-09-21T01:40:07.000Z');
  expect(entry.endedAt).toBe('2026-09-21T01:54:03.000Z');
});

test('暂存或转正写入失败时给出重试入口，恢复后仍能结束同一条计时', async ({
  page,
}, info) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.name));
  const dialog = await preview(page);
  async function interrupt(store: string) {
    await page.evaluate((selected) => {
      const method = selected === 'entries' ? 'add' : 'put';
      const put = Object.getOwnPropertyDescriptor(
        IDBObjectStore.prototype,
        method,
      )!.value as IDBObjectStore['put'];
      IDBObjectStore.prototype[method] = function (...args) {
        const request = put.apply(this, args);
        if (this.name === selected) {
          IDBObjectStore.prototype[method] = put;
          request.addEventListener('success', () => this.transaction.abort());
        }
        return request;
      };
    }, store);
  }
  await interrupt('pending');
  await button(page, '开始临时计时').click();
  await expect(dialog.getByText(/无法读写本机临时计时/)).toBeVisible();
  await button(page, '重试').click();
  await button(page, '开始临时计时').click();
  await expect(button(page, '结束临时计时')).toBeVisible();
  await page.clock.fastForward(68000);
  await interrupt('entries');
  await button(page, '取消').click();
  await expect(
    page.getByText('临时计时仍在本机，暂未写入工作区。'),
  ).toBeVisible();
  expect(await rows(page)).toHaveLength(0);
  await page
    .locator('.temporary-timer')
    .screenshot({ path: info.outputPath('retry.png') });
  await button(page, '重试').click();
  await expect.poll(() => rows(page)).toHaveLength(1);
  const [active] = await rows(page);
  await page.reload();
  await button(page, '结束计时').first().click();
  await expect.poll(async () => (await rows(page))[0]?.endedAt).toBeTruthy();
  const saved = await rows(page);
  expect(saved).toHaveLength(1);
  expect(saved[0].id).toBe(active.id);
  expect(saved[0].startedAt).toBe(active.startedAt);
  expect(errors).toEqual([]);
});

test('首次同步等待近期记录时开始，远端正在计时也不会被结束', async ({
  page,
  context,
}, info) => {
  test.setTimeout(90000);
  const remote = new FakeRemote();
  const files = toFiles(sample().workspace);
  remote.seed(files);
  await remote.install(context);
  let release!: () => void;
  const wait = new Promise<void>((r) => {
    release = r;
  });
  await page.route('**/git/blobs/*', async (route) => {
    await wait;
    await route.fallback();
  });
  await openApp(page);
  await button(page, '数据与设置').click();
  await page.getByLabel('仓库所有者').fill(remote.owner);
  await page.getByLabel('仓库名称').fill(remote.repo);
  await page.getByLabel('分支').fill(remote.branch);
  await page.getByLabel(/访问令牌/).fill(remote.token);
  await button(page, '保存连接').click();
  try {
    await button(page, '开始临时计时').click({ timeout: 15000 });
    await expect(button(page, '结束临时计时')).toBeVisible();
    await page
      .locator('.temporary-timer')
      .screenshot({ path: info.outputPath('first-download.png') });
    expect(await rows(page)).toHaveLength(0);
  } finally {
    release();
  }
  await expect.poll(() => rows(page), { timeout: 20000 }).toHaveLength(2);
  await expect(page.locator('.temporary-timer')).toHaveCount(0);
  const current = await rows(page);
  expect(current.every((e) => !e.endedAt)).toBe(true);
  expect(current.some((e) => e.description === '阅读')).toBe(true);
  const approve = button(page, '确认上传');
  await expect(approve).toBeVisible();
  await page.clock.fastForward(9000);
  const uploaded = () =>
    [...remote.files()]
      .filter(([path]) => path.startsWith('entries/'))
      .flatMap(([, body]) => JSON.parse(body));
  expect(uploaded()).toHaveLength(1);
  await approve.click();
  await expect.poll(uploaded).toHaveLength(2);
  await expect(button(page, '查看计时')).toBeVisible();
  for (const entry of uploaded()) expect(entry.endedAt).toBeNull();
});

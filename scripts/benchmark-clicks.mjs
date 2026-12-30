// Run after building scripts/performance-browser/vite.config.mjs.
// All page requests are served from the synthetic bundle, with no HTTP server.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';

const dir = resolve(
  process.argv.includes('--original')
    ? 'work/lifelog-goal/baseline/work/performance-browser-dist'
    : 'work/performance-browser-dist',
);
const browser = await chromium.launch({
  args: ['--enable-precise-memory-info'],
});
try {
  for (const count of [1000, 10000, 50000]) {
    const page = await browser.newPage({
      locale: 'zh-CN',
      timezoneId: 'Asia/Shanghai',
      serviceWorkers: 'block',
    });
    const session = await page.context().newCDPSession(page);
    const measureHeap = async (row) => {
      const { usedSize } = await session.send('Runtime.getHeapUsage');
      row.heapMiB = +(usedSize / 2 ** 20).toFixed(1);
    };
    page.on('pageerror', (e) => console.error(e.message));
    await page.route('**/*', (route) => {
      const { origin, pathname } = new URL(route.request().url());
      if (
        origin !== 'http://localhost' ||
        !/^\/(?:assets\/[\w.-]+)?$/.test(pathname)
      )
        return route.abort();
      return route.fulfill({
        path: resolve(dir, pathname.slice(1) || 'index.html'),
      });
    });
    let now = Date.parse('2026-09-02T01:00:02Z');
    await page.clock.setFixedTime(now);
    await page.goto('http://localhost/');
    const timer = (name) =>
      page.getByRole('button', { name, exact: true }).first();
    await timer('开始计时').waitFor();
    await page.evaluate((n) => window.seedHistory(n), count);
    await page.reload();
    await timer('开始计时').waitFor();
    const cold = await page.evaluate(
      () =>
        JSON.parse(document.querySelector('#qa pre').textContent)
          .renderAfterModuleMs,
    );
    await page.evaluate(() => {
      const round = (n) => +n.toFixed(1);
      let sample;
      for (const proto of [IDBObjectStore.prototype, IDBIndex.prototype])
        for (const op of [
          'get',
          'put',
          'getAll',
          'openCursor',
          'delete',
          'add',
        ]) {
          const original = proto[op];
          if (!original) continue;
          proto[op] = function (...args) {
            const result = original.apply(this, args);
            if (
              !sample ||
              (this.objectStore ?? this).transaction.db.name !==
                'timeflow-workspaces-v1'
            )
              return result;
            const item = sample;
            const read = ['get', 'getAll', 'openCursor'].includes(op);
            const key = args[read || op === 'delete' ? 0 : 1];
            const name =
              this.name === 'state' && typeof key === 'string'
                ? key.split(':')[0]
                : this.name;
            const code = op + '.' + name;
            item.io[code] = (item.io[code] || 0) + 1;
            const observe = (v) => {
              const n =
                v?.workspace?.entries?.length ??
                (Array.isArray(v)
                  ? v.filter((item) => item.entry?.startedAt).length
                  : v?.entry?.startedAt || v?.startedAt
                    ? 1
                    : 0);
              if (read) item.entriesRead += n;
              else item.entriesWritten += n;
            };
            if (read)
              result.addEventListener('success', () => observe(result.result));
            else if (op !== 'delete') observe(args[0]);
            if (
              typeof key === 'string' &&
              key.startsWith('backup:') &&
              (op === 'put' || op === 'add')
            )
              item.backup = true;
            return result;
          };
        }
      window.measureClick = (element, commit) =>
        new Promise((resolve, reject) => {
          const timeout = setTimeout(
            () => reject(Error('Missing commit or render')),
            15000,
          );
          const t = performance.now();
          sample = { io: {}, entriesRead: 0, entriesWritten: 0, backup: false };
          const frames = () =>
            requestAnimationFrame(() =>
              requestAnimationFrame(() => {
                clearTimeout(timeout);
                sample.ms = round(performance.now() - t);
                resolve(sample);
                sample = null;
              }),
            );
          if (commit)
            window.addEventListener(
              'timeflow-changed',
              () => {
                sample.committedMs = round(performance.now() - t);
                frames();
              },
              { once: true },
            );
          element.click();
          if (!commit) frames();
        });
    });
    const rows = { start: [], stop: [], records: [], review: [], settings: [] };
    for (let i = 0; i < 23; i++) {
      for (const [key, label, delta] of [
        ['start', '开始计时', 2000],
        ['stop', '结束计时', 65000],
      ]) {
        now += delta;
        if ((i === 21 && key === 'start') || (i === 22 && key === 'stop'))
          now += 16 * 60000;
        await page.clock.setFixedTime(now);
        await timer(label).waitFor();
        const row = await timer(label).evaluate((el) =>
          window.measureClick(el, true),
        );
        await measureHeap(row);
        if (i > 0) rows[key].push(row);
      }
    }
    for (let i = 0; i < 11; i++) {
      for (const [key, label] of [
        ['records', '所有记录'],
        ['review', '每日回顾'],
        ['settings', '数据与设置'],
      ]) {
        const target = page
          .locator('.sidebar-nav')
          .getByRole('button', { name: label, exact: true });
        const row = await target.evaluate((el) =>
          window.measureClick(el, false),
        );
        await measureHeap(row);
        if (i > 0) rows[key].push(row);
        else await page.waitForTimeout(500);
      }
    }
    await page.reload();
    await timer('开始计时').waitFor();
    const restart = await page.evaluate((n) => window.verifyHistory(n), count);
    const summary = {};
    function stats(items, field) {
      const values = items.map((r) => r[field]).sort((a, b) => a - b);
      return [
        values.length,
        ...[0.5, 0.95].map((q) => values[Math.ceil(values.length * q) - 1]),
      ];
    }
    for (const [key, items] of Object.entries(rows)) {
      const normal = items.filter((r) => !r.backup);
      summary[key] = stats(normal, 'ms');
      if (key === 'start' || key === 'stop') {
        assert.ok(normal.length >= 20);
        summary[key + 'Commit'] = stats(normal, 'committedMs');
        summary[key + 'Due'] = stats(
          items.filter((r) => r.backup),
          'ms',
        );
        summary[key + 'Mixed'] = stats(items, 'ms');
      }
    }
    console.error({ count, cold, summary, restart });
    console.log(
      JSON.stringify({
        browser: browser.version(),
        count,
        cold,
        summary,
        restart,
        rows,
      }),
    );
    await page.close();
  }
} finally {
  await browser.close();
}

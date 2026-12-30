// Run after building scripts/performance-browser/vite.config.mjs.
// This measures the Web UI, local storage, sync queue and GitHub client.
// Branch, repository visibility and commit requests all stay local.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
const sizes = (process.argv[2] || '1000,10000,50000').split(',').map(Number);
const pairs = Number(process.argv[3] || 5);
assert.ok(sizes.every((n) => Number.isInteger(n) && n >= 1000 && n <= 50000));
assert.ok(Number.isInteger(pairs) && pairs >= 1 && pairs <= 10);
const dir = resolve('work/performance-browser-dist');
const browser = await chromium.launch();
try {
  for (const count of sizes) {
    const page = await browser.newPage({
      locale: 'zh-CN',
      timezoneId: 'Asia/Shanghai',
      serviceWorkers: 'block',
    });
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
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
    await page.addInitScript(() => {
      const results = {
        head: sessionStorage.getItem('synthetic-head') || 'fixture0',
        reads: 0,
        requests: 0,
        visibilityChecks: 0,
        commits: 0,
        waiting: '',
        failure: '',
      };
      window.gitStats = results;
      const response = (value) =>
        new Response(JSON.stringify(value), {
          headers: { 'content-type': 'application/json' },
        });
      function check(value) {
        if (!value) {
          results.failure = 'Unexpected request or timer';
          throw Error(results.failure);
        }
      }
      window.syntheticGit = (url, init) => {
        const { origin, pathname: path } = new URL(url);
        check(origin === 'https://api.github.com');
        results.requests++;
        if (path === '/repos/example/synthetic') {
          results.visibilityChecks++;
          return response({ private: true });
        }
        if (path === '/repos/example/synthetic/git/ref/heads/main') {
          results.reads++;
          return response({ object: { sha: results.head } });
        }
        check(path === '/graphql' && init.method === 'POST');
        const {
          variables: { input },
        } = JSON.parse(init.body);
        check(
          input.expectedHeadOid === results.head &&
            input.fileChanges.additions.length === 1 &&
            !input.fileChanges.deletions.length,
        );
        const { path: filename, contents } = input.fileChanges.additions[0];
        const day = JSON.parse(
          new TextDecoder().decode(
            Uint8Array.from(atob(contents), (x) => x.charCodeAt(0)),
          ),
        );
        const row = day.find((e) =>
          results.waiting
            ? e.id === results.waiting
            : !e.endedAt && !e.deletedAt,
        );
        check(
          row &&
            filename ===
              'entries/' +
                new Date(row.startedAt)
                  .toISOString()
                  .slice(0, 10)
                  .replaceAll('-', '/') +
                '.json',
        );
        if (results.waiting)
          check(
            row.id === results.waiting &&
              Date.parse(row.endedAt) > Date.parse(row.startedAt),
          );
        else check(!row.endedAt);
        results.waiting = row.endedAt ? '' : row.id;
        results.head = 'fixture' + ++results.commits;
        sessionStorage.setItem('synthetic-head', results.head);
        return response({
          data: { createCommitOnBranch: { commit: { oid: results.head } } },
        });
      };
    });
    let now = Date.parse('2026-09-02T01:00:02Z');
    await page.clock.setFixedTime(now);
    const button = (name) =>
      page.getByRole('button', { name, exact: true }).first();
    await page.goto('http://localhost/');
    await button('开始计时').waitFor();
    await page.evaluate((n) => window.seedHistory(n, true), count);
    await page.reload();
    await button('开始计时').waitFor();
    await page.waitForFunction(() => window.gitStats.reads > 0);
    await page.evaluate(() => {
      let current;
      for (const key of ['get', 'getAll', 'openCursor']) {
        const orig = IDBObjectStore.prototype[key];
        IDBObjectStore.prototype[key] = function (...args) {
          if (current && this.name === 'entries') {
            if (key === 'get') current.byId++;
            else current.scans++;
          }
          return orig.apply(this, args);
        };
      }
      window.capture = (button) =>
        new Promise((done, fail) => {
          const start = performance.now(),
            initial = window.gitStats.commits;
          const timeout = setTimeout(
            () => fail(Error(window.gitStats.failure || 'Missing receipt')),
            90000,
          );
          current = {
            byId: 0,
            scans: 0,
            requests: -window.gitStats.requests,
            localMs: 0,
            ackMs: 0,
            maxDelayMs: 0,
          };
          let last = start;
          const timer = setInterval(() => {
            const now = performance.now();
            current.maxDelayMs = Math.max(
              current.maxDelayMs,
              Math.round(now - last),
            );
            last = now;
          }, 10);
          const notice = (e) => {
            const s = e.detail;
            if (!current.localMs)
              current.localMs = Math.max(
                1,
                Math.round(performance.now() - start),
              );
            if (
              window.gitStats.commits !== initial + 1 ||
              s.baselineHead !== window.gitStats.head ||
              s.syncOwner ||
              s.dirty
            )
              return;
            current.ackMs = Math.round(performance.now() - start);
            current.requests += window.gitStats.requests;
            window.removeEventListener('timeflow-changed', notice);
            setTimeout(() => {
              clearTimeout(timeout);
              clearInterval(timer);
              done(current);
              current = null;
            }, 25);
          };
          window.addEventListener('timeflow-changed', notice);
          button.click();
        });
    });
    const samples = { start: [], stop: [] };
    for (let i = 0; i < pairs; i++)
      for (const [key, label, step] of [
        ['start', '开始计时', 2000],
        ['stop', '结束计时', 65000],
      ]) {
        now += step;
        await page.clock.setFixedTime(now);
        const row = await button(label).evaluate((el) => window.capture(el));
        assert.equal(row.requests, 3);
        assert.equal(row.scans, 0, 'Full history read during timer sync');
        samples[key].push(row);
      }
    const stats = await page.evaluate(() => window.gitStats);
    assert.equal(stats.commits, pairs * 2);
    assert.equal(stats.visibilityChecks, stats.commits);
    assert.equal(stats.waiting, '');
    assert.equal(stats.failure, '');
    await page.reload();
    await button('开始计时').waitFor();
    const restart = await page.evaluate(
      ([size, n, head]) => window.verifyHistory(size, n, head),
      [count, pairs, stats.head],
    );
    assert.deepEqual(errors, []);
    console.log(JSON.stringify({ count, pairs, samples, restart }));
    await page.close();
  }
} finally {
  await browser.close();
}

// Zero-dependency browser smoke test for the built static web app (dist-web).
// Drives headless Chrome over the DevTools protocol using synthetic data only.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join, resolve, sep } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const root = resolve(process.argv[2] || 'dist-web');
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.wasm': 'application/wasm',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
};

function findChrome() {
  const candidates = [
    process.env.CHROME_PATH,
    ...(process.platform === 'darwin'
      ? [
          '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
          '/Applications/Chromium.app/Contents/MacOS/Chromium',
        ]
      : []),
    ...(process.platform === 'win32'
      ? [
          join(
            process.env['PROGRAMFILES'] || 'C:\\Program Files',
            'Google\\Chrome\\Application\\chrome.exe',
          ),
        ]
      : []),
  ].filter(Boolean);
  for (const path of candidates) if (existsSync(path)) return path;
  for (const name of [
    'google-chrome',
    'google-chrome-stable',
    'chromium',
    'chromium-browser',
  ]) {
    const found = spawnSync('which', [name], { encoding: 'utf8' });
    if (found.status === 0 && found.stdout.trim()) return found.stdout.trim();
  }
  throw new Error(
    'Chrome/Chromium not found. Install Google Chrome or set CHROME_PATH.',
  );
}

async function serveStatic(directory) {
  // Lets the update check simulate a redeployed worker without touching dist.
  let workerOverride = null;
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://127.0.0.1');
      let path = resolve(directory, '.' + decodeURIComponent(url.pathname));
      if (path !== directory && !path.startsWith(directory + sep)) {
        res.writeHead(403).end();
        return;
      }
      if ((await stat(path).catch(() => null))?.isDirectory())
        path = join(path, 'index.html');
      const body =
        url.pathname === '/sw.js' && workerOverride !== null
          ? workerOverride
          : await readFile(path);
      res.writeHead(200, {
        'Content-Type': MIME[extname(path)] || 'application/octet-stream',
      });
      res.end(body);
    } catch {
      res.writeHead(404).end('Not found');
    }
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  return {
    server,
    port: server.address().port,
    setWorker: (body) => (workerOverride = body),
  };
}

async function launchChrome() {
  const profile = await mkdtemp(join(tmpdir(), 'lifelog-web-smoke-'));
  const args = [
    '--headless=new',
    '--disable-gpu',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-background-networking',
    '--lang=zh-CN',
    '--accept-lang=zh-CN,zh',
    '--remote-debugging-port=0',
    `--user-data-dir=${profile}`,
    ...(process.platform === 'linux' ? ['--no-sandbox'] : []),
    'about:blank',
  ];
  const child = spawn(findChrome(), args, {
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  const wsUrl = await new Promise((done, fail) => {
    let log = '';
    const timer = setTimeout(
      () => fail(new Error('Chrome did not start:\n' + log)),
      20000,
    );
    child.stderr.on('data', (chunk) => {
      log += chunk;
      const match = log.match(/DevTools listening on (ws:\/\/\S+)/);
      if (match) {
        clearTimeout(timer);
        done(match[1]);
      }
    });
    child.once('exit', (code) => {
      clearTimeout(timer);
      fail(new Error(`Chrome exited early (${code}):\n` + log));
    });
  });
  const { port } = new URL(wsUrl);
  let page;
  for (let i = 0; i < 50 && !page; i++) {
    const targets = await fetch(`http://127.0.0.1:${port}/json/list`).then(
      (r) => r.json(),
    );
    page = targets.find((t) => t.type === 'page');
    if (!page) await delay(100);
  }
  assert.ok(page, 'No Chrome page target');
  const socket = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((done, fail) => {
    socket.addEventListener('open', done, { once: true });
    socket.addEventListener('error', fail, { once: true });
  });
  let nextId = 1;
  const pending = new Map();
  const exceptions = [];
  socket.addEventListener('message', (event) => {
    const msg = JSON.parse(event.data);
    if (msg.id && pending.has(msg.id)) {
      const { done, fail } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) fail(new Error(msg.error.message));
      else done(msg.result);
    } else if (msg.method === 'Runtime.exceptionThrown') {
      exceptions.push(
        msg.params.exceptionDetails.exception?.description ||
          msg.params.exceptionDetails.text,
      );
    }
  });
  const send = (method, params = {}) =>
    new Promise((done, fail) => {
      const id = nextId++;
      pending.set(id, { done, fail });
      socket.send(JSON.stringify({ id, method, params }));
    });
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', {
    width: 1280,
    height: 800,
    deviceScaleFactor: 1,
    mobile: false,
  });
  // Keep UI labels deterministic regardless of the host machine's language.
  await send('Emulation.setLocaleOverride', { locale: 'zh-CN' }).catch(
    () => {},
  );
  const evaluate = async (expression) => {
    const result = await send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (result.exceptionDetails)
      throw new Error(
        result.exceptionDetails.exception?.description ||
          result.exceptionDetails.text,
      );
    return result.result.value;
  };
  return {
    send,
    evaluate,
    exceptions,
    async close() {
      socket.close();
      child.kill();
      await new Promise((done) => child.once('close', done));
      await rm(profile, { recursive: true, force: true });
    },
  };
}

const pageHelpers = `
  const visible = (el) => !!el && el.getClientRects().length > 0 && !el.closest('[hidden]');
  const button = (label) => [...document.querySelectorAll('button')].find((b) => {
    const name = (b.getAttribute('aria-label') || b.textContent || '').replace(/\\s+/g, ' ').trim();
    return visible(b) && !b.disabled && (name === label || name.endsWith(' ' + label));
  });
  const text = () => document.body?.innerText || '';
  const setValue = (el, value) => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  };
`;

async function run() {
  await stat(join(root, 'index.html')).catch(() => {
    throw new Error(`Missing ${root}/index.html; run npm run build first.`);
  });
  const { version } = JSON.parse(await readFile('package.json', 'utf8'));
  const { server, port, setWorker } = await serveStatic(root);
  const browser = await launchChrome();
  const passed = [];
  const step = async (name, fn) => {
    await fn();
    passed.push(name);
    console.log(`ok - ${name}`);
  };
  const waitFor = async (expression, description, timeout = 10000) => {
    const until = Date.now() + timeout;
    while (Date.now() < until) {
      if (
        await browser.evaluate(
          `(() => { ${pageHelpers} return (${expression}); })()`,
        )
      )
        return;
      await delay(100);
    }
    const body = await browser.evaluate(
      '`viewport=${window.innerWidth}x${window.innerHeight} version=${document.querySelector(".version-label")?.textContent || "missing"}\\n` + (document.body?.innerText || "").slice(0, 800)',
    );
    throw new Error(`Timed out waiting for ${description}.\nPage:\n${body}`);
  };
  const click = async (label) => {
    const clicked = await browser.evaluate(
      `(() => { ${pageHelpers} const b = button(${JSON.stringify(label)}); if (!b) return false; b.click(); return true; })()`,
    );
    assert.ok(clicked, `Button not found or disabled: ${label}`);
  };

  try {
    await step('boots the built web app on Today', async () => {
      await browser.send('Page.navigate', { url: `http://127.0.0.1:${port}/` });
      await waitFor(`text().includes('每日时间分布')`, 'Today page');
      // Poll the sidebar label itself: on slow CI runners innerText can be
      // read before the sidebar finishes its first layout.
      await waitFor(
        `new RegExp('WEB\\\\s+' + ${JSON.stringify(version.replaceAll('.', '\\.'))} + ' · [0-9a-f]{7}').test(document.querySelector('.version-label')?.textContent || '')`,
        'footer version label with build commit',
      );
      await waitFor(`!!document.querySelector('.sidebar-nav')`, 'sidebar nav');
      assert.equal(
        await browser.evaluate(
          `[...document.querySelectorAll('.sidebar-nav button')].some((b) => b.textContent.trim() === '快捷记录')`,
        ),
        false,
        'Web sidebar should not show the desktop-only Quick Record entry',
      );
    });

    const timerClock = () =>
      browser.evaluate(
        `document.querySelector('.timer-clock')?.textContent?.trim() || ''`,
      );
    const clockSeconds = (value) =>
      value.split(':').reduce((sum, part) => sum * 60 + Number(part), 0);
    // Start mid-minute so a whole-minute floor would be visible on the clock,
    // while leaving room to stop before the next minute boundary.
    const waitForMidMinute = () =>
      waitFor(
        `(() => { const s = new Date().getSeconds(); return s >= 5 && s < 45; })()`,
        'mid-minute start window',
        65000,
      );

    await step(
      'stopping a timer under 1 minute freezes the clock and asks to keep, discard or save elapsed time',
      async () => {
        await waitForMidMinute();
        await click('开始计时');
        await waitFor(
          `!!button('结束计时') && text().includes('正在记录')`,
          'running timer',
        );
        const fresh = await timerClock();
        assert.ok(
          clockSeconds(fresh) <= 2,
          `fresh timer should start near 00:00:00 mid-minute, got ${fresh}`,
        );
        await delay(1200);
        await click('结束计时');
        await waitFor(
          `text().includes('记录时间太短') && !!button('继续计时') && !!button('放弃记录') && !!button('保留实际时长')`,
          'short-timer dialog',
        );
        const frozen = await timerClock();
        await delay(2200);
        assert.equal(
          await timerClock(),
          frozen,
          'clock should stay frozen while the short-timer dialog is open',
        );
        await click('继续计时');
        await waitFor(
          `!text().includes('记录时间太短') && !!button('结束计时')`,
          'timer keeps running',
        );
        await waitFor(
          `document.querySelector('.timer-clock')?.textContent?.trim() !== ${JSON.stringify(frozen)}`,
          'clock resumes after choosing keep',
        );
        await click('结束计时');
        await waitFor(`!!button('保留实际时长')`, 'short-timer dialog again');
        await click('保留实际时长');
        await waitFor(
          `!!button('开始计时')`,
          'timer stopped with elapsed time',
        );
      },
    );

    await step('short timers remain below one minute in the list', async () => {
      await click('所有记录');
      await waitFor(
        `text().includes('记录明细') && text().includes('1 分钟')`,
        'record list with 1 minute',
      );
      const table = await browser.evaluate(
        `document.querySelector('table')?.innerText || ''`,
      );
      assert.match(table, /不足 1 分钟/);
      assert.doesNotMatch(table, /\d+ 秒/);
    });

    await step(
      'discarding a short timer removes it and restarts the next timer at zero',
      async () => {
        await click('今天');
        await waitFor(`!!button('开始计时')`, 'Today timer');
        await waitForMidMinute();
        await click('开始计时');
        await waitFor(`!!button('结束计时')`, 'running timer');
        await delay(1500);
        await click('结束计时');
        await waitFor(`!!button('放弃记录')`, 'short-timer dialog');
        await click('放弃记录');
        await waitFor(
          `text().includes('已放弃这段不足 1 分钟的计时')`,
          'discard notice',
        );
        await waitForMidMinute();
        await click('开始计时');
        await waitFor(`!!button('结束计时')`, 'restarted timer');
        const restarted = await timerClock();
        assert.ok(
          clockSeconds(restarted) <= 2,
          `timer after discard should start near 00:00:00, got ${restarted}`,
        );
        await click('结束计时');
        await waitFor(`!!button('放弃记录')`, 'short-timer dialog again');
        await click('放弃记录');
        await waitFor(
          `text().includes('已放弃这段不足 1 分钟的计时')`,
          'second discard notice',
        );
        await click('所有记录');
        await waitFor(`text().includes('记录明细')`, 'record list');
        const rows = await browser.evaluate(
          `document.querySelectorAll('table tbody tr').length`,
        );
        assert.equal(rows, 1);
      },
    );

    await step(
      'manual entry rejects equal boundaries and saves valid ones',
      async () => {
        await click('补记');
        await waitFor(`text().includes('补记一段时间')`, 'manual entry dialog');
        const extraVisible = () =>
          browser.evaluate(
            `(() => { const el = document.querySelector('#entry-extra-fields'); return !!el && !el.hidden; })()`,
          );
        assert.equal(
          await extraVisible(),
          false,
          'entry link fields should start collapsed on desktop too',
        );
        assert.ok(
          await browser.evaluate(
            `(() => { ${pageHelpers} const r = button('保存记录')?.getBoundingClientRect(); return !!r && r.bottom <= window.innerHeight; })()`,
          ),
          'save button should be visible without scrolling',
        );
        await click('标签与关联');
        assert.equal(await extraVisible(), true, 'toggle expands link fields');
        await click('标签与关联');
        assert.equal(
          await extraVisible(),
          false,
          'toggle collapses link fields again',
        );
        const setRange = (start, end) =>
          browser.evaluate(`(() => { ${pageHelpers}
          const inputs = [...document.querySelectorAll('[role="dialog"] input[type="datetime-local"]')];
          if (inputs.length < 2) return false;
          setValue(inputs[0], ${JSON.stringify(start)});
          setValue(inputs[1], ${JSON.stringify(end)});
          return true;
        })()`);
        assert.ok(await setRange('2026-09-18T09:00', '2026-09-18T09:00'));
        await click('保存记录');
        await waitFor(
          `document.querySelector('.form-error')?.textContent.includes('结束时间必须晚于开始时间')`,
          'equal boundaries error',
        );
        assert.ok(await setRange('2026-09-18T09:00', '2026-09-18T09:30'));
        await click('保存记录');
        await waitFor(
          `!text().includes('补记一段时间')`,
          'dialog closed after save',
        );
        await click('所有记录');
        await waitFor(
          `text().includes('记录明细') && text().includes('30 分钟')`,
          'saved manual entry in list',
        );
        const rows = await browser.evaluate(
          `document.querySelectorAll('table tbody tr').length`,
        );
        assert.equal(rows, 2);
      },
    );

    await step('settings measures sync capacity on demand', async () => {
      await click('数据与设置');
      await waitFor(`text().includes('完整检查')`, 'full check control');
      await click('完整检查');
      await waitFor(
        `text().includes('Git 仓库同步') && /同步数据约\\s*[\\d,]+\\s*个文件/.test(text())`,
        'sync capacity summary in settings',
      );
    });

    await step(
      'switching to English fetches the catalog on demand and back',
      async () => {
        const jsChunks = `performance.getEntriesByType('resource').filter((r) => /\\/assets\\/.*\\.js$/.test(new URL(r.name).pathname)).length`;
        const chooseLanguage = async (option) => {
          await browser.evaluate(
            `document.querySelector('[data-language-settings]')?.scrollIntoView({ block: 'center' })`,
          );
          await click('Language / 语言');
          const optionExpr = `[...document.querySelectorAll('[role="option"]')].find((el) => el.textContent.trim() === ${JSON.stringify(option)})`;
          await waitFor(`!!${optionExpr}`, `language option ${option}`);
          await browser.evaluate(`${optionExpr}.click()`);
        };
        const checkExamples = async (description) => {
          const commands = await browser.evaluate(
            "document.querySelector('.cli-preview').innerText",
          );
          assert.deepEqual(
            commands
              .trim()
              .split('\n')
              .map((line) => line.trim()),
            [
              'lifelog start --text "' + description + '"',
              'lifelog stop --keep',
              'lifelog report --week',
              'lifelog sync',
            ],
          );
        };
        const before = await browser.evaluate(jsChunks);
        await chooseLanguage('English');
        await waitFor(
          `document.documentElement.lang === 'en' && text().includes('Git repository sync')`,
          'English settings after lazy catalog load',
        );
        await checkExamples('Reading');
        const after = await browser.evaluate(jsChunks);
        assert.ok(
          after > before,
          'expected an on-demand JS chunk request for the English catalog',
        );
        await chooseLanguage('简体中文');
        await waitFor(
          `document.documentElement.lang === 'zh-CN' && text().includes('Git 仓库同步')`,
          'Chinese settings restored',
        );
        await checkExamples('阅读');
      },
    );

    await step(
      'success and error notices float inside the viewport when scrolled down',
      async () => {
        const inViewport = (selector, includes) => `(() => {
        const n = [...document.querySelectorAll(${JSON.stringify(selector)})].find((el) => el.textContent.includes(${JSON.stringify(includes)}));
        if (!n) return false;
        const r = n.getBoundingClientRect();
        return getComputedStyle(n).position === 'fixed' && r.top >= 0 && r.left >= 0 && r.bottom <= window.innerHeight && r.right <= window.innerWidth && r.height > 0;
      })()`;
        await browser.evaluate(
          `document.querySelector('input[maxlength="40"]')?.scrollIntoView({ block: 'center' })`,
        );
        await click('保存设备名称');
        await waitFor(
          inViewport('.notice', '设备名称已保存'),
          'floating success notice in viewport',
        );
        await click('保存连接');
        await waitFor(
          inViewport('.notice.error', '请完整填写连接配置'),
          'floating error notice in viewport',
        );
        await click('关闭提示');
        await waitFor(
          `!document.querySelector('.notice.error')`,
          'error notice dismissed',
        );
      },
    );

    await step('category editor creates a new category', async () => {
      await click('分类与标签');
      await waitFor(`text().includes('个使用中的分类')`, 'categories page');
      await click('新建分类');
      await waitFor(
        `!!document.querySelector('[role="dialog"]') && text().includes('分类名称')`,
        'category dialog',
      );
      const typed = await browser.evaluate(`(() => { ${pageHelpers}
        const input = [...document.querySelectorAll('[role="dialog"] input')].find((el) => el.required);
        if (!input) return false;
        setValue(input, '合成新分类');
        return true;
      })()`);
      assert.ok(typed, 'category name input not found');
      await click('保存分类');
      await waitFor(
        `!document.querySelector('[role="dialog"]') && text().includes('合成新分类') && text().includes('5 个使用中的分类')`,
        'new category card',
      );
    });

    await step(
      'timer picker creates a category with chosen icon and color and selects it',
      async () => {
        await click('今天');
        await waitFor(`!!button('计时分类')`, 'Today timer picker');
        await click('计时分类');
        const createOption = `[...document.querySelectorAll('[role="option"]')].find((el) => el.textContent.trim() === '新建分类')`;
        await waitFor(`!!${createOption}`, 'create category option');
        await browser.evaluate(`${createOption}.click()`);
        await waitFor(
          `!!document.querySelector('[role="dialog"]') && !!button('创建并选用') && !!button('分类图标')`,
          'full category dialog opened from picker',
        );
        const typed = await browser.evaluate(`(() => { ${pageHelpers}
          const input = [...document.querySelectorAll('[role="dialog"] input')].find((el) => el.required);
          if (!input) return false;
          setValue(input, '临时分类');
          return true;
        })()`);
        assert.ok(typed, 'category name input not found');
        await click('分类图标');
        const bookOption = `[...document.querySelectorAll('[role="option"]')].find((el) => el.textContent.trim() === '书本')`;
        await waitFor(`!!${bookOption}`, 'book icon option');
        await browser.evaluate(`${bookOption}.click()`);
        await click('选择颜色 #e67c54');
        await click('创建并选用');
        await waitFor(
          `!document.querySelector('[role="dialog"]') && document.querySelector('button[aria-label="计时分类"]')?.innerText.includes('临时分类')`,
          'new category selected in timer picker',
        );
        const iconColor = await browser.evaluate(
          `getComputedStyle(document.querySelector('button[aria-label="计时分类"] .category-icon')).color`,
        );
        assert.equal(
          iconColor,
          'rgb(230, 124, 84)',
          'chosen color should apply to the selected category icon',
        );
        await click('分类与标签');
        await waitFor(
          `text().includes('6 个使用中的分类') && [...document.querySelectorAll('.category-title-link')].filter((el) => el.textContent.trim() === '临时分类').length === 1`,
          'created category listed once',
        );
      },
    );

    await step('mobile More page renders navigation entries', async () => {
      await browser.send('Emulation.setDeviceMetricsOverride', {
        width: 390,
        height: 844,
        deviceScaleFactor: 2,
        mobile: true,
      });
      await browser.send('Page.reload');
      await waitFor(`!!button('更多')`, 'mobile bottom navigation');
      await waitFor(
        `!!document.querySelector('.timer-card') && !!document.querySelector('.today-analysis')`,
        'mobile Today panels',
      );
      assert.ok(
        await browser.evaluate(
          `document.querySelector('.timer-card').getBoundingClientRect().top > document.querySelector('.today-analysis').getBoundingClientRect().top`,
        ),
        'mobile Today should lead with the daily chart before timer details',
      );
      await click('更多');
      await waitFor(
        `text().includes('中英双语与深浅色，可跟随系统') && text().includes('从记录时间开始，保存自己的生活') && !text().includes('计时与随手记，集中在一个入口')`,
        'More workspace content without redundant Quick Record row',
      );
    });

    await step(
      'a redeployed worker prompts once ready and reloads on confirm',
      async () => {
        // A plain navigation (not a reload) should prompt rather than reload.
        await browser.send('Page.navigate', {
          url: `http://127.0.0.1:${port}/?smoke=navigate`,
        });
        await waitFor(`!!button('更多')`, 'mobile navigation after navigate');
        await waitFor(
          `navigator.serviceWorker?.ready.then(() => !!navigator.serviceWorker.controller)`,
          'initial service worker controlling the page',
        );
        const worker = await readFile(join(root, 'sw.js'), 'utf8');
        const updated = worker.replace(
          /timeflow-app-v5-[0-9a-f]+/,
          'timeflow-app-v5-smokeupdate',
        );
        assert.notEqual(updated, worker, 'worker cache name not found');
        setWorker(updated);
        await browser.evaluate(
          `navigator.serviceWorker.ready.then((r) => r.update())`,
        );
        await waitFor(
          `!!document.querySelector('.update-prompt') && text().includes('新版本已就绪，重新加载即可更新。')`,
          'update ready prompt',
        );
        await browser.evaluate(`window.__smokeBeforeUpdate = true`);
        await browser.evaluate(
          `document.querySelector('.update-prompt button').click()`,
        );
        await waitFor(
          `typeof window.__smokeBeforeUpdate === 'undefined' && !!button('更多')`,
          'reloaded app after update',
        );
        const cachesAfter = await browser.evaluate(`caches.keys()`);
        assert.deepEqual(
          cachesAfter.filter((key) => key.startsWith('timeflow-app-')),
          ['timeflow-app-v5-smokeupdate'],
          'new worker cache should replace the old one',
        );
      },
    );

    await step(
      'a manual reload switches to a newly deployed worker automatically',
      async () => {
        await browser.send('Page.reload');
        await waitFor(
          `!!button('更多') && !!navigator.serviceWorker?.controller`,
          'reloaded app on previous worker',
        );
        const worker = await readFile(join(root, 'sw.js'), 'utf8');
        setWorker(
          worker.replace(
            /timeflow-app-v5-[0-9a-f]+/,
            'timeflow-app-v5-smokeupdate2',
          ),
        );
        await browser.evaluate(`window.__smokeBeforeAuto = true`);
        await browser.evaluate(
          `navigator.serviceWorker.ready.then((r) => r.update())`,
        );
        await waitFor(
          `typeof window.__smokeBeforeAuto === 'undefined' && !!button('更多')`,
          'automatic reload into the new worker without clicking',
        );
        const cachesAfter = await browser.evaluate(`caches.keys()`);
        assert.deepEqual(
          cachesAfter.filter((key) => key.startsWith('timeflow-app-')),
          ['timeflow-app-v5-smokeupdate2'],
          'manual reload should activate the waiting worker',
        );
      },
    );

    assert.deepEqual(
      browser.exceptions,
      [],
      'Uncaught page exceptions during smoke run',
    );
    console.log(`\nWeb UI smoke passed (${passed.length} checks).`);
  } finally {
    await browser.close();
    server.close();
  }
}

await run();

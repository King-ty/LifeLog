// Exercise the installed release WebView2 on the disposable Windows runner.
// The debugging endpoint is loopback-only and exists for this smoke process.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFileSync, readdirSync } from 'node:fs';
import { createServer } from 'node:net';
import { dirname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';

assert.equal(process.env.GITHUB_ACTIONS, 'true');
assert.equal(process.platform, 'win32');
const [, , app, qa] = process.argv;
const root = join(qa, 'synthetic');
assert.equal(process.env.TIMEFLOW_DIR, root);
const read = (file) => readFileSync(join(root, file), 'utf8');
const json = (file) => JSON.parse(read(file));
const files = (dir) =>
  readdirSync(join(root, dir), { recursive: true })
    .filter((p) => p.endsWith('.json'))
    .map((p) => join(dir, p))
    .sort();
const before = new Map(
  ['manifest.json', ...files('entries'), ...files('notes')].map((p) => [
    p,
    read(p),
  ]),
);
const workspace = json('manifest.json');
const entries = files('entries').map(json);
const notes = files('notes').map(json);
assert.ok(workspace.requiredFeatures.includes('entries-v1'));
assert.ok(workspace.workspaceId);
assert.equal(entries.length, 3);
const running = entries.filter((e) => e.endedAt === null);
assert.equal(running.length, 1);
assert.equal(running[0].description, 'Synthetic active');
const completed = entries.filter((e) => e.endedAt !== null);
assert.equal(completed.length, 2);
assert.equal(notes.length, 1);
assert.equal(notes[0].text, 'Synthetic 随记');
assert.equal(new Set(entries.map((e) => e.id)).size, entries.length);

async function launch(check) {
  const listener = createServer();
  listener.listen(0, '127.0.0.1');
  await once(listener, 'listening');
  const { port } = listener.address();
  listener.close();
  await once(listener, 'close');
  const child = spawn(app, [], {
    stdio: 'ignore',
    env: {
      ...process.env,
      WEBVIEW2_USER_DATA_FOLDER: join(qa, 'profile-' + port),
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:
        '--remote-debugging-address=127.0.0.1 --remote-debugging-port=' + port,
    },
  });
  const closed = once(child, 'close');
  let browser;
  try {
    const deadline = Date.now() + 60000;
    while (!browser && Date.now() < deadline) {
      assert.equal(
        child.exitCode,
        null,
        'Application exited before WebView2 was ready',
      );
      browser = await chromium
        .connectOverCDP('http://127.0.0.1:' + port, { timeout: 2000 })
        .catch(() => null);
      if (!browser) await delay(300);
    }
    assert.ok(browser, 'No WebView2 session');
    const ctx = browser.contexts()[0];
    const page = ctx.pages()[0] || (await ctx.waitForEvent('page'));
    await check(page);
  } finally {
    await browser?.close().catch(() => {});
    if (child.exitCode === null) child.kill();
    await closed;
  }
}
const button = (page, name) => page.getByRole('button', { name });
const ready = (page) =>
  page.waitForFunction(
    () =>
      document.querySelector('button') &&
      document.body.innerText.includes('LifeLog') &&
      !document.querySelector('[role="alertdialog"]'),
  );
await launch(async (page) => {
  await button(page, /^(Not now|暂不升级)$/).click();
  await button(page, /^(Check workspace again|重新检查工作区)$/).waitFor();
  for (const [name, body] of before) assert.equal(read(name), body);
  assert.equal(files('entries').length, entries.length);
  console.log('Deferred conversion preserved legacy files');
});
await launch(async (page) => {
  await button(page, /^(Upgrade now|立即转换)$/).click();
  await ready(page);
});
assert.equal(json('manifest.json').workspaceId, workspace.workspaceId);
assert.ok(json('manifest.json').requiredFeatures.includes('entry-days-v1'));
const day = join('entries', '2025', '01', '31.json');
const timerDate = new Date(running[0].startedAt).toISOString().slice(0, 10);
const timerDay = join('entries', ...timerDate.split('-')) + '.json';
assert.deepEqual(new Set(files('entries')), new Set([day, timerDay]));
const sorted = (rows) => rows.toSorted((a, b) => a.id.localeCompare(b.id));
assert.deepEqual(sorted(json(day)), sorted(completed));
assert.deepEqual(json(timerDay), running);
assert.deepEqual(files('notes').map(json), notes);
await launch(ready);
const cli = join(dirname(app), 'cli', 'lifelog.exe');
const list = (...args) =>
  JSON.parse(
    execFileSync(cli, ['--path', root, ...args, '--json'], {
      encoding: 'utf8',
      timeout: 30000,
    }),
  );
assert.deepEqual(
  sorted(list('list')).map((e) => e.id),
  sorted(entries).map((e) => e.id),
);
assert.deepEqual(list('status').running, running);
assert.equal(list('note', 'list')[0].id, notes[0].id);
console.log(
  'Confirmed conversion, UTC days, IDs, active timer, notes, GUI restart and installed CLI passed',
);

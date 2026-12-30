// Deliberately restricted to an SDK emulator with synthetic data. Never run on
// a phone. Use the dedicated debug package seeded by check-android-habit-widgets.
import { execFileSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { join } from 'node:path';

const serial = process.argv[2];
if (!/^emulator-\d+$/.test(serial || ''))
  throw new Error('Pass an isolated emulator serial');
const adb = join(process.env.ANDROID_HOME, 'platform-tools/adb');
const run = (...args) =>
  execFileSync(adb, ['-s', serial, ...args], {
    encoding: 'utf8',
    timeout: 15000,
  }).trim();
assert.equal(run('shell', 'getprop', 'ro.kernel.qemu'), '1');
const pkg = 'app.timeflow.mobile.habitwidgetqa65';
const main = pkg + '/app.timeflow.mobile.MainActivity';
const read = (path) => run('exec-out', 'run-as', pkg, 'cat', path);
assert.equal(
  JSON.parse(read('workspace/manifest.json')).name,
  'LifeLog Habit Widget QA',
);
assert.equal(
  JSON.parse(read('workspace/.timeflow-local/state.json')).remote,
  null,
);
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const unescape = (s) =>
  s
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
const cache = () =>
  Object.fromEntries(
    [
      ...read('shared_prefs/lifelog-widget.xml').matchAll(
        /<string name="([^"]+)">([\s\S]*?)<\/string>/g,
      ),
    ].map(([, key, value]) => [key, unescape(value)]),
  );
const view = () => JSON.parse(cache().view);
const entries = () => {
  // The QA fixture can be empty before its first entry.
  const output = run(
    'shell',
    'run-as',
    pkg,
    'sh',
    '-c',
    "'if [ -d workspace/entries ]; then find workspace/entries -type f; fi'",
  );
  const paths = output
    .split('\n')
    .filter((path) => path.endsWith('.json') && !path.includes('/.'));
  return Object.fromEntries(
    paths.flatMap((path) => {
      assert.match(path, /^workspace\/entries\/[a-zA-Z0-9/_-]+\.json$/);
      const text = read(path);
      return JSON.parse(text).map((e) => [e.id, JSON.stringify(e)]);
    }),
  );
};
async function until(check) {
  for (let i = 0; i < 80; i++) {
    if (check()) return;
    await delay(200);
  }
  throw new Error('Widget action did not converge');
}
function launch(token) {
  run(
    'shell',
    'am',
    'start',
    '-n',
    main,
    '-a',
    'app.timeflow.WIDGET',
    '-d',
    `lifelog-widget://action/${token}`,
  );
}
run('shell', 'am', 'start', '-n', main, '-a', 'app.timeflow.QUICK');
await until(() => cache().view && cache().pending === '[]');
assert.equal(
  view().entryId,
  null,
  'Stop: existing running timer must not be changed by this test',
);
const original = entries();
const output = 'outputs/widget36-validation';
await mkdir(output, { recursive: true });
const startId = cache().token;
launch(startId);
launch(startId);
await until(() => view().entryId === startId && cache().pending === '[]');
assert.equal(Object.keys(entries()).length, Object.keys(original).length + 1);
const created = JSON.parse(entries()[startId]);
assert.equal(created.endedAt, null);
assert.equal(created.description, '');
const stopId = cache().token;
// The widget's persisted target survives a killed app. Its chronometer uses
// elapsed time in the launcher, without the application writing every second.
run('shell', 'am', 'force-stop', pkg);
assert.equal(view().startedAt, created.startedAt);
// A short stop now needs an explicit decision. This case tests cold save.
await delay(61000);
launch(stopId);
await until(() => view().entryId === null && cache().pending === '[]');
const stopped = JSON.parse(entries()[startId]);
assert.equal(stopped.startedAt, created.startedAt);
assert.ok(Date.parse(stopped.endedAt) - Date.parse(stopped.startedAt) >= 60000);
launch(startId); // stale card identity must not create a second record
launch(stopId); // stale stop must not alter its end time
await delay(600);
const final = entries();
assert.equal(Object.keys(final).length, Object.keys(original).length + 1);
assert.deepEqual(JSON.parse(final[startId]), stopped);
for (const [id, text] of Object.entries(original))
  assert.equal(final[id], text);
const shortcuts = run('shell', 'dumpsys', 'shortcut');
assert.ok(
  shortcuts.includes('lifelog-quick') && shortcuts.includes('lifelog-note'),
);
run('shell', 'am', 'start', '-n', main, '-a', 'app.timeflow.NOTE');
await until(() => cache().pending === '[]');
const result = {
  syntheticOnly: true,
  originalRecords: Object.keys(original).length,
  elapsedMs: Date.parse(stopped.endedAt) - Date.parse(stopped.startedAt),
  repeatedTap: 'passed',
  coldStop: 'passed',
  staleIntents: 'passed',
  originalRecordsUnchanged: true,
  dynamicShortcuts: 'registered',
  noteIntent: 'acknowledged',
};
await writeFile(join(output, 'result.json'), JSON.stringify(result, null, 2));
console.log(JSON.stringify(result, null, 2));

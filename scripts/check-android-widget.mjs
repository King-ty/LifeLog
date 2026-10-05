// Deliberately restricted to an SDK emulator with synthetic data. Never run on
// a phone. Install the preview APK first; adb root is required for file checks.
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
const root = '/data/user/0/app.timeflow.mobile';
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
      ...run(
        'shell',
        'cat',
        `${root}/shared_prefs/lifelog-widget.xml`,
      ).matchAll(/<string name="([^"]+)">([\s\S]*?)<\/string>/g),
    ].map(([, key, value]) => [key, unescape(value)]),
  );
const view = () => JSON.parse(cache().view);
const entries = () => {
  assert.equal(
    run('shell', `test -f ${root}/workspace/manifest.json && echo initialized`),
    'initialized',
  );
  const paths = run(
    'shell',
    `if [ -d ${root}/workspace/entries ]; then find ${root}/workspace/entries -name '*.json' -type f; fi`,
  )
    .split('\n')
    .filter(Boolean);
  return Object.fromEntries(
    paths.map((path) => {
      assert.match(
        path,
        /^\/data\/user\/0\/app\.timeflow\.mobile\/workspace\/entries\/[a-zA-Z0-9/_.-]+\.json$/,
      );
      const text = run('shell', 'cat', path);
      return [JSON.parse(text).id, text];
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
    'app.timeflow.mobile/.MainActivity',
    '-a',
    'app.timeflow.WIDGET',
    '-d',
    `lifelog-widget://action/${token}`,
  );
}
run(
  'shell',
  'am',
  'start',
  '-n',
  'app.timeflow.mobile/.MainActivity',
  '-a',
  'app.timeflow.QUICK',
);
await until(() => cache().pending === '[]');
assert.equal(
  view().entryId,
  null,
  'Stop: existing running timer must not be changed by this test',
);
const original = entries();
const output = 'outputs/widget36-validation';
await mkdir(output, { recursive: true });
await writeFile(
  join(output, 'original-entries.json'),
  JSON.stringify(original, null, 2),
);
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
run('shell', 'am', 'force-stop', 'app.timeflow.mobile');
assert.equal(view().startedAt, created.startedAt);
await delay(1200);
launch(stopId);
await until(() => view().entryId === null && cache().pending === '[]');
const stopped = JSON.parse(entries()[startId]);
assert.equal(stopped.startedAt, created.startedAt);
assert.ok(Date.parse(stopped.endedAt) > Date.parse(stopped.startedAt));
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
run(
  'shell',
  'am',
  'start',
  '-n',
  'app.timeflow.mobile/.MainActivity',
  '-a',
  'app.timeflow.NOTE',
);
await until(() => cache().pending === '[]');
const result = {
  serial,
  originalRecords: Object.keys(original).length,
  addedId: startId,
  startedAt: stopped.startedAt,
  endedAt: stopped.endedAt,
  repeatedTap: 'passed',
  coldStop: 'passed',
  staleIntents: 'passed',
  originalRecordsUnchanged: true,
  dynamicShortcuts: 'registered',
  noteIntent: 'acknowledged',
};
await writeFile(join(output, 'result.json'), JSON.stringify(result, null, 2));
console.log(JSON.stringify(result, null, 2));

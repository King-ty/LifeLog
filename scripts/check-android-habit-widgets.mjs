// Dedicated debug application ID only; never target a phone or the ordinary LifeLog package.
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import assert from 'node:assert/strict';
import { initialState } from '../lib/local-state.ts';
import { addHabit, ALL_WEEKDAYS } from '../lib/habits.ts';
import { dateKey } from '../lib/core.ts';
import { encodeDesktopState } from '../lib/desktop-state.ts';
const adb = join(process.env.ANDROID_HOME || '', 'platform-tools/adb'),
  serial = process.argv[2],
  pkg = 'app.timeflow.mobile.habitwidgetqa65';
assert.ok(process.env.ANDROID_HOME, 'Set ANDROID_HOME');
assert.match(
  serial || '',
  /^emulator-\d+$/,
  'Only an isolated SDK emulator is allowed',
);
const run = (...args) =>
  execFileSync(adb, ['-s', serial, ...args], {
    encoding: 'utf8',
    timeout: 20000,
  }).trim();
assert.equal(run('shell', 'getprop', 'ro.kernel.qemu'), '1');
const read = (p) => run('exec-out', 'run-as', pkg, 'cat', p);
const fixture = 'work/habit-widgets/android-fixture';
if (process.argv[3] === 'seed') {
  let exists = false;
  try {
    run('shell', 'run-as', pkg, 'test', '-e', 'workspace/manifest.json');
    exists = true;
  } catch {}
  assert.equal(exists, false, 'Never overwrite an existing workspace');
  const state = initialState();
  state.workspace.manifest.name = 'LifeLog Habit Widget QA';
  for (const [kind, name] of [
    ['quantity', '喝水 QA'],
    ['duration', '阅读 QA'],
    ['check', '散步 QA'],
  ])
    addHabit(
      state.workspace,
      {
        name,
        kind,
        startDate: dateKey(Date.now(), 'Asia/Shanghai'),
        step: kind === 'quantity' ? 250 : 1,
        unit: kind === 'quantity' ? 'ml' : 'times',
        goal: {
          period: 'day',
          target: kind === 'check' ? 1 : kind === 'duration' ? 30 : 2000,
          weekdays: ALL_WEEKDAYS,
          daysPerWeek: null,
        },
      },
      state.deviceId,
    );
  const encoded = encodeDesktopState(state, null);
  for (const [name, content] of Object.entries({
    ...encoded.files,
    '.timeflow-local/state.json': JSON.stringify(encoded.meta),
  })) {
    const f = join(fixture, 'workspace', name);
    mkdirSync(dirname(f), { recursive: true });
    writeFileSync(f, content);
  }
  execFileSync('tar', [
    '-cf',
    fixture + '/seed.tar',
    '-C',
    fixture,
    'workspace',
  ]);
  run(
    'push',
    fixture + '/seed.tar',
    '/data/local/tmp/lifelog-habit-qa65-seed.tar',
  );
  run(
    'shell',
    'run-as',
    pkg,
    'tar',
    '-xf',
    '/data/local/tmp/lifelog-habit-qa65-seed.tar',
  );
  console.log('Seeded new isolated QA package with three synthetic habits.');
  process.exit(0);
}
assert.equal(
  JSON.parse(read('workspace/manifest.json')).name,
  'LifeLog Habit Widget QA',
);
assert.equal(
  JSON.parse(read('workspace/.timeflow-local/state.json')).remote,
  null,
);
const delay = (ms) => new Promise((r) => setTimeout(r, ms));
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
    ].map(([, k, v]) => [k, unescape(v)]),
  );
const view = () => JSON.parse(cache().view),
  rows = () => view().habits.rows;
async function until(check) {
  for (let i = 0; i < 100; i++) {
    try {
      if (check()) return;
    } catch {}
    await delay(200);
  }
  throw Error('QA widget did not converge');
}
const start = () =>
  run(
    'shell',
    'am',
    'start',
    '-n',
    pkg + '/app.timeflow.mobile.MainActivity',
    '-a',
    'app.timeflow.HABITS',
  );
const token = (id, kind) =>
  Object.entries(JSON.parse(cache().habitActions)).find(
    ([, r]) => r.habitId === id && r.kind === kind,
  )?.[0];
const tap = (t) => {
  assert.ok(t);
  return run(
    'shell',
    'am',
    'start',
    '-n',
    pkg + '/app.timeflow.mobile.MainActivity',
    '-a',
    'app.timeflow.HABIT_WIDGET',
    '-f',
    '0x34000000', // Match the actual widget PendingIntent task flags.
    '-d',
    'lifelog-widget://habit/' + t,
  );
};
start();
await until(() => rows().length === 3 && cache().pending === '[]');
const water = rows().find((r) => r.kind === 'quantity'),
  walk = rows().find((r) => r.kind === 'check'),
  readHabit = rows().find((r) => r.kind === 'duration');
const initial = water.value,
  first = token(water.id, 'habit-increment');
// Keep the task in Recents, but remove its process. Android can recreate its
// old MAIN intent and deliver the widget action before Tauri's plugin loads.
// force-stop alone creates a fresh task and does not cover this lifecycle.
run('shell', 'input', 'keyevent', 'KEYCODE_HOME');
await delay(800); // Let Android save the background task's Activity state.
const oldPid = run('shell', 'pidof', pkg);
assert.match(oldPid, /^\d+$/);
run('shell', 'run-as', pkg, 'kill', '-9', oldPid);
await until(() => {
  try {
    return !run('shell', 'pidof', pkg);
  } catch {
    return true;
  }
});
tap(first);
await until(
  () =>
    rows().find((r) => r.id === water.id).value === initial + 250 &&
    cache().pending === '[]',
);
tap(first);
await until(
  () =>
    rows().find((r) => r.id === water.id).value === initial + 250 &&
    cache().pending === '[]',
);
run('shell', 'am', 'force-stop', pkg);
const undo = token(water.id, 'habit-undo');
tap(undo);
await until(
  () =>
    rows().find((r) => r.id === water.id).value === initial &&
    cache().pending === '[]',
);
tap(first);
await delay(800);
assert.equal(rows().find((r) => r.id === water.id).value, initial);
const complete = token(walk.id, 'habit-check');
tap(complete);
await until(() => rows().find((r) => r.id === walk.id).complete);
tap(complete);
await delay(300);
assert.equal(rows().find((r) => r.id === walk.id).value, 1);
tap(token(walk.id, 'habit-undo'));
await until(() => rows().find((r) => r.id === walk.id).value === 0);
tap(token(readHabit.id, 'habit-start'));
await until(
  () => rows().find((r) => r.id === readHabit.id).action === 'habit-stop',
);
const entry = rows().find((r) => r.id === readHabit.id).entryId;
assert.ok(entry);
await delay(1600);
run('shell', 'am', 'force-stop', pkg);
tap(token(readHabit.id, 'habit-stop'));
await until(
  () =>
    rows().find((r) => r.id === readHabit.id).action === 'habit-start' &&
    cache().pending === '[]',
);
const entries = run(
  'shell',
  'run-as',
  pkg,
  'find',
  'workspace/entries',
  '-name',
  '*.json',
  '-type',
  'f',
).split('\n');
const entryText = entries
  .map((name) => JSON.parse(read(name)))
  .find((e) => e.id === entry);
assert.ok(
  entryText.endedAt &&
    Date.parse(entryText.endedAt) > Date.parse(entryText.startedAt),
);
run('shell', 'am', 'force-stop', pkg);
start();
await until(
  () =>
    rows().find((r) => r.id === water.id).value === initial &&
    cache().pending === '[]',
);
assert.equal(
  JSON.parse(read('workspace/.timeflow-local/state.json')).remote,
  null,
);
const result = {
  package: pkg,
  syntheticOnly: true,
  duplicateIncrement: true,
  restoredTaskColdIncrement: true,
  coldUndo: true,
  staleReplay: true,
  checkAndUndo: true,
  coldTimerStop: true,
  reopen: true,
  seconds:
    (Date.parse(entryText.endedAt) - Date.parse(entryText.startedAt)) / 1000,
};
writeFileSync(
  'outputs/habit-widgets65/android-e2e.json',
  JSON.stringify(result, null, 2),
);
console.log(JSON.stringify(result));

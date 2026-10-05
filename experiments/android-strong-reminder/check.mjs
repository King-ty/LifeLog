// Tests only the standalone synthetic-data package. Never targets LifeLog.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

const [serial, scenario = 'timeout', consent] = process.argv.slice(2);
assert.ok(serial && /^[\w-]+$/.test(serial), 'Pass an ADB serial');
const emulator = /^emulator-\d+$/.test(serial);
assert.ok(
  emulator || consent === '--physical-probe-only',
  'Physical tests require --physical-probe-only',
);
assert.ok(['timeout', 'done', 'snooze', 'locked-timeout'].includes(scenario));
assert.ok(process.env.ANDROID_HOME, 'ANDROID_HOME is required');
const adb = join(process.env.ANDROID_HOME, 'platform-tools/adb');
const pkg = 'app.lifelog.reminderprobe';
function run(args, emptyPid = false) {
  const r = spawnSync(adb, ['-s', serial, ...args], {
    encoding: 'utf8',
    timeout: 20000,
    maxBuffer: 8 * 1024 * 1024,
  });
  if (r.error) throw r.error;
  if (emptyPid && r.status === 1 && !r.stdout.trim()) return '';
  assert.equal(r.status, 0, `ADB failed: ${args.slice(0, 3).join(' ')}`);
  return r.stdout.trim();
}
const shell = (...args) => run(['shell', ...args]);
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
if (emulator) {
  assert.equal(shell('getprop', 'ro.hardware'), 'ranchu');
  assert.equal(
    run(['emu', 'avd', 'name']).split('\n')[0].trim(),
    'LifeLog_Reminder_QA_API36',
  );
}
assert.match(shell('dumpsys', 'package', pkg), /versionName=0\.1-probe/);
assert.match(shell('run-as', pkg, 'id'), /uid=/);
function control(command, delay = 15000) {
  const r = shell(
    'am',
    'broadcast',
    '--receiver-foreground',
    '-n',
    `${pkg}/.ControlReceiver`,
    '--es',
    'command',
    command,
    '--el',
    'delay',
    String(delay),
  );
  assert.match(r, /result=1/);
}
const state = () => JSON.parse(shell('run-as', pkg, 'cat', 'files/state.json'));
const events = () =>
  shell('run-as', pkg, 'cat', 'files/events.jsonl')
    .split('\n')
    .filter(Boolean)
    .map((v) => JSON.parse(v));
const pid = () => run(['shell', 'pidof', pkg], true);
function runtime() {
  const service = shell('dumpsys', 'activity', 'services', pkg);
  const power = shell('dumpsys', 'power');
  const notifications = shell('dumpsys', 'notification');
  return {
    time: new Date().toISOString(),
    wakefulness: power.match(/mWakefulness=(\w+)/)?.[1] ?? 'unknown',
    processRunning: !!pid(),
    foreground: /isForeground=true/.test(service),
    servicePresent: service.includes(`${pkg}/.ReminderService`),
    wakeLock: power
      .split('\n')
      .some(
        (l) =>
          l.includes('PARTIAL_WAKE_LOCK') &&
          l.includes('LifeLogProbe:reminder-window'),
      ),
    notificationPresent: notifications
      .split('\n')
      .some(
        (l) => l.includes('NotificationRecord(') && l.includes(`pkg=${pkg} `),
      ),
  };
}
async function until(predicate, timeout, label) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (predicate()) return;
    await sleep(800);
  }
  throw new Error(`Timed out: ${label}`);
}
const report = {
  scenario,
  deviceKind: emulator ? 'standard-android-emulator' : 'physical',
  started: new Date().toISOString(),
};
const out = resolve(
  'outputs/android-strong-probe',
  `${emulator ? 'emulator' : 'physical'}-${scenario}`,
);
await mkdir(out, { recursive: true });
let initialId;
let failure;
try {
  shell(
    'am',
    'start',
    '-W',
    '--activity-clear-top',
    '-n',
    `${pkg}/.MainActivity`,
  );
  control('clear');
  assert.ok(
    state().exact && state().notifications,
    'Grant QA notification/exact-alarm permissions first',
  );
  // Starting the visible QA activity makes this a user-requested test; all
  // subsequent scheduling uses the real AlarmManager and notification actions.
  control('schedule');
  const seeded = state();
  initialId = seeded.id;
  report.due = seeded.due;
  shell('input', 'keyevent', 'KEYCODE_HOME');
  await until(
    () => {
      shell('am', 'kill', pkg);
      return !pid();
    },
    7000,
    'seed process exit',
  );
  assert.ok(
    Number(shell('date', '+%s')) * 1000 + 1000 < seeded.due,
    'Seed did not exit before due',
  );
  report.coldBeforeAlarm = true;
  if (scenario === 'locked-timeout')
    shell('input', 'keyevent', 'KEYCODE_SLEEP');
  await until(() => state().phase === 'active', 25000, 'alarm receiver start');
  if (process.argv.includes('--capture')) {
    const capture = spawnSync(
      adb,
      ['-s', serial, 'exec-out', 'screencap', '-p'],
      { timeout: 10000, maxBuffer: 16 * 1024 * 1024 },
    );
    assert.equal(capture.status, 0, 'Synthetic reminder screenshot failed');
    await writeFile(join(out, 'active-screen.png'), capture.stdout);
  }
  await until(() => runtime().foreground, 4000, 'foreground notification');
  report.active = runtime();
  if (scenario === 'locked-timeout') {
    assert.ok(
      ['Asleep', 'Dozing'].includes(report.active.wakefulness),
      'Display was not sleeping during the locked test',
    );
  }
  assert.ok(report.active.notificationPresent && report.active.wakeLock);
  // am kill targets cached processes, not a forced stop. The visible reminder
  // service should protect this process during its bounded interaction window.
  shell('am', 'kill', pkg);
  await sleep(1200);
  report.duringBackgroundKill = runtime();
  assert.ok(
    report.duringBackgroundKill.foreground &&
      report.duringBackgroundKill.notificationPresent,
  );
  console.log(`${scenario}: cold delivery and active-window protection passed`);
  if (scenario === 'done' || scenario === 'snooze') {
    control(scenario);
    await until(() => !runtime().servicePresent, 5000, 'action stops service');
    report.afterAction = runtime();
    assert.equal(report.afterAction.wakeLock, false);
    assert.equal(report.afterAction.notificationPresent, false);
    if (scenario === 'done') assert.equal(state().phase, 'done');
    else {
      const next = state();
      assert.equal(next.phase, 'waiting');
      assert.notEqual(next.id, initialId);
      shell('am', 'kill', pkg);
      await until(() => !pid(), 4000, 'snoozed process exit');
      await until(
        () => state().phase === 'active',
        70000,
        'snoozed real alarm',
      );
      report.snoozed = runtime();
      assert.ok(
        report.snoozed.foreground && report.snoozed.notificationPresent,
      );
      control('done');
      await until(
        () => !runtime().servicePresent,
        5000,
        'snoozed reminder completion',
      );
      assert.equal(runtime().wakeLock, false);
    }
  } else {
    await until(
      () => state().phase === 'timed_out',
      65000,
      'one-minute expiry',
    );
    await until(() => !runtime().servicePresent, 5000, 'timeout stops service');
    report.expired = runtime();
    assert.equal(report.expired.wakeLock, false);
    assert.equal(report.expired.foreground, false);
    const ev = events().filter((e) => e.id === initialId);
    const start = ev.find((e) => e.event === 'foreground_started');
    const finish = ev.find((e) => e.event === 'service_destroyed');
    report.activeDurationMs = finish.elapsed - start.elapsed;
    assert.ok(
      report.activeDurationMs >= 58000 && report.activeDurationMs <= 62000,
      'Visible window exceeded timing tolerance',
    );
    shell('am', 'kill', pkg);
    await until(() => !pid(), 4000, 'expired cached process exit');
    await sleep(3000);
    report.afterExpiredProcessExit = runtime();
    // Observed, not required: vendor firmware can still clear the residual
    // ordinary notification after the foreground service has ended.
    report.residualRetained =
      report.afterExpiredProcessExit.notificationPresent;
  }
  report.events = events().filter((e) => e.wall >= seeded.due - 20000);
  report.passed = true;
} catch (e) {
  report.passed = false;
  report.failure = e.message;
  try {
    report.failureState = state();
    report.failureEvents = events().slice(-30);
  } catch {
    report.diagnosticsUnavailable = true;
  }
  failure = e;
} finally {
  try {
    control('clear');
    await until(() => !runtime().servicePresent, 5000, 'final service cleanup');
    report.cleanup = runtime();
    assert.ok(
      !report.cleanup.wakeLock &&
        !report.cleanup.foreground &&
        !report.cleanup.notificationPresent,
    );
    report.cleanupPassed = true;
  } catch (error) {
    report.cleanupPassed = false;
    report.cleanupFailure = error.message;
    failure ??= error;
  } finally {
    report.finished = new Date().toISOString();
    await writeFile(
      join(out, 'result.json'),
      JSON.stringify(report, null, 2) + '\n',
    );
  }
}
if (failure) throw failure;
console.log(
  `PASS ${scenario}; residual notification retained: ${report.residualRetained ?? 'not tested'}. ${out}`,
);

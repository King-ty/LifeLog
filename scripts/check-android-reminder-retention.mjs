// Standard Android control experiment only. This does not reproduce realme's
// notification policy, simulate a swipe, or assert that a person saw a banner.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';

const serial = process.argv[2];
if (!/^emulator-\d+$/.test(serial || ''))
  throw new Error(
    'This probe refuses physical devices; pass the disposable emulator serial',
  );
if (!process.env.ANDROID_HOME) throw new Error('ANDROID_HOME is required');
const adb = join(process.env.ANDROID_HOME, 'platform-tools/adb');
const pkg = 'app.timeflow.mobile';
function run(args, allowEmptyPid = false) {
  const result = spawnSync(adb, ['-s', serial, ...args], {
    encoding: 'utf8',
    timeout: 30000,
    maxBuffer: 8 * 1024 * 1024,
  });
  if (result.error) throw result.error;
  if (allowEmptyPid && result.status === 1 && !result.stdout.trim()) return '';
  assert.equal(result.status, 0, `ADB failed: ${args.slice(0, 3).join(' ')}`);
  return result.stdout.trim();
}
const shell = (...args) => run(['shell', ...args]);
assert.equal(shell('getprop', 'ro.hardware'), 'ranchu');
assert.equal(
  run(['emu', 'avd', 'name']).split('\n')[0].trim(),
  'LifeLog_Reminder_QA_API36',
);
assert.match(shell('dumpsys', 'user'), /State: RUNNING_UNLOCKED/);
const pause = (ms) => new Promise((done) => setTimeout(done, ms));
const probe = (phase) => {
  const output = shell(
    'am',
    'instrument',
    '-w',
    '-e',
    'class',
    `${pkg}.NativeReminderRetentionProbeTest`,
    '-e',
    'lifelogRetentionProbe',
    phase,
    `${pkg}.test/androidx.test.runner.AndroidJUnitRunner`,
  );
  assert.match(output, /OK \(1 test\)/);
  assert.doesNotMatch(
    output,
    /FAILURES|INSTRUMENTATION_FAILED|Process crashed/,
  );
  return output;
};
const pids = () => run(['shell', 'pidof', pkg], true);
async function endCachedProcess() {
  for (let i = 0; i < 20; i++) {
    shell('am', 'kill', pkg);
    if (!pids()) return;
    await pause(250);
  }
  throw new Error(
    'Process did not exit; do not count this as a retention pass',
  );
}
const out = resolve('outputs/android-reminder-retention-probe');
await mkdir(out, { recursive: true });
const evidence = {
  kind: 'standard-android-emulator-only',
  started: new Date().toISOString(),
};
try {
  const seed = probe('seed');
  const item = JSON.parse(seed.match(/RETENTION_PROBE (\{[^\n]+\})/)[1]);
  assert.match(item.id, /^timeflow\.[0-9a-f]{64}$/);
  assert.ok(Number.isSafeInteger(item.due));
  const hasNotification = () =>
    shell('dumpsys', 'notification')
      .split('\n')
      .some(
        (line) =>
          line.includes('NotificationRecord(') &&
          line.includes(`pkg=${pkg} `) &&
          line.includes(`tag=${item.id} `),
      );
  await endCachedProcess();
  const deviceNow = Number(shell('date', '+%s')) * 1000;
  assert.ok(
    Number.isSafeInteger(deviceNow) && deviceNow + 1000 < item.due,
    'Setup ran past the alarm; do not claim a before-alarm process exit',
  );
  assert.equal(
    hasNotification(),
    false,
    'Alarm already delivered before the exit checkpoint',
  );
  evidence.seededDue = item.due;
  evidence.beforeAlarmDeviceTime = deviceNow;
  evidence.exitedBeforeAlarm = true;
  console.log(
    'Seed process exited; waiting for the real AlarmManager receiver.',
  );
  const until = Date.now() + 25000;
  while (!hasNotification() && Date.now() < until) await pause(500);
  assert.ok(hasNotification(), 'The receiver did not post a notification');
  evidence.receiverDelivered = true;
  await endCachedProcess();
  evidence.exitedAfterAlarm = true;
  console.log(
    'Receiver process exited; checking that its notification remains.',
  );
  assert.ok(
    hasNotification(),
    'Notification disappeared when the process exited',
  );
  await pause(5000);
  assert.equal(pids(), '', 'App restarted during retention observation');
  assert.ok(hasNotification(), 'Notification disappeared during observation');
  evidence.retainedForMsAfterExit = 5000;
  evidence.passed = true;
} catch (error) {
  evidence.passed = false;
  // Errors generated here contain fixed assertions, not notification payloads.
  evidence.failure = error instanceof Error ? error.message : 'Probe failed';
  throw error;
} finally {
  evidence.cleanupPassed = false;
  try {
    probe('cleanup');
    evidence.cleanupPassed = true;
  } finally {
    evidence.finished = new Date().toISOString();
    await writeFile(
      join(out, 'result.json'),
      JSON.stringify(evidence, null, 2) + '\n',
    );
  }
}
console.log(
  `PASS: standard Android retains the notification after process exit. Evidence: ${out}`,
);

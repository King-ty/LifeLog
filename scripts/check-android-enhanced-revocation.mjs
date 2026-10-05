// Android kills the UID on exact-alarm revocation. Observe from outside the
// disposable emulator rather than expecting instrumentation to survive it.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
const serial = process.argv[2];
assert.match(serial || '', /^emulator-\d+$/);
assert.ok(process.env.ANDROID_HOME);
const adb = join(process.env.ANDROID_HOME, 'platform-tools/adb');
const pkg = 'app.timeflow.mobile';
function run(args, empty = false) {
  const r = spawnSync(adb, ['-s', serial, ...args], {
    encoding: 'utf8',
    timeout: 30000,
    maxBuffer: 8 * 1024 * 1024,
  });
  if (empty && r.status === 1 && !r.stdout.trim()) return '';
  assert.equal(r.status, 0, r.stderr);
  return r.stdout;
}
const shell = (...args) => run(['shell', ...args]);
assert.equal(shell('getprop', 'ro.hardware').trim(), 'ranchu');
assert.equal(
  run(['emu', 'avd', 'name']).split('\n')[0].trim(),
  'LifeLog_Reminder_QA_API36',
);
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(check, ms = 20000) {
  const end = Date.now() + ms;
  while (!check() && Date.now() < end) await pause(200);
  assert.ok(check(), 'Expected OS state not observed');
}
shell('pm', 'grant', pkg, 'android.permission.POST_NOTIFICATIONS');
shell('appops', 'set', pkg, 'SCHEDULE_EXACT_ALARM', 'allow');
let output = '';
let failure;
const child = spawn(adb, [
  '-s',
  serial,
  'shell',
  'am',
  'instrument',
  '-w',
  '-e',
  'class',
  `${pkg}.NativeEnhancedRevocationProbeTest`,
  '-e',
  'lifelogEnhancedProbe',
  'revoke',
  `${pkg}.test/androidx.test.runner.AndroidJUnitRunner`,
]);
child.stdout.on('data', (data) => {
  output += data;
});
child.stderr.on('data', (data) => {
  output += data;
});
const finished = new Promise((resolve, reject) => {
  child.on('exit', resolve);
  child.on('error', reject);
});
const hasService = () =>
  /isForeground=true/.test(
    shell(
      'dumpsys',
      'activity',
      'services',
      `${pkg}/app.timeflow.mobilehost.EnhancedReminderService`,
    ),
  );
try {
  await until(hasService);
  shell('appops', 'set', pkg, 'SCHEDULE_EXACT_ALARM', 'ignore');
  await until(() => !run(['shell', 'pidof', pkg], true).trim());
  await until(() => !hasService());
  assert.doesNotMatch(
    shell('dumpsys', 'power').split('Suspend Blockers:')[0],
    /LifeLog:enhanced-reminder/,
  );
  await finished;
} catch (e) {
  failure = e;
  child.kill();
} finally {
  shell('appops', 'set', pkg, 'SCHEDULE_EXACT_ALARM', 'allow');
  // The follow-up instrumentation suite performs the synthetic queue cleanup.
}
await mkdir('outputs/android-enhanced', { recursive: true });
await writeFile(
  'outputs/android-enhanced/revocation.json',
  JSON.stringify(
    {
      passed: !failure,
      output,
      error:
        failure instanceof Error
          ? failure.message
          : failure
            ? 'Unknown failure'
            : null,
    },
    null,
    2,
  ),
);
if (failure) throw failure;
console.log(
  'Permission revocation: UID stopped, foreground service absent, no enhanced-reminder wake lock. Access restored for QA.',
);

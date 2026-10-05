// Run only in a dedicated, freshly created LifeLog QA simulator. Does not
// connect to a Git repository or touch a physical device / desktop data.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const [device, appArg, outputArg] = process.argv.slice(2);
assert.ok(
  device && appArg && outputArg,
  'Usage: smoke-ios.mjs SIMULATOR_UDID APP REPORT_DIR',
);
const app = resolve(appArg),
  output = resolve(outputArg);
function run(command, args, env = process.env) {
  const result = spawnSync(command, args, {
    env,
    encoding: 'utf8',
    timeout: 30000,
  });
  assert.equal(
    result.status,
    0,
    result.stderr || result.error?.message || result.stdout,
  );
  return result.stdout.trim();
}
const sim = (...args) => run('xcrun', ['simctl', ...args]);
const devices = Object.values(
  JSON.parse(sim('list', 'devices', '--json')).devices,
).flat();
assert.ok(
  devices.some(
    (item) =>
      item.udid === device &&
      item.name.startsWith('LifeLog QA') &&
      item.state === 'Booted',
  ),
  'Use a booted dedicated LifeLog QA simulator',
);
const info = JSON.parse(
  run('plutil', ['-convert', 'json', '-o', '-', join(app, 'Info.plist')]),
);
assert.equal(info.CFBundleIdentifier, 'app.timeflow.mobile');
assert.ok(
  info.CFBundleSupportedPlatforms?.includes('iPhoneSimulator'),
  'Use an iPhoneSimulator bundle, not a physical-device app',
);
await mkdir(output, { recursive: true });
sim('install', device, app);
const container = sim(
  'get_app_container',
  device,
  info.CFBundleIdentifier,
  info.LifeLogWidgetGroup || 'data',
);
let reportFile;
const results = [];
const runId = randomUUID();
for (const phase of ['start', 'resume', 'verify']) {
  run(
    'xcrun',
    [
      'simctl',
      'launch',
      '--terminate-running-process',
      device,
      info.CFBundleIdentifier,
    ],
    {
      ...process.env,
      SIMCTL_CHILD_LIFELOG_IOS_SMOKE: phase,
      SIMCTL_CHILD_LIFELOG_IOS_SMOKE_RUN: runId,
    },
  );
  let report;
  const until = Date.now() + 70000;
  while (Date.now() < until) {
    if (!reportFile) {
      const paths = await readdir(container, { recursive: true });
      const match = paths.find((path) =>
        path.endsWith('.timeflow-local/ios-smoke.json'),
      );
      if (match) reportFile = join(container, match);
    }
    if (reportFile) {
      try {
        report = JSON.parse(await readFile(reportFile, 'utf8'));
      } catch (error) {
        if (error.code !== 'ENOENT' && !(error instanceof SyntaxError))
          throw error;
      }
    }
    if (
      report?.runId === runId &&
      report.phase === phase &&
      ['passed', 'failed'].includes(report.stage)
    )
      break;
    await delay(250);
  }
  await writeFile(
    join(output, `ios-${phase}.json`),
    JSON.stringify(report || { stage: 'timeout', phase }, null, 2) + '\n',
  );
  assert.equal(
    report?.runId,
    runId,
    'The native WebView did not report this run; an earlier report is not evidence',
  );
  assert.equal(
    report?.phase,
    phase,
    'The native WebView did not report this test phase',
  );
  assert.equal(
    report.stage,
    'passed',
    report.error || 'iOS native smoke timed out',
  );
  results.push(report);
  console.log(`iOS ${phase}: ${report.checks.join(', ')}`);
}
sim('io', device, 'screenshot', join(output, 'ios-simulator.png'));
await writeFile(
  join(output, 'ios-smoke.json'),
  JSON.stringify(
    {
      passed: true,
      version: info.CFBundleShortVersionString,
      build: info.CFBundleVersion,
      results,
      scope:
        'Simulator render, native storage, start/stop, Keychain and relaunch; no physical-device notification or document-picker acceptance.',
    },
    null,
    2,
  ) + '\n',
);
console.log(
  'iOS Simulator smoke passed. Physical device and public signing remain separate.',
);

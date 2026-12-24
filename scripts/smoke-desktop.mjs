// Orchestrates the existing debug-only native smoke entry using synthetic data.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { createWriteStream } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const [appArg, cliArg, outputArg] = process.argv.slice(2);
assert.ok(
  appArg && cliArg && outputArg,
  'Usage: smoke-desktop.mjs APP CLI REPORT_DIR',
);
const app = resolve(appArg),
  cli = resolve(cliArg),
  output = resolve(outputArg);
await mkdir(output, { recursive: true });
const scratch = await mkdtemp(join(tmpdir(), 'lifelog-native-qa-'));
const workspace = join(scratch, '中文 workspace');
await mkdir(workspace);
const reportFile = join(workspace, '.timeflow-local/desktop-smoke.json');
const stdout = createWriteStream(join(output, 'desktop-stdout.log'));
const stderr = createWriteStream(join(output, 'desktop-stderr.log'));
const child = spawn(app, [], {
  env: { ...process.env, TIMEFLOW_DIR: workspace, TIMEFLOW_DESKTOP_SMOKE: '1' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
child.stdout.pipe(stdout);
child.stderr.pipe(stderr);
let exit, launchError;
const closed = new Promise((done) => {
  child.once('error', (error) => {
    launchError = error;
    done();
  });
  child.once('close', (code, signal) => {
    exit = { code, signal };
    done();
  });
});
const runCli = (...args) => {
  const result = spawnSync(cli, ['--path', workspace, ...args, '--json'], {
    encoding: 'utf8',
    timeout: 30000,
  });
  assert.equal(
    result.status,
    0,
    result.stderr || result.error?.message || result.stdout,
  );
  return JSON.parse(result.stdout);
};
let report,
  stopSent = false;
try {
  const until = Date.now() + 150000;
  while (Date.now() < until) {
    if (launchError) throw launchError;
    try {
      report = JSON.parse(await readFile(reportFile, 'utf8'));
    } catch (error) {
      // The native report can briefly be between truncation and write.
      if (error.code !== 'ENOENT' && !(error instanceof SyntaxError))
        throw error;
    }
    if (report) {
      await writeFile(
        join(output, 'desktop-smoke.json'),
        JSON.stringify(report, null, 2),
      );
      if (report.stage === 'failed')
        throw new Error(report.error || 'Native smoke failed');
      if (report.stage === 'awaiting-cli-stop' && !stopSent) {
        runCli('stop', '--text', 'CLI 原生联测', '--round-up');
        stopSent = true;
      }
      if (report.stage === 'passed') break;
    }
    if (exit)
      throw new Error(
        'Native app exited before success: ' + JSON.stringify(exit),
      );
    await delay(250);
  }
  assert.equal(
    report?.stage,
    'passed',
    'Native app timed out without a passing report',
  );
  await Promise.race([closed, delay(10000)]);
  assert.equal(
    exit?.code,
    0,
    'Native app did not exit cleanly after the guarded Quit action',
  );
  const entries = runCli('list');
  assert.equal(entries.length, 2);
  assert.ok(entries.every((entry) => entry.endedAt));
  assert.ok(entries.some((entry) => entry.description === 'CLI 原生联测'));
  runCli('doctor');
  await writeFile(
    join(output, 'desktop-persistence.json'),
    JSON.stringify(
      {
        passed: true,
        platform: process.platform,
        recordsAfterExit: entries.length,
        stoppedAllTimers: true,
        checks: report.checks,
      },
      null,
      2,
    ),
  );
  console.log(
    'Native WebView, credential vault, menu actions, CLI live refresh and persisted records passed.',
  );
} finally {
  if (!exit) child.kill();
  await Promise.race([closed, delay(5000)]);
}

#!/usr/bin/env node
// One-command macOS regression: Rust unit tests, CLI smoke and the debug-only
// native WebView/keychain/menu/CLI-refresh smoke, using an isolated workspace.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const args = new Set(process.argv.slice(2));
for (const arg of args)
  assert.ok(
    ['--skip-build', '--keep'].includes(arg),
    'Usage: smoke-macos.mjs [--skip-build] [--keep]',
  );
assert.equal(
  process.platform,
  'darwin',
  'smoke-macos.mjs only runs on macOS; use scripts/smoke-cli.mjs elsewhere.',
);

// The single-instance plugin forwards a second launch to the running app and
// exits 0, which would look like a mysterious native smoke failure.
const running = spawnSync('pgrep', ['-x', 'timeflow-desktop'], {
  encoding: 'utf8',
});
assert.notEqual(
  running.status,
  0,
  'Quit the running LifeLog.app first (single-instance would absorb the smoke launch).',
);

const root = resolve(import.meta.dirname, '..');
const scratch = await mkdtemp(join(tmpdir(), 'lifelog-macos-smoke-'));
const report = join(scratch, 'report');
const target = process.arch === 'arm64' ? 'macos-arm64' : 'macos-x64';
const version = JSON.parse(
  readFileSync(join(root, 'package.json'), 'utf8'),
).version;
const cli = join(root, 'outputs/releases', version, 'cli', 'lifelog-' + target);
const binary = join(root, 'src-tauri/target/debug/timeflow-desktop');
const devOrigin = 'http://127.0.0.1:1420';
const env = {
  ...process.env,
  PATH: `${join(homedir(), '.cargo/bin')}${delimiter}${process.env.PATH || ''}`,
};

const step = (title, command, commandArgs) => {
  console.log(`\n[macOS smoke] ${title}`);
  const result = spawnSync(command, commandArgs, {
    cwd: root,
    env,
    stdio: 'inherit',
  });
  if (result.error) throw result.error;
  assert.equal(result.status, 0, `${title} failed (${result.status})`);
};

// `tauri build --debug` keeps pointing the WebView at devUrl, so serve the
// built desktop bundle on 127.0.0.1:1420 for the duration of the native smoke.
async function startPreview() {
  const child = spawn(
    'npx',
    [
      'vite',
      'preview',
      '--config',
      'vite.desktop.config.ts',
      '--host',
      '127.0.0.1',
      '--port',
      '1420',
      '--strictPort',
    ],
    { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] },
  );
  let output = '';
  child.stdout.on('data', (chunk) => (output += chunk));
  child.stderr.on('data', (chunk) => (output += chunk));
  let exited = false;
  child.once('exit', () => (exited = true));
  const until = Date.now() + 30000;
  while (Date.now() < until) {
    assert.ok(!exited, `Desktop preview server exited early:\n${output}`);
    try {
      const response = await fetch(devOrigin);
      if (response.ok) return child;
    } catch {
      // Not listening yet.
    }
    await delay(200);
  }
  child.kill();
  throw new Error(`Desktop preview server did not start:\n${output}`);
}

let preview;
try {
  step('Build standalone CLI', process.execPath, [
    'scripts/build-cli.mjs',
    target,
  ]);
  step('Rust unit tests', 'cargo', [
    'test',
    '--manifest-path',
    'src-tauri/Cargo.toml',
    '--locked',
  ]);
  step('CLI smoke', process.execPath, ['scripts/smoke-cli.mjs', cli]);
  if (!args.has('--skip-build'))
    step('Desktop web bundle + debug host build', 'npx', [
      'tauri',
      'build',
      '--debug',
      '--no-bundle',
      '--',
      '--locked',
    ]);
  assert.ok(
    existsSync(binary),
    `Missing ${binary}; run without --skip-build first.`,
  );
  preview = await startPreview();
  step(
    'Native bridge smoke (WebView, keychain, menu, CLI live refresh)',
    process.execPath,
    ['scripts/smoke-desktop.mjs', binary, cli, report],
  );
  console.log(
    `\nmacOS smoke passed.${args.has('--keep') ? ` Reports kept in ${report}` : ''}`,
  );
} finally {
  preview?.kill();
  if (!args.has('--keep')) await rm(scratch, { recursive: true, force: true });
}

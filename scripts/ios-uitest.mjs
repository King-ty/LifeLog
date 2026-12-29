// Run the standalone XCUITest bundle against a dedicated LifeLog QA simulator.
// Never moves the host cursor. Requires LifeLog to be installed already.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const device = args.find((item) => !item.startsWith('--'));
const withoutBuilding = args.includes('--without-building');
const onlyIndex = args.indexOf('--only');
const only = onlyIndex >= 0 ? args[onlyIndex + 1] : undefined;
assert.ok(
  device,
  'Usage: ios-uitest.mjs SIMULATOR_UDID [--without-building] [--only testName]',
);

if (onlyIndex >= 0)
  assert.match(only ?? '', /^test[A-Za-z0-9_]+$/, 'Expected --only testName');

if (process.platform !== 'darwin')
  throw new Error('Running iOS UI tests requires macOS and full Xcode.');

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const build = join(root, 'native/ios/.build/uitests');
const developerDir =
  process.env.DEVELOPER_DIR || '/Applications/Xcode.app/Contents/Developer';
const env = {
  ...process.env,
  DEVELOPER_DIR: developerDir,
  PATH: [
    join(developerDir, 'usr/bin'),
    '/opt/homebrew/bin',
    join(process.env.HOME || '', '.local/bin'),
    process.env.PATH || '',
  ].join(':'),
};

function run(command, commandArgs) {
  const result = spawnSync(command, commandArgs, {
    cwd: root,
    env,
    stdio: 'inherit',
    timeout: 600000,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status || 1);
}

const devices = Object.values(
  JSON.parse(
    spawnSync('xcrun', ['simctl', 'list', 'devices', '--json'], {
      env,
      encoding: 'utf8',
    }).stdout,
  ).devices,
).flat();
const target = devices.find((item) => item.udid === device);
assert.ok(target, `Unknown simulator: ${device}`);
assert.ok(
  target.name.startsWith('LifeLog QA'),
  'Use a dedicated LifeLog QA simulator; these tests create records',
);
assert.equal(target.state, 'Booted', 'Boot the simulator first');

mkdirSync(build, { recursive: true });
const project = join(build, 'LifeLogUITests.xcodeproj');
run('xcodegen', [
  'generate',
  '--quiet',
  '--spec',
  join(root, 'native/ios-uitests/project.yml'),
  '--project',
  build,
]);

const destination = `platform=iOS Simulator,id=${device}`;
const derivedData = join(build, 'DerivedData');
const selection = only
  ? [`-only-testing:LifeLogUITests/LifeLogUITests/${only}`]
  : ['-skip-testing:LifeLogUITests/LifeLogUITests/testImportBackupFromFiles'];
if (!withoutBuilding)
  run('xcodebuild', [
    'build-for-testing',
    '-project',
    project,
    '-scheme',
    'LifeLogUITests',
    '-destination',
    destination,
    '-derivedDataPath',
    derivedData,
  ]);
run('xcodebuild', [
  'test-without-building',
  '-project',
  project,
  '-scheme',
  'LifeLogUITests',
  '-destination',
  destination,
  '-derivedDataPath',
  derivedData,
  ...selection,
]);

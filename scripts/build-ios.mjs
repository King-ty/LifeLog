// Keep Tauri's xcodebuild subprocess on the explicitly selected Xcode, even
// when system-wide xcode-select still points to Command Line Tools.
import { spawnSync } from 'node:child_process';
import { dirname, delimiter } from 'node:path';
import { fileURLToPath } from 'node:url';

if (process.platform !== 'darwin')
  throw new Error('Building iOS requires macOS and full Xcode.');

const root = fileURLToPath(new URL('../', import.meta.url));
const selected = spawnSync('xcrun', ['--find', 'xcodebuild'], {
  encoding: 'utf8',
  timeout: 10000,
});
if (selected.status !== 0 || !selected.stdout.trim())
  throw new Error(
    'Full Xcode is required. Set DEVELOPER_DIR to Xcode.app/Contents/Developer.',
  );
const env = {
  ...process.env,
  PATH: [
    dirname(selected.stdout.trim()),
    dirname(process.execPath),
    process.env.PATH || '',
  ].join(delimiter),
};
function run(args) {
  const result = spawnSync(process.execPath, args, {
    cwd: root,
    env,
    stdio: 'inherit',
  });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status || 1);
}
run(['scripts/prepare-native-mobile.mjs', 'ios']);
run([
  'node_modules/@tauri-apps/cli/tauri.js',
  'ios',
  'build',
  ...process.argv.slice(2),
]);

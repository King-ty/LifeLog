import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { androidBuildEnv } from './android-sdk.mjs';

const cli = fileURLToPath(
  new URL('../node_modules/@tauri-apps/cli/tauri.js', import.meta.url),
);
const result = spawnSync(
  process.execPath,
  [cli, 'android', ...process.argv.slice(2)],
  {
    stdio: 'inherit',
    env: androidBuildEnv(),
  },
);
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;

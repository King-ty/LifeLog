#!/usr/bin/env node
// Development launcher only. Keep stdout, stdin and exit status under the
// control of the same binary used by installed clients and agent tools.
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const binary = fileURLToPath(
  new URL(
    '../native/cli-host/target/debug/' +
      (process.platform === 'win32' ? 'lifelog.exe' : 'lifelog'),
    import.meta.url,
  ),
);
const result = spawnSync(binary, process.argv.slice(2), {
  stdio: 'inherit',
  windowsHide: true,
});
if (result.error) {
  // Do not include file paths or arguments from the OS error.
  console.error(
    'Cannot start the LifeLog CLI. Run npm run cli:dev-build.\n' +
      '无法启动 LifeLog 命令行，请运行 npm run cli:dev-build。',
  );
  process.exitCode = 1;
} else if (result.signal) {
  process.kill(process.pid, result.signal);
} else {
  process.exitCode = result.status ?? 1;
}

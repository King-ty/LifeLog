import { spawnSync } from 'node:child_process';
const target = process.argv[2];
const development = process.argv[3] === '--dev';
if (!['android', 'ios', 'harmonyos'].includes(target))
  throw new Error('Expected android, ios or harmonyos');
if (process.argv[3] && !development)
  throw new Error('Only --dev is supported after the target');
// Tauri also invokes this entry point directly, outside npm lifecycle hooks.
await import('./build-core.mjs');
const result = spawnSync(
  process.execPath,
  [
    'node_modules/vite/bin/vite.js',
    ...(development ? [] : ['build']),
    '--config',
    'vite.mobile.config.ts',
    ...(development
      ? [
          '--host',
          process.env.TAURI_DEV_HOST || '0.0.0.0',
          '--port',
          '1420',
          '--strictPort',
        ]
      : []),
  ],
  {
    stdio: 'inherit',
    env: { ...process.env, TIMEFLOW_MOBILE_TARGET: target },
  },
);
if (result.error) throw result.error;
process.exit(result.status ?? 1);

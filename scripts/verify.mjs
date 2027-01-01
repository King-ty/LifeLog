import { spawnSync } from 'node:child_process';
const commands = [
  ['privacy:check'],
  ['docs:check'],
  ['lint'],
  ['check'],
  ['i18n:check'],
  ['platform:check'],
  ['version:check'],
  ['core:check'],
  ['test'],
  ['acceptance'],
  ['build'],
  ['build:check', '--', 'dist-web'],
  ['desktop:web:build'],
  ['build:check', '--', 'dist-desktop'],
];
for (const target of ['android', 'ios', 'harmonyos'])
  commands.push(
    ['mobile:frontend', '--', target],
    ['build:check', '--', 'dist-mobile', target],
  );
for (const command of commands) {
  console.log(`\nLifeLog verification: npm run ${command.join(' ')}`);
  const result = spawnSync(
    process.platform === 'win32' ? 'npm.cmd' : 'npm',
    ['run', ...command],
    {
      stdio: 'inherit',
      shell: process.platform === 'win32',
      env: { ...process.env, WRANGLER_SEND_METRICS: 'false' },
    },
  );
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status || 1);
}
console.log(
  '\nShared engineering checks passed. Native SDK compilation and physical-device acceptance remain separate.',
);

// The checkout runs the same Rust executable as the distributed CLI. Give
// this build a predictable local path, independent of a global target dir.
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import './build-cli-contract.mjs';

execFileSync(
  'cargo',
  [
    'build',
    '--locked',
    '--features',
    'standalone',
    '--bin',
    'lifelog',
    '--target-dir',
    'native/cli-host/target',
    '--manifest-path',
    'native/cli-host/Cargo.toml',
  ],
  { stdio: 'inherit', cwd: fileURLToPath(new URL('../', import.meta.url)) },
);

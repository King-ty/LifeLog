import { resolve } from 'node:path';

// Run the exact same tests against a source checkout and a packaged binary.
const binary = process.env.LIFELOG_TEST_CLI;
export const cliMode = binary ? 'packaged' : 'source';
export const cliProgram = binary ? resolve(binary) : process.execPath;
export const cliArgs = binary
  ? []
  : ['--experimental-strip-types', resolve('cli/lifelog.mjs')];

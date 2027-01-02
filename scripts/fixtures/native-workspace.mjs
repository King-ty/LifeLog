// Exercise packaged commands against the portable file codec.
// All input and output files live in a fresh temporary directory.
// The comparison client needs the same initialized Rust rules as the GUI.
import '../test-core.mjs';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fromFiles, validateWorkspace } from '../../lib/core.ts';

export async function nativeWorkspace(program = process.argv[2], zone = 'UTC') {
  if (!program) throw Error('Expected a packaged CLI executable');
  const binary = resolve(program);
  const root = await mkdtemp(join(tmpdir(), 'lifelog-cli-work-'));
  const path = join(root, 'synthetic');
  const local = join(path, '.timeflow-local');
  const state = () => readFile(join(local, 'state.json'), 'utf8');
  function run(...args) {
    return invoke('en', ...args);
  }
  function invoke(lang, ...args) {
    return spawnSync(
      binary,
      ['--path', path, '--timezone', zone, '--json', '--lang', lang, ...args],
      {
        encoding: 'utf8',
        env: {
          ...process.env,
          LIFELOG_HOST_TRACE: '1',
          LIFELOG_HOST_EPHEMERAL_VAULT: '1',
        },
      },
    );
  }
  function call(...args) {
    const result = run(...args);
    assert.equal(
      result.status,
      0,
      args.slice(0, 2).join(' ') + '\n' + result.stderr,
    );
    assert.match(
      result.stderr,
      /\[lifelog-cli\] native/,
      args.slice(0, 2).join(' ') + '\n' + result.stderr,
    );
    assert.doesNotMatch(result.stderr, /credential_read/);
    if (args[0] !== 'init')
      assert.doesNotMatch(result.stderr, /workspace_(?:read|commit)\b/);
    const readOnly =
      ['show', 'list', 'export', 'report', 'reminders', 'review'].includes(
        args[1],
      ) || ['init', 'doctor'].includes(args[0]);
    assert.equal(
      (result.stderr.match(/workspace_record\b/g) || []).length,
      readOnly ? 0 : 1,
    );
    return args.includes('--format') &&
      args[args.indexOf('--format') + 1] === 'csv'
      ? result.stdout
      : JSON.parse(result.stdout);
  }
  async function rejected(...args) {
    const before = await state();
    const result = run(...args);
    assert.notEqual(result.status, 0);
    assert.doesNotMatch(result.stderr, /workspace_(?:commit|record)\b/);
    assert.equal(await state(), before);
  }
  async function portable() {
    const files = {};
    async function load(dir) {
      for (const e of await readdir(join(path, dir), { withFileTypes: true })) {
        if (e.name.startsWith('.')) continue;
        const file = dir + e.name;
        if (e.isDirectory()) await load(file + '/');
        else if (e.name.endsWith('.json'))
          files[file] = await readFile(join(path, file), 'utf8');
      }
    }
    await load('');
    const w = fromFiles(files);
    validateWorkspace(w);
    return w;
  }
  return {
    root,
    path,
    state,
    invoke,
    run,
    call,
    rejected,
    portable,
    close: () => rm(root, { recursive: true, force: true }),
  };
}

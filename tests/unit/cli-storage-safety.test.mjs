import test from 'node:test';
import assert from 'node:assert/strict';
import {
  mkdtemp,
  mkdir,
  readFile,
  writeFile,
  rm,
  symlink,
  readdir,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

const cli = resolve(process.env.TIMEFLOW_TEST_CLI || 'cli/timeflow.mjs');
function run(root, args, ok = true) {
  const result = spawnSync(
    process.execPath,
    ['--experimental-strip-types', cli, '--path', root, ...args, '--json'],
    { encoding: 'utf8', timeout: 10000 },
  );
  if (ok) assert.equal(result.status, 0, result.stderr);
  return result;
}
async function fixture() {
  const parent = await mkdtemp(join(tmpdir(), 'timeflow-cli-safe-'));
  const root = join(parent, 'workspace');
  run(root, ['init']);
  const manifest = await readFile(join(root, 'manifest.json'), 'utf8');
  const preferences = await readFile(join(root, 'preferences.json'), 'utf8');
  const state = await readFile(
    join(root, '.timeflow-local/state.json'),
    'utf8',
  );
  const transaction = () => ({
    files: {
      'manifest.json': JSON.stringify({
        ...JSON.parse(manifest),
        testMarker: 'must not apply',
      }),
      'preferences.json': preferences,
    },
    removed: [],
    meta: { ...JSON.parse(state), revision: 99 },
  });
  return { parent, root, manifest, state, transaction };
}

void test('CLI validates the whole recovery journal before writing and preserves invalid journals', async (t) => {
  const cases = {
    traversal: (tx) => {
      tx.files['../sentinel.json'] = '"changed"';
    },
    backslash: (tx) => {
      tx.files['tasks/test\\escape.json'] = '{}';
    },
    hidden: (tx) => {
      tx.files['tasks/.hidden.json'] = '{}';
    },
    privateState: (tx) => {
      tx.files['.timeflow-local/state.json'] = '{}';
    },
    invalidJson: (tx) => {
      tx.files['tasks/test-record.json'] = '{';
    },
    nonStringFile: (tx) => {
      tx.files['tasks/test-record.json'] = { title: 'invalid' };
    },
    invalidMeta: (tx) => {
      tx.meta = [];
    },
    removedPath: (tx) => {
      tx.removed = ['../sentinel.json'];
    },
    overlap: (tx) => {
      tx.removed = ['manifest.json'];
    },
    missingRoot: (tx) => {
      delete tx.files['preferences.json'];
    },
  };
  for (const [name, damage] of Object.entries(cases))
    await t.test(name, async () => {
      const f = await fixture();
      try {
        const sentinel = join(f.parent, 'sentinel.json');
        await writeFile(sentinel, '"preserved"');
        const tx = f.transaction();
        damage(tx);
        const journal = join(f.root, '.timeflow-local/transaction.json');
        const text = JSON.stringify(tx);
        await writeFile(journal, text);
        const result = run(f.root, ['list', '--lang', 'en'], false);
        assert.notEqual(result.status, 0);
        assert.match(result.stderr, /pending transaction is invalid/);
        assert.equal(await readFile(journal, 'utf8'), text);
        assert.equal(
          await readFile(join(f.root, 'manifest.json'), 'utf8'),
          f.manifest,
        );
        assert.equal(
          await readFile(join(f.root, '.timeflow-local/state.json'), 'utf8'),
          f.state,
        );
        assert.equal(await readFile(sentinel, 'utf8'), '"preserved"');
      } finally {
        await rm(f.parent, { recursive: true, force: true });
      }
    });
});

void test('CLI refuses unexpected data path types instead of exporting an incomplete workspace', async () => {
  const f = await fixture();
  try {
    await writeFile(
      join(f.root, 'notes'),
      'a file where a collection directory belongs',
    );
    const result = run(f.root, ['export', '--lang', 'en'], false);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /workspace data path/);
    assert.equal(
      await readFile(join(f.root, 'manifest.json'), 'utf8'),
      f.manifest,
    );
  } finally {
    await rm(f.parent, { recursive: true, force: true });
  }
});

void test(
  'CLI rejects symlink data, journals, metadata, roots and initialization targets',
  { skip: process.platform === 'win32' },
  async (t) => {
    for (const target of [
      'notes',
      '.timeflow-local',
      '.timeflow-local/state.json',
      '.timeflow-local/transaction.json',
      'root',
      'journal-destination',
      'init-ignore',
    ]) {
      await t.test(target, async () => {
        const f = await fixture();
        try {
          const outside = join(f.parent, 'outside');
          await mkdir(outside);
          const sentinel = join(outside, 'sentinel.json');
          await writeFile(sentinel, '"preserved"');
          let root = f.root;
          let args = ['export', '--lang', 'en'];
          if (target === 'root') {
            root = join(f.parent, 'linked-root');
            await symlink(outside, root);
          } else if (target === 'init-ignore') {
            root = join(f.parent, 'new-workspace');
            await mkdir(root);
            await symlink(sentinel, join(root, '.gitignore'));
            args = ['init', '--lang', 'en'];
          } else if (target === 'journal-destination') {
            await symlink(outside, join(root, 'tasks'));
            const tx = f.transaction();
            tx.files['tasks/sentinel.json'] = '"changed"';
            await writeFile(
              join(root, '.timeflow-local/transaction.json'),
              JSON.stringify(tx),
            );
          } else {
            const path = join(root, target);
            if (target === '.timeflow-local') {
              await rm(path, { recursive: true });
              await symlink(outside, path);
            } else if (target === '.timeflow-local/state.json') {
              await rm(path);
              await symlink(sentinel, path);
            } else await symlink(target === 'notes' ? outside : sentinel, path);
          }
          const result = run(root, args, false);
          assert.notEqual(result.status, 0);
          assert.match(result.stderr, /workspace data path/);
          assert.equal(await readFile(sentinel, 'utf8'), '"preserved"');
          assert.deepEqual(await readdir(outside), ['sentinel.json']);
          assert.equal(
            await readFile(join(f.root, 'manifest.json'), 'utf8'),
            f.manifest,
          );
          if (target === 'init-ignore')
            await assert.rejects(readFile(join(root, 'manifest.json')), {
              code: 'ENOENT',
            });
        } finally {
          await rm(f.parent, { recursive: true, force: true });
        }
      });
    }
  },
);

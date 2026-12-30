import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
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

void test('CLI finishes a native batch interrupted after a rename and removes only its own temporary files', async () => {
  const f = await fixture();
  const local = join(f.root, '.timeflow-local');
  const journal = join(local, 'transaction.json');
  const list = ['list', '--date', '2020-03-04', '--timezone', 'UTC'];
  try {
    const entry = JSON.parse(
      run(f.root, [
        'add',
        '--timezone',
        'UTC',
        '--from',
        '2020-03-04T05:00',
        '--to',
        '2020-03-04T05:15',
      ]).stdout,
    );
    const tx = f.transaction();
    const first = 'entries/2020/03/' + entry.id + '.json';
    const second = 'entries/2020/03/second-record.json';
    // The first rename and a removal are visible, but not yet acknowledged.
    tx.files[first] = await readFile(join(f.root, first), 'utf8');
    tx.files[second] = JSON.stringify({
      ...JSON.parse(tx.files[first]),
      id: 'second-record',
      description: 'restored',
    });
    tx.removed = [
      'entries/2020/03/removed.json',
      'entries/1997/01/missing.json',
    ];
    const raw = JSON.stringify(tx);
    const tag = createHash('sha256').update(raw).digest('hex').slice(0, 32);
    const pending = join(f.root, second + '.tmp-ll-' + tag);
    const other = join(f.root, second + '.tmp-ll-unrelated');
    await writeFile(journal, raw);
    await writeFile(other, 'keep');
    await mkdir(pending);
    assert.notEqual(run(f.root, list, false).status, 0);
    assert.equal(await readFile(journal, 'utf8'), raw);
    await rm(pending, { recursive: true });
    await writeFile(pending, 'partial write');
    for (let attempt = 0; attempt < 2; attempt++) {
      const entries = JSON.parse(run(f.root, list).stdout);
      assert.equal(entries.length, 2);
      assert.equal(
        entries.find((e) => e.id === 'second-record').description,
        'restored',
      );
    }
    assert.equal(await readFile(other, 'utf8'), 'keep');
    for (const path of [journal, pending])
      await assert.rejects(readFile(path), { code: 'ENOENT' });
    assert.equal(await readFile(join(f.root, first), 'utf8'), tx.files[first]);
    assert.equal(
      await readFile(join(f.root, second), 'utf8'),
      tx.files[second],
    );
  } finally {
    await rm(f.parent, { recursive: true, force: true });
  }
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

void test('CLI reuses healthy months, repairs only missing ones and moves a stable ID across month boundaries', async () => {
  const { root, parent } = await fixture();
  const local = join(root, '.timeflow-local');
  const table = join(local, 'entry-catalog.json');
  const shard = (name) => join(local, 'entry-months', name + '.json');
  const read = async (path) =>
    JSON.parse(JSON.parse(await readFile(path, 'utf8')).body);
  const invoke = (...args) =>
    JSON.parse(run(root, ['--timezone', 'UTC', ...args]).stdout);
  try {
    const old = invoke(
      'add',
      '--from',
      '2002-01-04T09:00',
      '--to',
      '2002-01-04T10:00',
    );
    const recent = invoke(
      'add',
      '--from',
      '2018-03-01T00:00',
      '--to',
      '2018-03-01T01:00',
    );
    const path = join(root, 'entries/2002/01', old.id + '.json');
    const original = await readFile(path);
    const checkpoint = await readFile(shard('2002-01'));
    // Preserve the directory generation while making a full scan fail.
    await writeFile(path, 'unreadable synthetic entry');
    await writeFile(shard('2018-03'), 'truncated');
    await rm(table);
    assert.equal(invoke('list', '--date', '2018-03-01')[0].id, recent.id);
    assert.equal((await read(table)).count, 2);
    assert.equal((await read(shard('2018-03'))).count, 1);
    assert.deepEqual(await readFile(shard('2002-01')), checkpoint);
    const moved = invoke('edit', recent.id, '--from', '2018-02-28T23:55');
    assert.equal(moved.id, recent.id);
    assert.equal(
      (await read(shard('2018-02'))).exceptions[recent.id][0],
      '2018/02',
    );
    assert.equal((await read(shard('2018-03'))).count, 0);
    assert.deepEqual(await readFile(shard('2002-01')), checkpoint);
    await writeFile(path, original);
    await rm(table);
    await rm(join(local, 'entry-months'), { recursive: true });
    assert.equal(invoke('list', '--date', '2018-03-01')[0].id, recent.id);
    assert.equal((await read(table)).count, 2);
    assert.deepEqual(await readFile(path), original);
  } finally {
    await rm(parent, { recursive: true, force: true });
  }
});

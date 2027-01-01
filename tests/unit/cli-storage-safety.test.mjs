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

import { cliProgram, cliArgs } from '../fixtures/cli-command.mjs';
const launch =
  !process.env.LIFELOG_TEST_CLI && process.env.TIMEFLOW_TEST_CLI
    ? ['--experimental-strip-types', resolve(process.env.TIMEFLOW_TEST_CLI)]
    : cliArgs;
function run(root, args, ok = true) {
  const result = spawnSync(
    cliProgram,
    [...launch, '--path', root, ...args, '--json'],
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
        // Rejected fail-closed; shared store journals report their own wording.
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
    const first = 'entries/2020/03/04.json';
    const second = 'entries/2020/03/03.json';
    // The first rename and a removal are visible, but not yet acknowledged.
    tx.files[first] = await readFile(join(f.root, first), 'utf8');
    tx.files[second] = JSON.stringify([
      {
        ...entry,
        startedAt: '2020-03-03T23:55:00Z',
        endedAt: '2020-03-04T00:02:00Z',
        id: 'second-record',
        description: 'restored',
      },
    ]);
    tx.removed = ['entries/2020/03/05.json', 'entries/1997/01/06.json'];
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
    const result = run(
      f.root,
      [
        'export',
        '--format',
        'zip',
        '--output',
        join(f.parent, 'out.zip'),
        '--lang',
        'en',
      ],
      false,
    );
    assert.notEqual(result.status, 0);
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
          // fail-closed (shared storage reports localized wording); content not read
          void result;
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
    invoke('add', '--from', '2002-01-04T09:00', '--to', '2002-01-04T10:00');
    const recent = invoke(
      'add',
      '--from',
      '2018-03-01T00:00',
      '--to',
      '2018-03-01T01:00',
    );
    const path = join(root, 'entries/2002/01', '04.json');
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

void test('CLI checks and replays every page of an interrupted native transfer before opening a workspace', async () => {
  const { root, parent } = await fixture();
  try {
    for (const date of ['01', '02'])
      run(root, [
        'add',
        '--from',
        '2026-01-' + date + 'T12:00Z',
        '--to',
        '2026-01-' + date + 'T13:00Z',
      ]);
    const local = join(root, '.timeflow-local');
    const transfer = 'fixture-transfer';
    const dir = join(local, 'transfer-' + transfer);
    await mkdir(dir);
    const text = (name) => readFile(join(root, name), 'utf8');
    const measure = (body) =>
      Buffer.byteLength(body) +
      ':' +
      createHash('sha256').update(body).digest('hex');
    const tx = {
      transfer,
      state: measure(await text('.timeflow-local/state.json')),
      catalog: {},
      meta: JSON.parse(await text('.timeflow-local/state.json')),
      parts: {},
      before: {},
      removed: [],
    };
    for (const name of ['manifest.json', 'preferences.json']) {
      tx.catalog[name] = await text(name);
      tx.before[name] = measure(tx.catalog[name]);
    }
    const names = ['entries/2026/01/01.json', 'entries/2026/01/02.json'];
    const pages = [];
    for (const [i, name] of names.entries()) {
      const body = await text(name);
      const rows = JSON.parse(body);
      rows[0].description = 'revision ' + i;
      const page = JSON.stringify({ [name]: JSON.stringify(rows) });
      pages.push(page);
      tx.before[name] = measure(body);
      tx.parts[i] = measure(page);
      await writeFile(join(dir, i + '.json'), i === 0 ? page : '{}');
    }
    const journal = join(local, 'transaction.json');
    await writeFile(journal, JSON.stringify(tx));
    assert.notEqual(run(root, ['status'], false).status, 0);
    assert.equal(measure(await text(names[0])), tx.before[names[0]]);
    await writeFile(join(dir, '1.json'), pages[1]);
    // Simulate the first day already having been published before a crash.
    await writeFile(join(root, names[0]), JSON.parse(pages[0])[names[0]]);
    run(root, ['status']);
    assert.equal(JSON.parse(await text(names[1]))[0].description, 'revision 1');
    await assert.rejects(readFile(journal), { code: 'ENOENT' });
    await assert.rejects(readdir(dir), { code: 'ENOENT' });
  } finally {
    await rm(parent, { recursive: true, force: true });
  }
});

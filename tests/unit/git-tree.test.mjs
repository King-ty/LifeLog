import 'fake-indexeddb/auto';
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addEntry,
  clone,
  createWorkspace,
  toFiles,
  uid,
} from '../../lib/core.ts';
import {
  blobOid,
  readSnapshot,
  releaseSnapshotBodies,
} from '../../lib/github-snapshot.ts';
import { getPlatform } from '../../lib/platform/index.ts';
import { listDataTree, changedDays } from '../../lib/git-tree.ts';

async function makeTree(w) {
  const files = toFiles(w),
    blobs = new Map(),
    levels = new Map([['', []]]);
  for (const [path, text] of Object.entries(files)) {
    const parts = path.split('/'),
      file = parts.pop();
    const id = await blobOid(text);
    blobs.set(id, text);
    const prefix = parts.join('/');
    for (let i = 1; i <= parts.length; i++) {
      const p = parts.slice(0, i).join('/');
      if (!levels.has(p)) levels.set(p, []);
    }
    levels.get(prefix).push({
      path: file,
      type: 'blob',
      sha: id,
      size: Buffer.byteLength(text),
    });
  }
  const trees = new Map(),
    recursive = [];
  let root;
  for (const [path, nodes] of [...levels].reverse()) {
    const oid = await blobOid(JSON.stringify(nodes));
    trees.set(oid, { path, tree: nodes });
    recursive.push(
      ...nodes.map((e) => ({
        ...e,
        path: path ? path + '/' + e.path : e.path,
      })),
    );
    if (path) {
      const parts = path.split('/'),
        dir = parts.pop();
      levels.get(parts.join('/')).push({ type: 'tree', sha: oid, path: dir });
    } else root = oid;
  }
  return { trees, root, recursive, blobs };
}

for (const provider of ['github', 'gitee'])
  void test(
    provider +
      ' skips untouched years, months and files after a cold restart and raw cache clearing',
    async (t) => {
      const w = createWorkspace(),
        device = uid();
      for (const month of ['2012-03', '2012-04', '2022-10', '2025-12']) {
        for (let i = 1; i < 5; i++)
          addEntry(
            w,
            {
              startedAt: month + '-0' + i + 'T12:00:00Z',
              endedAt: month + '-0' + i + 'T13:00:00Z',
              timeZone: 'UTC',
              description: 'sample ' + i,
            },
            device,
          );
      }
      let current = await makeTree(w);
      const visits = [],
        bodies = [];
      const config = {
        provider,
        owner: 'test',
        repo: 'synthetic-tree',
        branch: 'main',
      };
      async function request(path) {
        if (path.includes('/git/commits/'))
          return { tree: { sha: current.root } };
        const oid = path.split('/').at(-1).split('?')[0];
        if (path.includes('/git/trees/')) {
          const dir = current.trees.get(oid);
          visits.push(dir.path);
          return {
            tree: path.includes('?recursive=1') ? current.recursive : dir.tree,
          };
        }
        const text = current.blobs.get(oid);
        bodies.push(text);
        return {
          content: Buffer.from(text).toString('base64'),
          encoding: 'base64',
        };
      }
      await readSnapshot(config, request, 'one', async () => {});
      assert.deepEqual(visits, ['']);
      const old = await getPlatform().syncCache.versions();
      assert.ok(old);
      assert.ok(!old.body.includes('sample '));
      await getPlatform().syncCache.write({ key: '', blobs: [] });
      visits.length = bodies.length = 0;
      const updated = clone(w);
      updated.entries[1].description = 'historic edit';
      current = await makeTree(updated);
      const fresh = await import('../../lib/github-snapshot.ts?cold=' + uid());
      const after = await fresh.readSnapshot(
        config,
        request,
        'two',
        async () => {},
        { head: 'one', workspace: w, locations: {} },
      );
      assert.deepEqual(toFiles(after), toFiles(updated));
      assert.deepEqual(visits, [
        '',
        'entries',
        'entries/2012',
        'entries/2012/03',
      ]);
      assert.equal(bodies.length, 1);
      t.diagnostic(
        'one historical edit, four directory reads, one blob, ' +
          Buffer.byteLength(bodies[0]) +
          ' body bytes',
      );
      visits.length = bodies.length = 0;
      await fresh.readSnapshot(config, request, 'three', async () => {});
      assert.deepEqual(visits, []);
      assert.deepEqual(bodies, []);
      const index = await getPlatform().syncCache.versions();
      await getPlatform().syncCache.saveVersions({
        ...index,
        body: index.body.replace('2012', '2019'),
      });
      await fresh.readSnapshot(config, request, 'four', async () => {});
      assert.deepEqual(visits, ['']);
    },
  );
void test('truncated listings recover through directory reads or fail closed, never supply a partial tree', async () => {
  const node = { path: 'entries', sha: 'directory', type: 'tree' };
  const call = async (_, recursive) => ({
    truncated: recursive,
    tree: recursive ? [node] : [],
  });
  const checked = await listDataTree('k', 'h', 'root', call, null);
  assert.deepEqual(checked.files, []);
  await assert.rejects(
    listDataTree(
      'k',
      'h',
      'root',
      async () => ({ tree: [node], truncated: true }),
      null,
    ),
    /读取不完整/,
  );
  for (const tree of [
    [node, node],
    [{ ...node, path: '../entries' }],
    [{ ...node, path: 'conflicts' }],
    [{ ...node, type: 'blob' }],
  ])
    await assert.rejects(
      listDataTree('k', 'h', 'root', async () => ({ tree }), null),
    );
});

void test('clearing bodies during a pending cache publication cannot repopulate the in-memory slot', async (t) => {
  const w = createWorkspace();
  const fixture = await makeTree(w);
  const cfg = {
    provider: 'github',
    owner: 'example',
    repo: 'concurrent',
    branch: 'main',
  };
  let loads = 0;
  async function request(path) {
    if (path.includes('/git/commits/')) return { tree: { sha: fixture.root } };
    if (path.includes('/git/trees/')) return { tree: fixture.recursive };
    loads++;
    return {
      encoding: 'base64',
      content: Buffer.from(fixture.blobs.get(path.split('/').at(-1))).toString(
        'base64',
      ),
    };
  }
  const cache = getPlatform().syncCache;
  const write = cache.write.bind(cache);
  const pending = t.mock.method(cache, 'write', async (value) => {
    const retained = await write(value);
    await releaseSnapshotBodies();
    return retained;
  });
  await readSnapshot(cfg, request, 'first', async () => {});
  assert.equal(loads, fixture.blobs.size);
  assert.equal(await cache.bodyBytes(), 0);
  pending.mock.restore();
  loads = 0;
  await readSnapshot(cfg, request, 'second', async () => {});
  assert.equal(loads, fixture.blobs.size);
  await releaseSnapshotBodies();
});

void test('cold Git pull only visits both paths to the changed day, even with no saved inventory', async () => {
  const w = createWorkspace();
  for (const day of ['2001-03-01', '2026-10-30', '2026-11-01'])
    addEntry(
      w,
      {
        startedAt: day + 'T12:00:00Z',
        endedAt: day + 'T13:00:00Z',
        timeZone: 'UTC',
        description: 'before',
      },
      uid(),
    );
  const a = await makeTree(w);
  w.entries.find((row) => row.startedAt.startsWith('2026-11')).description =
    'after';
  const b = await makeTree(w);
  const visits = [];
  const diff = await changedDays(
    a.root,
    b.root,
    async (oid) => {
      const dir = a.trees.get(oid) ?? b.trees.get(oid);
      visits.push(dir.path);
      return { tree: dir.tree };
    },
    100,
  );
  assert.deepEqual(visits, [
    '',
    '',
    'entries',
    'entries',
    'entries/2026',
    'entries/2026',
    'entries/2026/11',
    'entries/2026/11',
  ]);
  for (const changed of [diff.before, diff.after])
    assert.deepEqual(
      changed.map((row) => row.path),
      ['entries/2026/11/01.json'],
    );
  assert.notEqual(diff.before[0].sha, diff.after[0].sha);
  const other = await makeTree(createWorkspace());
  assert.equal(
    await changedDays(
      b.root,
      other.root,
      async (oid) => b.trees.get(oid) ?? other.trees.get(oid),
      100,
    ),
    null,
  );
  await assert.rejects(
    changedDays(
      a.root,
      b.root,
      async () => ({ truncated: true, tree: [] }),
      100,
    ),
  );
});

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { fromFiles, toFiles } from '../../lib/core.ts';

export function installWebLocks() {
  globalThis.window = new EventTarget();
  globalThis.BroadcastChannel = undefined;
  let held = false;
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      onLine: true,
      locks: {
        async request(name, options, fn) {
          if (held) return fn(null);
          held = true;
          try {
            return await fn({ name });
          } finally {
            held = false;
          }
        },
      },
    },
  });
}
export const config = {
  provider: 'github',
  owner: 'example',
  repo: 'time-data',
  branch: 'main',
};

export function server(workspace) {
  let head = 'h0',
    count = 0,
    cachedRef = null;
  const blobs = new Map(),
    stagedTrees = new Map();
  const blobSha = (content) => {
    const sha = createHash('sha1')
      .update(`blob ${Buffer.byteLength(content)}\0`)
      .update(content)
      .digest('hex');
    blobs.set(sha, content);
    return sha;
  };
  const history = new Map([
    [
      head,
      {
        files: workspace ? toFiles(workspace) : {},
        message: 'initial',
        parents: [],
      },
    ],
  ]);
  const api = {
    stages: 0,
    prepared: 0,
    publications: 0,
    beforeStage: null,
    afterStage: null,
    beforePublish: null,
    rejectPublish: false,
    reads: 0,
    commits: 0,
    blobs: 0,
    requests: 0,
    beforeRef: null,
    beforeTree: null,
    missingTree: null,
    emptyRoot: null,
    beforeBlob: null,
    truncateBatch: false,
    beforeCommit: null,
    afterCommit: null,
    status: 200,
    cacheRefs: false,
    truncated: false,
    current: () => workspace && fromFiles(history.get(head).files),
    files: () => history.get(head).files,
    head: () => head,
  };
  api.advance = (value) => {
    api.advanceFiles(toFiles(value));
    workspace = value;
  };
  api.advanceFiles = (files) => {
    const parent = head;
    head = 'h' + ++count;
    history.set(head, {
      files,
      message: 'another device',
      parents: [parent],
    });
  };
  const json = (value, status = 200, headers = {}) =>
    new Response(JSON.stringify(value), {
      status,
      headers: { 'content-type': 'application/json', ...headers },
    });
  globalThis.fetch = async (url, init = {}) => {
    assert.ok(
      url instanceof Request
        ? url.url
        : String(url).startsWith('https://api.github.com/'),
    );
    api.requests++;
    const path = new URL(url).pathname;
    if (api.status !== 200)
      return json(
        { message: api.status === 429 ? 'rate limit' : 'failure' },
        api.status,
        { 'retry-after': '60' },
      );
    if (path === '/repos/' + config.owner + '/' + config.repo)
      return json({ node_id: 'repo-node' });
    if (path.endsWith('/git/trees') && init.method === 'POST') {
      const input = JSON.parse(init.body);
      if (api.beforeStage) await api.beforeStage(input);
      const before =
        api.emptyRoot &&
        !Object.hasOwn(input, 'base_tree') &&
        !Object.keys(history.get(head).files).length &&
        !api.stages
          ? {}
          : stagedTrees.get(input.base_tree) ||
            history.get(input.base_tree)?.files;
      assert.ok(before, 'base tree preserves all unrelated files');
      const files = { ...before };
      for (const f of input.tree) {
        if (f.sha === null) {
          assert.ok(f.path in files);
          delete files[f.path];
        } else files[f.path] = f.content;
      }
      const sha = 'tree-' + ++api.stages;
      stagedTrees.set(sha, files);
      if (api.afterStage) await api.afterStage();
      return json({ sha });
    }
    if (path.endsWith('/git/commits') && init.method === 'POST') {
      const input = JSON.parse(init.body);
      assert.ok(stagedTrees.has(input.tree));
      const sha = 'prepared-' + ++api.prepared;
      history.set(sha, {
        files: stagedTrees.get(input.tree),
        message: input.message,
        parents: input.parents,
      });
      return json({ sha });
    }
    if (path.includes('/git/ref/heads/')) {
      api.reads++;
      if (api.beforeRef) await api.beforeRef();
      // A GraphQL mutation does not invalidate a browser's cached REST URL.
      if (
        api.cacheRefs &&
        !['no-store', 'reload', 'no-cache'].includes(init.cache)
      ) {
        cachedRef ??= head;
        return json({ object: { sha: cachedRef } });
      }
      return json({ object: { sha: head } });
    }
    if (path.includes('/git/commits/')) {
      const h = path.split('/').at(-1),
        record = history.get(h);
      return json({
        tree: {
          sha:
            api.emptyRoot && !Object.keys(record.files).length
              ? api.emptyRoot
              : h,
        },
        message: record.message,
        parents: record.parents.map((sha) => ({ sha })),
      });
    }
    if (path.includes('/git/trees/')) {
      if (api.beforeTree) await api.beforeTree();
      const h = path.split('/').at(-1);
      if (h === api.missingTree) return json({ message: 'Not Found' }, 404);
      return json({
        truncated: api.truncated,
        tree: Object.entries(history.get(h).files).map(([path, content]) => ({
          type: 'blob',
          path,
          sha: blobSha(content),
          size: Buffer.byteLength(content),
        })),
      });
    }
    if (path.includes('/git/blobs/')) {
      api.blobs++;
      const sha = path.split('/').at(-1);
      if (api.beforeBlob) await api.beforeBlob(sha);
      return json({
        encoding: 'base64',
        content: Buffer.from(blobs.get(sha)).toString('base64'),
      });
    }
    assert.equal(path, '/graphql');
    const payload = JSON.parse(init.body);
    if (payload.query.includes('TimeFlowBlobs')) {
      const repository = {};
      for (const [, alias, sha] of payload.query.matchAll(
        /(b\d+): object\(oid: "([^"]+)"\)/g,
      )) {
        api.blobs++;
        if (api.beforeBlob) await api.beforeBlob(sha);
        repository[alias] = {
          oid: sha,
          text: blobs.get(sha),
          isTruncated: api.truncateBatch,
        };
      }
      return json({ data: { repository } });
    }
    const input = payload.variables.input;
    if (input.refUpdates) {
      if (api.beforePublish) await api.beforePublish(input);
      const ref = input.refUpdates[0];
      assert.equal(input.repositoryId, 'repo-node');
      assert.equal(ref.name, 'refs/heads/' + config.branch);
      assert.equal(ref.force, false);
      if (ref.beforeOid !== head || api.rejectPublish)
        return json({ errors: [{ message: 'Ref update rejected' }] });
      assert.deepEqual(history.get(ref.afterOid).parents, [head]);
      head = ref.afterOid;
      api.commits++;
      api.publications++;
      workspace = fromFiles(history.get(head).files);
      if (api.afterCommit) await api.afterCommit();
      return json({
        data: { updateRefs: { clientMutationId: input.clientMutationId } },
      });
    }
    if (api.beforeCommit) await api.beforeCommit(input);
    if (input.expectedHeadOid !== head)
      return json({ errors: [{ message: 'expected head changed' }] });
    const files = { ...history.get(head).files };
    for (const f of input.fileChanges.additions)
      files[f.path] = Buffer.from(f.contents, 'base64').toString();
    for (const f of input.fileChanges.deletions) delete files[f.path];
    const parent = head;
    head = 'h' + ++count;
    history.set(head, {
      files,
      message: input.message.body,
      parents: [parent],
    });
    api.commits++;
    workspace = fromFiles(files);
    if (api.afterCommit) await api.afterCommit();
    return json({ data: { createCommitOnBranch: { commit: { oid: head } } } });
  };
  return api;
}

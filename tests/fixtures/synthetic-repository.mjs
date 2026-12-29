import { gitObjects } from '../fixtures/git-objects.mjs';
import assert from 'node:assert/strict';
import { clone, fromFiles, toFiles } from '../../lib/core.ts';
// In-memory HTTP fixture. No real credentials or network are used.
export function syntheticRepository(workspace) {
  let head = 'h0';
  const objects = gitObjects();
  const history = new Map([
    [head, { files: toFiles(workspace), message: 'initial', parent: null }],
  ]);
  const api = {
    commits: 0,
    requests: 0,
    beforeRef: null,
    afterCommit: null,
    current: () => fromFiles(history.get(head).files),
  };
  api.offline = false;
  api.status = 200;
  const response = (value, status = 200) =>
    new Response(JSON.stringify(value), {
      status,
      headers: { 'content-type': 'application/json' },
    });
  globalThis.fetch = async (url, init) => {
    assert.equal(new URL(url).origin, 'https://api.github.com');
    if (api.offline) throw new TypeError('Synthetic offline');
    if (api.status !== 200) return response({}, api.status);
    api.requests++;
    const path = new URL(url).pathname;
    if (path.endsWith('/git/ref/heads/main')) {
      if (api.beforeRef) {
        const before = api.beforeRef;
        api.beforeRef = null;
        await before();
      }
      return response({ object: { sha: head } });
    }
    if (path.includes('/git/commits/')) {
      const oid = path.split('/').at(-1),
        commit = history.get(oid);
      return response({
        tree: { sha: oid },
        message: commit.message,
        parents: commit.parent ? [{ sha: commit.parent }] : [],
      });
    }
    if (path.includes('/git/trees/')) {
      const oid = path.split('/').at(-1);
      return response({ tree: objects.tree(history.get(oid).files) });
    }
    if (path.includes('/git/blobs/'))
      return response(objects.blob(path.split('/').at(-1)));
    assert.equal(path, '/graphql');
    const input = JSON.parse(init.body).variables.input;
    assert.equal(input.expectedHeadOid, head);
    const files = clone(history.get(head).files);
    for (const file of input.fileChanges.additions)
      files[file.path] = Buffer.from(file.contents, 'base64').toString();
    for (const file of input.fileChanges.deletions) delete files[file.path];
    const parent = head;
    head = 'h' + ++api.commits;
    history.set(head, { files, message: input.message.body, parent });
    if (api.afterCommit) {
      const after = api.afterCommit;
      api.afterCommit = null;
      await after();
    }
    return response({
      data: { createCommitOnBranch: { commit: { oid: head } } },
    });
  };
  return api;
}

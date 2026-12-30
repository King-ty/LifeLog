import { createHash } from 'node:crypto';
import type { BrowserContext, Route } from '@playwright/test';

type Commit = {
  sha: string;
  tree: string;
  parents: string[];
  message: string;
};
type TreeChange =
  | { path: string; content: string }
  | { path: string; sha: null };
type GiteeAction = {
  action: 'create' | 'update' | 'delete';
  path: string;
  content?: string;
  last_commit_id?: string;
};

/**
 * In-memory GitHub / Gitee remote shared by several isolated browser contexts
 * ("devices") in one test. Implements only the endpoints lib/github*.ts and
 * lib/gitee.ts call, with real Git blob SHA-1s because the client verifies them.
 */
export class FakeRemote {
  readonly owner = 'synthetic-owner';
  visibility: 'private' | 'public' | 'unknown' = 'private';
  readonly repo = 'synthetic-life-data';
  readonly branch = 'main';
  token = 'synthetic-test-token';
  readonly requests: {
    provider: 'github' | 'gitee';
    method: string;
    path: string;
  }[] = [];
  private readonly blobs = new Map<string, string>();
  private readonly trees = new Map<string, Map<string, string>>();
  private readonly commits = new Map<string, Commit>();
  private readonly fileLastCommit = new Map<string, string>();
  private head = '';
  private seq = 0;

  constructor() {
    const tree = new Map<string, string>();
    tree.set('README.md', this.putBlob('# Synthetic data repository\n'));
    const treeSha = this.nextSha('tree:init');
    this.trees.set(treeSha, tree);
    const sha = this.nextSha('commit:init');
    this.commits.set(sha, {
      sha,
      tree: treeSha,
      parents: [],
      message: 'Initial commit',
    });
    this.head = sha;
  }

  static blobOid(text: string) {
    const bytes = Buffer.from(text, 'utf8');
    return createHash('sha1')
      .update(`blob ${bytes.length}\0`)
      .update(bytes)
      .digest('hex');
  }

  private nextSha(seed: string) {
    return createHash('sha1')
      .update(`synthetic:${++this.seq}:${seed}`)
      .digest('hex');
  }

  private putBlob(text: string) {
    const oid = FakeRemote.blobOid(text);
    this.blobs.set(oid, text);
    return oid;
  }

  private currentTree() {
    return this.trees.get(this.commits.get(this.head)!.tree)!;
  }

  /** Current path -> text contents at branch HEAD. */
  files() {
    const out = new Map<string, string>();
    for (const [path, oid] of this.currentTree())
      out.set(path, this.blobs.get(oid)!);
    return out;
  }

  seed(files: Record<string, string>) {
    const start = this.commits.get(this.head)!;
    const tree = this.applyTree(
      start.tree,
      Object.entries(files).map(([path, content]) => ({ path, content })),
    );
    this.advanceHead(
      this.createCommit(tree, [start.sha], 'Seed synthetic records'),
    );
  }

  headSha() {
    return this.head;
  }

  async install(context: BrowserContext) {
    await context.route('https://api.github.com/**', (route) =>
      this.handle('github', route),
    );
    await context.route('https://gitee.com/api/v5/**', (route) =>
      this.handle('gitee', route),
    );
  }

  private applyTree(baseTree: string, changes: TreeChange[]) {
    const next = new Map(this.trees.get(baseTree)!);
    for (const change of changes) {
      if ('sha' in change && change.sha === null) next.delete(change.path);
      else if ('content' in change)
        next.set(change.path, this.putBlob(change.content));
    }
    const sha = this.nextSha('tree:' + JSON.stringify([...next.keys()].sort()));
    this.trees.set(sha, next);
    return sha;
  }

  private createCommit(tree: string, parents: string[], message: string) {
    const sha = this.nextSha(`commit:${tree}:${parents.join(',')}:${message}`);
    this.commits.set(sha, { sha, tree, parents, message });
    return sha;
  }

  private advanceHead(to: string) {
    const commit = this.commits.get(to)!;
    const before = commit.parents[0]
      ? this.trees.get(this.commits.get(commit.parents[0])!.tree)!
      : new Map<string, string>();
    const after = this.trees.get(commit.tree)!;
    for (const path of new Set([...before.keys(), ...after.keys()]))
      if (before.get(path) !== after.get(path))
        this.fileLastCommit.set(path, to);
    this.head = to;
  }

  private treePayload(treeSha: string) {
    const tree = this.trees.get(treeSha);
    if (!tree) return null;
    return {
      sha: treeSha,
      truncated: false,
      tree: [...tree.entries()].map(([path, oid]) => ({
        path,
        mode: '100644',
        type: 'blob',
        sha: oid,
        size: Buffer.byteLength(this.blobs.get(oid)!, 'utf8'),
      })),
    };
  }

  private commitPayload(sha: string) {
    const c = this.commits.get(sha);
    if (!c) return null;
    return {
      sha: c.sha,
      tree: { sha: c.tree },
      parents: c.parents.map((p) => ({ sha: p })),
      message: c.message,
    };
  }

  private async handle(provider: 'github' | 'gitee', route: Route) {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname.replace(/^\/api\/v5/, '');
    const method = request.method();
    this.requests.push({ provider, method, path });
    // Real GitHub and Gitee APIs send permissive CORS headers; WebKit enforces
    // preflight strictly even when Playwright intercepts the request.
    const cors = {
      'access-control-allow-origin': '*',
      'access-control-allow-methods': 'GET, POST, PATCH, PUT, DELETE, OPTIONS',
      'access-control-allow-headers':
        request.headers()['access-control-request-headers'] ||
        'authorization, content-type, accept',
    };
    const json = (status: number, body: unknown) =>
      route.fulfill({
        status,
        contentType: 'application/json',
        headers: cors,
        body: JSON.stringify(body),
      });

    if (method === 'OPTIONS')
      return route.fulfill({ status: 204, headers: cors });

    if (request.headers()['authorization'] !== `Bearer ${this.token}`)
      return json(401, { message: 'Bad credentials' });

    const body = request.postData()
      ? (JSON.parse(request.postData()!) as Record<string, unknown>)
      : {};
    const text = (value: unknown) => (typeof value === 'string' ? value : '');

    if (provider === 'github' && method === 'POST' && path === '/graphql') {
      const query = text(body.query);
      if (query.includes('createCommitOnBranch')) {
        const input = (
          body.variables as {
            input: {
              expectedHeadOid: string;
              fileChanges: {
                additions?: { path: string; contents: string }[];
                deletions?: { path: string }[];
              };
              message?: { headline?: string; body?: string };
            };
          }
        ).input;
        if (input.expectedHeadOid !== this.head)
          return json(200, {
            errors: [
              { type: 'UNPROCESSABLE', message: 'Expected head oid is stale' },
            ],
          });
        const changes: TreeChange[] = [
          ...(input.fileChanges.additions ?? []).map((a) => ({
            path: a.path,
            content: Buffer.from(a.contents, 'base64').toString('utf8'),
          })),
          ...(input.fileChanges.deletions ?? []).map((d) => ({
            path: d.path,
            sha: null,
          })),
        ];
        const tree = this.applyTree(this.commits.get(this.head)!.tree, changes);
        const message = [input.message?.headline, input.message?.body]
          .filter(Boolean)
          .join('\n\n');
        const sha = this.createCommit(tree, [this.head], message);
        this.advanceHead(sha);
        return json(200, {
          data: { createCommitOnBranch: { commit: { oid: sha } } },
        });
      }
      if (query.includes('TimeFlowPublish')) {
        const input = (
          body.variables as {
            input: {
              clientMutationId: string;
              refUpdates: { beforeOid: string; afterOid: string }[];
            };
          }
        ).input;
        const update = input.refUpdates[0];
        if (
          update.beforeOid !== this.head ||
          !this.commits.has(update.afterOid)
        )
          return json(200, {
            errors: [{ type: 'UNPROCESSABLE', message: 'Ref is out of date' }],
          });
        this.advanceHead(update.afterOid);
        return json(200, {
          data: { updateRefs: { clientMutationId: input.clientMutationId } },
        });
      }
      if (query.includes('TimeFlowBlobs')) {
        const repository: Record<
          string,
          { oid: string; text: string; isTruncated: boolean } | null
        > = {};
        for (const m of query.matchAll(
          /(b\d+): object\(oid: "([a-f0-9]{40})"\)/g,
        )) {
          const text = this.blobs.get(m[2]);
          repository[m[1]] =
            text === undefined ? null : { oid: m[2], text, isTruncated: false };
        }
        return json(200, { data: { repository } });
      }
      return json(200, { errors: [{ message: 'Unknown synthetic query' }] });
    }

    const root = `/repos/${this.owner}/${this.repo}`;
    if (!path.startsWith(root)) return json(404, { message: 'Not Found' });
    const rest = path.slice(root.length);

    if (method === 'GET' && rest === '')
      return json(200, {
        node_id: 'R_synthetic_repo',
        ...(this.visibility === 'unknown'
          ? {}
          : { private: this.visibility === 'private' }),
      });

    if (method === 'GET' && rest === `/git/ref/heads/${this.branch}`)
      return json(200, {
        ref: `refs/heads/${this.branch}`,
        object: { sha: this.head },
      });

    if (
      provider === 'gitee' &&
      method === 'GET' &&
      rest === `/branches/${this.branch}`
    )
      return json(200, { name: this.branch, commit: { sha: this.head } });

    const commitMatch = /^\/(?:git\/)?commits\/([a-f0-9]{40})$/.exec(rest);
    if (method === 'GET' && commitMatch) {
      const c = this.commits.get(commitMatch[1]);
      if (!c) return json(404, { message: 'Not Found' });
      return provider === 'gitee'
        ? json(200, {
            sha: c.sha,
            commit: { tree: { sha: c.tree }, message: c.message },
            parents: c.parents.map((p) => ({ sha: p })),
          })
        : json(200, this.commitPayload(c.sha));
    }

    const treeMatch = /^\/git\/trees\/([a-f0-9]{40})$/.exec(rest);
    if (method === 'GET' && treeMatch) {
      const payload = this.treePayload(treeMatch[1]);
      return payload ? json(200, payload) : json(404, { message: 'Not Found' });
    }

    const blobMatch = /^\/git\/blobs\/([a-f0-9]{40})$/.exec(rest);
    if (method === 'GET' && blobMatch) {
      const text = this.blobs.get(blobMatch[1]);
      return text === undefined
        ? json(404, { message: 'Not Found' })
        : json(200, {
            sha: blobMatch[1],
            encoding: 'base64',
            content: Buffer.from(text, 'utf8').toString('base64'),
          });
    }

    if (provider === 'github' && method === 'POST' && rest === '/git/trees') {
      const sha = this.applyTree(
        text(body.base_tree),
        body.tree as TreeChange[],
      );
      return json(201, { sha });
    }

    if (provider === 'github' && method === 'POST' && rest === '/git/commits') {
      const sha = this.createCommit(
        text(body.tree),
        body.parents as string[],
        text(body.message),
      );
      return json(201, { sha });
    }

    if (provider === 'gitee' && method === 'GET' && rest === '/commits') {
      const filePath = url.searchParams.get('path') || '';
      const last = this.fileLastCommit.get(filePath);
      return json(200, last ? [{ sha: last }] : []);
    }

    if (provider === 'gitee' && method === 'POST' && rest === '/commits') {
      const actions = body.actions as GiteeAction[];
      for (const a of actions) {
        if (
          a.action !== 'create' &&
          a.last_commit_id !== this.fileLastCommit.get(a.path)
        )
          return json(409, { message: 'last_commit_id is stale' });
      }
      const changes: TreeChange[] = actions.map((a) =>
        a.action === 'delete'
          ? { path: a.path, sha: null }
          : { path: a.path, content: a.content || '' },
      );
      const tree = this.applyTree(this.commits.get(this.head)!.tree, changes);
      const sha = this.createCommit(tree, [this.head], text(body.message));
      this.advanceHead(sha);
      return json(201, { sha });
    }

    return json(404, {
      message: `Unhandled synthetic route ${method} ${path}`,
    });
  }
}

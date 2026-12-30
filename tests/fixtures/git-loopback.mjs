// An actual receive-pack and upload-pack, isolated from global Git defaults.
// The API facade reads and writes the very same bare repo as the Git client.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export async function gitLoopback() {
  const root = mkdtempSync(join(tmpdir(), 'lifelog-git-'));
  const gitDir = join(root, 'fixture.git');
  const env = {
    HOME: root,
    PATH: process.env.PATH,
    SystemRoot: process.env.SystemRoot,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: join(root, 'empty'),
    GIT_AUTHOR_NAME: 'Example',
    GIT_AUTHOR_EMAIL: 'sync@example.invalid',
    GIT_COMMITTER_NAME: 'Example',
    GIT_COMMITTER_EMAIL: 'sync@example.invalid',
  };
  function command(args, options = {}) {
    const result = spawnSync('git', args, {
      cwd: root,
      env,
      maxBuffer: 32 * 1024 * 1024,
      ...options,
    });
    assert.equal(result.status, 0, result.stderr?.toString());
    return result.stdout;
  }
  command(['init', '--quiet', '--bare', '--initial-branch=main', gitDir]);
  const run = (args, input) =>
    command(['--git-dir=' + gitDir, ...args], { input }).toString();
  const git = (...args) => run(args).trim();
  git('config', 'http.receivepack', 'true');
  const head = () => git('rev-parse', 'main');
  function publish(parent, changes, message) {
    if (parent) git('read-tree', parent);
    else git('read-tree', '--empty');
    for (const [name, content] of Object.entries(changes)) {
      if (content === null) git('update-index', '--force-remove', '--', name);
      else {
        const blob = run(['hash-object', '-w', '--stdin'], content).trim();
        git('update-index', '--add', '--cacheinfo', '100644', blob, name);
      }
    }
    const next = git(
      'commit-tree',
      git('write-tree'),
      ...(parent ? ['-p', parent] : []),
      '-m',
      message,
    );
    git('update-ref', 'refs/heads/main', next, parent ?? '0'.repeat(40));
    return next;
  }
  const stats = {
    mutations: 0,
    reads: 0,
    probes: 0,
    receive: 0,
    drop: false,
    challenge: '',
  };
  const json = Response.json.bind(Response);
  const blob = (id) => run(['cat-file', 'blob', id]);
  async function api(url, init = {}) {
    const { hostname, pathname: path, searchParams } = new URL(url);
    if (hostname === 'gitee.com') {
      assert.equal(path, '/api/v5/repos/example/time-data');
      stats.probes++;
      return json({ private: true });
    }
    assert.equal(hostname, 'api.github.com');
    if (path === '/repos/example/time-data') {
      stats.probes++;
      return json({ node_id: 'repo-node', private: true });
    }
    stats.reads++;
    const id = path.split('/').at(-1);
    if (path.includes('/git/ref/heads/'))
      return json({ object: { sha: head() } });
    if (path.includes('/git/commits/')) {
      const [tree, parents, ...body] = git(
        'show',
        '-s',
        '--format=%T%n%P%n%B',
        id,
      ).split('\n');
      return json({
        tree: { sha: tree },
        message: body.join('\n'),
        parents: parents ? parents.split(' ').map((sha) => ({ sha })) : [],
      });
    }
    if (path.includes('/git/trees/')) {
      const rows = run([
        'ls-tree',
        ...(searchParams.has('recursive') ? ['-r', '-t'] : []),
        '-l',
        '-z',
        id,
      ]);
      return json({
        truncated: false,
        tree: rows
          .split('\0')
          .filter(Boolean)
          .map((line) => {
            const [header, path] = line.split('\t');
            const [mode, type, sha, size] = header.split(/\s+/);
            return {
              mode,
              type,
              path,
              sha,
              ...(size !== '-' ? { size: Number(size) } : {}),
            };
          }),
      });
    }
    if (path.includes('/git/blobs/'))
      return json({
        encoding: 'base64',
        content: Buffer.from(blob(id)).toString('base64'),
      });
    assert.equal(path, '/graphql');
    const payload = JSON.parse(init.body);
    if (payload.query.includes('TimeFlowBlobs')) {
      const repository = {};
      for (const [, key, oid] of payload.query.matchAll(
        /(b\d+): object\(oid: "([^"]+)"\)/g,
      ))
        repository[key] = { oid, text: blob(oid), isTruncated: false };
      return json({ data: { repository } });
    }
    const input = payload.variables.input;
    if (input.expectedHeadOid !== head())
      return json({ errors: [{ message: 'expected head changed' }] });
    const changes = {};
    for (const row of input.fileChanges.additions)
      changes[row.path] = Buffer.from(row.contents, 'base64');
    for (const row of input.fileChanges.deletions) changes[row.path] = null;
    const oid = publish(
      head(),
      changes,
      input.message.headline + '\n\n' + input.message.body,
    );
    stats.mutations++;
    return json({ data: { createCommitOnBranch: { commit: { oid } } } });
  }
  const http = createServer(async (req, res) => {
    const uri = new URL(req.url, 'http://127.0.0.1');
    assert.ok(uri.pathname.startsWith('/fixture.git/'));
    if (
      stats.challenge &&
      req.headers.authorization !==
        'Basic ' +
          Buffer.from(stats.challenge + ':synthetic').toString('base64')
    ) {
      res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="synthetic"' });
      res.end();
      return;
    }
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const input = Buffer.concat(chunks);
    const packet = command(['http-backend'], {
      input,
      env: {
        ...env,
        GIT_HTTP_EXPORT_ALL: '1',
        GIT_PROJECT_ROOT: root,
        PATH_INFO: uri.pathname,
        REQUEST_METHOD: req.method,
        QUERY_STRING: uri.search.slice(1),
        CONTENT_TYPE: req.headers['content-type'] ?? '',
        CONTENT_LENGTH: String(input.length),
        HTTP_GIT_PROTOCOL: req.headers['git-protocol'] ?? '',
        REMOTE_ADDR: '127.0.0.1',
        SERVER_PROTOCOL: 'HTTP/1.1',
      },
    });
    if (uri.pathname.endsWith('/git-receive-pack') && req.method === 'POST') {
      stats.receive++;
      if (stats.drop) {
        stats.drop = false;
        res.destroy();
        return;
      }
    }
    const split = packet.indexOf('\r\n\r\n');
    assert.ok(split > 0);
    for (const line of packet.subarray(0, split).toString().split('\r\n')) {
      const colon = line.indexOf(':');
      const key = line.slice(0, colon),
        value = line.slice(colon + 1).trim();
      if (key.toLowerCase() === 'status') res.statusCode = parseInt(value, 10);
      else res.setHeader(key, value);
    }
    res.end(packet.subarray(split + 4));
  });
  await new Promise((resolve, reject) =>
    http.once('error', reject).listen(0, '127.0.0.1', resolve),
  );
  return {
    port: http.address().port,
    head,
    git,
    publish,
    api,
    stats,
    async close() {
      const closed = new Promise((resolve) => http.close(resolve));
      http.closeAllConnections();
      await closed;
      rmSync(root, { recursive: true, force: true });
    },
  };
}

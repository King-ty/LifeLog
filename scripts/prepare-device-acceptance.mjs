// Offline preparation only: never launches apps, installs packages or connects Git.
import './test-core.mjs';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, writeFile, mkdir, lstat } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { workspaceFingerprint } from '../lib/core.ts';
import { localBackup } from '../lib/local-backup.ts';
import { initialState } from '../lib/local-state.ts';
import { archiveBlob, readArchive } from '../lib/archive-backup.ts';
import {
  deviceFixture,
  checkD0,
  COLLECTIONS,
  FIXTURE_AT,
  FIXTURE_ZONE,
  D0_EXPECTED,
} from './fixtures/device-acceptance.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const [runId, ...versions] = process.argv.slice(2);
assert.ok(
  /^QA-AW-\d{8}-\d{2,4}$/.test(runId || ''),
  'Usage: node --experimental-strip-types scripts/prepare-device-acceptance.mjs QA-AW-YYYYMMDD-NN [release-version ...]',
);
for (const version of versions)
  assert.match(version, /^\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?$/);
assert.equal(new Set(versions).size, versions.length);
const out = resolve('outputs/device-acceptance', runId);
await mkdir(dirname(out), { recursive: true });
await mkdir(out); // Intentionally refuses an existing run: never overwrite evidence.
const json = (value) => `${JSON.stringify(value, null, 2)}\n`;
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const hashes = [];
async function save(file, value) {
  const data =
    typeof value === 'string' || Buffer.isBuffer(value) ? value : json(value);
  await writeFile(resolve(out, file), data, { flag: 'wx' });
  hashes.push({ file, bytes: Buffer.byteLength(data), sha256: sha(data) });
}
const expected = {};
for (const dataset of ['D0', 'D1']) {
  const w = deviceFixture(runId, dataset);
  assert.deepEqual(deviceFixture(runId, dataset), w); // Includes timestamps and IDs.
  if (dataset === 'D0') checkD0(w);
  const counts = Object.fromEntries(
    COLLECTIONS.map((key) => [key, w[key].length]),
  );
  assert.deepEqual(
    Object.values(counts),
    dataset === 'D0'
      ? [4, 1, 1, 0, 1, 1, 1, 4, 2]
      : [100, 20, 20, 2, 5, 5, 10, 4, 6],
  );
  const backup = await archiveBlob({ ...initialState(), workspace: w });
  const parsed = await readArchive(backup);
  assert.equal(workspaceFingerprint(parsed.workspace), workspaceFingerprint(w));
  assert.ok(w.entries.every((e) => e.endedAt && !e.deletedAt));
  assert.ok([...w.plans, ...w.planSeries].every((p) => !p.reminder));
  await save(`${dataset}.zip`, Buffer.from(await backup.arrayBuffer()));
  expected[dataset] = {
    workspaceId: w.manifest.workspaceId,
    timeZone: FIXTURE_ZONE,
    counts,
    ids: Object.fromEntries(
      COLLECTIONS.map((key) => [key, w[key].map((e) => e.id)]),
    ),
    workspaceSha256: sha(workspaceFingerprint(w)),
    runningEntries: 0,
    deletedEntries: 0,
    reminders: 0,
    ...(dataset === 'D0' ? { statistics: D0_EXPECTED } : {}),
    recovery: {
      noteId: w.notes[0].id,
      A: w.notes[0].text,
      B: w.notes[0].text.replace('恢复测试 A', '恢复测试 B'),
      C: w.notes[0].text.replace('恢复测试 A', '恢复测试 C'),
      instruction:
        '在应用中编辑同一条随手记，分别导出 ZIP。恢复后核对内容、ID 和离线状态。',
    },
  };
}
await save('expected.json', expected);
// Corrupt a copy of a real archive. Keep the valid fixtures intact.
const d0 = await readFile(resolve(out, 'D0.zip'));
const badFiles = {
  'invalid-truncated.zip': d0.subarray(0, Math.floor(d0.length / 2)),
  'invalid-content.zip': Buffer.from('not a ZIP archive'),
  'invalid-legacy.json': json(
    localBackup(deviceFixture(runId, 'D0'), null, FIXTURE_AT),
  ),
};
for (const [file, bytes] of Object.entries(badFiles)) {
  await assert.rejects(readArchive(new Blob([bytes])));
  await save(file, bytes);
}

// Release artifacts are optional and explicitly selected. Never assume that a
// source checkout contains installers or copy absolute paths into the ledger.
const packages = [];
for (const version of versions) {
  const dir = resolve('outputs/releases', version);
  const checksums = await readFile(resolve(dir, 'SHA256SUMS.txt'), 'utf8');
  const names = new Set();
  for (const line of checksums.split(/\r?\n/).filter(Boolean)) {
    // Releases publish a flat list. Reject paths, empty names and symlinks.
    const match = line.match(/^([a-f0-9]{64})  ([^/\\:\r\n]+)$/);
    assert.ok(match, 'Expected SHA256SUMS.txt from a LifeLog release');
    const [, expectedHash, name] = match;
    assert.ok(name !== '.' && name !== '..' && !names.has(name));
    names.add(name);
    const file = resolve(dir, name);
    const info = await lstat(file);
    assert.ok(info.isFile(), 'Expected a local release file');
    const hash = createHash('sha256');
    for await (const bytes of createReadStream(file)) hash.update(bytes);
    const digest = hash.digest('hex');
    assert.equal(digest, expectedHash, `Package hash mismatch: ${name}`);
    packages.push({ file: name, bytes: info.size, sha256: digest, version });
  }
  assert.ok(names.size > 0, 'Empty SHA256SUMS.txt');
}
await save('packages.json', packages);

const planBytes = await readFile(resolve(root, 'docs/testing/ACCEPTANCE.md'));
const definitions = planBytes
  .toString()
  .split('\n')
  .flatMap((line) => {
    const cells = line
      .split('|')
      .slice(1, -1)
      .map((x) => x.trim());
    const m = cells[0]?.match(/^([A-Z]+-[A-Z0-9]+)(?:／([^／]+)／(.+))?$/);
    return m
      ? [
          {
            id: m[1],
            priority: m[2] || '测量',
            scope: m[3] || 'AW',
            action: cells[1],
            expected: cells[2],
          },
        ]
      : [];
  });
assert.equal(
  definitions.length,
  51,
  'Update preparation when the plan changes',
);
assert.equal(new Set(definitions.map((d) => d.id)).size, definitions.length);
const scopes = {
  A: ['Android'],
  W: ['Windows'],
  AW: ['Android', 'Windows'],
  'AW＋Web': ['Android', 'Windows', 'Web'],
  P70: ['P70'],
  Mac: ['Mac'],
  全端: ['Web', 'Mac', 'Windows', 'Android', 'iOS', 'HarmonyOS'],
  CLI: ['Mac', 'Windows', 'Linux'],
  桌面: ['Mac', 'Windows'],
};
const results = definitions.flatMap((d) => {
  const platforms = scopes[d.scope];
  assert.ok(Array.isArray(platforms) && d.action && d.expected, d.id);
  return platforms.map((platform) => ({
    ...d,
    platform,
    status: '未测',
    version: null,
    environment: null,
    actual: null,
    observedAt: null,
    executor: null,
    evidence: [],
    issue: null,
    retest: null,
    subchecks:
      d.id === 'NTF-02'
        ? (platform === 'Android'
            ? ['返回桌面', '划掉', '锁屏']
            : ['托盘', '完全退出']
          ).map((state) => ({
            state,
            status: '未测',
            plannedAt: null,
            deliveredAt: null,
            evidence: [],
          }))
        : d.id === 'NTF-M'
          ? ['完全退出', '真实睡眠唤醒'].map((state) => ({
              state,
              status: '未测',
              evidence: [],
            }))
          : [],
  }));
});
await save('results.json', {
  runId,
  status: '仅离线准备，正式测试未启动',
  cases: results,
  rules:
    '按平台和用例留证。区分模拟器、真机和实际服务。没有执行的场景保留未测。',
});
await save(
  'results.zh-CN.md',
  [
    '# 正式测试结果索引',
    '',
    '请在 results.json 的副本中填写实际操作与证据。本表为初始索引，全部未测。',
    '',
    '| 用例 | 平台 | 优先级 | 状态 |',
    '| --- | --- | --- | --- |',
    ...results.map((r) => `| ${r.id} | ${r.platform} | ${r.priority} | 未测 |`),
    '',
  ].join('\n'),
);
await save(
  'README.zh-CN.md',
  `# ${runId} 离线验收材料

未连接设备、仓库或模型。实际验收请按 docs/testing/ACCEPTANCE.md 逐项记录。

- D0.zip 含 4 条记录。上海时区 2026-09-18 至 19 日共投入 180 分钟，覆盖 165 分钟。
- D1.zip 含 100 条记录和关联数据。两份工作区相互独立。仅可在专用测试环境恢复，勿让两套样本共用一个同步分支。
- expected.json 提供集合数量、稳定 ID、工作区摘要、D0 统计和随手记恢复预期。
- invalid-* 仅用于 BAK-04 拒绝测试，勿放入日用目录。
- packages.json 含 ${packages.length} 个已核对的本机文件。空列表表示没有核验安装包。
- results.json 包含 ${definitions.length} 类用例，按平台展开为 ${results.length} 项。results.zh-CN.md 为初始索引。请在副本中记录实际结果，保留原件与 SHA256SUMS。

重新运行时使用新的运行编号。准备材料不代表任一用例已经通过。
`,
);
// A downloaded source archive may have no Git metadata.
const head = spawnSync('git', ['rev-parse', '--show-prefix', 'HEAD'], {
  cwd: root,
  encoding: 'utf8',
});
await save('preparation.json', {
  runId,
  preparedAt: new Date().toISOString(),
  fixtureAt: FIXTURE_AT,
  gitHead:
    head.status === 0 && /^\s*[a-f0-9]{40,64}\s*$/.test(head.stdout)
      ? head.stdout.trim()
      : null,
  planSha256: sha(planBytes),
  generatorSha256: sha(await readFile(fileURLToPath(import.meta.url))),
  fixtureGeneratorSha256: sha(
    await readFile(resolve(root, 'scripts/fixtures/device-acceptance.mjs')),
  ),
  checks: [
    'Deterministic fixtures',
    'Core validation',
    'Portable backup readback',
    'D0 independent totals',
    'Negative inputs rejected',
    ...(packages.length ? [`${packages.length} package checksums`] : []),
  ],
  formalTestsExecuted: 0,
  packageCount: packages.length,
  caseTypes: definitions.length,
  platformCaseCount: results.length,
});
await writeFile(
  resolve(out, 'SHA256SUMS'),
  hashes.map((h) => `${h.sha256}  ${h.file}\n`).join(''),
  { flag: 'wx' },
);
console.log(
  json({
    output: 'outputs/device-acceptance/' + runId,
    files: hashes.length + 1,
    verifiedPackages: packages.length,
    caseTypes: definitions.length,
    platformCases: results.length,
    formalTestsExecuted: 0,
  }),
);

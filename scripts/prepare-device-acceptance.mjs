// Offline preparation only: never launches apps, installs packages or connects Git.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, writeFile, mkdir, stat } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { workspaceFingerprint } from '../lib/core.ts';
import { localBackup } from '../lib/local-backup.ts';
import { readBackupImport } from '../lib/backup-import.ts';
import {
  deviceFixture,
  checkD0,
  COLLECTIONS,
  FIXTURE_AT,
  FIXTURE_ZONE,
  D0_EXPECTED,
} from './fixtures/device-acceptance.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const runId = process.argv[2];
assert.ok(
  process.argv.length === 3 && /^QA-AW-\d{8}-\d{2,4}$/.test(runId || ''),
  'Usage: node --experimental-strip-types scripts/prepare-device-acceptance.mjs QA-AW-YYYYMMDD-NN',
);
const out = resolve(root, 'outputs/device-acceptance', runId);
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
  const backup = localBackup(w, null, FIXTURE_AT);
  const text = json(backup);
  const parsed = await readBackupImport({
    size: Buffer.byteLength(text),
    text: async () => text,
  });
  assert.equal(workspaceFingerprint(parsed.workspace), workspaceFingerprint(w));
  assert.ok(w.entries.every((e) => e.endedAt && !e.deletedAt));
  assert.ok([...w.plans, ...w.planSeries].every((p) => !p.reminder));
  await save(`${dataset}.json`, text);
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
        '在 App 内实际编辑和创建快照，不使用预制版本替代恢复流程。时间戳随实际编辑改变。',
    },
  };
}
await save('expected.json', expected);
// Small negative fixtures only; generate the >64 MiB sample at its isolated test step.
const badFiles = {
  'invalid-truncated.json': '{"format":"timeflow-backup","workspace":',
  'invalid-schema.json': json({
    format: 'timeflow-backup',
    workspace: { manifest: { schemaVersion: 999 } },
  }),
  'invalid-utf8.json': Buffer.from([0xff, 0xfe, 0x7b, 0x00]),
};
for (const [file, bytes] of Object.entries(badFiles)) {
  const text = Buffer.from(bytes).toString('utf8');
  await assert.rejects(
    readBackupImport({
      size: Buffer.byteLength(bytes),
      text: async () => text,
    }),
  );
  await save(file, bytes);
}

const packages = [];
for (const version of ['0.2.0-preview.27', '0.2.0-preview.26']) {
  const dir = resolve(root, 'outputs/releases', version);
  const manifestBytes = await readFile(resolve(dir, 'manifest.json'));
  const manifest = JSON.parse(manifestBytes);
  const artifacts = manifest.artifacts.filter(
    (a) => version.endsWith('.27') || /^(android|windows)\//.test(a.file),
  );
  for (const artifact of artifacts) {
    const file = resolve(dir, artifact.file);
    assert.ok(file.startsWith(`${dir}/`));
    const hash = createHash('sha256');
    for await (const bytes of createReadStream(file)) hash.update(bytes);
    const digest = hash.digest('hex');
    assert.equal(
      digest,
      artifact.sha256,
      `Package hash mismatch: ${artifact.file}`,
    );
    assert.equal((await stat(file)).size, artifact.bytes);
    packages.push({
      ...artifact,
      path: file,
      version,
      sourceCommit: manifest.sourceCommit || null,
    });
  }
  await save(`release-${version}.manifest.json`, manifestBytes);
}
await save('packages.json', packages);

const planBytes = await readFile(
  resolve(root, 'docs/DEVICE-ACCEPTANCE-PLAN.zh-CN.md'),
);
const definitions = planBytes
  .toString()
  .split('\n')
  .flatMap((line) => {
    const cells = line
      .split('|')
      .slice(1, -1)
      .map((x) => x.trim());
    const m = cells[0]?.match(
      /^((?:ENV|INS|REC|PLAN|PROJ|NOTE|REP|UX|UPG|WIN|CLI|BAK|SYN|NTF|PERF)-[A-Z0-9]+)(?:／([^／]+)／(.+))?$/,
    );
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
  39,
  'Update preparation when the plan changes',
);
assert.equal(new Set(definitions.map((d) => d.id)).size, definitions.length);
const results = definitions.flatMap((d) => {
  const platforms = d.scope.includes('AW')
    ? ['Android', 'Windows']
    : [{ A: 'Android', W: 'Windows', P70: 'P70', Mac: 'Mac' }[d.scope]];
  assert.ok(platforms.every(Boolean));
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
    '逐条操作，收到结果后才进行下一条；子场景分别留证，全部完成才能汇总通过。',
});
await save(
  'results.zh-CN.md',
  [
    '# 正式测试结果索引',
    '',
    '完整预期、操作与证据填写到 results.json；本表只作索引。全部未测。',
    '',
    '| 用例 | 平台 | 优先级 | 状态 |',
    '| --- | --- | --- | --- |',
    ...results.map((r) => `| ${r.id} | ${r.platform} | ${r.priority} | 未测 |`),
    '',
  ].join('\n'),
);
await save(
  'first-step.zh-CN.md',
  `# 第一条操作卡（尚未执行）

ENV-01 / Android / 前置检查。现在不导入数据，也不安装或清理应用。

正式开始时先确认 realme 是否已有 TimeFlow 及需要保留的记录，记录当前版本。
开发者能从已授权连接读取版本时直接核对；需要用户配合时只询问这一项。

预期：明确“空白测试设备”或“已有数据，先保护”。已有记录时先验证可读备份和隔离方案。
第一条检查完成并不代表 ENV-01 通过；安装后还须核对系统版本、页脚和 QA 工作区。
全新安装与 preview.26 → 27 升级用不同隔离环境；不要把已安装的 27 降级为 26。
随后每次只提供一个当前动作及预期，开发者负责记录、日志与导出比对。
`,
);
await save(
  'README.zh-CN.md',
  `# ${runId} 离线测试准备包

状态：准备完成后核验；**本轮正式用例全部未测**。未连接设备或远端。

- D0.json：4 条精确核对记录。切到 2026-09-18 查看；两天总投入 180 分钟、覆盖 165 分钟。
- D1.json：100 条已结束记录、20 待办、20 单次日程（含全天／跨日）、另外 2 个重复模板、5 长期任务及 5 条本周预算、10 随手记、4 分类、6 标签。
- 两组工作区 ID 不同，分别用于隔离场景；不要同时加入同一同步基线。所有记录未删除，无进行中计时、无提醒。进行中、删除和通知在对应步骤现场创建。
- expected.json：固定 ID、集合数量、规范化内容 SHA256、D0 手算值及同一随手记的 A/B/C 预期。实际恢复必须在 App 内建快照，不用预制文件代替。
- packages.json：已核对当前 27 的 11 个包及用于升级的旧 26 Android／Windows 两个包，路径指向现有发布目录；不重复复制安装包。旧 26 清单没有来源提交字段，保持 null，不猜测。
- invalid-*.json：仅供 BAK-04 隔离测试的无效文件，不导入日用工作区。
- results.json：${definitions.length} 类用例，按平台分为 ${results.length} 条台账；通知子状态单独记录。results.zh-CN.md 为索引；结果以 JSON 台账为准。
- first-step.zh-CN.md：第一条准备检查，尚未发送为正式操作。每次只测一条；失败先定位，不要求反复盲测。

这些备份用于替换隔离合成工作区，不能直接导入日用数据。SHA256SUMS 记录的是准备时文件；填写结果后台账哈希会变化，保留原始清单以追溯准备基线。

正式测试前仍需：realme 的连接与现有数据确认；Windows 操作渠道、版本、缩放与隔离目录；现场核对安装后的版本和 QA 标记。系统权限到对应步骤才申请。新的 QA 数据分支尚未创建，同步阶段再准备；当前无远端配置与凭据。

D10／D50 沿用 scripts/fixtures/mixed-workspace.mjs，在隔离性能阶段再生成并记录 SHA。其进行中计时以固定 BENCH_NOW 为基准，不用当前墙钟推断时长。超过 64 MiB 的负例也届时生成。本包不新增压力文件、不修改日用安装。

再生成：在仓库执行 node --experimental-strip-types scripts/prepare-device-acceptance.mjs QA-AW-YYYYMMDD-NN，换一个未使用的运行编号。脚本拒绝覆盖已有结果，无网络、安装或设备操作。
`,
);
const git = (...args) =>
  execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
await save('preparation.json', {
  runId,
  preparedAt: new Date().toISOString(),
  fixtureAt: FIXTURE_AT,
  gitHead: git('rev-parse', 'HEAD'),
  gitStatus: git('status', '--short'),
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
    '13 package checksums',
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
    output: out,
    files: hashes.length + 1,
    verifiedPackages: packages.length,
    caseTypes: definitions.length,
    platformCases: results.length,
    formalTestsExecuted: 0,
  }),
);

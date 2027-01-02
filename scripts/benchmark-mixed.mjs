// node --experimental-strip-types scripts/benchmark-mixed.mjs [1000,10000,50000] [samples]
import './test-core.mjs';
import os from 'node:os';
import { mixedWorkspace, BENCH_NOW } from './fixtures/mixed-workspace.mjs';
import {
  validateWorkspace,
  workspaceFingerprint,
  report,
  toFiles,
  fromFiles,
} from '../lib/core.ts';
import { projectReport } from '../lib/projects.ts';
import { expandedPlans } from '../lib/recurrence.ts';
import { localBackup } from '../lib/local-backup.ts';
import { parseBackup, restoreBackupState } from '../lib/browser-store.ts';
import { initialState } from '../lib/local-state.ts';
import { buildSearchIndex, searchWorkspace } from '../lib/workspace-search.ts';
const sizes = (process.argv[2] || '1000,10000,50000').split(',').map(Number),
  samples = Number(process.argv[3] || 7);
if (!Number.isInteger(samples) || samples < 1 || samples > 30)
  throw Error('samples must be 1–30');
console.log(
  JSON.stringify({
    environment: {
      node: process.version,
      platform: os.platform(),
      arch: os.arch(),
      cpu: os.cpus()[0]?.model,
      memoryGiB: +(os.totalmem() / 2 ** 30).toFixed(1),
    },
    dataset: 'mixed-v1',
    now: new Date(BENCH_NOW).toISOString(),
    samples,
  }),
);
for (const count of sizes) {
  const w = mixedWorkspace(count);
  validateWorkspace(w);
  const files = toFiles(w),
    raw = JSON.stringify(localBackup(w, {})),
    index = buildSearchIndex(w);
  const operations = {
    validate: () => validateWorkspace(w),
    fingerprint: () => workspaceFingerprint(w),
    encodeFiles: () => toFiles(w),
    decodeFiles: () => fromFiles(files),
    monthlyReport: () => report(w, '2026-08-01', '2026-08-31', 'Asia/Shanghai'),
    yearlyReport: () => report(w, '2025-09-01', '2026-08-31', 'Asia/Shanghai'),
    monthlyProjects: () =>
      projectReport(w, '2026-08-01', '2026-08-31', 'Asia/Shanghai', BENCH_NOW),
    calendarMonth: () =>
      expandedPlans(w, '2026-08-01', '2026-08-31', 'Asia/Shanghai'),
    searchIndex: () => buildSearchIndex(w),
    search: () => searchWorkspace(index, '阅读'),
    backup: () => JSON.stringify(localBackup(w, {})),
    restore: () => {
      const s = initialState();
      restoreBackupState(s, JSON.parse(raw));
      return s;
    },
    parseBackup: () => parseBackup(JSON.parse(raw)),
  };
  const result = {
    entries: w.entries.length,
    tasks: w.tasks.length,
    plans: w.plans.length,
    series: w.planSeries.length,
    projects: w.projects.length,
    notes: w.notes.length,
    jsonBytes: Buffer.byteLength(raw),
    operations: {},
  };
  for (const [name, run] of Object.entries(operations)) {
    run();
    const times = [];
    for (let i = 0; i < samples; i++) {
      const start = performance.now();
      run();
      times.push(performance.now() - start);
    }
    const sorted = [...times].sort((a, b) => a - b);
    result.operations[name] = {
      p50Ms: +sorted[Math.ceil(samples * 0.5) - 1].toFixed(2),
      p95Ms: +sorted[Math.ceil(samples * 0.95) - 1].toFixed(2),
      samplesMs: times.map((x) => +x.toFixed(2)),
    };
  }
  result.processPeakRssMiB = +(process.resourceUsage().maxRSS / 1024).toFixed(
    1,
  );
  console.log(JSON.stringify(result));
}

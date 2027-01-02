// Synthetic only. Run with: node --experimental-strip-types scripts/benchmark-merge-export.mjs [count] [samples]
import './test-core.mjs';
import { performance } from 'node:perf_hooks';
import { createHash } from 'node:crypto';
import { mixedWorkspace } from './fixtures/mixed-workspace.mjs';
import {
  clone,
  csv,
  mergeWorkspaces,
  workspaceFingerprint,
} from '../lib/core.ts';

const count = Number(process.argv[2] || 10000);
const samples = Number(process.argv[3] || 3);
if (
  !Number.isInteger(count) ||
  count < 100 ||
  count > 50000 ||
  !Number.isInteger(samples) ||
  samples < 1 ||
  samples > 10
)
  throw Error('Use 100–50000 entries and 1–10 samples');
const base = mixedWorkspace(count);
const local = clone(base),
  remote = clone(base);
local.entries[1].description = 'local synthetic change';
remote.entries[2].description = 'remote synthetic change';
const result = { entries: base.entries.length, samples, operations: {} };
for (const [name, run] of Object.entries({
  merge: () => mergeWorkspaces(base, local, remote),
  csv: () => csv(base, undefined, 'Asia/Shanghai'),
})) {
  const timings = [];
  let output;
  for (let i = 0; i < samples; i++) {
    const started = performance.now();
    output = run();
    timings.push(+(performance.now() - started).toFixed(2));
  }
  const sorted = [...timings].sort((a, b) => a - b);
  result.operations[name] = {
    samplesMs: timings,
    p50Ms: sorted[Math.ceil(samples / 2) - 1],
    digest: createHash('sha256')
      .update(
        name === 'merge' ? workspaceFingerprint(output.workspace) : output,
      )
      .digest('hex'),
    ...(name === 'merge'
      ? {
          conflicts: output.conflicts.length,
          localRetained:
            output.workspace.entries[1].description ===
            local.entries[1].description,
          remoteRetained:
            output.workspace.entries[2].description ===
            remote.entries[2].description,
        }
      : { bytes: Buffer.byteLength(output) }),
  };
}
console.log(JSON.stringify(result));

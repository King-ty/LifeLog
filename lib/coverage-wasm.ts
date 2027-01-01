import type { Measure } from './coverage-engine.ts';

interface CoverageExports extends WebAssembly.Exports {
  memory: WebAssembly.Memory;
  lifelog_abi(): number;
  coverage_capacity(): number;
  coverage_begin(runningFrom: number): number;
  coverage_append(rows: number): number;
  coverage_finish(observedUntil: number): void;
}

/** Operate on fixed-size pages. Never resize the Wasm heap for larger histories. */
export function wasmCoverage(instance: WebAssembly.Instance): Measure {
  const core = instance.exports as CoverageExports;
  if (core.lifelog_abi() !== 1) throw new Error('lifelog_abi');
  const capacity = core.coverage_capacity();
  if (capacity < 2 || capacity > 65536) throw new Error('coverage_capacity');
  const measure: Measure = (intervals, runningFrom, observedUntil) => {
    const offset = core.coverage_begin(runningFrom);
    const values = new Float64Array(core.memory.buffer, offset, capacity * 2);
    for (let first = 0; first < intervals.length; first += capacity) {
      const rows = Math.min(intervals.length - first, capacity);
      for (let i = 0; i < rows; i++) {
        const row = intervals[first + i];
        values[i * 2] = row[0];
        values[i * 2 + 1] = row[1];
      }
      if (!core.coverage_append(rows)) throw new Error('coverage_append');
    }
    core.coverage_finish(observedUntil);
    const [totalMs, coveredMs, overlapMs, occupiedMs] = values;
    return { totalMs, coveredMs, overlapMs, occupiedMs };
  };
  // Detect an incompatible or stale module before handing it app data.
  const result = measure(
    [
      [0, 5],
      [2, 7],
    ],
    6,
    9,
  );
  if (
    result.totalMs !== 10 ||
    result.coveredMs !== 7 ||
    result.overlapMs !== 3 ||
    result.occupiedMs !== 9
  )
    throw new Error('coverage_finish');
  return measure;
}

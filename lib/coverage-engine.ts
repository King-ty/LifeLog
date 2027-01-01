import type { Coverage } from './time-coverage.ts';

export type Measure = (
  intervals: readonly (readonly number[])[],
  runningFrom: number,
  observedUntil: number,
) => Coverage;

// One implementation per JS realm. The platform selects it at startup.
// Only deterministic calculations cross this boundary.
let measure: Measure | undefined;
export const coverageEngine = () => measure;
export function setCoverageEngine(engine: Measure) {
  measure = engine;
}

// The host retains raw values, stable IDs and the store transaction.
// Multi-row comparisons stay on a scalar path without per-record JSON.
export interface ReplicaEngine {
  choose(
    base: boolean,
    local: number,
    remote: number,
    equal: boolean,
    localUnchanged: boolean,
    remoteUnchanged: boolean,
    sameLog: number,
  ): number;
  blob(old: boolean, current: boolean, equal: boolean): number;
  window(size: number, rows: number, elapsed: number): number;
  restoreKind(local: number, incoming: number): number;
  review(incomplete: boolean, busy: boolean, stale: boolean): number;
  archivePage(rows: number, used: number, bytes: number): number;
}
let current: ReplicaEngine | undefined;
export const replicaEngine = () => current;
export function setReplicaEngine(engine: ReplicaEngine) {
  if (
    engine.choose(true, 1, 2, false, false, false, 0) !== 0 ||
    engine.choose(true, 1, 2, false, true, false, 0) !== 1 ||
    engine.blob(true, false, false) !== -1 ||
    engine.window(64, 64, 2) !== 72 ||
    engine.restoreKind(2, 1) !== 1 ||
    engine.review(false, false, true) !== 3 ||
    engine.archivePage(0, 1, 16777216) !== -1
  )
    throw new Error('lifelog_replica');
  current = engine;
}

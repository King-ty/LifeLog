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
  current = engine;
}

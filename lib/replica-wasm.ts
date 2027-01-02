import type { ReplicaEngine } from './replica-engine.ts';
interface Rules extends WebAssembly.Exports {
  replica_choose: ReplicaEngine['choose'];
  replica_blob: ReplicaEngine['blob'];
  replica_window: ReplicaEngine['window'];
  replica_restore_kind: ReplicaEngine['restoreKind'];
  replica_review: ReplicaEngine['review'];
  replica_archive_page: ReplicaEngine['archivePage'];
}
export function wasmReplica(instance: WebAssembly.Instance): ReplicaEngine {
  const core = instance.exports as Rules;
  const engine: ReplicaEngine = {
    choose: core.replica_choose,
    blob: core.replica_blob,
    window: core.replica_window,
    restoreKind: core.replica_restore_kind,
    review: core.replica_review,
    archivePage: core.replica_archive_page,
  };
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
  return engine;
}

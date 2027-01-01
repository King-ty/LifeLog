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
  return {
    choose: core.replica_choose,
    blob: core.replica_blob,
    window: core.replica_window,
    restoreKind: core.replica_restore_kind,
    review: core.replica_review,
    archivePage: core.replica_archive_page,
  };
}

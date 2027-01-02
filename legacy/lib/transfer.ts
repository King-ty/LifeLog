import type { Change } from '../../lib/github-upload.ts';
import type { Transfer } from '../../lib/action-engine.ts';

const BATCH_BYTES = 512 * 1024;

// The storage adapters check workspace identity, proof of unchanged rows,
// and ownership again under their own transaction before advancing a head.
export function allowIncremental(facts: Transfer) {
  return (
    facts.matchingHead &&
    facts.matchingRemote &&
    !facts.conflicts &&
    !facts.busy &&
    !facts.recovering &&
    !facts.incomplete &&
    (!facts.automatic || facts.enabled) &&
    (!facts.sending || facts.dirty)
  );
}

export function needsStaging(changes: Change[]) {
  // Stop counting as soon as staging is certain. API pages still produce
  // one commit, regardless of the number of affected days.
  const paths = changes.length;
  let bytes = 1;
  if (paths <= 100) {
    for (const change of changes) {
      bytes += encodedSize(change) + 1;
      if (bytes > BATCH_BYTES) break;
    }
  }
  return paths > 100 || bytes > BATCH_BYTES;
}
const encoder = new TextEncoder();
const encodedSize = (change: Change) =>
  encoder.encode(JSON.stringify(change)).length;

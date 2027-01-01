import { actionRule, type Transfer } from './action-engine.ts';

// The storage adapters check workspace identity, proof of unchanged rows,
// and ownership again under their own transaction before advancing a head.
export function allowIncremental(facts: Transfer) {
  return (
    actionRule('transfer', facts) ??
    (facts.matchingHead &&
      facts.matchingRemote &&
      !facts.conflicts &&
      !facts.busy &&
      !facts.recovering &&
      !facts.incomplete &&
      (!facts.automatic || facts.enabled) &&
      (!facts.sending || facts.dirty))
  );
}

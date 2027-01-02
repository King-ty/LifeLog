import { execute } from './application.ts';
import type { Transfer } from './action-engine.ts';

// The adapter verifies identity and the unchanged rows in the transaction.
export function allowIncremental(facts: Transfer) {
  return execute('transfer', facts);
}

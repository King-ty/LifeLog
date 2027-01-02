import { createHash } from 'node:crypto';
import { validDate, zonedInputToISO } from '../../lib/core.ts';

import { errors } from '../../cli/agent-spec.mjs';

export class RequestError extends Error {
  constructor(code, details) {
    super(code);
    this.details = details;
  }
}
export function fail(code = 'invalid_request', details) {
  throw new RequestError(code, details);
}
export function failure(error, locale, committing) {
  const known = error instanceof RequestError;
  const code = known
    ? error.message
    : error.code === 3
      ? 'busy'
      : error.code === 'entryEdit.changed'
        ? 'stale'
        : committing
          ? 'unknown_result'
          : 'storage';
  const [action, zh, en] = errors[code];
  return {
    ok: false,
    protocol: 1,
    error: {
      code,
      action,
      message: locale === 'en' ? en : zh,
      ...(known ? error.details : {}),
    },
  };
}
export function fields(input, allowed) {
  if (
    !input ||
    typeof input !== 'object' ||
    Array.isArray(input) ||
    Object.keys(input).some((k) => !allowed.includes(k))
  )
    fail();
}
export function text(input) {
  if (typeof input !== 'string' || !input.trim()) fail();
  return input;
}
export function instant(value, zone) {
  try {
    if (
      typeof value === 'string' &&
      validDate(value.slice(0, 10)) &&
      /^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,3})?)?(?:Z|[+-]\d\d:\d\d)?$/.test(
        value,
      )
    )
      return zonedInputToISO(value, zone);
  } catch {
    /* Ambiguous and nonexistent wall times need user input. */
  }
  fail('invalid_time');
}
export function digest(value) {
  // Include updatedAt, even for edits that restore the original content.
  const stable = JSON.stringify(value, (_, v) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(
          Object.keys(v)
            .sort()
            .map((k) => [k, v[k]]),
        )
      : v,
  );
  return createHash('sha256').update(stable).digest('hex');
}
export function workspaceKey(w, meta) {
  return digest([w.manifest.workspaceId, meta.deviceId]).slice(0, 24);
}

export async function readRequest() {
  if (process.stdin.isTTY) fail();
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  try {
    return JSON.parse(
      new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)),
    );
  } catch {
    fail();
  }
}

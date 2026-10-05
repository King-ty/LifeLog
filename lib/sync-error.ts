import {
  errorText,
  isErrorCode,
  type ErrorCode,
  type ErrorParams,
  type ErrorDescriptor,
} from './errors.ts';
export class SyncError extends Error {
  readonly code?: ErrorCode;
  readonly params: ErrorParams;
  kind: 'retry' | 'blocked' | 'busy';
  retryAfterMs: number;
  constructor(
    input: string | ErrorDescriptor,
    kind: 'retry' | 'blocked' | 'busy',
    retryAfterMs = 0,
    params: ErrorParams = {},
  ) {
    const code =
      typeof input === 'string'
        ? isErrorCode(input)
          ? input
          : undefined
        : input.code;
    const values = typeof input === 'string' ? params : input.params;
    super(
      code
        ? errorText(code, values)
        : typeof input === 'string'
          ? input
          : errorText(input.code, input.params),
    );
    this.name = 'SyncError';
    this.code = code;
    this.params = values;
    this.kind = kind;
    this.retryAfterMs = retryAfterMs;
  }
}

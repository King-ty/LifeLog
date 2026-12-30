import { createHash } from 'node:crypto';
import { validDate, zonedInputToISO } from '../lib/core.ts';

// Neither raw OS errors nor stored text belong in protocol failures.
const errors = {
  invalid_request: [
    'check_input',
    '请检查参数和 JSON 字段。',
    'Check the arguments and JSON fields.',
  ],
  uninitialized: [
    'choose_workspace',
    '请选择已初始化的工作区。',
    'Choose an initialized workspace.',
  ],
  wrong_workspace: [
    'check_workspace',
    '工作区已变化，请核对目标。',
    'Check the selected workspace.',
  ],
  not_found: ['query', '未找到目标，请重新查询。', 'Query the target again.'],
  ambiguous: [
    'choose',
    '有多个候选，请明确选择。',
    'Choose one of the matching records.',
  ],
  invalid_time: [
    'edit_time',
    '请核对起止时间和时区。夏令时重复的时刻需带偏移量。',
    'Check the interval and zone. Include an offset for repeated local times.',
  ],
  short_timer: [
    'choose_duration',
    '不足一分钟，计时仍在继续。请选择保留、放弃或继续。',
    'Under a minute. Choose keep, discard or continue timing.',
  ],
  running: [
    'choose_timer',
    '已有计时，请选择并行或切换。',
    'Choose parallel timing or select a timer to switch.',
  ],
  conflict: [
    'resolve_conflict',
    '先在应用内处理冲突。',
    'Resolve the conflict in LifeLog first.',
  ],
  stale: [
    'preview_again',
    '预览或相关记录已变化，请重新核对。',
    'The preview or relevant data changed. Review again.',
  ],
  expired: [
    'verify_records',
    '这次预览已超出本机可核实范围，请核对实际记录。',
    'Outside the local receipt window. Check the actual records.',
  ],
  incomplete: [
    'check_workspace',
    '尚未载入完整历史，请先核对工作区。',
    'History is incomplete. Check the workspace.',
  ],
  busy: [
    'retry_same',
    '工作区正忙，请稍后重试原请求。',
    'The workspace is busy. Retry the same request later.',
  ],
  unknown_result: [
    'check_receipt',
    '无法确认结果，请核对原请求回执。',
    'Outcome unknown. Check the original receipt.',
  ],
  storage: [
    'check_workspace',
    '无法读取工作区，请在应用内核对。',
    'Cannot read the workspace. Check it in LifeLog.',
  ],
};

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

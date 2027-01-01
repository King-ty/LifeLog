// Shared wire contract. The packager captures these constants once at build time.
// Importing this module never opens a workspace, reads stdin or starts a host.
export const links = {
  categoryId: 'categories',
  projectId: 'projects',
  taskId: 'tasks',
  planId: 'plans',
  habitId: 'habits',
};
export const details = ['text', 'tags', ...Object.keys(links)];
const target = ['id', 'version'];
const label = ['text', 'categoryId', 'projectId', 'tags'];
export const operations = {
  add: ['from', 'to', ...details],
  edit: [...target, 'startedAt', 'endedAt', 'from', 'to', ...details],
  start: ['parallel', ...details],
  switch: [...target, 'short', ...details],
  stop: [...target, 'short'],
  'note.add': ['text', 'date'],
  'task.add': [...label, 'date', 'deadline'],
  'task.done': target,
  'plan.add': [...label, 'from', 'to', 'taskId'],
  'project.add': ['text'],
  'habit.add': ['text', 'date'],
  'habit.check': [...target, 'date', 'amount'],
};
export const actions = Object.keys(operations);

export const collections = [
  'entries',
  'categories',
  'tags',
  'projects',
  'plans',
  'tasks',
  'notes',
  'habits',
  'habitLogs',
];

// Neither raw OS errors nor stored text belong in protocol failures.
export const errors = {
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

export const windowSize = 128;
export const commands = ['context', 'query', 'preview', 'apply', 'receipt'];

export function capabilities(locale) {
  return {
    commands,
    actions,
    collections,
    receiptWindow: windowSize,
    usage:
      locale === 'en'
        ? 'Run context first. Send JSON via stdin to query, preview, apply or receipt. Preview saves nothing (applied=false). Only apply explicitly authorized changes. Confirm applied=true before reporting success.'
        : '先执行 context。query、preview、apply 和 receipt 从标准输入读取 JSON。预览不会保存（applied=false）。只提交明确授权的更改，确认 applied=true 后再告知已保存。',
  };
}

export const previewMessage = {
  en: 'Preview only. Nothing saved. Timers unchanged. Only apply can save an authorized change.',
  'zh-CN':
    '仅预览，未保存，计时器状态未变。只有通过 apply 提交获准的改动才会写入。',
};

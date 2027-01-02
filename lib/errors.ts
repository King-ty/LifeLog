// Stable codes are for control flow/persistence; Chinese messages remain a
// backwards-compatible fallback for CLI callers and older local metadata.
export const ERROR_MESSAGES = {
  'core.command': 'LifeLog 核心无法处理这次操作。请重新加载应用后重试。',
  'sync.mergeReview':
    '两边都有数据，请确认后运行 sync --merge-workspace，可加 --backup FILE.zip。',
  'backup.destination':
    '请指定尚不存在的 ZIP 文件，导出或转换用 --output，操作前备份用 --backup。',
  'cli.uninitialized': '尚未初始化工作区，请先运行 lifelog init。',
  'review.cancelled': '已取消操作。要继续同步，请在终端确认或加 --yes 后重试。',
  'template.invalid': '活动模板的名称、关联或格式无效，请检查后重试。',
  'template.feature': '工作区缺少活动模板的能力声明，请检查数据来源。',
  'template.changed': '活动模板已变更、删除或存在冲突，请重新选择。',
  'plan.linkChanged': '这项日程已变化，请重新确认关联。',
  'migration.interrupted':
    '迁移中断后文件发生变化。已保留原文件和恢复日志，请先核对保护副本。',
  'migration.invalid': '工作区、路径或迁移副本未通过校验，请核对目标与备份。',
  'migration.changed': '工作区或远端版本已变化，请重新预览目录迁移。',
  'migration.gitRequired': '此仓库需要在图形端或原生 Git 同步下完成布局转换。',
  'migration.remoteRequired': '仓库仍使用旧格式，请手动同步并确认转换。',
  'migration.pending': '请先完成下载并处理同步冲突或待确认提交，再迁移目录。',
  'migration.usage': '请在图形端预览布局转换并确认后再继续同步。',
  'migration.duplicates': '多份记录使用同一 ID，请先核对重复文件。',

  'cli.invalidOption': '选项无效或重复，请运行 lifelog help 核对命令。',
  'backup.reviewRequired':
    '覆盖恢复前请先用 --preview 比较，再改用 --expect-review 和预览版本值确认。',
  'backup.reviewUsage':
    '请使用 import 文件 --replace 或 backup restore ID 比较整个工作区。',
  'backup.staleReview': '本机数据或备份已变化，请重新比较后再恢复。',
  'cli.mergeWorkspaceRequired':
    '仓库属于另一个工作区，已保留本机数据；确认合并本机与仓库后运行 lifelog sync --merge-workspace（可加 --backup FILE.zip，非交互确认加 --yes）。',
  'backup.workspaceMismatch':
    '导入的备份属于另一个工作区（备份身份不同），已保留本机数据；如需载入请使用替换导入（import FILE.zip --replace，需预览确认）。',
  'backup.confirmRequired':
    '需要先用 --preview 查看分批恢复摘要，再携带对应的 r2- 确认码执行恢复（旧版确认码不再支持）。',
  'backup.legacyJsonImport':
    '不再直接导入 旧版 JSON 备份（格式 v1），请先运行 lifelog convert-backup 将其转换为 ZIP。',
  'backup.unverified':
    '未能核实备份对应的仓库、分支或工作区，已保留本机数据并停止同步',
  'cache.unsafe': '无法安全替换本机 Git 缓存，已保留原数据',
  'cache.usage': '请运行 lifelog cache info 或 lifelog cache clear',
  'cache.unconfirmed': '本机尚无可核实的最新版本，完成同步后再清理缓存',

  'file.compactExists': '目标文件已存在，请换一个新文件名',
  'file.compactUsage':
    '请指定 旧版 JSON 备份（格式 v1）和新的输出文件。用法为 lifelog convert-backup FILE.json --output NEW.zip',
  'file.backupInvalid': '备份格式或同步恢复信息无效，未替换本机数据',
  'storage.incomplete': '历史记录尚未完整载入，请稍后重试',
  'desktop.windowMode': '无法切换小窗，请重试或重新打开应用',
  'notification.unconfirmed':
    '系统尚未确认提醒排队，请保持 App 运行并稍后重试；应用内提醒仍保留',
  'notification.scheduleCode':
    '系统提醒排队失败（错误代码 {{code}}），请保持 App 运行并稍后重试；应用内提醒仍保留',
  'notification.schedule':
    '系统提醒排队失败，请重开 App 后重试；应用内提醒仍保留',
  'timer.short': '这段计时不足 1 分钟。请继续计时、保留实际时长或放弃记录。',
  'timer.select': '正在进行多项计时，请先选择一项。',
  'timer.stale': '当前计时已变化，请重新选择',
  'timer.reversed': '结束时间必须晚于开始时间',
  'timer.undoChanged': '切换后的记录已被修改，无法撤销。请分别编辑这两项记录。',
  'entry.futureStart': '实际记录的开始时间不能在未来',
  'entryEdit.selection': '请选择 1 至 100 条不同的记录',
  'entryEdit.finished': '只能整理未删除且已结束的记录',
  'entryEdit.conflict': '所选记录有同步冲突，请先处理',
  'entryEdit.changed': '所选记录已变化，请重新打开整理窗口',
  'entryEdit.splitTime': '拆分点必须在这条记录的开始与结束之间',
  'entryEdit.mergeCount': '请选择至少两条记录进行合并',
  'entryEdit.attributes': '只能合并说明、分类、标签及任务归属相同的记录',
  'entryEdit.adjacent': '只能合并首尾相接的记录，不能包含空白或重叠',
  'entryEdit.empty': '请至少选择一项要修改的内容',
  'entryEdit.category': '所选分类已归档或不存在',
  'entryEdit.tags': '请填写有效标签；替换时留空表示清空标签',
  'entryEdit.noChange': '所选记录已经是这些分类和标签，没有需要修改的内容',
  'entryEdit.noUndo': '当前工作区没有可撤销的整理',
  'entryEdit.undoChanged':
    '整理后的记录已有修改或冲突，无法直接撤销。请核对变更。',
  'widget.cache': '桌面卡片操作失败，请重新打开 App；本机记录已保留',
  'widget.unavailable': '此安装版本尚未启用系统桌面小组件',
  'mobile.bridge': '手机系统接口未就绪，请重新打开 App；不会改用浏览器存储',
  'mobile.operation': '手机系统操作失败，请重试；本机记录已保留',
  'mobile.corrupt': '手机工作区文件损坏或版本不受支持，未覆盖现有记录',
  'mobile.credential': '无法访问手机安全凭据存储，令牌未改存为明文',
  'file.cancelled': '已取消文件操作，本机记录没有变化',
  'file.importTooLarge':
    '备份超过 64 MB 导入上限，请使用 CLI 恢复；本机记录没有变化',
  'file.invalidJson':
    '备份文件不是有效的 JSON，可能已损坏或未下载完整；本机记录没有变化',
  'storage.open': '无法打开本地存储，请检查浏览器隐私模式或存储权限',
  'storage.write': '保存失败：本机存储不足或事务被中断',
  'storage.busy': 'CLI 正在频繁修改记录，请稍后重试；本次操作尚未保存',
  'storage.locked': '工作区正在写入，请稍后重试；本次操作尚未保存',
  'storage.path': '工作区数据路径不是普通文件或目录，已停止操作：{{path}}',
  'storage.entryDay':
    '记录文件的日期或格式有误，现有记录已保留。旧版逐条文件工作区请在图形端打开以完成布局转换，或先导出备份再恢复。',
  'storage.journal': '未完成事务无效，本次未写入数据，恢复文件已保留',
  'backup.invalid': '备份 ID 无效',
  'backup.missing': '历史备份不存在',
  'sync.giteeCapacity':
    '本次 Gitee 变更超过单次安全提交范围，请使用 CLI 同步；本机记录已保留',
  'sync.offline': '离线中，本机记录已保存',
  'sync.network': '网络连接失败或请求超时，本机记录已保留',
  'cli.vault': '无法访问系统钥匙串，请解锁后重试。令牌不会保存为明文。',
  'sync.tokenRequired': '请填写令牌并保存连接',
  'sync.revoked': '令牌已清除或更新，当前同步已停止',
  'sync.connectionChanged': '连接已变化，请重新同步',
  'sync.invalidConnection': '仓库配置无效，请检查所有者、仓库名称和分支',
  'sync.unauthorized': '访问令牌无效或已过期，请更新令牌',
  'sync.forbidden': '仓库权限不足，请检查令牌读写权限及仓库规则',
  'sync.notFound': '找不到仓库或分支，请确认权限及至少已有一次提交',
  'sync.rateLimited': '仓库服务暂时限流，稍后自动重试',
  'sync.waiting': '等待网络重试',
  'sync.busy': '另一标签页正在同步',
  'sync.nativeBusy': '桌面 App 或 CLI 正在同步，稍后重试',
  'sync.lockUnsupported': '此浏览器不支持安全同步锁，请使用其他浏览器或 CLI',
  'sync.concurrent': '仓库持续发生并发修改，稍后重试',
  'sync.treeTruncated': '仓库目录读取不完整，已停止同步，本机记录已保留',
  'sync.baseInvalid':
    '本机缺少可靠的共同版本，已暂停同步。请先备份并核对仓库。',
  'sync.invalidSnapshot': '仓库返回的数据不完整，已停止同步，本机记录已保留',
  'sync.capacity':
    '单个同步对象超出大小限制（读取 64 MiB、暂存上传 16 MiB），本机记录已保留',
  'sync.readRejected': 'GitHub 暂未完成批量读取，稍后自动重试',
  'sync.uploadInvalid': '上传进度无法核对，已保留本机记录，请检查连接与备份',
  'sync.publishUncertain':
    '提交结果待确认，本机记录已保留，下次同步会先核对仓库',
  'sync.gitRejected':
    'Git 仓库拒绝了这次提交，请检查写入权限和分支规则。本机修改已保留。',
  'sync.apiUnavailable':
    '该仓库目标仅支持 Git 同步，不支持走 GitHub/Gitee 接口，已停止本次请求。',
  'sync.gitUnavailable':
    'Git 通道暂时不可用，已停止本次同步（本地与直连 Git 目标不回退到网络接口）；本机记录已保留，请稍后重试。',
  'sync.foreignRepository':
    '所选仓库不是 LifeLog 同步仓库（缺少 LifeLog 清单），已拒绝写入，未改动其中任何文件。',
  'sync.foreignFolder':
    '所选文件夹非空且不是 Git 同步仓库，已拒绝初始化与写入，其中内容保持原样。',
  'sync.unsupportedEndpoint':
    '该仓库格式或目标在当前设备不受支持，未写入任何内容。',
  'sync.branchStateChanged':
    '远端分支状态已变化，已停止本次写入，本机记录已保留，请重新同步。',
  'cli.linkFailed': '命令行入口操作失败',
  'sync.pathTooLong':
    '所选仓库或本机缓存的文件夹路径过长（Windows 路径长度上限），请改用更浅的目录存放仓库或数据后重试；本机记录已保留。',
  'sync.emptyRepository': '目标仓库的分支尚无提交，需要确认后才能开始写入。',
  'sync.publishRejected':
    'GitHub 未允许发布，请检查 Contents 写入权限及分支规则，上传进度已保留',
  'sync.http': '仓库请求失败 ({{status}})',
  'sync.conflictScope': '无法确认冲突影响范围，已暂停同步，请先解决冲突',
  'sync.conflicts':
    '发现 {{count}} 处修改冲突，双方内容已保存在本机，请选择保留版本',
  'sync.demo': '示例模式不连接仓库',
  'notification.unavailable': '系统通知不可用，仍可在提醒中心查看',
  'notification.unsupported': '当前浏览器不支持系统通知，可使用应用内提醒',
  'notification.exactAlarm':
    '请在系统设置中允许 LifeLog 使用闹钟和提醒，然后返回应用',
  'notification.denied': '未获得系统通知权限，可以继续使用应用内提醒',
  'settings.write':
    '语言已切换，但当前浏览器无法保存偏好，重新打开后可能恢复默认。',
} as const;
export type ErrorCode = keyof typeof ERROR_MESSAGES;
export type ErrorParams = Record<string, string | number>;
export type ErrorDescriptor = { code: ErrorCode; params: ErrorParams };
export function isErrorCode(code: unknown): code is ErrorCode {
  return typeof code === 'string' && Object.hasOwn(ERROR_MESSAGES, code);
}
// Only known placeholders are retained. Never persist arbitrary objects,
// request headers or credentials alongside an error.
export function errorDescriptor(value: unknown): ErrorDescriptor | null {
  if (
    !value ||
    typeof value !== 'object' ||
    !('code' in value) ||
    !isErrorCode(value.code)
  )
    return null;
  const input =
    'params' in value && value.params && typeof value.params === 'object'
      ? (value.params as ErrorParams)
      : {};
  const params: ErrorParams = {};
  for (const [, name] of ERROR_MESSAGES[value.code].matchAll(
    /\{\{(\w+)\}\}/g,
  )) {
    const v = input[name];
    if (typeof v !== 'number' || !Number.isFinite(v)) return null;
    params[name] = v;
  }
  return { code: value.code, params };
}
export function errorText(code: ErrorCode, params: ErrorParams = {}) {
  return ERROR_MESSAGES[code].replace(/\{\{(\w+)\}\}/g, (_, name: string) =>
    String(params[name] ?? ''),
  );
}
// Older clients only update the legacy message. Ignore a stale companion
// descriptor instead of showing a different problem after a CLI/old-app write.
export function storedError(
  message: string,
  value: unknown,
): ErrorDescriptor | string {
  const descriptor = errorDescriptor(value);
  return descriptor && errorText(descriptor.code, descriptor.params) === message
    ? descriptor
    : message;
}
export class AppError extends Error {
  readonly code: ErrorCode;
  readonly params: ErrorParams;
  constructor(code: ErrorCode, params: ErrorParams = {}) {
    super(errorText(code, params));
    this.name = 'AppError';
    this.code = code;
    this.params = errorDescriptor({ code, params })?.params || {};
  }
}

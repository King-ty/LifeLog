import type { createI18n } from './index.ts';

export function nativeLabels({
  tr,
}: Pick<ReturnType<typeof createI18n>, 'tr'>) {
  return {
    show: tr('打开 TimeFlow'),
    compact: tr('快捷记录小窗'),
    start: tr('开始计时'),
    stop: tr('结束计时'),
    manual: tr('补记时间…'),
    sync: tr('立即同步'),
    quit: tr('退出 TimeFlow'),
    about: tr('关于 TimeFlow'),
    hide: tr('隐藏 TimeFlow'),
    hideOthers: tr('隐藏其他'),
    showAll: tr('全部显示'),
    edit: tr('编辑'),
    undo: tr('撤销'),
    redo: tr('重做'),
    cut: tr('剪切'),
    copy: tr('拷贝'),
    paste: tr('粘贴'),
    selectAll: tr('全选'),
    tooltip: tr('TimeFlow · 时间记录与分析'),
  };
}

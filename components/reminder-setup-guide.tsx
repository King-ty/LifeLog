'use client';
import { useState } from 'react';
import { BookOpen, ChevronDown } from 'lucide-react';
import { useI18n } from '@/components/i18n-provider';
import { getPlatform } from '@/lib/platform';
import {
  Collapsible,
  CollapsibleTrigger,
  CollapsibleContent,
} from '@/components/ui/collapsible';

export function ReminderSetupGuide() {
  const { tr } = useI18n();
  const [open, setOpen] = useState(false);
  const android = getPlatform().kind === 'android';
  const steps = android
    ? [
        [
          tr('允许通知'),
          tr(
            '先开启上方“本机系统通知”。如果曾拒绝，进入“系统通知设置”，允许 LifeLog 发送通知。',
          ),
        ],
        [
          tr('打开横幅与锁屏显示'),
          tr(
            '在 LifeLog 的系统通知设置中，分别检查应用通知和提醒类别的横幅、锁屏显示。realme 的应用横幅开关可能独立于类别开关；通知栏有内容不代表横幅已开启。声音、振动按你的需要选择。',
          ),
        ],
        [
          tr('允许闹钟和提醒'),
          tr(
            '在系统设置中搜索“闹钟和提醒”或“精确闹钟”，找到 LifeLog 并允许。它用于准时触发通知，不会自动开启持续响铃。',
          ),
        ],
        [
          tr('允许后台运行与自启动'),
          tr(
            '若锁屏或重启后仍收不到，在系统设置的应用管理中找到 LifeLog，检查电池／耗电管理里的“允许后台运行”和“允许自启动”。realme 可能把自启动放在单独的启动管理中；不同系统名称略有差异，只调整 LifeLog。',
          ),
        ],
        [
          tr('按需选择提醒模式'),
          tr(
            '先使用普通提醒；锁屏仍有延迟时可开启“准时优先”。“增强提醒”默认关闭，只在到点后短时维持提示，等待时不常驻，也不是持续响铃的闹钟。',
          ),
        ],
      ]
    : [
        [
          tr('允许通知'),
          tr(
            '先开启本机系统通知，按系统提示允许 LifeLog 通知。浏览器需要在网站权限中允许通知。',
          ),
        ],
        [
          tr('检查系统展示方式'),
          tr(
            '在系统通知设置中选择横幅、声音和锁屏显示，并检查勿扰／专注模式。网页关闭后无法保证提醒送达，手机和桌面 App 的能力以当前平台为准。',
          ),
        ],
      ];
  return (
    <Collapsible
      className="github-guide reminder-guide"
      open={open}
      onOpenChange={setOpen}
    >
      <CollapsibleTrigger className="github-guide-trigger" type="button">
        <BookOpen size={18} aria-hidden="true" />
        <span className="github-guide-heading">
          <strong>{tr('提醒权限配置教程')}</strong>
          <span>{tr('通知、横幅与后台运行')}</span>
        </span>
        <span className="github-guide-toggle">
          {open ? tr('收起') : tr('展开')}
        </span>
        <ChevronDown
          size={17}
          className={
            open ? 'github-guide-chevron is-open' : 'github-guide-chevron'
          }
          aria-hidden="true"
        />
      </CollapsibleTrigger>
      <CollapsibleContent>
        <div className="github-guide-body">
          <p className="github-guide-intro">
            {tr(
              '只需在当前设备配置一次；系统升级或重新安装后可能需要重新检查。以下步骤不会自动修改系统权限。',
            )}
          </p>
          <ol className="github-guide-steps">
            {steps.map(([title, description], index) => (
              <li key={title}>
                <span className="github-guide-number" aria-hidden="true">
                  {index + 1}
                </span>
                <div>
                  <h3>{title}</h3>
                  <p>{description}</p>
                </div>
              </li>
            ))}
          </ol>
          <div className="github-guide-footer">
            <p>
              {tr(
                '配置后，可展开“测试与诊断”发送一条测试通知，再设置几分钟后的提醒并返回桌面验证。测试成功只代表这次送达，不能保证所有锁屏、重启场景。',
              )}
            </p>
            <p>
              {tr(
                '无需开启无障碍、悬浮窗，也无需关闭整台手机的省电功能。请勿对 LifeLog 执行系统“强行停止”；强行停止后需要重新打开应用。',
              )}
            </p>
          </div>
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
}

'use client';
import {
  ArrowUpRight,
  Bell,
  ChevronRight,
  Database,
  GitCompareArrows,
  Languages,
  Shapes,
  Sparkles,
} from 'lucide-react';
import { useI18n } from '@/components/i18n-provider';
import { BrandMark } from '@/components/brand-mark';
import { version as appVersion } from '@/package.json';

export function MoreWorkspace({
  demo,
  conflictCount,
  navigate,
  openQuick,
  openConflicts,
  openLanguage,
  openReminders,
  toggleDemo,
}: {
  demo: boolean;
  conflictCount: number;
  navigate: (page: string) => void;
  openQuick: () => void;
  openConflicts: () => void;
  openLanguage: () => void;
  openReminders: () => void;
  toggleDemo: () => void;
}) {
  const { tr } = useI18n();
  return (
    <div className="more-workspace">
      <section className="more-panel" aria-label={tr('快捷记录')}>
        <button className="more-row" onClick={openQuick}>
          <ArrowUpRight size={21} />
          <span>
            <strong>{tr('快捷记录')}</strong>
            <small>{tr('计时与随手记，集中在一个入口')}</small>
          </span>
          <ChevronRight size={18} />
        </button>
      </section>
      <section className="more-panel" aria-label={tr('管理')}>
        <button className="more-row" onClick={() => navigate('categories')}>
          <Shapes size={21} />
          <span>
            <strong>{tr('分类与标签')}</strong>
            <small>{tr('颜色、图标与常用分类')}</small>
          </span>
          <ChevronRight size={18} />
        </button>
        <button className="more-row" onClick={() => navigate('settings')}>
          <Database size={21} />
          <span>
            <strong>{tr('同步与数据')}</strong>
            <small>{tr('仓库连接、导出与备份恢复')}</small>
          </span>
          <ChevronRight size={18} />
        </button>
        <button className="more-row" onClick={openConflicts}>
          <GitCompareArrows size={21} />
          <span>
            <strong>{tr('冲突列表')}</strong>
            <small>{tr('保留不同版本，随时比较和处理')}</small>
          </span>
          {conflictCount > 0 && (
            <b
              className="conflict-count"
              aria-label={tr('待处理 {{count}} 项', { count: conflictCount })}
            >
              {conflictCount}
            </b>
          )}
          <ChevronRight size={18} />
        </button>
      </section>
      <section className="more-panel" aria-label={tr('偏好设置')}>
        <button className="more-row" onClick={openLanguage}>
          <Languages size={21} />
          <span>
            <strong>{tr('界面语言')}</strong>
            <small>{tr('中英双语，可跟随系统')}</small>
          </span>
          <ChevronRight size={18} />
        </button>
        <button className="more-row" onClick={openReminders}>
          <Bell size={21} />
          <span>
            <strong>{tr('提醒中心')}</strong>
            <small>{tr('通知权限与提醒记录')}</small>
          </span>
          <ChevronRight size={18} />
        </button>
      </section>
      <section className="more-panel">
        <button className="more-row" onClick={toggleDemo}>
          <Sparkles size={21} />
          <span>
            <strong>{demo ? tr('返回我的数据') : tr('体验示例数据')}</strong>
            <small>{tr('示例与真实记录独立保存')}</small>
          </span>
          <ChevronRight size={18} />
        </button>
      </section>
      <div className="more-about">
        <BrandMark size={38} />
        <strong>LifeLog</strong>
        <span>{appVersion}</span>
        <p>{tr('本地优先 · 自由流动')}</p>
      </div>
    </div>
  );
}

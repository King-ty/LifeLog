'use client';
import { CircleCheck, Download, Shapes, Tag as TagIcon } from 'lucide-react';
import { useI18n } from '@/components/i18n-provider';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Picker } from '@/components/timeflow-controls';
import { useBasis } from '@/components/category-ranking';
import { denominator } from '@/lib/time-coverage';
import { InsightCharts } from '@/components/insight-charts';
import { StatCards } from '@/components/stat-cards';
import type { Entry, Workspace } from '@/lib/core';
import type { AnalyticsState } from '@/hooks/use-analytics';

type FilterOption = {
  value: string;
  label: string;
  icon?: React.ReactNode;
  keywords?: string;
};

export function AnalyticsWorkspace({
  workspace,
  zone,
  today,
  analytics,
  categoryOptions,
  openEntry,
  openRecords,
  openTask,
  openDay,
  exportFile,
}: {
  workspace: Workspace;
  zone: string;
  today: string;
  analytics: AnalyticsState;
  categoryOptions: FilterOption[];
  openEntry: (entry?: Entry) => void;
  openRecords: (
    category?: string,
    tag?: string,
    range?: { from: string; to: string } | null,
  ) => void;
  openTask: (id: string) => void;
  openDay: (date: string) => void;
  exportFile: (name: string, contents: string, type?: string) => void;
}) {
  const { tr, duration } = useI18n();
  const [basis, setBasis] = useBasis('analytics');
  const {
    view,
    setView,
    category,
    setCategory,
    tag,
    setTag,
    period,
    setPeriod,
    customFrom,
    setCustomFrom,
    customTo,
    setCustomTo,
    range,
    excludedIds,
    snapshotAt,
    analytics: current,
    error,
    taskLimit,
    showMoreTasks,
  } = analytics;
  return (
    <>
      <div className="section-toolbar">
        <Tabs
          className="analysis-period-tabs"
          hidden={view === 'year'}
          value={period}
          onValueChange={(v) => setPeriod(String(v))}
        >
          <TabsList>
            <TabsTrigger value="day">{tr('今天')}</TabsTrigger>
            <TabsTrigger value="week">{tr('本周')}</TabsTrigger>
            <TabsTrigger value="month">{tr('本月')}</TabsTrigger>
            <TabsTrigger value="custom">{tr('自定义')}</TabsTrigger>
          </TabsList>
        </Tabs>
        {view !== 'year' && period === 'custom' && (
          <>
            <Input
              type="date"
              aria-label={tr('分析开始日期')}
              value={customFrom || today}
              onChange={(e) => setCustomFrom(e.target.value)}
            />
            <span>{tr('至')}</span>
            <Input
              type="date"
              aria-label={tr('分析结束日期')}
              value={customTo || today}
              onChange={(e) => setCustomTo(e.target.value)}
            />
          </>
        )}
        <Picker
          label={tr('分析分类')}
          value={category}
          onChange={setCategory}
          options={[
            {
              value: 'all',
              label: tr('所有分类'),
              icon: <Shapes size={16} />,
            },
            ...categoryOptions.filter((x) => x.value !== 'all'),
          ]}
        />
        <Picker
          label={tr('分析标签')}
          icon={<TagIcon size={16} />}
          value={tag}
          onChange={setTag}
          options={[
            { value: 'all', label: tr('所有标签') },
            ...workspace.tags.map((t) => ({
              value: t.id,
              label: '#' + t.name,
            })),
          ]}
        />
        <Button
          variant="outline"
          hidden={view === 'year'}
          onClick={() =>
            current &&
            exportFile(
              'lifelog-report.json',
              JSON.stringify(
                {
                  ...current,
                  entries: undefined,
                  definitionVersion: 1,
                  basis,
                  denominatorMs: denominator(current, basis),
                  generatedAt: new Date().toISOString(),
                  filters: {
                    categoryId: category,
                    tagId: tag,
                  },
                },
                null,
                2,
              ),
            )
          }
        >
          <Download size={16} />
          {tr('导出分析')}
        </Button>
      </div>
      {analytics.loading && (
        <p aria-live="polite">{tr('正在打开本机工作区…')}</p>
      )}
      {error ? (
        <div className="notice error">{error}</div>
      ) : (
        current && (
          <>
            {view !== 'year' && <StatCards report={current} />}
            <InsightCharts
              source={analytics.source}
              basis={basis}
              setBasis={setBasis}
              view={view}
              setView={setView}
              workspace={workspace}
              current={current}
              period={period}
              now={snapshotAt}
              category={category}
              tag={tag}
              excludedIds={excludedIds}
              openEntry={openEntry}
              openDay={openDay}
              exportFile={exportFile}
            />
            <details
              className="panel insight-secondary"
              hidden={view === 'year'}
            >
              <summary>{tr('标签与任务投入')}</summary>
              <h3>{tr('标签投入')}</h3>
              {current.tags
                .filter((t) => t.totalMs)
                .map((t) => (
                  <button
                    className="tag-stat"
                    key={t.id}
                    onClick={() => openRecords(category, t.id, range)}
                  >
                    <span>#{t.name}</span>
                    <strong>{duration(t.totalMs)}</strong>
                  </button>
                ))}
              <p className="microcopy">
                {tr('多标签可重复归属，各标签时长不可直接相加。')}
              </p>
              {!!current.tasks.length && (
                <section className="panel task-analysis">
                  <div className="panel-title">
                    <h2>{tr('任务投入')}</h2>
                    <span className="muted">{tr('所选时段内的实际用时')}</span>
                  </div>
                  {current.tasks.slice(0, taskLimit).map((t) => (
                    <div className="task-analysis-row" key={t.id}>
                      <button onClick={() => openTask(t.id)}>
                        {t.title}
                        {t.deletedAt ? tr('（已删除）') : ''}
                      </button>
                      <strong>{duration(t.totalMs)}</strong>
                    </div>
                  ))}
                  {current.tasks.length > taskLimit && (
                    <Button
                      variant="outline"
                      className="mt-4"
                      onClick={showMoreTasks}
                    >
                      {tr('查看更多，剩余 {{count}} 条', {
                        count: current.tasks.length - taskLimit,
                      })}
                    </Button>
                  )}
                </section>
              )}
            </details>
            <div className="analysis-footnote" hidden={view === 'year'}>
              <CircleCheck size={16} />
              <span>
                {tr('按 ')}
                {zone} {tr(' 统计已结束记录。重叠时长')}{' '}
                {duration(current.overlapMs)}
                {tr('，时间覆盖已去重。进行中与未解决冲突不计入。')}
              </span>
            </div>
          </>
        )
      )}
    </>
  );
}

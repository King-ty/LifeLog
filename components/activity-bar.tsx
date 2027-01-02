'use client';
import { useMemo, useState, type CSSProperties } from 'react';
import { ChevronRight, Pin, Play, Sparkles, Shapes } from 'lucide-react';
import type { RunningTimer } from '@/hooks/use-running-timer';
import type { ActivityTemplate, Workspace } from '@/lib/core';
import type { LocalState } from '@/lib/local-state';
import {
  activityIndex,
  orderedTemplates,
  shortcutSettings,
  suggestionSource,
  type Suggestion,
} from '@/lib/activity-suggestions';
import {
  startActivityProgram,
  startTemplateProgram,
  type Activity,
} from '@/lib/reusable-activity';
import { useI18n } from './i18n-provider';

export type Option =
  | { template: ActivityTemplate }
  | { suggestion: Suggestion };
export function activityTitle(w: Workspace, activity: Activity) {
  return (
    activity.description ||
    w.tasks.find((t) => t.id === activity.taskId)?.title ||
    w.habits.find((h) => h.id === activity.habitId)?.name ||
    w.projects.find((p) => p.id === activity.projectId)?.name ||
    w.tags.find((t) => activity.tagIds.includes(t.id))?.name ||
    w.categories.find((c) => c.id === activity.categoryId)?.name ||
    ''
  );
}
export function activityDetail(w: Workspace, a: Activity, title: string) {
  return [
    ...new Set([
      w.projects.find((p) => p.id === a.projectId)?.name,
      w.tasks.find((t) => t.id === a.taskId)?.title,
      w.habits.find((h) => h.id === a.habitId)?.name,
      w.categories.find((c) => c.id === a.categoryId)?.name,
      ...a.tagIds
        .map((id) => w.tags.find((t) => t.id === id)?.name)
        .filter(Boolean)
        .map((name) => '#' + name),
    ]),
  ]
    .filter((x) => x && x !== title)
    .join(' · ');
}
export function useActivities(state: LocalState, now: number) {
  const [index] = useState(activityIndex);

  return useMemo(() => {
    const p = shortcutSettings(state),
      w = state.workspace;
    const templates = orderedTemplates(w, p);
    const { suggestions } = index(w, state.conflicts, p, now);
    return { templates, suggestions, p };
  }, [index, state, now]);
}
export async function beginActivity(
  option: Option,
  begin: RunningTimer['begin'],
  zone: string,
) {
  if ('template' in option)
    return begin((ws, s, at) =>
      startTemplateProgram(
        ws,
        option.template,
        s.deviceId,
        zone,
        at,
        s.conflicts,
      ),
    );
  const { suggestion } = option;
  return begin(
    (ws, s, at, original) =>
      startActivityProgram(
        ws,
        suggestionSource(original, suggestion, s.conflicts, Date.parse(at)),
        s.deviceId,
        zone,
        at,
        s.conflicts,
      ),
    undefined,
    { ids: [suggestion.source.id], running: true },
  );
}

export function ActivityBar({
  state,
  now,
  busy,
  manage,
  start,
}: {
  state: LocalState;
  now: number;
  busy: boolean;
  manage: () => void;
  start: (option: Option) => void;
}) {
  const { tr } = useI18n();
  const w = state.workspace;
  const { templates, suggestions, p } = useActivities(state, now);
  const items: Option[] = [
    ...templates.slice(0, 6).map((template) => ({ template })),
    ...suggestions.slice(0, 3).map((suggestion) => ({ suggestion })),
  ];
  return (
    <fieldset
      className={'activity-bar' + (!items.length ? ' is-empty' : '')}
      aria-label={tr('常用活动')}
    >
      <button
        type="button"
        className="activity-manage"
        onClick={manage}
        aria-label={tr('管理活动模板')}
      >
        <Shapes size={15} />
        {tr('活动模板')}
        <ChevronRight size={14} />
      </button>
      {!!items.length && (
        <div className="activity-picks">
          {items.map((option) => {
            const t = 'template' in option ? option.template : undefined;
            const a =
              'template' in option
                ? option.template
                : option.suggestion.activity;
            const title = t?.name || activityTitle(w, a),
              detail = activityDetail(w, a, title);
            const label =
              tr('开始活动「{{title}}」', { title }) +
              (detail ? ' · ' + detail : '');
            const pinned = t && p.pinnedTemplates.includes(t.id);
            return (
              <button
                key={
                  'template' in option
                    ? option.template.id
                    : option.suggestion.source.id
                }
                type="button"
                disabled={busy}
                className="activity-pick"
                aria-label={label}
                title={label}
                onClick={() => start(option)}
                style={
                  {
                    '--activity-color':
                      w.categories.find((c) => c.id === a.categoryId)?.color ||
                      'var(--primary)',
                  } as CSSProperties
                }
              >
                <Play size={13} fill="currentColor" />
                <span>
                  <strong>{title}</strong>
                  {detail && <small>{detail}</small>}
                </span>
                {pinned ? (
                  <Pin size={12} />
                ) : !t ? (
                  <Sparkles aria-label={tr('本机推荐')} size={13} />
                ) : null}
              </button>
            );
          })}
        </div>
      )}
    </fieldset>
  );
}

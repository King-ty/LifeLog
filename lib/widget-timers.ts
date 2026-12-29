import { timeLabel } from './core.ts';
import { entryDeviceName } from './device-settings.ts';
import { displayPrefix } from './display-text.ts';
import { displayPrivacy, localShortcuts } from './display-privacy.ts';
import { runningTimers } from './entry-time.ts';
import type { LocalState } from './local-state.ts';
import type { createI18n } from './i18n/index.ts';

export type TimerCommand = {
  kind: 'start' | 'stop';
  workspaceId: string;
  entryId?: string;
  expectedStart?: string;
  expectedIdle?: boolean;
  templateId?: string;
  templateUpdatedAt?: string;
  expectedRevision?: number;
};

// A native host binds a separate opaque operation UUID to each command. A row
// number is never a mutation target. No title or device label travels in a URL.
export function widgetTimers(
  s: LocalState,
  zone: string,
  tr: ReturnType<typeof createI18n>['tr'],
) {
  const w = s.workspace,
    workspaceId = w.manifest.workspaceId;
  const privacy = displayPrivacy(s.widgetSettings?.privacy);
  const full = privacy === 'full',
    hide = privacy === 'private';
  const pins = localShortcuts(s.widgetSettings, workspaceId);
  const ranks = new Map(pins.pinnedTimers.map((id, i) => [id, i]));
  const ordered = runningTimers(w.entries).all.sort(
    (a, b) => (ranks.get(a.id) ?? ranks.size) - (ranks.get(b.id) ?? ranks.size),
  );
  const blocked = new Set(
    s.conflicts
      .filter((c) => c.collection === 'entries')
      .map((c) => c.entityId),
  );
  const commands: TimerCommand[] = [];
  const rows = ordered.slice(0, 4).map((entry) => {
    const category = w.categories.find((c) => c.id === entry.categoryId);
    const remote = entry.createdOnDeviceId !== s.deviceId;
    const command =
      commands.push({
        kind: 'stop',
        workspaceId,
        entryId: entry.id,
        expectedStart: entry.startedAt,
      }) - 1;
    const categoryName =
      (!hide && category && displayPrefix(category.name, 50)) || tr('未分类');
    return {
      id: entry.id,
      startedAt: entry.startedAt,
      command,
      remote,
      pinned: ranks.has(entry.id),
      blocked: blocked.has(entry.id),
      title:
        (full && displayPrefix(entry.description.trim(), 120)) ||
        (!hide && categoryName) ||
        tr('正在计时'),
      device: hide
        ? ''
        : remote
          ? (full && entryDeviceName(entry)) || tr('其他设备')
          : tr('本机'),
      time: timeLabel(entry.startedAt, zone),
      color: (!hide && category?.color) || '#5B5FEF',
    };
  });
  const bound = w.templates.find(
    (t) =>
      t.id === pins.boundTemplateId &&
      !t.deletedAt &&
      !s.conflicts.some(
        (c) => c.collection === 'templates' && c.entityId === t.id,
      ),
  );
  const start =
    bound || !ordered.length
      ? {
          title: bound
            ? full
              ? displayPrefix(bound.name, 80)
              : tr('开始活动')
            : tr('开始计时'),
          command:
            commands.push({
              kind: 'start',
              workspaceId,
              expectedIdle: !ordered.length,
              ...(bound
                ? {
                    templateId: bound.id,
                    templateUpdatedAt: bound.updatedAt,
                    expectedRevision: s.revision,
                  }
                : {}),
            }) - 1,
        }
      : null;
  const total = ordered.length;
  const remaining = Array.from({ length: rows.length + 1 }, (_, i) =>
    i < total ? tr('另有 {{count}} 项计时', { count: total - i }) : '',
  );
  return { rows, total, remaining, start, commands };
}

export type WidgetTimers = ReturnType<typeof widgetTimers>;

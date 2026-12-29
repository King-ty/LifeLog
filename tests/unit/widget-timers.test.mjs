import test from 'node:test';
import assert from 'node:assert/strict';
import { initialState } from '../../lib/local-state.ts';
import { addEntry, uid, clone, canonical } from '../../lib/core.ts';
import { saveTemplate } from '../../lib/activity-templates.ts';
import { addHabit, ALL_WEEKDAYS } from '../../lib/habits.ts';
import { updateShortcuts } from '../../lib/activity-suggestions.ts';
import { encodeDesktopState } from '../../lib/desktop-state.ts';
import { buildFileCatalog } from '../../lib/file-entries.ts';
import { createI18n } from '../../lib/i18n/index.ts';
import { widgetSnapshot } from '../../lib/widget-snapshot.ts';
import { applyWidgetRequest } from '../../lib/widget-actions.ts';
import { recordWidgetTimer, timerBridge } from '../../lib/widget-recording.ts';

const card = (s) =>
  widgetSnapshot(s, 'UTC', Date.now(), true, createI18n('zh-CN'), true);
const at = (offset = 0) => new Date(Date.now() + offset).toISOString();
function running(
  s,
  description,
  startedAt = at(-600000),
  deviceId = s.deviceId,
) {
  return addEntry(
    s.workspace,
    {
      description,
      startedAt,
      endedAt: null,
      timeZone: 'UTC',
      categoryId: s.workspace.categories[0].id,
    },
    deviceId,
  );
}
function bind(s) {
  const t = saveTemplate(s.workspace, s, {
    name: 'Bound name',
    description: 'Bound activity',
    categoryId: s.workspace.categories[0].id,
    taskId: null,
    projectId: null,
    habitId: null,
    tagIds: [],
  });
  updateShortcuts(s, s.workspace.manifest.workspaceId, () => ({
    boundTemplateId: t.id,
  }));
  return t;
}
function command(s, index = 0) {
  return {
    ...card(s).timers.commands[index],
    id: uid(),
    at: at(),
    timeZone: 'UTC',
  };
}

void test('timers display a local pin first, then newest starts, count overflow, and respect both privacy levels', () => {
  const s = initialState();
  const timers = Array.from({ length: 7 }, (_, i) =>
    running(
      s,
      'Private ' + i,
      at(-120000 - i * 60000),
      i === 6 ? uid() : s.deviceId,
    ),
  );
  timers[6].extensions = { deviceName: 'Private tablet' };
  s.workspace.categories[0].name = 'Visible category';
  const id = timers[6].id;
  assert.equal(card(s).entryId, timers[0].id);
  updateShortcuts(s, s.workspace.manifest.workspaceId, () => ({
    pinnedTimers: [uid(), id],
  }));
  s.conflicts = [{ collection: 'entries', entityId: timers[1].id }];
  bind(s);
  const view = card(s);
  assert.equal(view.entryId, id);
  assert.equal(view.timers.rows[0].device, 'Private tablet');
  assert.deepEqual(
    view.timers.rows.map((r) => r.title),
    ['Private 6', 'Private 0', 'Private 1', 'Private 2'],
  );
  assert.deepEqual(
    view.timers.rows.map((r) => r.blocked),
    [false, false, true, false],
  );
  assert.equal(view.timers.commands.length, 5);
  assert.deepEqual(
    [1, 2, 4].map((n) => view.timers.remaining[n]),
    ['另有 6 项计时', '另有 5 项计时', '另有 3 项计时'],
  );
  assert.throws(() => applyWidgetRequest(s, command(s, 2)), /冲突/);
  s.widgetSettings.privacy = 'compact';
  const compact = JSON.stringify(card(s));
  assert.match(compact, /Visible category/);
  assert.doesNotMatch(compact, /Private|Bound name|Bound activity/);
  s.widgetSettings.privacy = 'private';
  const hidden = card(s);
  assert.equal(hidden.timers.rows[0].device, '');
  assert.equal(hidden.timers.rows[0].startedAt, timers[6].startedAt);
  assert.doesNotMatch(
    JSON.stringify(hidden),
    /Visible category|Private|Bound name|Bound activity/,
  );
  s.widgetSettings.shortcuts.workspaceId = uid();
  assert.equal(card(s).entryId, timers[0].id);
  assert.equal(card(s).timers.start, null);
});

void test('native labels clip complete Unicode characters without changing data or stop targets', () => {
  const s = initialState();
  const over = (n) => '测'.repeat(n - 1) + '🌅';
  const remote = running(s, over(120), at(-180000), uid());
  remote.extensions = { deviceName: over(40) };
  const fits = '读'.repeat(118) + '📚';
  running(s, fits, at(-240000));
  bind(s);
  s.workspace.templates[0].name = over(80);
  s.workspace.categories[0].name = over(50);
  addHabit(
    s.workspace,
    {
      name: over(80),
      unit: over(20),
      kind: 'quantity',
      step: 1,
      startDate: '2025-01-01',
      goal: {
        period: 'day',
        target: 10,
        weekdays: ALL_WEEKDAYS,
        daysPerWeek: null,
      },
    },
    s.deviceId,
  );
  const before = clone(s.workspace);
  const view = card(s);
  assert.equal(view.title, '测'.repeat(119));
  assert.equal(view.timers.rows[0].device, '测'.repeat(39));
  assert.equal(view.timers.rows[1].title, fits);
  assert.equal(view.timers.start.title, '测'.repeat(79));
  assert.equal(view.habits.rows[0].name, '测'.repeat(79));
  assert.equal(view.habits.rows[0].unit, '测'.repeat(19));
  assert.doesNotMatch(JSON.stringify(view), /\\u[dD][89a-fA-F][0-9a-fA-F]{2}/);
  s.widgetSettings.privacy = 'compact';
  const compact = card(s);
  assert.equal(compact.title, '测'.repeat(49));
  assert.deepEqual(compact.timers.commands, view.timers.commands);
  assert.equal(view.timers.commands[0].entryId, remote.id);
  assert.deepEqual(s.workspace, before);
});

void test('an edited start rejects an older remote stop and a previous tap never stops a sibling', () => {
  const s = initialState();
  const local = running(s, 'Reading', at(-1800000)),
    remote = running(s, 'Meeting', at(-900000), uid());
  const stop = command(s);
  assert.equal(stop.entryId, remote.id);
  remote.startedAt = at(-800000);
  assert.throws(() => applyWidgetRequest(s, stop), { code: 'timer.stale' });
  const current = command(s);
  remote.description = 'Updated by another device';
  applyWidgetRequest(s, current);
  applyWidgetRequest(s, current);
  assert.equal(
    s.workspace.entries.find((e) => e.id === remote.id).endedAt,
    current.at,
  );
  assert.equal(
    s.workspace.entries.find((e) => e.id === remote.id).description,
    'Updated by another device',
  );
  assert.equal(local.endedAt, null);
  assert.equal(card(s).entryId, local.id);
});

void test('template start is explicit, versioned and replay-safe after stop and deletion', () => {
  const s = initialState(),
    unbound = command(s);
  const template = bind(s);
  assert.throws(() => applyWidgetRequest(s, unbound), { code: 'timer.stale' });
  const idle = command(s);
  const other = running(s, 'Already running');
  applyWidgetRequest(s, idle);
  assert.equal(s.workspace.entries.length, 1);
  const launch = command(s, 1);
  assert.equal(launch.expectedIdle, false);
  assert.equal(launch.templateId, template.id);
  const changed = clone(s);
  changed.workspace.templates[0].updatedAt = at(-1000);
  assert.throws(() => applyWidgetRequest(changed, launch), {
    code: 'template.changed',
  });
  const deleted = clone(s);
  deleted.workspace.templates[0].deletedAt = at();
  assert.throws(() => applyWidgetRequest(deleted, launch), {
    code: 'template.changed',
  });
  const newer = clone(s);
  newer.revision++;
  assert.throws(() => applyWidgetRequest(newer, launch), {
    code: 'template.changed',
  });
  const unlinked = clone(s);
  unlinked.widgetSettings.shortcuts.boundTemplateId = null;
  assert.throws(() => applyWidgetRequest(unlinked, launch), {
    code: 'template.changed',
  });
  launch.at = at(-100000);
  applyWidgetRequest(s, launch);
  applyWidgetRequest(s, launch);
  const created = s.workspace.entries.find((e) => e.id === launch.id);
  assert.equal(created.description, template.description);
  assert.equal(created.startedAt, launch.at);
  assert.equal(created.planId, null);
  assert.equal(other.endedAt, null);
  assert.equal(s.workspace.entries.length, 2);
  const stop = command(s);
  applyWidgetRequest(s, stop);
  s.workspace.entries.find((e) => e.id === launch.id).deletedAt = at();
  const before = canonical(s);
  applyWidgetRequest(s, launch);
  assert.equal(canonical(s), before);
});

void test('background timer retries CAS and selects running exceptions without decoding historical bodies', () => {
  const s = initialState();
  const active = running(s, 'Long timer', '2012-06-01T11:11:11Z', uid());
  const old = running(s, 'Archive', '2016-01-01T01:00:00Z');
  old.endedAt = '2016-01-01T01:10:00Z';
  old.endTimeZone = 'UTC';
  running(s, 'Recent', at(-3600000));
  const snapshot = encodeDesktopState(s, null);
  const body = JSON.stringify(buildFileCatalog(s.workspace));
  const stop = command(s, 1);
  assert.equal(stop.entryId, active.id);
  let tries = 0;
  const call = (input) => {
    const op = JSON.parse(input);
    const value = (v) => JSON.stringify({ value: v });
    if (op.operation === 'catalog') {
      assert.equal(op.rebuild, false);
      return value({ stamp: 'stamp-' + tries, body });
    }
    if (op.operation === 'select') {
      assert.ok(op.selection.ids.includes(active.id));
      assert.ok(op.selection.ids.includes(stop.id));
      assert.ok(!op.selection.folders.includes('2012/06'));
      assert.ok(!op.selection.folders.includes('2016/01'));
      const files = Object.fromEntries(
        Object.entries(snapshot.files).filter(
          ([name]) => !name.endsWith(old.id + '.json'),
        ),
      );
      return value({ files, meta: snapshot.meta, version: 'version-' + tries });
    }
    assert.equal(op.operation, 'record');
    const patch = op.patch;
    assert.equal(patch.expected, 'version-' + tries);
    assert.equal(patch.stamp, 'stamp-' + tries);
    const changed = Object.keys(patch.files).filter((name) =>
      name.startsWith('entries/'),
    );
    assert.deepEqual(changed, ['entries/2012/06/' + active.id + '.json']);
    assert.equal(JSON.parse(patch.files[changed[0]]).endedAt, stop.at);
    assert.equal(patch.meta.revision, s.revision + 1);
    assert.equal(patch.meta.localRevision, (s.localRevision || 0) + 1);
    assert.ok(patch.meta.originals['entries/' + active.id]);
    return value(tries++ === 0 ? null : 'committed');
  };
  const result = recordWidgetTimer(call, stop, 'zh-CN', 'UTC');
  assert.equal(tries, 2);
  assert.equal(result.timers.total, 1);
  assert.equal(result.timers.rows[0].title, 'Recent');
});

void test('offline errors are localized, recoverable and never echo host error details', () => {
  for (const locale of ['zh-CN', 'en']) {
    const raw = timerBridge(
      () => {
        throw new Error('Private path and private description');
      },
      'null',
      locale,
      'UTC',
    );
    assert.doesNotMatch(raw, /Private|description/);
    const failure = JSON.parse(raw);
    assert.equal(failure.review, true);
    assert.equal(failure.code, 'storage.busy');
    assert.ok(failure.error);
  }
});

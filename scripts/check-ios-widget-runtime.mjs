import './test-core.mjs';
// Isolated native bridge check. No simulator, signing, account or user data.
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { initialState } from '../lib/local-state.ts';
import { encodeDesktopState } from '../lib/desktop-state.ts';
import { saveTemplate } from '../lib/activity-templates.ts';
import { dateKey, uid, addEntry } from '../lib/core.ts';
import { addHabit, ALL_WEEKDAYS } from '../lib/habits.ts';

const root = fileURLToPath(new URL('../', import.meta.url));
function run(command, args) {
  const result = spawnSync(command, args, { cwd: root, stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.signal)
    throw new Error('Widget check interrupted by ' + result.signal);
  if (result.status !== 0) process.exit(result.status ?? 1);
}
const output = await mkdtemp(join(tmpdir(), 'lifelog-widget-runtime-'));
const state = initialState();
// Keep the habit action and rendered day aligned on hosts in other zones.
state.workspace.preferences.timezoneMode = 'fixed';
state.workspace.preferences.fixedTimeZone = 'Asia/Shanghai';
addHabit(
  state.workspace,
  {
    name: 'Water',
    kind: 'quantity',
    startDate: dateKey(Date.now(), 'Asia/Shanghai'),
    step: 250,
    unit: 'ml',
    goal: {
      period: 'day',
      target: 2000,
      weekdays: ALL_WEEKDAYS,
      daysPerWeek: null,
    },
  },
  state.deviceId,
);
const habit = state.workspace.habits[0];
addEntry(
  state.workspace,
  {
    startedAt: '2012-01-01T05:00:00Z',
    endedAt: '2012-01-01T05:40:00Z',
    timeZone: 'UTC',
    description: 'Archive',
  },
  state.deviceId,
);
const bound = saveTemplate(state.workspace, state, {
  name: 'Synthetic template',
  description: 'Synthetic activity',
  categoryId: state.workspace.categories[0].id,
  projectId: null,
  taskId: null,
  habitId: null,
  tagIds: [],
});
state.widgetSettings = {
  shortcuts: {
    workspaceId: state.workspace.manifest.workspaceId,
    pinnedTemplates: [],
    pinnedTimers: [],
    hiddenSuggestions: [],
    boundTemplateId: bound.id,
  },
};
await writeFile(
  join(output, 'fixture.json'),
  JSON.stringify({
    snapshot: encodeDesktopState(state, null),
    archive: 'entries/2012/01/01.json',
    request: {
      id: uid(),
      workspaceId: state.workspace.manifest.workspaceId,
      habitId: habit.id,
      habitUpdatedAt: habit.updatedAt,
      kind: 'habit-increment',
      timeZone: 'Asia/Shanghai',
      at: new Date().toISOString(),
    },
  }),
);
run(process.execPath, ['scripts/build-ios-widget.mjs']);
run('cargo', [
  'build',
  '--manifest-path',
  'native/ios-widget-store/Cargo.toml',
  '--release',
  '--locked',
  '--offline',
]);
run('xcrun', [
  'swiftc',
  ...(process.argv.includes('--benchmark') ? ['-O'] : []),
  '-D',
  'WIDGET_RUNTIME_CHECK',
  '-parse-as-library',
  'native/ios/Sources/WidgetHost.swift',
  'native/ios-widgets/WidgetRuntime.swift',
  'native/ios-widgets/RuntimeCheck.swift',
  '-L',
  'native/ios-widget-store/target/release',
  '-llifelog_ios_widget_store',
  '-framework',
  'JavaScriptCore',
  '-framework',
  'WidgetKit',
  '-o',
  join(output, 'check'),
]);
run(join(output, 'check'), [
  join(output, 'data'),
  join(root, 'src-tauri/gen/apple/WidgetSupport/widget-runtime.js'),
  join(output, 'fixture.json'),
]);

// Opt in to measuring a disposable workspace with up to 50,000 entries.
if (process.argv.includes('--benchmark')) {
  const { measureRecordingFiles } =
    await import('./fixtures/recording-files.mjs');
  const script = join(
    root,
    'src-tauri/gen/apple/WidgetSupport/widget-runtime.js',
  );
  for (const count of [1000, 10000, 50000]) {
    const summary = await measureRecordingFiles(
      count,
      10,
      ({ scratch, samples }) => {
        const result = spawnSync(
          join(output, 'check'),
          [scratch, script, '--benchmark', String(samples)],
          { encoding: 'utf8', timeout: 240000 },
        );
        if (result.error) throw result.error;
        if (result.status !== 0)
          throw new Error(
            'Native widget benchmark failed: ' +
              (result.signal || result.status),
          );
        return JSON.parse(result.stdout);
      },
    );
    console.log(JSON.stringify(summary));
  }
}
if (process.argv.includes('--keep'))
  console.log(`Synthetic native check files: ${output}`);
else await rm(output, { recursive: true, force: true });

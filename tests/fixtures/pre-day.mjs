import { initialState } from '../../lib/local-state.ts';
import {
  addEntry,
  updateEntry,
  toFiles,
  encodeDataFile,
  clone,
} from '../../lib/core.ts';
import { DAY_FEATURE } from '../../lib/entry-path.ts';
import { addTask } from '../../lib/tasks.ts';

// The physical folder intentionally differs from the actual start month.
export function beforeDayFiles() {
  const { workspace: w, deviceId } = initialState();
  const task = addTask(w, { title: 'sample' }, deviceId);
  const create = (startedAt, endedAt) =>
    addEntry(
      w,
      {
        startedAt,
        endedAt,
        timeZone: 'Asia/Shanghai',
        description: 'sample',
        taskId: task.id,
        tags: ['synthetic'],
      },
      deviceId,
    );
  create('2026-04-30T16:00:00Z', '2026-04-30T16:30:00Z');
  const removed = create('2026-04-30T23:50:00Z', '2026-05-01T00:45:00Z');
  updateEntry(w, removed.id, { deletedAt: '2026-05-08T00:00:00Z' });
  create('2026-05-01T06:00:00Z', null);
  const files = toFiles({ ...w, entries: [] });
  w.manifest.requiredFeatures = w.manifest.requiredFeatures.filter(
    (v) => v !== DAY_FEATURE,
  );
  files['manifest.json'] = encodeDataFile(w.manifest);
  const baseline = clone(w);
  updateEntry(w, w.entries[0].id, { description: 'offline' });
  for (const entry of w.entries)
    files['entries/2026/06/' + entry.id + '.json'] = encodeDataFile(entry);
  const meta = {
    version: 1,
    deviceId,
    revision: 7,
    localRevision: 3,
    baseline,
    baselineHead: 'old',
    remote: { url: 'https://github.com/example/fixture.git', branch: 'main' },
    autoSync: true,
    conflicts: [],
  };
  return {
    workspace: w,
    snapshot: { files, meta, version: 'old-layout', format: 1, path: '' },
  };
}

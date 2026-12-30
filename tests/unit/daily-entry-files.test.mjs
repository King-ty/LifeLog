import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addEntry,
  clone,
  fromFiles,
  toFiles,
  updateEntry,
} from '../../lib/core.ts';
import { DAY_FEATURE, entryPath } from '../../lib/entry-path.ts';
import { initialState } from '../../lib/local-state.ts';
import {
  buildFileCatalog,
  entryPatch,
  monthCatalogs,
} from '../../lib/file-entries.ts';
import { readFileIndex } from '../../lib/monthly-index.ts';
import { archiveBlob, readArchive } from '../../lib/archive-backup.ts';

function add(w, date, description = 'sample') {
  return addEntry(
    w,
    {
      startedAt: date + 'T04:00:00Z',
      endedAt: date + 'T04:01:02Z',
      timeZone: 'Asia/Shanghai',
      description,
    },
    'sample-device',
  );
}

void test('one busy UTC day remains one canonical JSON array through a ZIP round trip', async () => {
  const state = initialState(),
    w = state.workspace;
  const sample = add(w, '2024-02-29');
  w.entries = Array.from({ length: 2049 }, (_, i) => ({
    ...sample,
    id: 'sample-row-' + (2049 - i),
    description: 'Synthetic body '.repeat(42),
  }));
  w.entries[0].deletedAt = sample.updatedAt;
  w.entries[1].endedAt = w.entries[1].endTimeZone = null;
  w.entries[1].source = 'timer';
  w.entries[2].endedAt = '2024-03-03T01:16:12Z';
  const path = 'entries/2024/02/29.json';
  const files = toFiles(w);
  assert.deepEqual(
    Object.keys(files).filter((p) => p.startsWith('entries/')),
    [path],
  );
  assert(Buffer.byteLength(files[path]) > 1024 * 1024);
  const lines = files[path].trimEnd().split('\n');
  assert.equal(lines.length, w.entries.length + 2);
  const edited = clone(w);
  updateEntry(edited, edited.entries[42].id, {
    description: 'New line\n第二行',
  });
  const next = toFiles(edited)[path].trimEnd().split('\n');
  assert.equal(next.length, lines.length);
  assert.equal(next.filter((line, i) => line !== lines[i]).length, 1);
  assert.equal(w.entries[0].id, 'sample-row-2049');
  assert.deepEqual(
    JSON.parse(files[path]).map((e) => e.id),
    w.entries.map((e) => e.id).sort(),
  );
  w.entries.reverse();
  assert.equal(toFiles(w)[path], files[path]);
  assert.deepEqual(toFiles(fromFiles(files)), files);
  assert.deepEqual(
    toFiles((await readArchive(await archiveBlob(state))).workspace),
    files,
  );
  const catalog = buildFileCatalog(w);
  assert.equal(catalog.counts['2024/02'][28], 2049);
  assert.equal(Object.keys(catalog.exceptions).length, 2);
  assert.equal(
    JSON.parse(monthCatalogs(catalog, ['2024/02'])['2024/02']).members['29']
      .length,
    2049,
  );
});

void test('a damaged day, legacy declaration or duplicate ID across checkpoints cannot be published', async () => {
  const w = initialState().workspace;
  const reference = toFiles(w);
  const first = add(w, '2024-02-29'),
    second = add(w, '2024-03-01');
  const invalid = clone(w);
  invalid.manifest.requiredFeatures = invalid.manifest.requiredFeatures.filter(
    (f) => f !== DAY_FEATURE,
  );
  assert.throws(() => toFiles(invalid), { code: 'storage.entryDay' });
  assert.throws(() => entryPath({ ...first, id: 123456789 }), {
    code: 'storage.entryDay',
  });
  const files = toFiles(w);
  const firstDay = entryPath(first);
  const secondDay = entryPath(second);
  files[firstDay] = JSON.stringify([{ ...first, id: second.id }]);
  assert.throws(() => fromFiles(files));
  const march = monthCatalogs(buildFileCatalog(w), ['2024/03'])['2024/03'];
  await assert.rejects(
    readFileIndex(
      {
        stamp: 'snapshot',
        repair: {
          files: reference,
          months: {
            '2024/02': { stamp: 'older' },
            '2024/03': { stamp: 'saved', body: march },
          },
        },
      },
      new Set(),
      async (request) => {
        assert.equal(request.operation, 'indexPage');
        assert.equal(request.args.month, '2024/02');
        return { files: { [firstDay]: files[firstDay] }, more: false };
      },
    ),
    { code: 'storage.journal' },
  );
  assert.throws(() => fromFiles({ ...files, [secondDay]: '{}' }), {
    code: 'storage.entryDay',
  });
});

void test('a partially loaded day cannot overwrite its missing siblings', () => {
  const w = initialState().workspace;
  add(w, '2024-06-01');
  add(w, '2024-06-01');
  const index = buildFileCatalog(w);
  const incomplete = clone(w);
  incomplete.entries.pop();
  const next = clone(incomplete);
  updateEntry(next, next.entries[0].id, { description: 'partial' });
  assert.throws(() => entryPatch(index, incomplete, next), {
    code: 'entryEdit.changed',
  });
  const dropped = clone(w);
  dropped.entries.pop();
  assert.throws(() => entryPatch(index, w, dropped), {
    code: 'entryEdit.changed',
  });
});

// Only the explicit directory converter may read a pre-day merge base.
// Verify the stored digest *before* replacing it. The prior Git tip points
// to a different tree layout, so it can no longer authorize a delta push.
import { encodeDataFile, toFiles, validateWorkspace } from '../lib/core.ts';
import { DAY_FEATURE, entryPath } from '../lib/entry-path.ts';
import {
  compactBase,
  compactRecovery,
  expandBase,
  sparse,
} from '../lib/merge-base.ts';
import { fileBaseVersion } from '../lib/file-base-version.ts';
import { AppError } from '../lib/errors.ts';

function daily(manifest) {
  return {
    ...manifest,
    requiredFeatures: [...manifest.requiredFeatures, DAY_FEATURE],
  };
}
function legacy(workspace) {
  const { manifest } = workspace;
  return {
    ...workspace,
    manifest: {
      ...manifest,
      requiredFeatures: manifest.requiredFeatures.filter(
        (f) => f !== DAY_FEATURE,
      ),
    },
  };
}

// Reproduce the previous file client's monthly counters only for this
// offline check. A regular CLI base uses the logical workspace checksum.
function priorVersion(base, expected) {
  const old = legacy(base);
  if (!expected.startsWith('file-months-v1:'))
    return compactBase(old, old).checksum;
  const groups = new Map();
  function mark(input, h = 2166136261) {
    for (let i = 0; i < input.length; i++)
      h = Math.imul(h ^ input.charCodeAt(i), 16777619);
    return h >>> 0;
  }
  function add(folder, path, body) {
    const [n, size, hash] = groups.get(folder) ?? [0, 0, 2166136261];
    groups.set(folder, [
      n + 1,
      size + Buffer.byteLength(body),
      mark(body, mark(path + '\n', hash)),
    ]);
  }
  const files = toFiles({ ...base, entries: [] });
  files['manifest.json'] = encodeDataFile(old.manifest);
  for (const path of Object.keys(files).sort())
    add('catalog', path, files[path]);
  const ordered = [...old.entries].sort((a, b) =>
    a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
  );
  for (const entry of ordered) {
    const month = entryPath(entry).slice(8, 15);
    add(
      month,
      'entries/' + month + '/' + entry.id + '.json',
      encodeDataFile(entry),
    );
  }
  const body = JSON.stringify(
    [...groups].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
  );
  return 'file-months-v1:' + mark(body) + ':' + body;
}

export function convertLocalBase(meta, workspace, rollback) {
  const converted = { ...meta };
  const stored = meta.baseline;
  delete converted.baselineLocations;
  if (!stored) return converted;
  let base;
  if (rollback) base = expandBase(workspace, stored);
  else if (!sparse(stored))
    base = validateWorkspace({ ...stored, manifest: daily(stored.manifest) });
  else {
    const originals = { ...stored.originals };
    if (originals.manifest) originals.manifest = daily(originals.manifest);
    base = expandBase(workspace, { ...stored, originals }, priorVersion);
  }
  if (base.manifest.workspaceId !== workspace.manifest.workspaceId)
    throw new AppError('sync.baseInvalid');
  converted.baselineHead = null;
  converted.baseline = base;
  if (rollback) {
    converted.baseline = compactBase(legacy(workspace), legacy(base));
  } else {
    compactRecovery(workspace, converted, fileBaseVersion, 'by-id');
  }
  return converted;
}

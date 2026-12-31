// Only an explicit conversion may read a pre-day merge base.
// Verify the stored digest *before* replacing it. The prior Git tip points
// to a different tree layout, so it can no longer authorize a delta push.
import {
  encodeDataFile,
  toFiles,
  validateWorkspace,
  type Workspace,
} from './core.ts';
import { DAY_FEATURE, entryPath } from './entry-path.ts';
import {
  compactBase,
  compactRecovery,
  expandBase,
  sparse,
} from './merge-base.ts';
import { fileBaseVersion } from './file-base-version.ts';
import { AppError } from './errors.ts';

function daily(manifest: Workspace['manifest']) {
  if (
    !Array.isArray(manifest?.requiredFeatures) ||
    manifest.requiredFeatures.includes(DAY_FEATURE)
  )
    throw new AppError('sync.baseInvalid');
  return {
    ...manifest,
    requiredFeatures: [...manifest.requiredFeatures, DAY_FEATURE],
  };
}
function legacy(workspace: Workspace) {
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
function priorVersion(base: Workspace, expected: string) {
  const old = legacy(base);
  if (!expected.startsWith('file-months-v1:'))
    return compactBase(old, old).checksum;
  const groups = new Map<string, [number, number, number]>();
  const encoder = new TextEncoder();
  function mark(input: string, h = 2166136261) {
    for (let i = 0; i < input.length; i++)
      h = Math.imul(h ^ input.charCodeAt(i), 16777619);
    return h >>> 0;
  }
  function add(folder: string, path: string, body: string) {
    const [n, size, hash] = groups.get(folder) ?? [0, 0, 2166136261];
    groups.set(folder, [
      n + 1,
      size + encoder.encode(body).byteLength,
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

export function convertLocalBase(
  meta: Record<string, unknown>,
  workspace: Workspace,
  rollback: unknown = null,
) {
  const converted = { ...meta };
  const stored = meta.baseline;
  delete converted.baselineLocations;
  if (!stored) return converted;
  let base;
  if (rollback) base = expandBase(workspace, stored);
  else if (!sparse(stored))
    base = validateWorkspace({
      ...stored,
      manifest: daily((stored as Workspace).manifest),
    });
  else {
    const originals = { ...stored.originals };
    if (originals.manifest)
      originals.manifest = daily(originals.manifest as Workspace['manifest']);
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

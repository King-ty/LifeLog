import { createHash } from 'node:crypto';
import {
  appendFile,
  mkdir,
  readFile,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
import { join } from 'node:path';
import { BATCH_BYTES, initialWindow } from '../../../lib/sync-batches.ts';
import {
  budgetedBodies,
  SYNC_CACHE_BYTES,
  type SyncCache,
} from '../../../lib/platform/sync-cache.ts';

type StagedBlob = [string, string];

const byteLength = (text: string) => Buffer.byteLength(text, 'utf8');
const scopeFile = (dir: string, scope: string) =>
  join(
    dir,
    'download-' +
      createHash('sha256').update(scope).digest('hex').slice(0, 32) +
      '.jsonl',
  );
async function writeAtomic(path: string, body: string) {
  const tmp = `${path}.${process.pid}.tmp`;
  await writeFile(tmp, body, { mode: 0o600 });
  await rename(tmp, path);
}

/** Disposable sync cache for headless runs: blob bodies stay in memory (the
 * native Git cache owns offline reuse), while first-download checkpoints and
 * tree-version summaries persist in `dir` so interrupted downloads resume. */
export function createFileSyncCache(dir: string) {
  let snapshot: (SyncCache & { bytes: number }) | null = null;
  const staged = new Map<string, Set<string>>();
  const ensured = () => mkdir(dir, { recursive: true });
  const loadStaged = async (file: string) => {
    const cached = staged.get(file);
    if (cached) return cached;
    const ids = new Set<string>();
    const body = await readFile(file, 'utf8').catch(() => '');
    for (const line of body.split('\n')) {
      if (!line) continue;
      try {
        const row = JSON.parse(line);
        if (Array.isArray(row) && typeof row[0] === 'string') ids.add(row[0]);
      } catch {
        /* Ignore a torn trailing line; verified rows are re-fetched. */
      }
    }
    staged.set(file, ids);
    return ids;
  };
  const cache = {
    async bodyBytes(): Promise<number | null> {
      return snapshot?.bytes ?? 0;
    },
    async *downloadPages(scope: string): AsyncGenerator<StagedBlob[]> {
      let rows: StagedBlob[];
      try {
        rows = [];
        for (const line of (
          await readFile(scopeFile(dir, scope), 'utf8')
        ).split('\n')) {
          if (!line) continue;
          let r: unknown;
          try {
            r = JSON.parse(line);
          } catch {
            continue;
          }
          if (
            Array.isArray(r) &&
            r.length === 2 &&
            typeof r[0] === 'string' &&
            typeof r[1] === 'string'
          )
            rows.push(r as StagedBlob);
        }
        rows.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
      } catch {
        return;
      }
      const limit = Math.min(initialWindow(), 64);
      let index = 0;
      while (index < rows.length) {
        const page: StagedBlob[] = [];
        let bytes = 0;
        while (index < rows.length && page.length < limit) {
          const row = rows[index];
          const size = byteLength(row[1]);
          if (page.length && bytes + size > BATCH_BYTES) break;
          bytes += size;
          page.push(row);
          index++;
        }
        if (!page.length) return;
        yield page;
      }
    },
    async download(scope: string): Promise<StagedBlob[]> {
      const rows: StagedBlob[] = [];
      for await (const page of cache.downloadPages(scope)) rows.push(...page);
      return rows;
    },
    async stage(scope: string, rows: StagedBlob[]): Promise<boolean> {
      if (!rows.length) return true;
      try {
        await ensured();
        const file = scopeFile(dir, scope);
        const existing = await loadStaged(file);
        const fresh = rows.filter(([id]) => !existing.has(id));
        if (fresh.length) {
          await appendFile(
            file,
            fresh.map((r) => JSON.stringify(r) + '\n').join(''),
            { mode: 0o600 },
          );
          for (const [id] of fresh) existing.add(id);
        }
        return true;
      } catch {
        return false;
      }
    },
    async finishDownload(scope: string): Promise<void> {
      const file = scopeFile(dir, scope);
      staged.delete(file);
      await rm(file, { force: true }).catch(() => {});
    },
    async versions(): Promise<{ body: string; checksum: string } | null> {
      try {
        return JSON.parse(
          await readFile(join(dir, 'tree-versions.json'), 'utf8'),
        );
      } catch {
        return null;
      }
    },
    async saveVersions(value: { body: string; checksum: string }) {
      try {
        await ensured();
        await writeAtomic(
          join(dir, 'tree-versions.json'),
          JSON.stringify(value),
        );
      } catch {
        /* A full walk remains safe. */
      }
    },
    async read(): Promise<SyncCache | null> {
      return snapshot
        ? { key: snapshot.key, blobs: snapshot.blobs.map((b) => [...b]) }
        : null;
    },
    async clearBodies(): Promise<void> {
      snapshot = null;
    },
    async write(value: SyncCache): Promise<StagedBlob[]> {
      const blobs = budgetedBodies(value.blobs);
      const bytes = Math.min(
        SYNC_CACHE_BYTES,
        blobs.reduce((n, [, body]) => n + byteLength(body), 0),
      );
      snapshot = blobs.length ? { key: value.key, blobs, bytes } : null;
      return blobs;
    },
  };
  return cache;
}

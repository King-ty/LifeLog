import type { GitCommit } from './github-snapshot.ts';
import type { Flight } from './local-state.ts';
import { SyncError } from './sync-error.ts';

type Search = {
  head: string;
  flight: Pick<Flight, 'expectedHead' | 'batchId'>;
  connectionKey: string;
  connectionRevision: number;
  workspaceId: string;
  read: (id: string) => Promise<Pick<GitCommit, 'message' | 'parents'>>;
};

const MAX_COMMITS_PER_ATTEMPT = 100;

// Keep one verified first-parent interval in memory. Restarting rechecks it.
// Neither credentials nor commit bodies are retained.
let checked: { key: string; head: string; next: string } | undefined;

// Return the accepted commit, or null only after reaching the pre-upload head.
export async function findReceipt({
  head,
  flight,
  connectionKey,
  connectionRevision,
  workspaceId,
  read,
}: Search): Promise<string | null> {
  const { batchId, expectedHead } = flight;
  const key = JSON.stringify([
    connectionKey,
    connectionRevision,
    workspaceId,
    batchId,
    expectedHead,
  ]);
  const previous = checked?.key === key ? checked : undefined;
  const seen = new Set<string>();
  let cursor = head;
  for (;;) {
    // Even if a branch advances, we can reuse a segment only after the
    // current lineage reaches its exact tip. A rewrite must be checked afresh.
    if (cursor === previous?.head) cursor = previous.next;
    if (!cursor || seen.has(cursor))
      throw new Error(
        '上次提交结果尚无法确认；已保留本地数据，请勿重复提交，先检查仓库历史',
      );
    if (typeof cursor !== 'string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(cursor))
      throw new SyncError('sync.invalidSnapshot', 'blocked');
    if (cursor === expectedHead) {
      checked = undefined;
      return null;
    }
    if (seen.size === MAX_COMMITS_PER_ATTEMPT) {
      checked = { key, head, next: cursor };
      throw new SyncError('sync.publishUncertain', 'retry');
    }
    seen.add(cursor);
    const commit = await read(cursor);
    if (
      commit.message
        .split(/\r?\n/)
        .some((line) => line.trim() === 'TimeFlow-Batch: ' + batchId)
    ) {
      checked = undefined;
      return cursor;
    }
    if (!expectedHead && commit.parents?.length === 0) {
      checked = undefined;
      return null;
    }
    cursor = commit.parents?.[0]?.sha ?? '';
  }
}

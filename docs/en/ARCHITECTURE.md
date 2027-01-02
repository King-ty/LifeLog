**[简体中文](../zh-CN/ARCHITECTURE.md)**

# Architecture and data model

[Portable Rust core](RUST.md) describes the current migration boundary and compatibility checks.

## Layers

The [React shell](../../components/timeflow-app.tsx) loads workspaces on demand. Hooks coordinate timers, edits, filters, analytics and repository connections. The [Rust core](../../native/core/src/lib.rs) evaluates rules on supplied values. Graphical clients call compiled WebAssembly through TypeScript adapters. The packaged CLI links the same core directly. The [platform layer](../../lib/platform/index.ts) controls access to native services.

Web uses IndexedDB at the site's origin. Desktop and CLI share file locks, compare-and-swap checks and a recovery journal. Mobile apps use platform sandboxes. See [widgets](WIDGETS.md) for separate extension processes.

### Agents and the CLI

The [skill](AGENT-SKILL.md) translates a request into [local CLI calls](AGENT-CLI.md) without a persistent MCP service. It asks before proactive suggestions, ambiguous times and overlaps. `help` opens no data. `context` returns a local workspace handle. Queries and previews share the app's time rules. After authorization the caller submits the unchanged preview. The CLI rechecks identity and version. A stale target requires a fresh query, preview and confirmation.

Results and receipts commit together. After a lost response, look up the original request ID or retry the identical request. Only the latest 128 successful requests have local receipts. After switching devices or restoring, verify by record ID. Other devices receive records through sync. See [device tests in Chinese](../testing/ACCEPTANCE.md).

## Open data

The graphical client exports ZIP archives. The archive's `manifest.json` declares `format: "timeflow-backup"` and `version: 2`, with byte counts, row counts and SHA-256 per chunk. The `catalog.json` file describes the workspace and recovery state. Chunks retain original positions and data. Entries are grouped by UTC start month. Restore validates and stages the data, compares it, rechecks the workspace version and commits a replacement transaction. The graphical client rejects legacy single JSON backups. Headless CLI backup helpers follow the same format and restore checks: restore previews use batched `r2-` summary codes (legacy full-document hash codes are unsupported), and legacy JSON backups (format v1) are converted via `convert-backup` (streaming entries through local disk spools rather than loading them into memory) instead of being imported directly. The shared-backend `lifelog` CLI (`cli/lifelog.mjs`, with command modules in `cli/shell/`) uses only this host (its earlier system-Git shell and per-file sync loops were removed); non-replace ZIP imports keep the shared merge contract (same workspace identity, verified archive header before any write), cross-process agent applies serialize on the host workspace lock so retries replay receipts, and local/direct Git backups carry one-way hashed linkage keys (accepted by `portableKey`, never leaking paths or URLs) for verified progress resumption. Recording commits accept diffs for all shared data collections under the same `data_path`/journal validation (deletions never target identity files), short record IDs resolve via local month ID lists, and conversion preserves the source backup's own export timestamp so cross-process snapshot review codes stay deterministic.

The repository root contains `manifest.json` with `format: "timelog"` and `preferences.json`. The [serializer](../../lib/core.ts) maps collections to `categories`, `tags`, `entries`, `tasks`, `plans`, `plan-series`, `notes`, `projects`, `project-budgets`, `habits`, `habit-logs` and `templates`. The first saved `templates/<id>.json` declares `activity-templates-v1`. Older clients must support that feature before sharing the workspace. The LifeLog rename retained application and storage identities.

Entities have stable IDs, timestamps and deletion markers. Removing a file by hand can fail integrity checks. Delete through the app or CLI to propagate tombstones. Device preferences and credentials live outside the workspace. Exports and Git data files exclude tokens.

The `entry-days-v1` feature declares UTC day files. Each `entries/YYYY/MM/DD.json` contains a nonempty array ordered by stable ID, one record per line with embedded newlines escaped. The actual `startedAt` determines the file. Backfilled entries, overnight timers and tombstones each occur once. There is no entry count threshold. A move across UTC days rewrites both files and removes an empty source in one transaction. Display zones never move files. Normal reads and writes reject mixed and legacy formats. See the [upgrade guide](INSTALL.md).

The startup check runs before normal reads, credentials and sync. Only the conversion path interprets old entry files. Web checks the existing database without requesting a version bump. Approval writes the recovery copy, entries, indexes and merge base in one IndexedDB transaction. File clients lock and recheck the source version, save the old snapshot outside the tracked tree and guard journal replay against external edits. HarmonyOS publishes a new generation after writing its files. The prior head and upload approval cannot authorize a delta for the new layout.

A remote upgrade requires manual confirmation of a complete immutable tree. The commit changes the manifest and entry paths only. Native Git and GitHub guard the branch tip, even for staged uploads. Gitee API file guards alone are insufficient. The next read uses the actual branch tip and goes through normal merge and upload review.

## Everyday reads and writes

Startup prioritizes the last 36 hours and running timers, then fills recent history while idle. A date range in the display zone maps to a UTC interval plus earlier entries that overlap it. Web keeps records by ID with month, end and UTC start-day indexes and assembles day files for sync. An edit touches the relevant records, links, indexes and sync metadata. CLI and widget writes recheck the version to avoid overwriting concurrent changes.

### Durable file updates

For initial sync and restore, the desktop, Android, iOS and CLI writer holds a lock, persists the full operation in `.timeflow-local/transaction.json`, validates paths and migration conditions and batches changed files. Timer edits and moves still confirm individual files. Web uses IndexedDB transactions. HarmonyOS uses immutable files and manifests.

[Native storage](../../native/store/src/journal_files.rs) prepares up to 128 temporary files in one directory. Apple targets call `fsync` per file and request a [device cache flush](https://developer.apple.com/library/archive/documentation/System/Conceptual/ManPages_iPhoneOS/man2/fsync.2.html) via [Rust](https://doc.rust-lang.org/stable/src/std/sys/fs/unix.rs.html) at the batch boundary. Other platforms call `sync_all` per file with at most four concurrent preparations. Replacements proceed in order after the group is ready. Both native hosts and the shared-backend CLI confirm affected directories from children to parents where supported, write local state, then remove the journal.

Opening under lock first recovers pending work. Temporary filenames use the first 32 hex digits of the original journal's SHA-256 so either writer can resume. Unexpected links or directories leave the journal intact. Already replaced or deleted files still require directory confirmation. Recovery protects clients following the shared protocol. External readers can see intermediate file replacements.

### Monthly index

Desktop, Android, iOS and the CLI keep `entry-catalog.json` and `entry-months/YYYY-MM.json` under `.timeflow-local/`. HarmonyOS tracks month changes by immutable file identity. These rebuildable indexes stay out of Git. The catalog summarizes daily and monthly counts, spanning intervals and open timers. Monthly records provide detailed lookup by day and ID.

- Startup validates the catalog before selecting a range. Edits refresh affected months and the catalog. A cross-month move updates both months.
- During initial sync and restore, native clients compute indexes while serializing actual paths. They persist updated indexes under the lock after validating and committing the workspace. Retries recompute them. Web updates indexes in the same IndexedDB transaction.
- A damaged catalog reuses valid month indexes. Only missing, damaged or stale months need record reads. Files edited in place may leave directory timestamps unchanged. Interval checks can detect this on later reads.
- A full rebuild runs newest first, up to eight day files and usually 1 MiB per batch. An oversized day occupies its own batch. Completed months survive restart. Memory holds summaries, necessary IDs and the current batch. Total work still grows with history. HarmonyOS may read its older monolithic workspace once during conversion.
- The UI shows progress. Writes to the main workspace wait until all open and spanning entries have been located and the version checked. Concurrent writes trigger revalidation. Cache failures cannot undo committed data.

Full export, global search and complete merges may still read all records. Cache eviction retains downloaded records, unsynced edits, tombstones, merge bases, conflicts and backups.

### Temporary timers

While waiting for recent history, a restore or index repair, a [temporary timer](../../components/temporary-timer.tsx) saves its stable ID, times and zones in a [separate local store](../../lib/platform/temporary-timers.ts). IndexedDB transactions isolate these writes. Web Locks prevent another window from adopting them during preview where supported. A short stop retains its original tap time for review.

[Adoption](../../lib/temporary-timers.ts) checks just those IDs and running entries. It targets the restored offline workspace on success or the original workspace after cancellation. The first write attempt pins the destination. Removal follows commit. Retrying preserves an existing ID even after edits, moves or deletion. Existing timers continue running.

## Plans and elapsed time

Tasks may be untimed, date-only or timed. Planned times, deadlines and reminders are independent. An event occupies an interval. Stopping a timer leaves task completion to the user. Projects aggregate effort and budgets. Duration habits reuse real entries.

Store instants with IANA time zones. Recurrence expands in the creation zone. Views use the selected or device zone, a 24-hour clock and Monday as the first weekday. Reports split intervals at local day boundaries. Sum elapsed time before rounding to minutes. Timers show seconds from the original start. Durations under 60 seconds require a choice to continue, keep or discard. Flag device differences over a minute. Allow editing both endpoints if the end precedes the start, and reject negative durations.

Switching ends the selected timer and starts the next at one instant in one transaction. Parallel starts leave other timers running. Widgets target a workspace, ID and original start. Templates reuse valid links, categories and tags but create a new interval and ID. Pins, layout, recommendations and privacy options stay local.

Total effort sums intervals. Coverage measures their union. Gaps derive from coverage. Overlap counts each instant with two or more activities once. Final statistics exclude deleted, running and conflict-blocked entries. Tags and parallel categories can count the same elapsed time more than once.

## Sync and recovery

Save locally first. Automatic sync requests immediate work on start, stop and switch. Other edits wait for one second of quiet or ten seconds of continuous edits. Check on foreground and reconnection. Poll every minute while timing and every five minutes when idle. Background polling pauses. Edits during upload go into the next batch.

Web uses GitHub or Gitee APIs. Installed clients call the [native interface](../../lib/platform/native-git.ts) and [shared Git module](../../native/git-cache/src/lib.rs). The [packaged CLI](../../native/cli-host/src/standalone/main.rs) runs the [Rust commands](../../native/cli-host/src/standalone/commands/mod.rs) directly. The [checkout launcher](../../cli/lifelog.mjs) runs a debug build of that executable. The [former CLI](../../legacy/cli/main.mjs) and [RPC entry](../../native/cli-host/src/main.rs) are available for tests only. The two implementations call the same [Rust handler](../../native/cli-host/src/lib.rs) for the [file store](../../native/store/src/lib.rs), Git transport, keychain credentials scoped by workspace path and ZIP staging. Download checkpoints in the disposable cache let the first sync resume after interruption.

Desktop clients can also target a local Git repository folder or a direct Git URL (SSH agent or Git credential helpers) through the same orchestrator, without tokens; local folders are picked on desktop only (mobile/HarmonyOS document URIs are sandboxed) and SSH is compiled into desktop builds. Direct and local targets never fall back to hosting APIs, require confirmation before initializing an empty folder (as a bare repository), refuse foreign or non-empty non-repository folders, preserve user files, and update non-bare checkouts by atomic ref compare-and-swap without running repository hooks. The first fetch has depth 1. It still includes all years in the current tree. Subsequent fetches are incremental. Validate shared metadata and recent entries first, then fill older months in batches. Missing ranges cannot prove a deletion. Full backup requires complete history.

Merge by stable ID even when transferring day files. Gather unchanged records for every affected day before upload and check both days on moves. File clients use month digests. Web reads through its day index in the transaction.

With a clean local copy, [incoming records](../../lib/entry-pull.ts) can update just the affected days. Native Git compares the two trees and skips identical directories even after a cold start. API clients reuse the last verified inventory when available. Check the original day hashes and the local revision before replacing any rows. Update entries, indexes and the common version together. The number of changed days or IDs does not decide whether to scan the full workspace. Use three-way reconciliation if incoming day content exceeds 64 MiB, the catalog changed, a local edit intervened or the proof is incomplete. This byte budget applies to the incoming changes and places no limit on the number of records per day.

Git and API paths share object IDs and a merge base. Visibility checks still use provider APIs. If Git reads fail, fetch the same objects via API. Persist a batch and expected head before pushing a locally built tree. Re-read and merge a changed branch. Fall back to API writes only when no remote update could have started. Verify uncertain commits before retry.

[Receipt recovery](../../lib/receipt-history.ts) follows first parents for up to 100 new commits per sync. Read missing parent IDs from commit headers and query the provider beyond the shallow boundary. Keep pending edits while unresolved. One in-memory checked range may be skipped only when its start is encountered again from the latest head. Rewrites and restarts cannot blindly reuse an old cursor. This limit applies to commits, not records.

Clearing the Git cache removes temporary content and managed clones. The next sync starts shallow. Use `node --experimental-strip-types scripts/verify-native-git.mjs` to exercise local Git HTTP and simulated provider APIs against the same temporary repository.

[Local batching](../../lib/sync-batches.ts) remembers one device-local batch size, initially 64. Parsing, validation and merge time drive gradual increases or halving above 12 ms. Network, storage and yielding are excluded. Target 512 KiB per batch. An oversized JSON object runs alone. Single reads are capped at 64 MiB and GitHub staging items at 16 MiB. Provider limits still apply.

The graphical client imposes no workspace-wide file or byte threshold. Initial download verifies IDs and checkpoints after storage commits. Resume rechecks the branch and saved objects. GitHub staging becomes visible with the final branch update. Web persists progress without rewriting the whole pending payload. Full merges still require space for the workspace and common version. Test with `node --expose-gc --experimental-strip-types scripts/verify-sync-capacity.mjs` on synthetic data.

### Recording during first download

[Live sync](../../lib/history-live.ts) uses the existing lock and scheduling rules. Check the full inventory before reading metadata, recent entries and affected days. Only IDs with known bases or newly created during download can upload early. Defer uncertain moves and conflicts. Keep tombstones. A receipt advances only confirmed data. Retain the history cursor, backup restriction and pending work until resolved. Recheck the branch on completion. Manual mode initiates no extra timer sync.

### Bounded first downloads and restores

For large first downloads the browser verifies each immutable object, saves resumable checkpoints and stages entry pages in IndexedDB. A recent projection can support recording while older days arrive. The merge groups related edits by stable ID, checks the branch again and validates the local revision before replacing records. Local changes remain pending until the remote acknowledges them.

ZIP imports stage current and baseline entries separately. The review holds change counts and IDs, loads up to 50 comparisons per screen and can stream a protective export before replacement. A single IndexedDB transaction publishes the entries, day indexes, pending changes and common base. Closing a review discards its staging area. An interrupted session expires on a later transfer. Page size adapts to local work and a byte budget. The ID index, active conflicts, one complete UTC day and individual large records still require memory. Legacy positional checkpoints and pending publication receipts use their existing recovery readers.

On desktop, Android and iOS the file adapter fingerprints day files individually and streams verified pages to private storage. A durable journal references the replacement batches. Both the native host and CLI check every page and destination before replay, including changes made after an interruption. A later local edit stops recovery.

HarmonyOS sends native responses through one ArkWeb message port per trusted document. It prepares immutable day files in short batches outside the shared lock. Under the lock it rechecks the active document and workspace version before replacing the header once. A concurrent widget edit invalidates the review. A new document reclaims abandoned staging pages and unreferenced objects without reading daily record bodies. Both storage implementations build monthly indexes during import.

### First upload into an empty workspace

[Large local uploads](../../lib/initial-upload.ts) use the file or IndexedDB transfer session when a complete, unlinked workspace has more than 1,024 records. Opening a fresh connection changes only local metadata. A remote workspace requires the existing join and review flow.

Read and verify temporary pages, assemble UTC days, and stage at most 100 files or about 512 KiB per batch. Keep a larger day together, subject to the transport's single-object limit. A local journal holds a batch ID, the expected branch head and a checksum. GitHub API staging can also resume a verified tree offset. Git pushes once. GitHub updates the ref conditionally. Gitee's API requires a single request and stops before publishing if it exceeds 1,000 actions or 8 MiB.

After acknowledgement an unchanged client installs only the baseline metadata. A concurrent edit remains pending against the accepted version. If the response was lost, verify the batch in the repository and read the accepted tree in pages before retrying. Temporary bodies are bounded by the page and largest day. ID and path indexes still grow with history.

### How one edit reaches Git

1. [Local recording](../../lib/browser-store.ts) declares the [transaction range](../../lib/entry-transaction.ts) and registers pending IDs. Keep the first shared original across edits. A new item has no original. Reconstruct unchanged data through the [merge base](../../lib/merge-base.ts).
2. [Manual, CLI and automatic sync](../../lib/github.ts) check the branch before reading old entries. A confirmed, unchanged head, complete history, no pending recovery and verified entry-only edits allow a [targeted upload](../../lib/entry-upload.ts). [Web](../../lib/platform/web-entry-upload.ts) verifies originals and change markers in pages of 100 IDs in one transaction. [File storage](../../lib/platform/native-entry-upload.ts) locates older IDs in batches of 100 and checks the affected months individually. Group edits by UTC day across page boundaries, including both ends of moves. Publish once. Direct Git never falls back to an API. GitHub can stage a large tree in resumable batches and checks the expected head on publication. Gitee also checks each file's last commit and reconciles the actual tree if another commit intervenes.
3. Persist content and batch ID before releasing the write lock for the network request. Recheck local state on receipt. Later edits retain their pending status and use the accepted remote version as their next base.
4. Initial joins, changed branches, mixed edits and uncertain receipts require reconciliation. Daily sync does not scan for out-of-band file edits. [Full check](../../lib/platform/native-check.ts) verifies the files, recovers the exact acknowledged base if necessary and replaces the local index under a version guard. A missing file is never treated as an intentional deletion.

### Conflicts and restore

Three-way merging preserves local, remote and common versions. Changes outside the [conflict scope](../../lib/conflict-scope.ts) continue. Pause affected IDs and dependent links. Preference conflicts, uncertain dependencies or another remote change to a conflicted item pause the workspace. Resolve fields in the app. No conflict markers enter the repository.

If both clients explicitly stopped the same timer within 60 seconds and nothing else conflicts, use the earlier valid stop. Manual time edits and edit-versus-delete conflicts still require review.

Offline restore offers an optional pre-restore export. Reconnect explicitly and verify the repository, branch and workspace before reusing progress. Existing local snapshots remain, but the graphical app no longer schedules or manages them. Before first upload or a destination change, verify visibility. When both sides have data, confirm the merge with an optional ZIP export. Approval stays local. Changed visibility requires renewed confirmation. See [privacy](PRIVACY.md).

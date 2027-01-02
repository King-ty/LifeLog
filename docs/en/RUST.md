**[简体中文](../zh-CN/RUST.md)**

# Portable Rust core

LifeLog shares data rules across the packaged CLI, graphical clients and widgets. A rule can decide what a timer switch should change. Only the host that owns the workspace can commit it.

This guide follows the development branch. The **v0.5.0 comparison baseline** already uses Rust for native files, locks, compression and Git. It runs CLI business logic in an embedded JavaScript engine. The packaged command described here runs entirely in Rust. The graphical clients still use React and TypeScript.

## Which code runs

| Entry point                                                                                            | Where the rules run                                                                                               | Who owns the data                                                                                                      |
| ------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Windows, Linux and macOS [CLI](../../native/cli-host/src/standalone/main.rs), including Agent requests | Rust linked into the executable. Node.js generates static help, translations and protocol metadata at build time. | The [local store](../../native/store/src/lib.rs) coordinates with desktop processes through the same lock and journal. |
| [Web](../../web/main.tsx)                                                                              | The browser loads the Rust core as WebAssembly.                                                                   | [IndexedDB](../../lib/platform/web-store.ts) at the current origin. A service worker caches application assets.        |
| [Desktop](../../desktop/main.tsx), [Android, iOS and HarmonyOS](../../mobile/main.tsx)                 | The WebView calls native Rust. Installed clients ship no Wasm assets.                          | The [platform adapter](../../lib/platform/index.ts) selects the Tauri or HarmonyOS host.                               |
| [Widgets](WIDGETS.md)                                                                                  | The widget host uses a synchronous rule bridge. It does not wait for a WebView.                                   | The host checks the snapshot version and performs the transaction.                                                     |
| [Source CLI](../../cli/lifelog.mjs)                                                                    | The checkout launcher runs the native Rust CLI. TypeScript stays under `legacy/` for tests.                                                              | Each invocation has one writer. The packaged CLI never forwards a failed command to Node.js.                           |

## Frontend command interface

The [application client](../../lib/application.ts) identifies the expected Rust target and protocol before accepting commands. The Web build calls Wasm. Packaged clients send the same JSON through a [native transport](../../lib/platform/native-application.ts) to Tauri or ArkWeb. A failed command stops at that boundary. Raw host errors stay out of the interface.

The [Rust dispatcher](../../native/core/src/rules.rs) only sees the supplied input. It cannot open a workspace or commit a change. Check native dispatch with `npm run desktop:test` and the browser adapter with `npm run core:check`. Startup loads finite decision tables for calendar, agenda and replica views from this same dispatcher.

## Trace a change

Consider a backfill at **00:30 on May 1, 2026 in UTC+08:00**. The display date is May 1. The stored instant is April 30 at 16:30 UTC.

1. The UI or approved Agent proposal supplies the time, zone and relevant IDs. The [calendar](../../native/core/src/calendar.rs) selects the UTC day. A preview does not save the proposed entry.
2. The adapter reads the relevant days, including earlier intervals that overlap the selection. For a file workspace it checks the target month even when that day file does not exist yet. The [recording rules](../../native/core/src/recording.rs) and [action interface](../../native/core/src/rules.rs) use supplied values. They never open a workspace.
3. The writer rechecks the version and commits the change once. In a file workspace the entry goes into `entries/2026/04/30.json`. The April index includes the new day and keeps its other days. The entry retains its stable ID. Changing the display zone cannot move the file.
4. A later sync checks the remote version and reconciles changed files. Another device can edit a different record in that day. The merge compares base, local and remote values by ID. A conflicting edit and deletion still needs a decision. A receipt can resolve an uncertain response without repeating a write.

For the data format, monthly index and recovery journal, see [Architecture](ARCHITECTURE.md). For CLI build targets and prerequisites, see [Build LifeLog](BUILD.md).

## Starting and replacing the WebAssembly module

The [Web build](../../scripts/build-core.mjs) runs Cargo and the pinned Binaryen optimizer from `npm ci`. It leaves Cargo's output untouched and validates a separate file in `native/core/target/web/`. The Web entry and the comparison scripts both load that file. Run `npm run core:build` after editing Rust. Installed clients ship neither the optimizer nor the Web module.

Only the browser loads a same-origin WebAssembly asset. [Startup](../../lib/platform/start-calculations.ts) waits for the [command probe](../../lib/action-wasm.ts) and the expected target and policy tables. Missing or incompatible modules stop startup before checking upgrades, reading credentials or opening any workspace. Retry reloads the application.

Run `npm run core:check` to test rejection of incomplete modules and compare the Rust commands with isolated references. Both `npm test` and `npm run test:core` load the real module in each unit-test process. Set `LIFELOG_TEST_CLI` to the absolute path of a packaged command to exercise that binary in the CLI fixtures.

## Shared calculations

### Dates and time zones

[Calendar rules](../../native/core/src/calendar.rs) define UTC dates and clock tolerance. The [clock policy](../../native/core/src/clock_policy.rs) supplies bounded decisions to views and widgets so rendering a list needs no per-row bridge calls. Hosts provide time zone observations, calendar formatting, local storage and transaction handling.

- File a record by the UTC instant at its start. The portable form uses a four-digit year, an explicit Z or signed hour and minute offset, and optional seconds and fractions. Exact midnight written as hour 24 rolls over to the next day. A time zone change never renames a file.
- Leap seconds, offsets without minutes and impossible dates remain outside the portable contract. The native reader and browser may still differ for these inputs. Never auto-correct, relocate or discard a row.
- For local input, the platform supplies nearby offsets and the result of converting each candidate back into the selected zone. Rust requires a unique instant. A gap requires another time and a fold needs an explicit offset. Reports use consecutive local midnights, allowing 23- and 25-hour days.
- Display rounds to the nearest minute with ties up. Timer and record precision is retained. The one-minute clock tolerance is evaluated independently.

### Time coverage

The [report adapter](../../lib/time-coverage.ts) sends up to 8,192 interval pairs per command. A six-number cursor carries open intervals and totals across pages. [Foreground requests and native widgets](../../lib/operation.ts) use the same sequence. A failed command rejects the report. The [native report](../../native/cli-host/src/standalone/commands/report.rs) feeds sorted intervals directly into the same [sweep](../../native/core/src/coverage.rs). Overlapping intervals count once towards covered time, even with three or more entries. Running timers extend occupied time through the observation instant without increasing the formal record total. The caller clips and sorts first.

### Recording and recovery

[Recording rules](../../native/core/src/recording.rs) plan a start, stop or switch against the latest selected timer. A retried switch returns its original receipt. An end before the start requires editing. A zero-length timer can be discarded or left running. Keeping a short positive interval preserves the precise end time. The one-minute device clock tolerance applies separately to matching explicit stop receipts.

The [organizer](../../native/core/src/organize.rs) validates split and merge boundaries, orders selected rows and plans tag changes. The adapter allocates IDs and timestamps, preserves extension fields and builds the tombstones and undo receipt. A month uses 31 counters. The planner selects complete months or individual days and checks intervals that began outside the requested range. An end exactly at midnight belongs to the preceding day.

The [action interface](../../native/core/src/rules.rs) receives the selected values only. A view uses the application client, and the packaged CLI calls the library directly. Android and iOS widget hosts use their existing synchronous bridge. HarmonyOS cards load a separate native module without a Git dependency. The host keeps its transaction and retries a stale read with a fresh snapshot. A failed rule call cannot commit or silently choose a different action.

Run the [recording comparison](../../scripts/verify-recording.mjs) through `npm run core:check`. It fixes the clock and IDs, compares exact files, tests replay and injects a stale widget version. The host fixture exercises the protocol. Run the native package checks separately.

On macOS, run `node --experimental-strip-types scripts/check-ios-widget-runtime.mjs` with Xcode and the widget store dependencies installed. It passes synthetic actions through Swift, JavaScriptCore and the native store. It exercises the widget’s allowed operations, including the read-only `rule` request. A simulator build alone cannot check this call.

### Agenda, habits and reports

[Agenda rules](../../native/core/src/agenda.rs) choose recurrence dates and task views using calendar dates. Monthly repeats skip a month that has no matching day. The platform resolves local times and daylight saving transitions. [Goal rules](../../native/core/src/goals.rs) handle habit totals, resuming a skipped day, progress thresholds and weekly budget deletion. Clearing a budget records a tombstone. A budget of zero stays active.

[Reports](../../native/core/src/analytics.rs) receive up to 256 rows per call. The adapter sends time bounds and category, tag and task positions. It keeps names, notes and the order of displayed rows. Category ancestors receive their own totals. Daily charts count each duration once under its top category. Project totals distinguish running time from finished entries. The page size limits work per call and places no limit on entries per day.

The [comparison](../../scripts/verify-productivity.mjs) fixes IDs and the clock, exercises six task views and compares 4,096 entries in four time zones. Habit widgets bind the same rules for the synchronous planning step. On a concurrent change they read again and recompute. Failed planning leaves the action available to retry.

### Sync and restore

[Replication rules](../../native/core/src/replica.rs) choose a side or request a field-level merge from equality and deletion states. A concurrent edit and deletion requires review. Independent tag additions survive, and either side can remove a tag from the common base. Timing fields and reminders on a task change together. The [adapter](../../lib/replica-merge.ts) copies the chosen fields from the original objects, retaining unknown extensions and key order. A missing ID from the common base still stops synchronization. No conflict is resolved by comparing device clocks.

At startup the application asks Rust for a [decision table](../../native/core/src/replica/policy.rs). The 432 row outcomes cover the presence of a base, both deletion states, equality and order. The host uses the [checked table](../../lib/replica-policy.ts) within the transaction so a field comparison needs no round trip. Even a large note or extension stays local. A missing or malformed table blocks startup. Transfer and publication checks run once per operation through the same Rust command interface.

The storage adapter proves workspace identity and rechecks versions at commit. The shared rules check the active connection, previous head, incomplete history and competing work. They decide when to stage an API upload and which day blobs need a write. The adaptive window uses local processing time only. All upload pages share one intended branch advance. After a lost response the host checks the existing receipt before another attempt.

The archive writer separates pages at 512 rows or 512 KiB and allows an individual larger row in a member up to 16 MiB. The reader still checks the manifest, exact bytes, hashes, row positions and record references. A preview compares stable IDs, treating restoration of a deleted item as an addition. A local-only ID proves removal without loading either body. A stale or busy preview cannot replace local records.

Run the [replica comparison](../../scripts/verify-replica.mjs) through `npm run core:check`. It covers 1,024 transfer states, 360 window adjustments, both merge directions, archive pages, UTC files and restore previews. The storage and transport tests separately exercise interrupted operations and concurrent edits.

## Local commands and Agent requests

### Native command reads

The [packaged CLI](../../native/cli-host/src/standalone/commands/mod.rs) runs Rust from input validation through the final reply. Its [build metadata](../../scripts/build-cli-contract.mjs) contains help, options, agent schema, workspace defaults and localized messages. The Node.js reference entry runs separately in development. It never receives a failed or partially completed request from the packaged executable. Read commands share the storage host. Agent context uses its synchronization lock and computes the same workspace and record versions.

The [index reader](../../native/core/src/index.rs) checks month and day counts, earlier cross-day intervals and running timers. A dated list or report selects the relevant UTC files. An unfiltered list returns all matching records. Status counts live rows month by month because physical counts include deleted rows. The file host checks the same stamp before reading each month.

Run `node --experimental-strip-types scripts/verify-cli-reads.mjs PATH_TO_EXECUTABLE` against the packaged binary. This [comparison](../../scripts/verify-cli-reads.mjs) checks the actual dispatch and compares list and report results with the source rules, including 23-hour and 25-hour days. It uses a temporary synthetic workspace and checks that normal reads never open credentials or a whole-workspace snapshot.

### Initialization and search

The [workspace commands](../../native/cli-host/src/standalone/commands/workspace.rs) create the initial files, local state and empty index in one versioned transaction. A checkout without local state must pass validation before the client attaches a device identity. Recovery reads missing months in pages, checks IDs against the other months and publishes the summary last. If only a month checkpoint is missing, a scoped edit repairs it before writing.

Search keeps the best matches up to the requested offset and limit. A catalog-only search skips entry months. A full search or diagnostic check reads the catalog once and releases each month of entries before reading the next. The diagnostic check also keeps IDs to detect duplicate records.

Run the [workspace comparison](../../scripts/verify-cli-workspace.mjs) with `node --experimental-strip-types scripts/verify-cli-workspace.mjs PATH_TO_EXECUTABLE`. It checks initialization, cache cleanup, monthly recovery, cross-month duplicate IDs, Unicode normalization and paginated search.

### Native recording

[Entry commands](../../native/cli-host/src/standalone/commands/entry.rs) resolve links, the device time zone and user input against a versioned view. The [entry rules](../../native/core/src/entry.rs) accept an operation ID and clock. They keep exact stop times, distinguish parallel timers and switches, and clear a stop receipt when its timestamps are edited. Rules for a switch produce one undo record covering both timers.

[Preparing a change](../../native/core/src/changes.rs) requires all siblings on each touched UTC day. A move checks both endpoints. IDs are retained as live records or tombstones. A missing shard can only be reconstructed from a complete month. The storage host compares the stamp and selected file version again before journaling. Once the command submits a write, a lost response or storage error cannot replay the operation through a second implementation.

Run `node --experimental-strip-types scripts/verify-cli-writes.mjs PATH_TO_EXECUTABLE`. The [test](../../scripts/verify-cli-writes.mjs) compares the exact day bytes and month membership with the application codec. It also checks review without writing, switch, undo, split, merge, bulk tags and rejection of damaged preferences. An optional backup must finish before the CLI submits the edit.

### Native catalog edits

The [catalog commands](../../native/cli-host/src/standalone/commands/catalog/mod.rs) reuse the same transaction as time entries. They support category creation, project budgets, daily notes, dated habit targets, pauses and progress. Setting a daily total replaces only the manual contribution. It includes linked time clipped to the entry’s own local day. The reader selects the requested UTC day, both adjacent days and any longer intervals that overlap. A smaller total fails before the first write. Check habits accept only zero or one.

Run `node --experimental-strip-types scripts/verify-cli-catalog.mjs PATH_TO_EXECUTABLE`. The [test](../../scripts/verify-cli-catalog.mjs) reads the result through the application codec, checks linked timers and cross-midnight totals and verifies that rejected edits leave the workspace unchanged. The production command never compares implementations by repeating an edit.

### Tasks and scheduled plans

[Task operations](../../native/cli-host/src/standalone/commands/catalog/task.rs) use civil dates and keep the same ID when the task moves into a time slot. Two devices arranging one task use the same slot ID. Marking a recurring task as done creates at most one successor. A running timer and previous sessions keep their original links.

[Recurring plans](../../native/cli-host/src/standalone/commands/catalog/series.rs) expand inside the requested range. Recording a generated occurrence stores the exception in the same transaction as the entry. Editing future plans preserves the IDs of stored exceptions. A list of tasks accumulates effort one month at a time. A detail query retains only the requested object's entries.

Run `node --experimental-strip-types scripts/verify-cli-agenda.mjs PATH_TO_EXECUTABLE`. The [test](../../scripts/verify-cli-agenda.mjs) compares list and effort output with the application readers, covers individual, future and series edits, and checks daylight saving gaps and monthly rules.

### Report and reminder checks

The [report reader](../../native/cli-host/src/standalone/commands/catalog/reports/mod.rs) selects a date window and applies the same conflict exclusions as the application. Project reports clip elapsed time to the chosen reporting zone. Habit progress uses each entry’s start zone and the goal in effect on that local date. Running timers are counted separately. Reminder queries return pending items without sending a notification or updating the local delivery ledger.

Run `node --experimental-strip-types scripts/verify-cli-reports.mjs PATH_TO_EXECUTABLE`. The [checks](../../scripts/verify-cli-reports.mjs) compare JSON, the exact CSV bytes including quoted formula-like values, and shared reminder keys with the application. Existing plan-review status values and CSV headers remain part of the interchange format.

### Agent interoperability

The [protocol adapter](../../native/cli-host/src/standalone/commands/agent/mod.rs) reads JSON from standard input. It checks the workspace, local time zone, request fields and versions. It projects only public query fields. A preview computes changes on a separate draft. Only an explicitly confirmed apply may save that draft. The review covers the original proposal, intersecting entries and related records. A conflicting item blocks the change.

The existing synchronization lock serializes duplicate deliveries. The transaction saves the changes and their receipt together. An identical retry gets the original result, including IDs. A changed request, stale review or expired receipt cannot create a replacement record. When the write outcome is uncertain, check the original receipt. The local receipt window contains up to 128 results.

Run `node --experimental-strip-types scripts/verify-cli-agent.mjs PATH_TO_EXECUTABLE` to compare native actions, review digests, day totals and receipts against the source implementation. To check an upgrade, append `PREVIOUS_EXECUTABLE preview` and repeat with `PREVIOUS_EXECUTABLE apply`. Each [run](../../scripts/verify-cli-agent.mjs) uses a fresh synthetic workspace. No live account or assistant is required.

### Rejected requests and competing agents

The packaged CLI validates options before opening a workspace. Errors go to stderr as localized JSON. Agent requests keep the protocol v1 response on stdout, including the action to take on failure. Never include a token, a local path or a raw argument in a diagnostic.

An agent may wait up to one minute for the shared sync lock. The wait happens before looking up a receipt or editing a draft. A duplicate request reads the first writer's receipt and returns its original IDs. Never retry the write after a missing acknowledgment. Run `node --experimental-strip-types scripts/verify-cli-diagnostics.mjs <binary>` to check both locales, lock contention and unchanged state after rejections.

## Backups and restores

### Native exports

The [archive writer](../../native/cli-host/src/standalone/commands/archive/writer.rs) streams ZIP members for the current workspace and its last confirmed state. The [reader](../../native/cli-host/src/standalone/commands/transfer.rs) checks the expected digest of each day. It restores original rows by stable ID, including moves across months, and checks the monthly fingerprint of the confirmed state. It keeps day hashes, an ID set and sparse edits in memory. A very large single day or an unusually large edit set can still raise peak memory.

ZIP and CSV files are created exclusively. Select a new destination for each export. With `--backup FILE.zip`, a record edit proceeds only after the ZIP has been saved and the revision is checked again by the transaction. Local snapshot creation uses the existing host and its own retention policy. Run `node --experimental-strip-types scripts/verify-cli-archives.mjs PATH_TO_EXECUTABLE` to verify the [application round trip](../../scripts/verify-cli-archives.mjs), CSV escaping, moves and failure cases.

### Converting older backups

Only `convert-backup` and local snapshot export use the [JSON converter](../../native/cli-host/src/standalone/commands/archive/legacy.rs). Each entry array has its own temporary file. The converter validates rows against the correct catalog after reading the header, even when the manifest appears after the entries. It preserves positions, identifiers, deletion markers and the original export time. It omits connection details and upload plans. Local snapshots with a monthly merge base are reconstructed from the snapshot itself.

Conversion requires a new ZIP destination and does not modify the input or install a workspace. Test the historical fixtures with `node --experimental-strip-types scripts/verify-cli-archives.mjs PATH_TO_EXECUTABLE`. Include malformed final rows and a pending publication receipt in the review.

### Restore review

The [native reader](../../native/cli-host/src/standalone/commands/archive/reader.rs) checks the ZIP directory, member sizes, checksums and collection names before a review. Temporary files contain record bodies for the current and incoming workspaces and the incoming merge base. Memory usage depends on the ID and offset indexes and the size of the catalog. The [review](../../native/cli-host/src/standalone/commands/archive/review.rs) keeps the first 50 changes and covers all changed IDs in the confirmation code.

Run `node --experimental-strip-types scripts/verify-cli-restore.mjs PATH_TO_EXECUTABLE` to compare the preview with the application. Verify that editing the current workspace invalidates the previous code, and that reviewing a local snapshot twice produces the same code.

### Applying a replacement

A replacement requires the exact confirmation code from the preview. The [apply step](../../native/cli-host/src/standalone/commands/archive/replace.rs) reopens the input, checks the current state and saves a requested protective ZIP before committing. It keeps the local device identity and detaches the endpoint. A matching portable link and confirmed head may retain a quarantined baseline pending verification against the chosen repository.

The [installer](../../native/cli-host/src/standalone/commands/archive/install.rs) groups records by UTC start day, orders each day by ID and prepares the corresponding month indexes while staging the files. It uses the shared journal once and checks the source version under the write lock. No transfer directory is deleted by the command itself. The store owns its recovery after interruption.

### Merging an archive

A plain `import` keeps unrelated local data. The CLI validates the complete archive and the workspace identity, spools entries to private files and compares them by stable ID. Splits and merges can span days and pages. A conflict on a member keeps the whole edit together, including deletion markers for an absent side. The application and CLI compare their results on the same ZIP.

The native command stages the result, the sparse sync baseline and month indexes under one revision check. It advances the local revision once per import. Previous page-by-page writes could have exposed earlier pages before a later failure. An explicitly requested safety copy must succeed before publication. Use `--replace` and the confirmation workflow for a replacement.

### A backup made during a pending publication

A portable ZIP may contain the previous agreed snapshot, the proposed upload, the local records at that time and newer edits. The CLI verifies and streams those versions independently. After restore it checks the actual commit and batch ID on the selected branch. An already accepted change is acknowledged once. Unsent or later changes still require consent. A different payload with the same batch ID stops recovery.

Run `node --experimental-strip-types scripts/verify-cli-pending-archive.mjs <binary>` to exercise both current and older receipt checksums, a missing acknowledgement, a rejected proof, a later edit and a never-published batch.

## Repository setup and first sync

### Remote settings

`remote show` and `remote set` use a projected workspace header. A change checks the header version, connection revision, sync owner, partial downloads and uncertain uploads without enumerating entry days. Reconnecting a restored local or SSH target compares its portable hash before retaining pending work.

A local folder or direct Git endpoint uses Git authentication. Only a hosted GitHub or Gitee target uses the application credential port. A GitHub or Gitee URL in supported HTTPS, SSH or scp syntax is normalized to a hosted target. Use `--remember false` to clear the saved token and supply one per sync. Embedded passwords, HTTPS user information, URL query strings and fragments are rejected. Tests use an ephemeral vault.

### Explicit workspace checks

`check` visits every UTC day in bounded reads and rebuilds local checkpoints without rewriting the day files. It reports canonical portable bytes. A valid local baseline needs no fetch. If an external edit invalidated a sparse baseline, repair requires the exact previously acknowledged commit, matching workspace identity and checksum, and all its stable IDs. Missing files, outstanding uploads and incomplete downloads block unsafe repair. The check never pushes changes.

### First publication to a direct Git target

The CLI inspects the chosen directory or URL before writing. Initializing a missing directory or empty branch requires an explicit review. For non-interactive commands, pass `--yes` only after choosing the destination. A requested `--backup` must succeed first. Personal files in a non-repository directory are never replaced.

The process holds a synchronization lease. It checks the reviewed state, validates ordered UTC days and stages pages in a private Git cache. The store records the batch, connection, workspace and file checksum before a single guarded push. Confirmation installs the acknowledged base without replacing any day. An ambiguous response or concurrent edit leaves the receipt available for recovery.

### First download on a fresh device

For a device with only its original defaults, the CLI verifies the chosen Git tree and keeps the device identity. It spools validated entries in private temporary storage and builds each monthly checkpoint, the day file and the baseline checksum from the same rows. A final branch check precedes the guarded local installation. A download grants no upload permission. The fast path requires an unambiguous match for every original category.

### Joining populated workspaces

The CLI requires `sync --merge-workspace` and a separate confirmation when both the local and selected repositories contain user data and belong to different workspaces. If requested, the safety ZIP contains the original local data. An occupied output file blocks the merge.

A matching stable ID keeps its own history. Otherwise a unique category or tag with matching attributes can supply the repository ID. Parent categories are resolved before children and references in records, tasks, plans, templates and habit goals follow the mapping. Ambiguous matches remain distinct. The client verifies the remote head and the local version again, commits the reviewed merge locally and only then publishes pending changes.

### Reconnect a restored backup

Restoring a ZIP clears the destination and any prior upload approval. Reconnecting to the same repository checks the portable identity, the current workspace ID and the content at the recorded commit. Entries are compared by stable ID in temporary files. Missing or inconsistent evidence keeps recovery pending. An inventory check guards the metadata update. Uploads and moves to a different repository still require the ordinary review.

Run `node --experimental-strip-types scripts/verify-cli-reconnect.mjs <binary>` to exercise a changed branch, a mismatched commit, an unapproved upload and a new target with local Git.

### Convert an older repository

During manual sync a repository with one record per file can be converted after review. The conversion reads only the remote commit, groups by UTC start date and removes only the validated old paths in the same commit. Local edits join separately. Duplicate IDs, mixed layouts, changed branches and stale reviews stop the conversion. A backup may also point to a historical commit in the old layout. Checking that commit does not change it.

Run `node --experimental-strip-types scripts/verify-cli-upgrade.mjs <binary>` to compare the converted tree to the reference codec, including a deletion, a running timer, an unrelated file and a follow-up merge.

## Incremental sync and recovery

### Sending daily changes

For a previously approved direct Git target with the same branch head, the standalone CLI can publish entry-only changes without a full workspace read. It locates pending IDs in windows, verifies each affected UTC month against the baseline and rechecks the pages under the write lock. A move updates both days. Private staging batches advance the branch once. A client that loses confirmation retains a local receipt for reconciliation. An unchanged retry only checks the remote head and local header.

### Receiving daily changes

For a clean workspace, compare the previous and fetched Git trees. Skip identical subtrees. Download only changed days, compare the old Git blob IDs to the local day contents and check every moved or removed ID. The recording journal installs the data, monthly indexes and acknowledgement together. Physical removal without a replacement or deletion marker cannot be accepted. Catalog changes and unavailable old trees still require a wider comparison.

### Publishing catalog and day edits together

An acknowledged device can publish a note, task, category, or a combination with time records in one Git commit. The CLI verifies the previous catalog and recomputes only the affected monthly summaries. It stores first-upload approval with the guarded claim. If resolving a conflict leaves the data identical to the acknowledged version, the CLI clears the pending flag under the same checks without asking to publish or creating another commit.

### Receiving catalog changes

When the local copy is clean, compare Git subtrees and fetch changed catalog objects alongside the changed UTC days. Verify the old blobs, workspace ID, catalog references and affected months before one guarded write. Missing entity files never count as deletion. Changes that could invalidate links on an untouched day, such as changing the kind of a habit, require complete validation.

### Simultaneous edits

If the remote head changed while local edits were pending, reconstruct the acknowledged version from the checked local files and their saved originals. Compare that version with both clients by stable ID, including related structural edits. The CLI validates all three inputs in temporary storage. It installs an integrated snapshot only after checking the head again. A conflict saves both candidates locally and exits with code 6. Choosing an unchanged remote candidate leaves the Git head intact.

### Resolving conflicts

`conflicts list` reads the local header. `conflicts resolve ID --use local` or `--use remote` reads the affected IDs and destination days. The store repeats the decision under the write lock. A changed local candidate is retained in the review along with its previous version. Review it again before choosing a side. Grouped edits keep their members together. The selected data, the review and monthly index changes share a journal.

### Sync during a conflict review

The CLI checks dependencies across the base, local and remote versions. It can sync independent changes, even in the same day file. Disputed rows and linked changes stay local while the published snapshot retains their acknowledged versions. If either candidate has changed or the dependency scope cannot be verified, sync stops and preserves the original review. This exceptional path can require a paged comparison of all three versions.

### Restarting after an interrupted Git publication

An exclusive sync lease lets the CLI clear an abandoned owner. For an unacknowledged batch it walks the first-parent chain to the expected commit. A matching message must also have the expected parent, workspace ID and complete file checksum. A missing part of the chain leaves the receipt pending. A confirmed batch updates only local sync metadata. Edits made after the interruption remain pending and can be sent once.

## Hosted Git providers

### Read hosted Git objects

An explicit repository check can recover a missing hosted commit through the configured provider API when the native cache is shallow. HTTPS requests are restricted to the configured GitHub or Gitee API, with no redirects. A credential change interrupts the request. The reader checks response shape and blob identity and refuses truncated trees. Plain Git URLs and local repositories never enter this path.

The CLI host tests use simulated, in-process provider responses and verify missing history, branch encoding, invalid objects, failed authentication, rate limits and redaction. They do not establish live account access.

### Hosted sync and approval

A configured GitHub or Gitee repository uses native Git first. If the initial fetch cannot use Git, the CLI uses the provider API. An ongoing publication stays on one transport. Public and unknown visibility are called out during review. A changed target or a change from private to public needs a new decision. A per-run token is saved only with explicit `--remember`.

GitHub can stage immutable tree pages and update one ref with the expected parent. Gitee uses one request with each changed file pinned to its own last commit. Its API limits apply only to that transport. If another file changed in the meantime, recovery checks the accepted batch against the actual tree before updating the local receipt. The API cannot convert a legacy Gitee layout. Use native Git for that conversion.

The host tests simulate both providers, including a public first upload, concurrent file edits, refusal of oversized Gitee requests and a missing response. These tests do not publish to a live account.

## Check a change

Follow [Build LifeLog](BUILD.md) for setup. Run `npm run core:check` for the Rust tests and a deterministic comparison against the TypeScript implementation. The fixtures include negative instants, nested intervals, page boundaries and 330,000 intervals. The harness verifies the Wasm heap size and checks dispatch through the application function.

Run `npm run verify` and `npm run test:e2e:all` before switching an implementation. Test the Web app at both a relative URL and a project subpath. Check that the Wasm file appears in the build manifest and the service worker. Omit the new module during an update and confirm the previous version still opens offline. Restore the asset, allow the update, then reopen offline.

For data changes, compare isolated copies of the same synthetic inputs. Check records, deletion markers, UTC files, index scope, conflict choices and receipts. Measure process startup, end-to-end latency and peak memory separately from calculation time. Compare against the latest accepted implementation using the same data and environment. Keep raw traces and historical timings outside source control.

In the [browser test](../../tests/e2e/portable-core.spec.ts), verify startup loads all three policies, clear the probes, then add a six-hour record and check the write and coverage commands. The share should be 25%. Disable Wasm and verify that startup reports an error without opening IndexedDB. Retry with a working module and check that recording succeeds. A valid but incomplete module must also block startup. Test native builds, widgets, device lifecycle, secure storage and real provider connections separately. The [performance procedure in Chinese](../testing/PERFORMANCE.md) separates file size, local command costs and synchronization.

### When to remove a reference path

Keep the reference sources for comparison until the Rust release has proven stable. Check successful and rejected operations, recovery after partial writes and memory on a large workspace before retiring each reference.

## Recovery

If an update lacks a required asset, the previous complete offline copy stays active. If a write may have committed, check the local transaction and the remote head before retrying. Never replay a write through another implementation.

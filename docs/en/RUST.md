**[简体中文](../zh-CN/RUST.md)**

# Portable Rust core

LifeLog keeps the React interface and platform services separate from deterministic data rules. This guide follows the development branch. The v0.5.0 baseline uses the TypeScript sweep and the original native file validator.

## Where a change belongs

| Module                                                   | Current responsibility                                                                                                                                                            |
| -------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [lifelog-core](../../native/core/src/lib.rs)             | Accept values and return decisions. No clock, file, credential, network or UI access.                                                                                             |
| [Native file store](../../native/store/src/recording.rs) | Call the core to check existing UTC day files. Retain file locks, version checks, journal recovery and a single writer.                                                           |
| [Web loader](../../web/load-core.ts)                     | Load the versioned Wasm module in the background and validate its interface. Never delay startup or open a workspace to choose a calculator.                                      |
| [Time coverage](../../lib/time-coverage.ts)              | Sweep sorted half-open intervals. Web can use Rust after initialization. Other callers and browsers without a working module use the TypeScript implementation during transition. |

The Web adapter copies at most 1,024 pairs of milliseconds per call. The sweep holds the running union and shared endpoint across pages. It accounts for simultaneous time once, even for three or more overlapping entries. Running timers add occupied time through the observation instant without increasing the formal record total. The caller clips and sorts the data first.

Native day validation still uses the original parser. Browser date parsing can differ at a leap second, midnight written as hour 24, or an incomplete UTC offset. Do not silently change how an existing file is interpreted, move it to another day, or drop an unsupported row.

## Check a change

Follow [Build LifeLog](BUILD.md) for setup. Run `npm run core:check` for the Rust tests and a deterministic comparison against the TypeScript implementation. The fixtures include negative instants, nested intervals, page boundaries and 330,000 intervals. The harness verifies the Wasm heap size and checks dispatch through the application function.

Run `npm run verify` and `npm run test:e2e:all` before switching an implementation. Test the Web app at both a relative URL and a project subpath. Check that the Wasm file appears in the build manifest and the service worker. Omit the new module during an update and confirm the previous version still opens offline. Restore the asset, allow the update, then reopen offline.

For data changes, compare isolated copies of the same synthetic inputs. Check records, deletion markers, UTC files, index scope, conflict choices and receipts. Measure process startup, end-to-end latency and peak memory separately from calculation time. Compare against the latest accepted implementation using the same data and environment. Keep raw traces and historical timings outside source control.

## Recovery

A missing module leaves the existing pure calculation in place. A write has only one owner. If a response is lost after a possible commit, reconcile the local transaction and remote head before retrying. Never run the other implementation to repeat the write. Roll back a module independently and retain the last verified workspace and pending changes.

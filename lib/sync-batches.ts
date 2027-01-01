import { replicaEngine } from './replica-engine.ts';
import { readWindow, saveWindow } from './platform/sync-window.ts';
export const BATCH_BYTES = 512 * 1024;
// Preserve the previous ability to read an unusually large single JSON blob.
export const MAX_READ_BYTES = 64 * 1024 * 1024;
export const MAX_OBJECT_BYTES = 16 * 1024 * 1024;
const minimum = 8,
  maximum = 1024;
export function initialWindow(value = readWindow()) {
  return Number.isSafeInteger(value) && value >= minimum && value <= maximum
    ? value
    : 64;
}

// Measure only synchronous work in the current turn. In particular never span
// a fetch, an idle callback, an IPC round trip or an IndexedDB transaction.
export function adjustedWindow(size: number, items: number, ms: number) {
  const engine = replicaEngine();
  if (
    engine &&
    Number.isInteger(size) &&
    size >= minimum &&
    size <= maximum &&
    Number.isInteger(items) &&
    items >= 0 &&
    items <= 0xffffffff
  )
    return engine.window(size, items, ms);
  if (!items || !Number.isFinite(ms) || ms < 0) return size;
  if (ms > 12) return Math.max(minimum, Math.floor(size / 2));
  if (ms < 4 && items >= size)
    return Math.min(maximum, size + Math.max(1, Math.floor(size / 8)));
  return size;
}

function relinquish() {
  // Scheduling is outside the measurement. Do not wait for animation frames in
  // background tabs. MessageChannel also avoids nested timer throttling.
  if (typeof MessageChannel === 'undefined')
    return new Promise<void>((resolve) => setTimeout(resolve, 0));
  return new Promise<void>((resolve) => {
    const channel = new MessageChannel();
    channel.port1.onmessage = () => {
      channel.port1.close();
      channel.port2.close();
      resolve();
    };
    channel.port2.postMessage(null);
  });
}

export async function runLocal<T>(
  steps: Generator<number, T>,
  {
    read = readWindow,
    write = saveWindow,
    now = () => performance.now(),
    pause = relinquish,
  }: {
    read?: () => number;
    write?: (value: number) => void;
    now?: () => number;
    pause?: () => Promise<void>;
  } = {},
): Promise<T> {
  const initial = initialWindow(read());
  let size = initial,
    elapsed = 0;
  while (true) {
    let bytes = 0,
      count = 0;
    const begin = now();
    while (count < size && bytes < BATCH_BYTES) {
      const step = steps.next();
      if (step.done) {
        if (size !== initial) write(size);
        return step.value;
      }
      count++;
      bytes += step.value;
    }
    const local = now() - begin;
    size = adjustedWindow(size, count, local);
    elapsed += local;
    if (elapsed >= 8 || bytes >= BATCH_BYTES) {
      await pause();
      elapsed = 0;
    }
  }
}

export function* batches<T>(
  rows: Iterable<T>,
  cost: (row: T) => number,
  limit = initialWindow(),
  byteLimit = BATCH_BYTES,
) {
  let batch: T[] = [],
    bytes = 0;
  for (const row of rows) {
    const size = cost(row);
    if (batch.length && (batch.length >= limit || bytes + size > byteLimit)) {
      yield batch;
      batch = [];
      bytes = 0;
    }
    batch.push(row);
    bytes += size;
  }
  if (batch.length) yield batch;
}

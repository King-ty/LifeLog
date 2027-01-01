// Runtime surface used by the shared CLI. No dynamic module loader or
// environment enumeration is exposed to the bundle.
import { Buffer } from 'buffer/';
import * as streams from 'web-streams-polyfill';
import {
  AbortController,
  AbortSignal,
} from 'abort-controller/dist/abort-controller.mjs';
import { installCodecs } from './codec.mjs';
import { installTransport } from './transport.mjs';

const env = JSON.parse(__environment());
const output = (isTTY, stderr) => ({
  isTTY,
  write(text, done) {
    __output(stderr, String(text));
    done?.();
    return true;
  },
});
const stdout = output(env.ttyOut, false);
const stderr = output(env.ttyErr, true);
const log = (...args) => stdout.write(args.join(' ') + '\n');
const error = (...args) => stderr.write(args.join(' ') + '\n');
const timers = new Map();
let nextTimer = 0;
function schedule(callback, delay, ...args) {
  const id = ++nextTimer;
  timers.set(id, {
    at: __now() + Math.max(0, Number(delay) || 0),
    callback: () => callback(...args),
  });
  return id;
}
function tick() {
  if (!timers.size) return false;
  const [id, timer] = [...timers].sort((a, b) => a[1].at - b[1].at)[0];
  const wait = timer.at - __now();
  if (wait > 0) __wait(Math.ceil(wait));
  if (__now() >= timer.at) {
    timers.delete(id);
    timer.callback();
  }
  return true;
}
function copy(value, seen = new Map()) {
  if (value === null || typeof value !== 'object') return value;
  if (seen.has(value)) return seen.get(value);
  if (value instanceof Date) return new Date(value.getTime());
  if (value instanceof ArrayBuffer || ArrayBuffer.isView(value))
    return value.slice();
  const out = Array.isArray(value)
    ? []
    : value instanceof Map
      ? new Map()
      : value instanceof Set
        ? new Set()
        : {};
  seen.set(value, out);
  if (value instanceof Map) {
    for (const [k, v] of value) out.set(copy(k, seen), copy(v, seen));
  } else if (value instanceof Set) {
    for (const item of value) out.add(copy(item, seen));
  } else {
    for (const key of Object.keys(value)) {
      if (key === '__proto__')
        Object.defineProperty(out, key, {
          value: copy(value[key], seen),
          enumerable: true,
          writable: true,
          configurable: true,
        });
      else out[key] = copy(value[key], seen);
    }
  }
  return out;
}
const process = {
  platform: env.platform,
  arch: env.arch,
  env: env.env,
  pid: env.pid,
  cwd: () => env.cwd,
  execPath: env.argv[0],
  argv: [env.argv[0], 'lifelog', ...env.argv.slice(1)],
  exitCode: 0,
  stdout,
  stderr,
  stdin: {
    isTTY: env.ttyIn,
    async *[Symbol.asyncIterator]() {
      for (;;) {
        const chunk = __read(0, -1, 65536);
        if (!chunk.length) return;
        yield chunk;
      }
    },
  },
};
Object.assign(globalThis, streams, {
  Buffer,
  process,
  console: { log, error, warn: error, debug: () => {} },
  structuredClone: copy,
  performance: { now: __now },
  queueMicrotask: (fn) => Promise.resolve().then(fn),
  setTimeout: schedule,
  clearTimeout: (id) => timers.delete(id),
  __tick: tick,
  __tmp: env.tmp,
  AbortController,
  AbortSignal,
});
installCodecs(env.timeZone);
installTransport();

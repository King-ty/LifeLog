import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createInterface } from 'node:readline';
import type { NativeInvoke } from '../../../lib/platform/native-store.ts';

export type HostOptions = {
  binary: string;
  dir?: string;
  cacheDir?: string;
  ephemeralVault?: boolean;
  env?: NodeJS.ProcessEnv;
};

export type CliHost = {
  invoke: NativeInvoke;
  close(): Promise<void>;
};

/** Spawns the shared Rust host (`lifelog-host`) and exposes a Tauri-like invoke. */
export async function startCliHost(options: HostOptions): Promise<CliHost> {
  const args: string[] = [];
  if (options.dir) args.push('--dir', options.dir);
  if (options.cacheDir) args.push('--cache-dir', options.cacheDir);
  if (options.ephemeralVault) args.push('--ephemeral-vault');
  const child: ChildProcessWithoutNullStreams = spawn(options.binary, args, {
    stdio: ['pipe', 'pipe', 'pipe'],
    env: { ...process.env, ...options.env },
  });
  let exited = false;
  let tail = '';
  const traceStderr =
    process.env.LIFELOG_HOST_TRACE === '1' ||
    !!process.env.LIFELOG_TEST_TRANSPORT_TRACE;
  child.stderr.on('data', (chunk: Buffer) => {
    const text = chunk.toString('utf8');
    tail = (tail + text).slice(-4096);
    // Sidecar stderr only carries static-tag transport diagnostics when enabled.
    if (traceStderr && process.env.LIFELOG_TEST_TRANSPORT_TRACE)
      process.stderr.write(text);
  });
  type Pending = { resolve: (v: unknown) => void; reject: (e: Error) => void };
  const pending = new Map<number, Pending>();
  let seq = 0;
  let serial = Promise.resolve();
  const lines = createInterface({ input: child.stdout });
  lines.on('line', (line) => {
    let reply: { id?: number; data?: unknown; error?: unknown };
    try {
      reply = JSON.parse(line);
    } catch {
      return;
    }
    if (typeof reply.id !== 'number') return;
    const item = pending.get(reply.id);
    if (!item) return;
    pending.delete(reply.id);
    if ('error' in reply) {
      const text = String(reply.error);
      if (process.env.LIFELOG_HOST_TRACE === '1')
        process.stderr.write(`[lifelog-host] ${text}\n`);
      item.reject(new Error(text));
    } else item.resolve(reply.data);
  });
  const failAll = () => {
    exited = true;
    for (const item of pending.values()) item.reject(new Error('host.stopped'));
    pending.clear();
  };
  child.on('error', failAll);
  child.on('close', () => {
    void tail;
    failAll();
  });
  // The current host processes requests serially; serialize writes here too so
  // replies arrive in order and memory stays bounded.
  const invoke: NativeInvoke = <T>(
    command: string,
    args?: Record<string, unknown>,
  ) => {
    const task = serial.then(
      () =>
        new Promise<T>((resolve, reject) => {
          if (exited) {
            reject(new Error('host.stopped'));
            return;
          }
          const id = ++seq;
          if (process.env.LIFELOG_HOST_TRACE === '1') {
            const p = (
              args as
                | {
                    patch?: {
                      selection?: unknown;
                      files?: Record<string, string>;
                    };
                    selection?: unknown;
                  }
                | undefined
            )?.patch;
            const selection = p?.selection ?? args?.selection ?? null;
            const files = p ? Object.keys(p.files ?? {}).join(',') : '';
            process.stderr.write(
              `[lifelog-host] -> ${command}${(() => {
                const g =
                  command === 'git_cache'
                    ? (
                        args as
                          | {
                              operation?: {
                                command?: { op?: unknown };
                                target?: { kind?: unknown; branch?: unknown };
                              };
                            }
                          | undefined
                      )?.operation
                    : undefined;
                const op = g?.command?.op;
                const kind = g?.target?.kind;
                const branch = g?.target?.branch;
                const head = typeof op === 'string' ? ':' + op : '';
                const meta =
                  typeof kind === 'string' || typeof branch === 'string'
                    ? `[${typeof kind === 'string' ? kind : 'hosted'}#${typeof branch === 'string' ? branch : ''}]`
                    : '';
                return head + meta;
              })()} ${JSON.stringify(selection)} files=${files}\n`,
            );
          }
          pending.set(id, {
            resolve: (v) => resolve(v as T),
            reject,
          });
          child.stdin.write(
            JSON.stringify({ id, cmd: command, args: args ?? null }) + '\n',
          );
        }),
    );
    serial = task.then(
      () => undefined,
      () => undefined,
    );
    return task;
  };
  // If a caller exits unexpectedly without closing, end stdin and terminate
  // the sidecar so the CLI can never hang on shutdown.
  const cleanup = () => {
    try {
      child.stdin.end();
    } catch {
      /* ignore */
    }
    child.kill('SIGKILL');
  };
  process.once('exit', cleanup);
  await invoke<{ ok: boolean }>('ping');
  return {
    invoke,
    async close() {
      await serial;
      process.off('exit', cleanup);
      try {
        child.stdin.end();
      } catch {
        /* ignore */
      }
      if (!exited) {
        const done = new Promise<void>((resolve) =>
          child.once('close', () => resolve()),
        );
        const timer = setTimeout(() => child.kill('SIGKILL'), 3000);
        timer.unref();
        await done;
        clearTimeout(timer);
      }
    },
  };
}

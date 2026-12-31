import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createInterface } from 'node:readline';
import type { NativeInvoke } from '../../lib/platform/native-store.ts';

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
  child.stderr.on('data', (chunk: Buffer) => {
    tail = (tail + chunk.toString('utf8')).slice(-4096);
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
    if ('error' in reply) item.reject(new Error(String(reply.error)));
    else item.resolve(reply.data);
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
  await invoke<{ ok: boolean }>('ping');
  return {
    invoke,
    async close() {
      await serial;
      child.stdin.end();
      if (!exited)
        await new Promise<void>((resolve) =>
          child.once('close', () => resolve()),
        );
    },
  };
}

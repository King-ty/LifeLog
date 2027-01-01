import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import vm from 'node:vm';
import ts from 'typescript';
const lockSource = fs.readFileSync(
  new URL(
    '../../harmonyos/entry/src/main/ets/host/FileLock.ets',
    import.meta.url,
  ),
  'utf8',
);
const source =
  lockSource +
  fs.readFileSync(
    new URL(
      '../../harmonyos/entry/src/main/ets/host/WorkspaceFiles.ets',
      import.meta.url,
    ),
    'utf8',
  );
const transpiled = ts.transpileModule(
  source.replace(/^import .*;\n/gm, '').replaceAll('export ', ''),
  {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
    },
  },
).outputText;

export async function fixture(run) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'timeflow-harmony-files-'));
  const failures = { phase: '', partial: false };
  const clock = { now: undefined };
  class HostDate extends Date {
    static now() {
      return clock.now ?? Date.now();
    }
  }
  const reads = [];
  const fds = new Map();
  const adapter = {
    OpenMode: {
      CREATE: fs.constants.O_CREAT,
      READ_WRITE: fs.constants.O_RDWR,
      TRUNC: fs.constants.O_TRUNC,
    },
    accessSync: fs.existsSync,
    mkdirSync: (p) => fs.mkdirSync(p, { recursive: true }),
    readTextSync: (p) => {
      reads.push(path.basename(p));
      return fs.readFileSync(p, 'utf8');
    },
    statSync: fs.statSync,
    openSync(p, flags) {
      const fd = fs.openSync(p, flags);
      fds.set(fd, p);
      return {
        fd,
        tryLock() {
          if (failures.phase === 'lock') throw new Error('busy');
        },
        unlock() {},
      };
    },
    closeSync(file) {
      fs.closeSync(file.fd);
      fds.delete(file.fd);
    },
    writeSync(fd, data, options) {
      if (failures.phase === 'write' && fds.get(fd).includes('workspace.json.'))
        throw new Error('disk full');
      const bytes = Buffer.from(data);
      return fs.writeSync(
        fd,
        bytes,
        0,
        failures.partial ? Math.min(7, bytes.length) : bytes.length,
        options.offset,
      );
    },
    fsyncSync(fd) {
      if (failures.phase === 'flush' && fds.get(fd).includes('workspace.json.'))
        throw new Error('flush failed');
      fs.fsyncSync(fd);
    },
    renameSync(from, to) {
      if (failures.phase === 'rename' && to.endsWith('workspace.json'))
        throw new Error('rename failed');
      fs.renameSync(from, to);
    },
    unlinkSync: fs.unlinkSync,
    listFileSync: fs.readdirSync,
  };
  const NativeStore = vm.runInNewContext(transpiled + '\nWorkspaceFiles;', {
    fs: adapter,
    util: {
      TextEncoder: class {
        encodeInto(text) {
          return new TextEncoder().encode(text);
        }
      },
      generateRandomUUID: () => crypto.randomUUID(),
    },
    Uint8Array,
    ArrayBuffer,
    Date: HostDate,
    setTimeout,
    JSON,
    Object,
    Error,
  });
  try {
    return await run({
      store: new NativeStore(dir),
      dir,
      failures,
      clock,
      reads,
      reopen: () => new NativeStore(dir),
    });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

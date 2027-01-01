// Only the calls used by the shared command handlers. File writes complete
// synchronously before the writer returns, so there is no queued drain.
export const homedir = () => process.env.HOME;
export const tmpdir = () => __tmp;
export const resolve = (path) => __path('resolve', path, '');
export const dirname = (path) => __path('parent', path, '');
export const join = (first, ...parts) =>
  parts.reduce((p, item) => __path('join', p, item), first);
export const randomUUID = () => __uuid();
const bytes = (value) => (typeof value === 'string' ? __encode(value) : value);
let hashNo = 0;
export function createHash(name) {
  if (name !== 'sha256') throw new TypeError('SHA-256');
  const id = ++hashNo;
  return {
    update(value) {
      __hashUpdate(id, bytes(value));
      return this;
    },
    digest(type) {
      if (type !== 'hex') throw new TypeError('hex');
      return __hashFinish(id);
    },
  };
}
const info = (mode, path) => {
  const [size, file, link] = JSON.parse(__path(mode, path, ''));
  return { size, isFile: () => file, isSymbolicLink: () => link };
};
export const lstatSync = (path) => info('lstat', path);
export const stat = async (path) => info('stat', path);
export const mkdir = async (path) => {
  __path('mkdir', path, '');
};
export const mkdtemp = async (prefix) => __path('temp', prefix, '');
export const link = async (a, b) => {
  __path('link', a, b);
};
export const rename = async (a, b) => {
  __path('rename', a, b);
};
export const rm = async (path, opts) => {
  __path(opts?.recursive ? 'rmdir' : 'rm', path, '');
};
let nextFile = 0;
function descriptor(path, mode) {
  const id = ++nextFile;
  __open(id, path, mode);
  return id;
}
export async function open(path, mode) {
  const id = descriptor(path, mode);
  return {
    async close() {
      __close(id);
    },
    async stat() {
      return { size: __size(id) };
    },
    async sync() {
      __sync(id);
    },
    async read(target, offset, length, position) {
      const data = __read(id, position ?? -1, length);
      target.set(data, offset);
      return { bytesRead: data.byteLength, buffer: target };
    },
  };
}
export async function* createReadStream(path, options = {}) {
  const id = descriptor(path, 'r');
  const decoder = options.encoding
    ? new TextDecoder('utf-8', { ignoreBOM: true })
    : null;
  try {
    for (;;) {
      const block = __read(id, -1, options.highWaterMark ?? 65536);
      if (!block.length) break;
      yield decoder ? decoder.decode(block, { stream: true }) : block;
    }
    if (decoder) yield decoder.decode();
  } finally {
    __close(id);
  }
}
export async function readFile(path, encoding) {
  const chunks = [];
  for await (const block of createReadStream(path)) chunks.push(block);
  const data = Buffer.concat(chunks);
  return encoding
    ? new TextDecoder('utf-8', { ignoreBOM: true }).decode(data)
    : data;
}
function write(path, value, mode) {
  const id = descriptor(path, mode);
  try {
    __write(id, bytes(value));
  } finally {
    __close(id);
  }
}
export const writeFile = async (path, value, opts) =>
  write(path, value, opts?.flag ?? 'w');
export const appendFile = async (path, value) => write(path, value, 'a');
export function createWriteStream(path, options = {}) {
  const id = descriptor(path, options.flags ?? 'w');
  const close = new Set();
  return {
    closed: false,
    on() {
      return this;
    },
    off() {
      return this;
    },
    once(event, cb) {
      if (event === 'close') close.add(cb);
      return this;
    },
    write(data) {
      __write(id, bytes(data));
      return true;
    },
    end(done) {
      this.destroy();
      done?.();
    },
    destroy() {
      if (this.closed) return;
      __close(id);
      this.closed = true;
      for (const cb of close) cb();
    },
  };
}
export function createInterface({ output }) {
  return {
    async question(prompt) {
      output.write(prompt);
      return __line();
    },
    close() {},
  };
}

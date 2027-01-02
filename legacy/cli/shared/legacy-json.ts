import { createReadStream, createWriteStream } from 'node:fs';
import { mkdtemp, open, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AppError } from '../../../lib/errors.ts';

export type LegacySpool = { path: string; count: number };
export type LegacyScan = {
  /** Parsed v1 document with every `entries` array replaced by []. */
  skeleton: unknown;
  /** Spools keyed by dotted JSON path (e.g. `workspace.entries`). */
  spools: Record<string, LegacySpool>;
  dispose(): Promise<void>;
};

const invalid = () => new AppError('file.backupInvalid');

/** Incremental JSON tokenizer with UTF-8 stream decoding (no trailing-comma tolerance). */
export class JsonTokenizer {
  private buf = '';
  private pos = 0;
  private eof = false;
  private readonly it: AsyncIterator<string>;
  constructor(source: AsyncIterable<Buffer> | string) {
    this.it = this.pump(source)[Symbol.asyncIterator]();
  }
  private async *pump(
    source: AsyncIterable<Buffer> | string,
  ): AsyncGenerator<string> {
    if (typeof source === 'string') {
      yield source.replace(/^\uFEFF/, '');
      return;
    }
    const decoder = new TextDecoder('utf-8', { fatal: true });
    let first = true;
    for await (const chunk of source) {
      const out = decoder.decode(chunk, { stream: true });
      yield first ? out.replace(/^\uFEFF/, '') : out;
      first = false;
    }
    yield decoder.decode();
  }
  async need(chars = 1) {
    while (!this.eof && this.buf.length - this.pos < chars) {
      const r = await this.it.next();
      this.buf = this.buf.slice(this.pos) + (r.done ? '' : r.value);
      this.pos = 0;
      if (r.done) this.eof = true;
    }
    return this.buf.length - this.pos;
  }
  peekChar() {
    return this.buf[this.pos];
  }
  advanceChar() {
    this.pos++;
  }
  async skipWs() {
    while ((await this.need()) > 0) {
      if (!/[\t\n\r ]/.test(this.buf[this.pos])) break;
      this.pos++;
    }
  }
  /** Returns `null` at EOF; the returned token may be a JSON null via `{kind:'literal', value:null}`. */
  async peek(): Promise<'eof' | 'value' | '}' | ']' | ':' | ','> {
    await this.skipWs();
    if ((await this.need()) === 0) return 'eof';
    const c = this.buf[this.pos];
    if (c === '}' || c === ']' || c === ':' || c === ',') return c;
    return 'value';
  }
  async consumePunct(p: '}' | ']' | ':' | ',') {
    await this.skipWs();
    if ((await this.need()) === 0 || this.buf[this.pos] !== p) throw invalid();
    this.pos++;
  }
  async readString(): Promise<string> {
    await this.skipWs();
    if ((await this.need()) === 0 || this.buf[this.pos] !== '"')
      throw invalid();
    let start = this.pos;
    let rel = 1;
    while (true) {
      while (start + rel >= this.buf.length && !this.eof) {
        const prevPos = this.pos;
        await this.need(start - prevPos + rel + 1);
        start -= prevPos; // need() compacts and resets pos to 0
      }
      if (start + rel >= this.buf.length) throw invalid();
      const ch = this.buf[start + rel];
      if (ch === '\\') {
        rel += 2;
        continue;
      }
      if (ch === '"') {
        const raw = this.buf.slice(start, start + rel + 1);
        this.pos = start + rel + 1;
        let v: unknown;
        try {
          v = JSON.parse(raw);
        } catch {
          throw invalid();
        }
        if (typeof v !== 'string') throw invalid();
        return v;
      }
      rel++;
    }
  }
  /** Read any non-container token (string, number, true/false/null). */
  async readScalar(): Promise<unknown> {
    await this.skipWs();
    if ((await this.need()) === 0) throw invalid();
    const c = this.buf[this.pos];
    if (c === '"') return this.readString();
    let start = this.pos;
    let rel = 0;
    while (true) {
      while (start + rel >= this.buf.length && !this.eof) {
        const prevPos = this.pos;
        await this.need(start - prevPos + rel + 1);
        start -= prevPos;
      }
      if (start + rel >= this.buf.length) break;
      if (/[\t\n\r ,[\]{}:]/.test(this.buf[start + rel])) break;
      rel++;
    }
    const end = start + rel;
    const word = this.buf.slice(start, end);
    this.pos = end;
    if (word === 'true') return true;
    if (word === 'false') return false;
    if (word === 'null') return null;
    if (/^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(word)) {
      const n = Number(word);
      if (Number.isFinite(n)) return n;
    }
    throw invalid();
  }
}

type Context = {
  dir: string;
  spools: Record<string, LegacySpool>;
  writers: ReturnType<typeof createWriteStream>[];
  writerError: Error | null;
  seq: number;
};

async function writeLine(
  writer: ReturnType<typeof createWriteStream>,
  line: string,
) {
  await new Promise<void>((resolve, reject) => {
    const onErr = (e: Error) => {
      cleanup();
      reject(e);
    };
    const onDrain = () => {
      cleanup();
      resolve();
    };
    const cleanup = () => {
      writer.off('error', onErr);
      writer.off('drain', onDrain);
    };
    writer.on('error', onErr);
    if (writer.write(line, 'utf8')) {
      cleanup();
      resolve();
    } else writer.on('drain', onDrain);
  });
}

async function readValue(
  tok: JsonTokenizer,
  ctx: Context,
  path: string,
  key: string | null,
  depth: number,
): Promise<unknown> {
  if (depth > 256) throw invalid();
  const next = await tok.peek();
  if (next === 'value') {
    await tok.skipWs();
    if ((await tok.need(1)) === 0) throw invalid();
    if (tok.peekChar() === '{') {
      tok.advanceChar();
      const obj: Record<string, unknown> = {};
      if ((await tok.peek()) === '}') {
        await tok.consumePunct('}');
        return obj;
      }
      while (true) {
        const k = await tok.readString();
        if (k === '__proto__' || Object.hasOwn(obj, k)) throw invalid();
        await tok.consumePunct(':');
        const childPath = path ? `${path}.${k}` : k;
        obj[k] = await readValue(tok, ctx, childPath, k, depth + 1);
        const after = await tok.peek();
        if (after === ',') {
          await tok.consumePunct(',');
          continue;
        }
        if (after === '}') {
          await tok.consumePunct('}');
          return obj;
        }
        throw invalid();
      }
    }
    if ((await tok.need(1)) > 0 && tok.peekChar() === '[') {
      tok.advanceChar();
      // Stream entries arrays (validated per element) to local spools.
      if (key === 'entries') {
        const spoolPath = join(ctx.dir, `entries-${ctx.seq++}.ndjson`);
        const writer = createWriteStream(spoolPath, { mode: 0o600 });
        // Capture errors early (streams open lazily) so a rejection never emits
        // an unhandled error event, including after an aborted scan.
        writer.on('error', (err) => {
          ctx.writerError ??= err;
        });
        ctx.writers.push(writer);
        const spool: LegacySpool = { path: spoolPath, count: 0 };
        if (Object.hasOwn(ctx.spools, path)) throw invalid();
        ctx.spools[path] = spool;
        let index = 0;
        if ((await tok.peek()) !== ']')
          while (true) {
            const item = await readValue(
              tok,
              ctx,
              path + '[]',
              null,
              depth + 1,
            );
            await writeLine(writer, JSON.stringify([index++, item]) + '\n');
            spool.count = index;
            const after = await tok.peek();
            if (after === ',') {
              await tok.consumePunct(',');
              continue;
            }
            break;
          }
        await tok.consumePunct(']');
        await new Promise<void>((resolve, reject) =>
          writer.end((err?: Error | null) => (err ? reject(err) : resolve())),
        );
        return [];
      }
      const arr: unknown[] = [];
      if ((await tok.peek()) !== ']')
        while (true) {
          arr.push(
            await readValue(
              tok,
              ctx,
              `${path}[${arr.length}]`,
              null,
              depth + 1,
            ),
          );
          const after = await tok.peek();
          if (after === ',') {
            await tok.consumePunct(',');
            continue;
          }
          break;
        }
      await tok.consumePunct(']');
      return arr;
    }
    return tok.readScalar();
  }
  throw invalid();
}

/** Incrementally parse a v1 JSON backup: every `entries` array is spooled
 * (one NDJSON line per `[index, value]`) and replaced by [] in the skeleton. */
export async function scanLegacyBackup(path: string): Promise<LegacyScan> {
  return scanLegacyBackupSource(
    createReadStream(path, { highWaterMark: 256 * 1024 }),
  );
}
export async function scanLegacyBackupText(text: string): Promise<LegacyScan> {
  return scanLegacyBackupSource(text);
}
export async function scanLegacyBackupSource(
  source: AsyncIterable<Buffer> | string,
): Promise<LegacyScan> {
  const dir = await mkdtemp(join(tmpdir(), 'lifelog-legacy-convert-'));
  const ctx: Context = {
    dir,
    spools: {},
    writers: [],
    writerError: null,
    seq: 0,
  };
  try {
    const tok = new JsonTokenizer(source);
    const skeleton = await readValue(tok, ctx, '', null, 0);
    if ((await tok.peek()) !== 'eof') throw invalid();
    if (ctx.writerError) throw invalid();
    return {
      skeleton,
      spools: ctx.spools,
      dispose: () => rm(dir, { recursive: true, force: true }),
    };
  } catch (error) {
    await Promise.all(
      ctx.writers.map(
        (w) =>
          new Promise<void>((done) => {
            if (w.closed) return done();
            w.once('close', () => done());
            w.destroy();
          }),
      ),
    );
    await rm(dir, { recursive: true, force: true });
    throw error instanceof AppError ? error : invalid();
  }
}

/** Bounded pages of `[index, value]` rows from a legacy spool. */
export async function* spoolRows(
  spool: LegacySpool | undefined,
): AsyncIterable<[number, unknown][]> {
  if (!spool) return;
  const file = await open(spool.path, 'r');
  const { size } = await file.stat();
  const buf = Buffer.alloc(Math.max(1, Math.min(size, 1 << 20)));
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let offset = 0,
    pending = '';
  try {
    while (offset < size) {
      const { bytesRead } = await file.read(buf, 0, buf.length, offset);
      if (!bytesRead) throw invalid();
      offset += bytesRead;
      const lines = (
        pending + decoder.decode(buf.subarray(0, bytesRead), { stream: true })
      ).split('\n');
      pending = lines.pop()!;
      let batch: [number, unknown][] = [];
      for (const line of lines) {
        if (!line) continue;
        batch.push(JSON.parse(line));
        if (batch.length === 256) {
          yield batch;
          batch = [];
        }
      }
      if (batch.length) yield batch;
    }
    pending += decoder.decode();
    if (pending.trim()) yield [JSON.parse(pending)];
  } finally {
    await file.close();
  }
}

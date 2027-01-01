// These adapters implement the UTF-8, deflate-raw and IANA parts used by
// archive-backup, legacy JSON conversion, time reports and agent previews.
const pad = (n) => String(n).padStart(2, '0');
const bytes = (b) =>
  b instanceof Uint8Array
    ? b
    : ArrayBuffer.isView(b)
      ? new Uint8Array(b.buffer, b.byteOffset, b.byteLength)
      : new Uint8Array(b);
function incompleteTail(data) {
  let start = data.length - 1;
  while (
    start >= 0 &&
    start >= data.length - 3 &&
    (data[start] & 0xc0) === 0x80
  )
    start--;
  if (start < 0) return 0;
  const byte = data[start];
  const size = byte >= 0xf0 ? 4 : byte >= 0xe0 ? 3 : byte >= 0xc0 ? 2 : 1;
  return data.length - start < size ? data.length - start : 0;
}
class Utf8Decoder {
  constructor(label = 'utf-8', options = {}) {
    if (!/^utf-?8$/i.test(label)) throw new RangeError('UTF-8');
    this.fatal = !!options.fatal;
    this.ignoreBOM = !!options.ignoreBOM;
    this.initial = true;
  }
  decode(input, { stream = false } = {}) {
    let data = bytes(input);
    if (this.tail?.length) data = Buffer.concat([this.tail, data]);
    const rest = stream ? incompleteTail(data) : 0;
    this.tail = rest ? new Uint8Array(data.subarray(-rest)) : undefined;
    let text = __decode(
      rest ? data.subarray(0, data.length - rest) : data,
      this.fatal,
    );
    if (text.length && this.initial) {
      if (!this.ignoreBOM && text.charCodeAt(0) === 0xfeff)
        text = text.slice(1);
      this.initial = false;
    }
    if (!stream) this.initial = true;
    return text;
  }
}
function calendar(defaultZone) {
  return function DateTimeFormat(locale = 'en-US', opts = {}) {
    const timeZone = opts.timeZone ?? defaultZone;
    __date(timeZone, 0);
    function formatToParts(input) {
      const [year, month, day, hour, minute, second, seconds] = __date(
        timeZone,
        +input,
      );
      const offset = Math.abs(seconds);
      const label =
        'GMT' +
        (seconds < 0 ? '-' : '+') +
        pad(Math.floor(offset / 3600)) +
        ':' +
        pad(Math.floor(offset / 60) % 60) +
        (offset % 60 ? ':' + pad(offset % 60) : '');
      const parts = {
        year: String(year).padStart(4, '0'),
        month: pad(month),
        day: pad(day),
        hour: pad(hour),
        minute: pad(minute),
        second: pad(second),
      };
      if (opts.timeZoneName) parts.timeZoneName = label;
      return Object.entries(parts).map(([type, value]) => ({ type, value }));
    }
    return {
      formatToParts,
      resolvedOptions: () => ({ timeZone, locale }),
      format: (date) =>
        formatToParts(date)
          .slice(0, 3)
          .map((p) => p.value)
          .join('-'),
    };
  };
}
// zip.js uses one stream per bounded member. The Rust decoder also limits
// actual output, independently of the archive's advertised sizes.
function compression(inflate) {
  return class extends TransformStream {
    constructor(format) {
      if (format !== 'deflate-raw') throw new RangeError('deflate-raw');
      const chunks = [];
      let total = 0;
      super({
        transform(chunk) {
          total += chunk.length;
          if (total > 17 * 1024 * 1024)
            throw new RangeError('file.backupInvalid');
          chunks.push(chunk);
        },
        flush(controller) {
          const data = chunks.length === 1 ? chunks[0] : Buffer.concat(chunks);
          controller.enqueue(__deflate(data, inflate));
        },
      });
    }
  };
}
export function installCodecs(defaultZone) {
  Object.assign(globalThis, {
    TextEncoder: class {
      encode(input = '') {
        return __encode(String(input));
      }
    },
    TextDecoder: Utf8Decoder,
    btoa: (data) => __toBase64(Buffer.from(data, 'binary')),
    atob: (data) => Buffer.from(__fromBase64(data)).toString('binary'),
    crypto: {
      randomUUID: __uuid,
      getRandomValues(array) {
        bytes(array).set(__random(array.byteLength));
        return array;
      },
      subtle: {
        async digest(algorithm, input) {
          return __digest(algorithm.name || algorithm, bytes(input)).buffer;
        },
      },
    },
    CompressionStream: compression(false),
    DecompressionStream: compression(true),
    Intl: { DateTimeFormat: calendar(defaultZone) },
  });
}

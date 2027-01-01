// The CLI uses synchronous native I/O with a wall-time transport timeout.
// Keep the shared provider request, status and receipt handling in charge.
class HeaderMap {
  constructor(values = {}) {
    this.values = new Map();
    for (const [key, value] of Object.entries(values)) this.set(key, value);
  }
  set(key, value) {
    this.values.set(key.toLowerCase(), String(value));
  }
  get(key) {
    return this.values.get(key.toLowerCase()) ?? null;
  }
}
export function installTransport() {
  AbortSignal.prototype.throwIfAborted = function () {
    if (this.aborted) throw new Error('sync.revoked');
  };
  AbortSignal.timeout = (ms) => {
    const controller = new AbortController();
    setTimeout(() => controller.abort(), ms);
    return controller.signal;
  };
  AbortSignal.any = (signals) => {
    const controller = new AbortController();
    for (const s of signals) {
      if (s.aborted) {
        controller.abort();
        break;
      }
      s.addEventListener('abort', () => controller.abort(), { once: true });
    }
    return controller.signal;
  };
  globalThis.Headers = HeaderMap;
  globalThis.URL = class {
    constructor(url) {
      Object.assign(this, JSON.parse(__parseUrl(String(url))));
    }
  };
  globalThis.fetch = async (url, init = {}) => {
    init.signal?.throwIfAborted();
    const headers = Object.fromEntries(init.headers.values);
    if (init.cache === 'no-store' || init.cache === 'no-cache')
      headers['cache-control'] = 'no-cache';
    const result = JSON.parse(
      __request(
        JSON.stringify({
          url,
          headers,
          method: init.method ?? 'GET',
          body: init.body,
        }),
      ),
    );
    return {
      status: result.status,
      ok: result.status >= 200 && result.status < 300,
      headers: new HeaderMap(result.headers),
      async json() {
        return JSON.parse(result.body);
      },
    };
  };
}

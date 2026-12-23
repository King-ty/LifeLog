// The build replaces both markers. A cache represents one complete app version.
const CACHE = 'timeflow-app-v5-__LIFELOG_BUILD__';
// Resolve everything against this worker's directory so root hosting and
// sub-path hosting (for example GitHub project pages) share one template.
const BASE = new URL('./', self.location.href);
const ASSETS = /* LIFELOG_PRECACHE */ [];
const SHELL = [
  './',
  'manifest.webmanifest',
  'icon.svg',
  'favicon.svg',
  'icon-192.png',
  'icon-512.png',
  'apple-touch-icon.png',
  'icon.svg?v=e1',
  'favicon.svg?v=e1',
  'icon-192.png?v=e1',
  'icon-512.png?v=e1',
  'apple-touch-icon.png?v=e1',
];
const toUrl = (path) => new URL(path, BASE);
const ASSET_PATHS = ASSETS.map((path) => toUrl(path).pathname);
const SHELL_KEYS = SHELL.map((path) => {
  const url = toUrl(path);
  return url.pathname + url.search;
});
self.addEventListener('install', (event) => {
  // No skipWaiting: existing tabs and their drafts keep their current version.
  // A failed download rejects installation; the previous worker stays active.
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) =>
        cache.addAll(
          [...SHELL, ...ASSETS].map(
            (path) => new Request(toUrl(path).href, { cache: 'reload' }),
          ),
        ),
      ),
  );
});
self.addEventListener('message', (event) => {
  // Sent only after the user confirms reloading an idle tab.
  if (event.data?.type === 'timeflow-skip-waiting') self.skipWaiting();
});
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith('timeflow-app-') && key !== CACHE)
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});
self.addEventListener('fetch', (event) => {
  const request = event.request,
    url = new URL(request.url);
  if (
    request.method !== 'GET' ||
    url.origin !== self.location.origin ||
    !url.pathname.startsWith(BASE.pathname) ||
    url.pathname.slice(BASE.pathname.length).startsWith('api/') ||
    url.pathname.includes('auth') ||
    request.headers.has('Authorization')
  )
    return;
  const navigation = request.mode === 'navigate';
  const publicAsset =
    ASSET_PATHS.includes(url.pathname) ||
    SHELL_KEYS.includes(url.pathname + url.search);
  if (!navigation && !publicAsset) return;
  // Serve the shell and code from the same build, including panels never opened
  // before going offline. No time records, API responses or tokens are cached.
  event.respondWith(
    (async () => {
      try {
        const cache = await caches.open(CACHE);
        // Hosts such as `vite preview` send `Vary: Origin`; precache requests
        // omit Origin while module scripts send it. These are same-origin,
        // build-pinned files, so match regardless of Vary.
        const cached = await cache.match(
          navigation ? toUrl('./').href : request,
          { ignoreVary: true },
        );
        if (cached) return cached;
      } catch {
        /* Storage can be revoked independently of the network. */
      }
      try {
        return await fetch(request);
      } catch {
        return new Response(
          'Offline resources are not ready. Reconnect and reopen LifeLog.',
          { status: 503 },
        );
      }
    })(),
  );
});
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(
    self.clients
      .matchAll({ type: 'window', includeUncontrolled: true })
      .then(async (windows) => {
        const client = windows.find(
          (candidate) => new URL(candidate.url).origin === self.location.origin,
        );
        if (client) {
          await client.focus();
          client.postMessage({ type: 'timeflow-open-reminders' });
        } else await self.clients.openWindow(toUrl('./?reminders=1').href);
      }),
  );
});

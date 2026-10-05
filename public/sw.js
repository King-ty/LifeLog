// The build replaces both markers. A cache represents one complete app version.
const CACHE = 'timeflow-app-v4-__LIFELOG_BUILD__';
const ASSETS = /* LIFELOG_PRECACHE */ [];
const SHELL = [
  '/',
  '/manifest.webmanifest',
  '/icon.svg',
  '/favicon.svg',
  '/icon-192.png',
  '/icon-512.png',
  '/apple-touch-icon.png',
  '/icon.svg?v=e1',
  '/favicon.svg?v=e1',
  '/icon-192.png?v=e1',
  '/icon-512.png?v=e1',
  '/apple-touch-icon.png?v=e1',
];
self.addEventListener('install', (event) => {
  // No skipWaiting: existing tabs and their drafts keep their current version.
  // A failed download rejects installation; the previous worker stays active.
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) =>
        cache.addAll(
          [...SHELL, ...ASSETS].map(
            (url) => new Request(url, { cache: 'reload' }),
          ),
        ),
      ),
  );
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
    url.pathname.startsWith('/api/') ||
    url.pathname.includes('auth') ||
    request.headers.has('Authorization') ||
    request.headers.has('RSC') ||
    url.searchParams.has('_rsc')
  )
    return;
  const navigation = request.mode === 'navigate';
  const publicAsset =
    ASSETS.includes(url.pathname) || SHELL.includes(url.pathname + url.search);
  if (!navigation && !publicAsset) return;
  // Serve the shell and code from the same build, including panels never opened
  // before going offline. No time records, API responses or tokens are cached.
  event.respondWith(
    (async () => {
      try {
        const cache = await caches.open(CACHE);
        const cached = await cache.match(navigation ? '/' : request);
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
        } else await self.clients.openWindow('/?reminders=1');
      }),
  );
});

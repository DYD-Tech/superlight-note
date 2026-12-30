// The build supplies version and urls. No note data or API responses enter this cache.
const prefix = 'sl-local-shell-';
const key = prefix + version;
self.addEventListener('install', (event) =>
  event.waitUntil(
    caches
      .open(key)
      .then((cache) => cache.addAll(urls.map((url) => new Request(url, { cache: 'reload' })))),
  ),
);
self.addEventListener('activate', (event) =>
  event.waitUntil(
    (async () => {
      for (const name of await caches.keys())
        if (name.startsWith(prefix) && name !== key) await caches.delete(name);
      await self.clients.claim();
    })(),
  ),
);
function local(url) {
  return url.pathname === '/app/' && url.searchParams.get('local') === '1';
}
self.addEventListener('fetch', (event) => {
  const request = event.request,
    url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== location.origin) return;
  const page = request.mode === 'navigate';
  if (page ? !local(url) : !urls.includes(url.pathname) || url.pathname === '/app/' || !event.clientId)
    return;
  event.respondWith(
    (async () => {
      if (!page) {
        const client = await self.clients.get(event.clientId);
        if (!client || !local(new URL(client.url))) return fetch(request);
      }
      return (await (await caches.open(key)).match(page ? '/app/' : url.pathname)) || fetch(request);
    })(),
  );
});

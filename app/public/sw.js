/*
 * ApnaGalla web app, offline (R13): keeps the app's files so it opens on a shop computer with no
 * internet. Bills made offline are kept in the browser and sync when the internet is back (the
 * app does that, not this file). Never touches the API (/v1/), the website pages or shared links.
 */
const ASSETS = 'ag-assets';
const SHELL = 'ag-shell';
const NOT_APP = /^\/(v1\/|p\/|s\/|privacy|delete-account|download|sw\.js|sw-assets\.json)|^\/$/;

self.addEventListener('install', (e) => {
  e.waitUntil(
    (async () => {
      const shell = await caches.open(SHELL);
      await shell.add(new Request('/app', { headers: { accept: 'text/html' }, cache: 'reload' }));
      const list = await fetch('/sw-assets.json', { cache: 'no-store' }).then((r) => r.json());
      const assets = await caches.open(ASSETS);
      const have = new Set((await assets.keys()).map((r) => new URL(r.url).pathname));
      const want = list.files.map((f) => '/' + f).filter((f) => !have.has(f));
      // A few at a time: a slow shop connection should not fail the whole install.
      for (let i = 0; i < want.length; i += 8) await Promise.all(want.slice(i, i + 8).map((f) => assets.add(f).catch(() => undefined)));
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    (async () => {
      // Drop files of older versions.
      const list = await fetch('/sw-assets.json', { cache: 'no-store' })
        .then((r) => r.json())
        .catch(() => null);
      if (list) {
        const keep = new Set(list.files.map((f) => '/' + f));
        const assets = await caches.open(ASSETS);
        for (const r of await assets.keys()) if (!keep.has(new URL(r.url).pathname)) await assets.delete(r);
      }
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || NOT_APP.test(url.pathname)) return;
  if (url.pathname.startsWith('/assets/')) {
    // Built files never change (their names carry a hash): the saved copy first.
    e.respondWith(
      caches.match(req).then(
        (hit) =>
          hit ||
          fetch(req).then((res) => {
            if (res.ok) void caches.open(ASSETS).then((c) => c.put(req, res.clone()));
            return res;
          }),
      ),
    );
    return;
  }
  if (req.mode === 'navigate') {
    // The app's pages: the internet first (always the newest app), the saved app when offline.
    e.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok && (res.headers.get('content-type') || '').includes('text/html')) void caches.open(SHELL).then((c) => c.put('/app', res.clone()));
          return res;
        })
        .catch(() => caches.open(SHELL).then((c) => c.match('/app')).then((r) => r || Response.error())),
    );
  }
});

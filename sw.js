const CACHE = 'notita-v35';
const FONTS = 'notita-fonts';
const SHELL = [
  './js/covers.js?v=27', './js/covers-dialog.js?v=27', './css/covers.css?v=27',
  './', './index.html', './css/style.css?v=27',
  './js/kinds.js?v=27', './js/kinds-dialog.js?v=27', './js/app.js?v=27', './js/db.js?v=27', './js/model.js?v=27', './js/ui.js?v=27', './js/icons.js?v=27', './js/calendar.js?v=27', './js/routines.js?v=27', './js/backup.js?v=27', './js/editor.js?v=27', './js/sync.js?v=27', './js/drive.js?v=27',
  './css/calendar.css?v=27', './css/routines.css?v=27', './js/inbox.js?v=27', './css/inbox.css?v=27',
  './manifest.webmanifest', './icons/icon.svg', './icons/icon-maskable.svg',
  './icons/icon-192.png', './icons/icon-512.png', './icons/icon-maskable-512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await cache.addAll(SHELL.map((path) => new Request(path, { cache: 'reload' })));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter((name) => name.startsWith('notita-') && name !== CACHE && name !== FONTS)
      .map((name) => caches.delete(name)));
    await self.clients.claim();
  })());
});

function navigation(event) {
  const cache = caches.open(CACHE);
  const update = fetch(event.request).catch(() => Response.error());
  event.waitUntil(Promise.all([cache, update]).then(([store, response]) => {
    if (response.ok && response.headers.get('content-type')?.includes('text/html')) {
      return store.put('./index.html', response.clone());
    }
  }).catch(() => {}));
  event.respondWith(cache.then((store) => store.match('./index.html'))
    .catch(() => undefined).then((cached) => cached ?? update));
}

async function staticAsset(request) {
  const cache = await caches.open(CACHE);
  const cached = await cache.match(request);
  if (cached) return cached;
  const response = await fetch(request);
  if (response.ok) {
    try {
      await cache.put(request, response.clone());
    } catch {
      // A cache write failure should not prevent loading the live asset.
    }
  }
  return response;
}

function fontAsset(event) {
  const request = event.request;
  const cache = caches.open(FONTS);
  const update = fetch(request).catch(() => Response.error());
  event.waitUntil(Promise.all([cache, update]).then(([store, response]) => {
    if (response.ok || response.type === 'opaque') return store.put(request, response.clone());
  }).catch(() => {}));
  event.respondWith(cache.then((store) => store.match(request))
    .catch(() => undefined)
    .then(async (cached) => {
      if (cached) return cached;
      const response = await update;
      if (response.type === 'error' && new URL(request.url).hostname === 'fonts.googleapis.com') {
        return new Response('', { headers: { 'Content-Type': 'text/css; charset=utf-8' } });
      }
      return response;
    }));
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com') {
    fontAsset(event);
    return;
  }
  if (/(^|\.)(google\.com|googleapis\.com|gstatic\.com)$/u.test(url.hostname)) return;
  if (request.mode === 'navigate') {
    const scope = new URL(self.registration.scope);
    if (url.origin === scope.origin && (url.pathname === scope.pathname
      || url.pathname === new URL('index.html', scope).pathname)) navigation(event);
  } else if (url.origin === self.location.origin) {
    event.respondWith(staticAsset(request));
  }
});

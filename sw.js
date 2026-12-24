const CACHE = 'notita-v55';
const FONTS = 'notita-fonts';
const SHELL = [
  './js/intro.js?v=47', './js/sort.js?v=47', './js/profile.js?v=47', './js/now.js?v=47', './js/today.js?v=47', './js/drafts.js?v=47',
  './js/dates.js?v=47', './js/task.js?v=47', './js/recurrence.js?v=47', './js/quickdate.js?v=47', './js/ics.js?v=47',
  './js/holidays.js?v=47', './js/calendar-data.js?v=47', './js/week.js?v=47', './js/agenda.js?v=47', './js/drag.js?v=47', './js/day-drag.js?v=47', './js/change.js?v=47',
  './js/calendar-options.js?v=47', './js/ics-files.js?v=47', './js/event-fields.js?v=47',
  './js/files.js?v=47', './js/alarms.js?v=47', './js/alarms-dialog.js?v=47', './css/alarms.css?v=47',
  './js/friends.js?v=47', './js/friends-core.js?v=47', './js/friends-db.js?v=47', './js/friends-sync.js?v=47', './js/pick-dialog.js?v=47', './css/friends.css?v=47',
  './js/covers.js?v=47', './js/covers-dialog.js?v=47', './css/covers.css?v=47',
  './', './index.html', './css/style.css?v=47',
  './js/kinds.js?v=47', './js/kinds-dialog.js?v=47', './js/app.js?v=47', './js/db.js?v=47', './js/model.js?v=47', './js/ui.js?v=47', './js/icons.js?v=47', './js/calendar.js?v=47', './js/routines.js?v=47', './js/backup.js?v=47', './js/editor.js?v=47', './js/sync.js?v=47', './js/drive.js?v=47',
  './css/calendar.css?v=47', './css/routines.css?v=47', './js/inbox.js?v=47', './css/inbox.css?v=47',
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

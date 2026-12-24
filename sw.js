const CACHE = 'notita-v57';
const FONTS = 'notita-fonts';
const SHELL = [
  './js/intro.js?v=49', './js/sort.js?v=49', './js/profile.js?v=49', './js/now.js?v=49', './js/today.js?v=49', './js/drafts.js?v=49',
  './js/dates.js?v=49', './js/task.js?v=49', './js/recurrence.js?v=49', './js/quickdate.js?v=49', './js/ics.js?v=49',
  './js/holidays.js?v=49', './js/calendar-data.js?v=49', './js/week.js?v=49', './js/agenda.js?v=49', './js/drag.js?v=49', './js/day-drag.js?v=49', './js/change.js?v=49',
  './js/calendar-options.js?v=49', './js/ics-files.js?v=49', './js/event-fields.js?v=49',
  './js/files.js?v=49', './js/alarms.js?v=49', './js/alarms-dialog.js?v=49', './css/alarms.css?v=49',
  './js/friends.js?v=49', './js/friends-core.js?v=49', './js/friends-db.js?v=49', './js/friends-sync.js?v=49', './js/pick-dialog.js?v=49', './css/friends.css?v=49',
  './js/covers.js?v=49', './js/covers-dialog.js?v=49', './css/covers.css?v=49',
  './', './index.html', './css/style.css?v=49',
  './js/kinds.js?v=49', './js/kinds-dialog.js?v=49', './js/app.js?v=49', './js/db.js?v=49', './js/model.js?v=49', './js/ui.js?v=49', './js/icons.js?v=49', './js/calendar.js?v=49', './js/routines.js?v=49', './js/backup.js?v=49', './js/editor.js?v=49', './js/sync.js?v=49', './js/drive.js?v=49',
  './css/calendar.css?v=49', './css/routines.css?v=49', './js/inbox.js?v=49', './css/inbox.css?v=49',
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

import assert from 'node:assert/strict';
import test from 'node:test';
import {
  authorizeGoogle, cachedGoogleDay, disconnectGoogle, hasToken, isConnected,
  loadGoogleMonth, needsConsent, spreadGoogleEvents,
} from '../js/gcal.js';

const allDay = (date, end, summary = 'Gezi') => ({ start: { date }, end: { date: end }, summary });
const timed = (start, end) => ({
  start: { dateTime: start.toISOString() }, end: { dateTime: end.toISOString() }, summary: 'Toplantı',
});

test('all-day events exclude end.date, clip to the grid and skip cancellations', () => {
  const event = allDay('2024-02-28', '2024-03-02');
  const events = [event, { ...event, status: 'cancelled' }, allDay('2024-03-05', '2024-03-06')];
  assert.deepEqual(spreadGoogleEvents(events, '2024-02-29', '2024-03-04'), [
    { day: '2024-02-29', time: '', title: 'Gezi' },
    { day: '2024-03-01', time: '', title: 'Gezi' },
  ]);
  assert.equal(spreadGoogleEvents(events, '2024-02-28', '2024-02-28').length, 1);
});

test('timed events span local days and exclude a midnight end', () => {
  const start = new Date(2026, 2, 28, 23, 45);
  const end = new Date(2026, 2, 31);
  const rows = spreadGoogleEvents([timed(start, end)], '2026-03-01', '2026-04-06');
  assert.deepEqual(rows.map(row => row.day), ['2026-03-28', '2026-03-29', '2026-03-30']);
  assert.equal(rows[0].time, '23:45');
  end.setMinutes(1);
  assert.deepEqual(spreadGoogleEvents([timed(start, end)], '2026-03-31', '2026-03-31'),
    [{ day: '2026-03-31', time: '23:45', title: 'Toplantı' }]);
});

test('a cached month survives failure, pagination and an obsolete in-flight request', async t => {
  const flags = new Map();
  let credential = 'test-token';
  let promptUsed, revoked;
  t.mock.method(globalThis, 'fetch', async () => { throw new Error('unexpected fetch'); });
  const windowBefore = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const storageBefore = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const oauth2 = {
    initTokenClient(options) {
      assert.equal(options.scope, 'https://www.googleapis.com/auth/calendar.events.readonly');
      return { requestAccessToken({ prompt }) {
        promptUsed = prompt;
        options.callback({ access_token: credential, expires_in: 3600 });
      } };
    },
    revoke(value, callback) { revoked = value; callback({}); },
  };
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { google: { accounts: { oauth2 } } } });
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: key => flags.get(key), setItem: (key, value) => flags.set(key, value),
    removeItem: key => flags.delete(key),
  } });
  t.after(() => {
    for (const [key, previous] of [['window', windowBefore], ['localStorage', storageBefore]]) {
      if (previous) Object.defineProperty(globalThis, key, previous);
      else delete globalThis[key];
    }
  });
  assert.equal(await authorizeGoogle('consent'), true);
  assert.equal(promptUsed, 'consent');
  assert.equal(flags.get('notita.gcal'), '1');
  let finishObsolete, obsoleteSignal, ready;
  const started = new Promise(resolve => { ready = resolve; });
  const pages = [];
  fetch.mock.mockImplementation(async (url, options) => {
    assert.equal(options.headers.Authorization, 'Bearer test-token');
    assert.equal(url.origin + url.pathname, 'https://www.googleapis.com/calendar/v3/calendars/primary/events');
    if (!obsoleteSignal) {
      obsoleteSignal = options.signal;
      ready();
      return new Promise(resolve => { finishObsolete = resolve; });
    }
    const page = url.searchParams.get('pageToken');
    pages.push(page);
    assert.equal(url.searchParams.get('timeMax'), new Date(2026, 1, 9).toISOString());
    return { ok: true, json: async () => ({
      items: [allDay('2026-01-14', '2026-01-15', page || 'İlk')], nextPageToken: page ? null : 'ikinci',
    }) };
  });
  const obsoleteRows = [];
  const obsolete = loadGoogleMonth('2025-12', '2025-12-01', '2026-01-11', rows => obsoleteRows.push(rows));
  await started;
  const received = [];
  await loadGoogleMonth('2026-01', '2025-12-29', '2026-02-08', rows => received.push(rows));
  assert.equal(obsoleteSignal.aborted, true);
  finishObsolete({ ok: false, status: 401 });
  await obsolete;
  assert.deepEqual(obsoleteRows, [[]]);
  assert.deepEqual(pages, [null, 'ikinci']);
  assert.deepEqual(received[1].map(row => row.title), ['İlk', 'ikinci']);
  assert.equal(hasToken(), true);
  assert.deepEqual(await cachedGoogleDay('2026-01-14'), received[1]);
  const fetchCount = fetch.mock.callCount();
  const cachedRows = [];
  await loadGoogleMonth('2026-01', '2025-12-29', '2026-02-08', rows => cachedRows.push(rows));
  assert.equal(fetch.mock.callCount(), fetchCount);
  assert.deepEqual(cachedRows, [received[1]]);
  const later = Date.now() + 16 * 60 * 1000;
  t.mock.method(Date, 'now', () => later);
  fetch.mock.mockImplementation(async () => ({ ok: false, status: 503 }));
  const offlineRows = [];
  assert.equal(await loadGoogleMonth('2026-01', '2025-12-29', '2026-02-08', rows => offlineRows.push(rows)), true);
  assert.equal(fetch.mock.callCount(), fetchCount + 1);
  assert.deepEqual(offlineRows, [received[1]]);
  assert.equal(hasToken(), true);
  fetch.mock.mockImplementation(async () => ({ ok: false, status: 401 }));
  await loadGoogleMonth('2026-02', '2026-01-26', '2026-03-08', () => {});
  assert.equal(hasToken(), false);
  assert.equal(isConnected(), true);
  assert.deepEqual(await cachedGoogleDay('2026-01-14'), received[1]);
  // A silent refresh continues the same account, so the offline cache stays.
  assert.equal(await authorizeGoogle(''), true);
  assert.equal(promptUsed, '');
  assert.deepEqual(await cachedGoogleDay('2026-01-14'), received[1]);
  // The consent flow can pick another account, so the cache is dropped.
  credential = 'second-account-token';
  assert.equal(await authorizeGoogle('consent'), true);
  assert.equal(promptUsed, 'consent');
  assert.deepEqual(await cachedGoogleDay('2026-01-14'), []);
  const forbidden = reason => ({ ok: false, status: 403, clone: () => ({
    json: async () => ({ error: { errors: [{ reason }] } }),
  }) });
  // A rate limit keeps the token; only a permission error asks for consent again.
  fetch.mock.mockImplementation(async () => forbidden('rateLimitExceeded'));
  const switchedRows = [];
  assert.equal(await loadGoogleMonth('2026-01', '2025-12-29', '2026-02-08', rows => switchedRows.push(rows)), true);
  assert.deepEqual(switchedRows, [[]]);
  fetch.mock.mockImplementation(async (_, options) => {
    assert.equal(options.headers.Authorization, 'Bearer second-account-token');
    return { ok: true, json: async () => ({ items: [allDay('2026-01-14', '2026-01-15', 'Yeni hesap')] }) };
  });
  await loadGoogleMonth('2026-01', '2025-12-29', '2026-02-08', rows => switchedRows.push(rows));
  assert.deepEqual(switchedRows.at(-1).map(row => row.title), ['Yeni hesap']);
  assert.equal(needsConsent(), false);
  Date.now.mock.mockImplementation(() => later + 16 * 60 * 1000);
  fetch.mock.mockImplementation(async () => forbidden('insufficientPermissions'));
  assert.equal(await loadGoogleMonth('2026-01', '2025-12-29', '2026-02-08', () => {}), true);
  assert.equal(hasToken(), false);
  assert.equal(needsConsent(), true);
  assert.equal(await authorizeGoogle('consent'), true);
  assert.equal(needsConsent(), false);
  await disconnectGoogle();
  assert.equal(revoked, 'second-account-token');
  assert.equal(isConnected(), false);
  assert.deepEqual(await cachedGoogleDay('2026-01-14'), []);
});

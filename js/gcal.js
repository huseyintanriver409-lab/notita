import { getGcal, putGcal, clearGcal } from './db.js?v=13';
import { addDays, isValidDateKey, localDayKey } from './model.js?v=13';

const clientId = '680474357315-tc6glk62rcpg0662397lnbjjmuccsa35.apps.googleusercontent.com';
const scope = 'https://www.googleapis.com/auth/calendar.events.readonly';
const flag = 'notita.gcal';
const lifetime = 15 * 60 * 1000;
const authTimeout = 180_000;
const scriptTimeout = 20_000;
const months = new Map();
let token;
let gisLoad;
let authorization;
let session = 0;
let activeMonth;
let cacheOwner;
let consentNeeded = false;
const ownerKey = 'notita.gcal.owner';
const storedOwner = () => { try { return localStorage.getItem(ownerKey) || undefined; } catch { return undefined; } };

export function isConnected() {
  try { return localStorage.getItem(flag) === '1'; } catch { return false; }
}

export function hasToken() {
  return Boolean(token && token.expiresAt > Date.now());
}

function loadGIS() {
  if (!gisLoad) {
    gisLoad = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = 'https://accounts.google.com/gsi/client';
      script.async = true;
      const fail = () => { clearTimeout(timer); script.remove(); reject(new Error()); };
      const timer = setTimeout(fail, scriptTimeout);
      script.onload = () => { clearTimeout(timer); resolve(window.google?.accounts?.oauth2); };
      script.onerror = fail;
      document.head.append(script);
    }).finally(() => { gisLoad = undefined; });
  }
  return gisLoad;
}

async function requestToken(prompt, started) {
  try {
    // An already loaded client can open its popup during the original tap.
    const oauth = window.google?.accounts?.oauth2 ?? await loadGIS();
    if (session !== started || !oauth) return false;
    const response = await new Promise(resolve => {
      // Google hiçbir geri çağrı yapmazsa (kapanan açılır pencere gibi) yetkilendirme takılı kalmasın.
      const timer = setTimeout(resolve, authTimeout, null);
      const done = value => { clearTimeout(timer); resolve(value); };
      const client = oauth.initTokenClient({
        client_id: clientId, scope, include_granted_scopes: false,
        callback: done, error_callback: () => done(null),
      });
      client.requestAccessToken({ prompt });
    });
    const duration = Number(response?.expires_in);
    if (session !== started || response?.error || !response?.access_token
      || !Number.isFinite(duration) || duration <= 0) return false;
    // Hesap seçtiren (consent) akış başka bir hesap getirebilir: önbelleği sıfırla.
    // Sessiz yenileme aynı oturumu sürdürür; önbellek çevrimdışı kullanım için kalır.
    cacheOwner ??= storedOwner();
    if (prompt || !cacheOwner) {
      cancelGoogleMonth();
      token = undefined;
      months.clear();
      cacheOwner = crypto.randomUUID();
      try { localStorage.setItem(ownerKey, cacheOwner); } catch { /* owner stays in memory */ }
      await clearGcal().catch(() => {}); // Sahip denetimi silinemeyen eski kayıtları da dışlar.
      if (session !== started) return false;
    }
    try { localStorage.setItem(flag, '1'); } catch { /* connection lasts this session */ }
    consentNeeded = false;
    token = { value: response.access_token, expiresAt: Date.now() + duration * 1000 };
    return true;
  } catch { return false; }
}

export function authorizeGoogle(prompt) {
  if (!authorization) {
    const started = session;
    authorization = requestToken(prompt, started).finally(() => {
      if (started === session) authorization = undefined;
    });
  }
  return authorization;
}

export function cancelGoogleMonth() {
  activeMonth?.abort();
  activeMonth = undefined;
}

export async function disconnectGoogle() {
  session++;
  authorization = undefined;
  cancelGoogleMonth();
  const previous = token;
  token = undefined;
  months.clear();
  cacheOwner = undefined;
  try { localStorage.removeItem(flag); localStorage.removeItem(ownerKey); } catch { /* storage unavailable */ }
  try {
    if (previous) window.google?.accounts?.oauth2?.revoke(previous.value, () => {});
  } catch { /* local disconnection still completes */ }
  await clearGcal().catch(() => {});
}

let clock;
// firstDay and lastDay bound expansion even for multi-year events.
export function spreadGoogleEvents(events, firstDay, lastDay) {
  const rows = [];
  for (const event of events) {
    if (!event?.start || event.status === 'cancelled') continue;
    let start, last, time;
    if (event.start.date) {
      start = event.start.date;
      last = addDays(event.end?.date, -1);
      if (!isValidDateKey(start) || !last) continue;
      time = '';
    } else {
      const begin = new Date(event.start.dateTime);
      const end = new Date(event.end?.dateTime);
      if (!Number.isFinite(+begin) || !Number.isFinite(+end) || end < begin) continue;
      start = localDayKey(begin);
      last = localDayKey(+end > +begin ? new Date(+end - 1) : begin);
      clock ??= new Intl.DateTimeFormat('tr-TR', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
      time = clock.format(begin);
    }
    const through = last < lastDay ? last : lastDay;
    for (let day = start > firstDay ? start : firstDay; day && day <= through; day = addDays(day, 1)) {
      rows.push({ day, time, title: event.summary || 'Başlıksız' });
    }
  }
  return rows;
}

function remember(record) {
  months.delete(record.key);
  months.set(record.key, record);
  if (months.size > 12) months.delete(months.keys().next().value);
  return record;
}

async function cachedMonth(key) {
  cacheOwner ??= storedOwner();
  if (!cacheOwner) return undefined;
  const owner = cacheOwner;
  if (months.has(key)) return remember(months.get(key));
  const started = session;
  const record = await getGcal(key).catch(() => undefined);
  if (started !== session || owner !== cacheOwner) return undefined;
  if (record?.owner === owner && !months.has(key)) remember(record);
  return months.get(key);
}

export async function cachedGoogleDay(day) {
  if (!isConnected()) return [];
  const record = await cachedMonth('primary:' + day.slice(0, 7));
  return spreadGoogleEvents(record?.events ?? [], day, day);
}

async function fetchEvents(firstDay, lastDay, credential, signal) {
  const url = new URL('https://www.googleapis.com/calendar/v3/calendars/primary/events');
  url.search = new URLSearchParams({
    timeMin: new Date(firstDay + 'T00:00').toISOString(),
    timeMax: new Date(addDays(lastDay, 1) + 'T00:00').toISOString(),
    singleEvents: 'true', orderBy: 'startTime', maxResults: '2500',
  });
  const events = [];
  let page;
  do {
    if (page) url.searchParams.set('pageToken', page);
    const response = await fetch(url, {
      signal, cache: 'no-store', headers: { Authorization: 'Bearer ' + credential.value },
    });
    if (signal.aborted) return;
    if (response.status === 401 && token === credential) token = undefined;
    if (response.status === 403 && token === credential && !(await rateLimited(response))) {
      // Permission was withdrawn or narrowed: only a fresh consent can fix it.
      token = undefined;
      consentNeeded = true;
    }
    if (!response.ok) throw new Error('Google Takvim HTTP ' + response.status);
    const body = await response.json();
    if (signal.aborted) return;
    for (const { start, end, status, summary } of body.items ?? []) {
      events.push({ start, end, status, summary });
    }
    page = body.nextPageToken;
  } while (page);
  return events;
}

async function rateLimited(response) {
  try {
    const body = await response.clone().json();
    const reason = body?.error?.errors?.[0]?.reason ?? '';
    return /rateLimit|quota/iu.test(reason);
  } catch { return false; }
}

export function needsConsent() {
  return consentNeeded;
}

export async function loadGoogleMonth(month, firstDay, lastDay, onRows) {
  cancelGoogleMonth();
  if (!isConnected()) { onRows([]); return; }
  const controller = new AbortController();
  activeMonth = controller;
  const key = 'primary:' + month;
  try {
    const cached = await cachedMonth(key);
    if (controller.signal.aborted) return;
    onRows(spreadGoogleEvents(cached?.events ?? [], firstDay, lastDay));
    if (controller.signal.aborted || !hasToken() || Date.now() - new Date(cached?.fetchedAt).getTime() < lifetime) return;
    const events = await fetchEvents(firstDay, lastDay, token, controller.signal);
    if (!events || controller.signal.aborted) return;
    const record = { key, owner: cacheOwner, events, fetchedAt: Date.now() };
    remember(record);
    const saved = putGcal(record).catch(() => {});
    onRows(spreadGoogleEvents(events, firstDay, lastDay));
    await saved;
  } catch { return !controller.signal.aborted; }
  finally { if (activeMonth === controller) activeMonth = undefined; }
}

import * as db from './db.js?v=50';
import { mergeArchives, archivesEqual } from './model.js?v=50';
import { makeExport, downloadArchive } from './backup.js?v=50';
import { driveStore } from './drive.js?v=50';
import { cleanRecord, mergeProfile, profileRecord } from './profile.js?v=50';

export const GOOGLE_CLIENT_ID = '680474357315-qjif7jto7eak1843vna1k165j4ojqr81.apps.googleusercontent.com';
const scope = 'https://www.googleapis.com/auth/drive.appdata';
const settingsKey = 'notita.sync';

function clientId() {
  if (['localhost', '127.0.0.1'].includes(globalThis.location?.hostname)) {
    return localStorage.getItem('notita.sync.clientId') || GOOGLE_CLIENT_ID;
  }
  return GOOGLE_CLIENT_ID;
}

function settings() {
  try { return JSON.parse(localStorage.getItem(settingsKey)) || {}; }
  catch { return {}; }
}

function save(fields) {
  localStorage.setItem(settingsKey, JSON.stringify({ ...settings(), ...fields }));
}

const failure = code => Object.assign(new Error(code), { code });
const oauth = () => globalThis.google?.accounts?.oauth2;
let loadingGIS;
let token;
let expiresAt = 0;
let generation = 0;
// Sayfa yenilenince Google penceresi yeniden açılmasın (tarayıcı onu çoğu zaman engeller): bir saatlik anahtar yalnız bu sekmede durur.
const tokenKey = 'notita.sync.token';
function keepToken() {
  try {
    if (token && expiresAt > Date.now()) sessionStorage.setItem(tokenKey, JSON.stringify({ token, expiresAt }));
    else sessionStorage.removeItem(tokenKey);
  } catch { /* Depolama yoksa anahtar bellekte kalır. */ }
}
function savedToken() {
  try {
    const saved = JSON.parse(sessionStorage.getItem(tokenKey));
    if (typeof saved?.token === 'string' && saved.expiresAt > Date.now()) ({ token, expiresAt } = saved);
  } catch { /* Bozuk kayıt yok sayılır. */ }
}
const webAuth = {
  available: () => Boolean(clientId()),
  getToken({ interactive, hint }) {
    if (!token) savedToken();
    if (!interactive && token && Date.now() < expiresAt) return Promise.resolve(token);
    const session = generation;
    return new Promise((resolve, reject) => {
      if (!oauth()) return reject(failure('auth'));
      let settled = false;
      const fail = () => {
        clearTimeout(timer);
        settled = true;
        reject(failure('auth'));
      };
      const timer = setTimeout(fail, 120000);
      try {
        const client = oauth().initTokenClient({
          client_id: clientId(), scope, include_granted_scopes: false,
          callback(response) {
            if (settled || session !== generation || !response?.access_token || response.error
                || !oauth().hasGrantedAllScopes(response, scope)) return fail();
            clearTimeout(timer);
            settled = true;
            token = response.access_token;
            expiresAt = Date.now() + (Number(response.expires_in || 3600) - 60) * 1000;
            keepToken();
            resolve(token);
          },
          error_callback: fail,
        });
        client.requestAccessToken({ prompt: interactive ? 'consent' : '', ...(hint && { login_hint: hint }) });
      } catch { fail(); }
    });
  },
  signOut() {
    token = null;
    expiresAt = 0;
    keepToken();
    // İzin Google'da iptal edilmez: aynı projedeki Claude bağlayıcısı, telefon uygulaması ve Spor Defteri de düşerdi.
  },
};

// Android uygulaması: Google hesabını telefonun kendi izin ekranı seçer; anahtar yalnız bellekte durur.
const nativeAuth = {
  available: () => true,
  async getToken({ interactive }) {
    if (!interactive && token && Date.now() < expiresAt) return token;
    const session = generation;
    let result;
    try { result = await globalThis.Capacitor.Plugins.Notita.authorize({ interactive, stale: token }); }
    catch (error) { throw failure(error?.code === 'offline' ? 'offline' : 'auth'); }
    if (session !== generation || !result?.token) throw failure('auth');
    token = result.token;
    expiresAt = Date.now() + 45 * 60000;
    return token;
  },
  signOut() { token = null; expiresAt = 0; },
};

let provider = globalThis.Capacitor?.isNativePlatform?.() ? nativeAuth : webAuth;
export function setAuthProvider(p) {
  generation++;
  token = null;
  provider = p;
}

let ctx;
let code = '';
let running;
let queued = false;
let timer;
let connecting = false;
const listeners = new Set();

export function statusText(state, lastSync) {
  if (state === 'synced' && lastSync) {
    const time = new Date(lastSync).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });
    return 'Eşitlendi ' + time;
  }
  return ({ offline: 'Çevrimdışı, bekliyor', auth: 'Yeniden bağlan', setup: 'Kurulum bekliyor',
    error: 'Eşitlenemedi', syncing: 'Eşitleniyor…' })[state] || '';
}

export function status() {
  const { enabled, lastSync } = settings();
  const state = code || (!provider.available() ? 'setup' : enabled && lastSync ? 'synced' : '');
  return { enabled: enabled === true, code: state, text: statusText(state, lastSync) };
}

function update(state) {
  code = state;
  const snapshot = status();
  listeners.forEach(listener => listener(snapshot));
}

export function subscribe(listener) {
  listeners.add(listener);
  listener(status());
  return () => listeners.delete(listener);
}

export async function prepare() {
  if (!provider.available()) { update('setup'); return false; }
  if (provider !== webAuth || oauth()) return true;
  loadingGIS ||= new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.onload = () => oauth() ? resolve() : reject();
    script.onerror = reject;
    document.head.append(script);
  });
  try { await loadingGIS; return true; }
  catch { loadingGIS = null; update('offline'); return false; }
}

export function init(context) {
  ctx = context;
  window.addEventListener('online', () => syncNow());
  document.addEventListener('visibilitychange', () => { if (!document.hidden) syncNow(); });
}

// Called directly from the click event, with GIS already loaded.
export async function connect() {
  if (!provider.available()) return update('setup');
  if (connecting) return;
  if (navigator.onLine === false) return update('offline');
  connecting = true;
  const session = generation;
  try {
    const pending = provider.getToken({ interactive: true, hint: settings().email });
    update('syncing');
    const access = await pending;
    if (generation !== session) return;
    save({ enabled: true });
    if (provider === webAuth) {
      // Account lookup is optional. It supplies login_hint without an extra OAuth scope.
      void rememberEmail(access, session);
    }
    await enqueueSync(access);
  } catch (error) {
    if (generation === session) update(error.code === 'offline' ? 'offline' : 'auth');
  } finally { connecting = false; }
}

async function rememberEmail(access, session) {
  try {
    const response = await fetch('https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)', {
      headers: { Authorization: 'Bearer ' + access },
    });
    if (!response.ok) return;
    const { user } = await response.json();
    if (session === generation && settings().enabled && typeof user?.emailAddress === 'string') {
      save({ email: user.emailAddress });
    }
  } catch { /* The next interactive connection can retry the optional account lookup. */ }
}

function exportRows(archive) {
  return makeExport(archive.notes, archive.groups, archive.routines, archive.checks, archive.kinds, archive.alarms);
}

function deviceId() {
  const key = 'notita.sync.device';
  let id = localStorage.getItem(key);
  if (!id) { id = crypto.randomUUID(); localStorage.setItem(key, id); }
  return id;
}

function sameVersion(a, b) {
  return a?.id === b?.id && a?.version === b?.version && a?.modifiedTime === b?.modifiedTime;
}

// Fazladan notita.json'lar (aynı anda ilk yazan iki cihaz) asıl dosyayla birleştirilir.
async function readRemote(store, meta) {
  if (!meta) return null;
  let remote = await store.read(meta);
  for (const extra of meta.extras ?? []) remote = { ...remote, ...mergeArchives(remote, await store.read(extra)) };
  return remote;
}

async function exchange(access, session) {
  const active = () => generation === session && settings().enabled;
  if (navigator.onLine === false) throw failure('offline');
  if (!provider.available()) throw failure('setup');
  if (!access) {
    if (!await prepare() || !active()) return;
    try { access = await provider.getToken({ interactive: false, hint: settings().email }); }
    catch (error) { throw failure(error.code === 'offline' ? 'offline' : 'auth'); }
  }
  if (!active()) return;
  const store = driveStore(access);
  const stored = await db.readArchive();
  if (!active()) return;
  // Drive'a giden biçimle karşılaştır; yoksa makeExport'un doldurduğu alanlar her eşitlemede yazma yaptırır.
  const local = { ...exportRows(stored), deleted: stored.deleted };
  if (!settings().lastSync && !settings().backedUp) {
    downloadArchive(exportRows(stored), 'notita-esitleme-oncesi');
    save({ backedUp: true });
  }
  let meta = await store.find();
  let remote = await readRemote(store, meta);
  let merged = mergeArchives(local, remote);
  if (!meta || !archivesEqual(merged, remote)) {
    const latest = await store.find();
    if (!sameVersion(meta, latest)) {
      meta = latest;
      remote = await readRemote(store, meta);
      merged = mergeArchives(local, remote);
    }
  }
  if (!active()) return;
  if (!archivesEqual(local, merged)) {
    await db.replaceArchive(merged, local);
    await ctx.reloadAll();
  }
  if (!active()) return;
  if (!meta || meta.extras || !archivesEqual(merged, remote)) {
    await store.write(meta, { ...exportRows(merged), deleted: merged.deleted,
      rev: (remote?.rev || 0) + 1, writtenBy: deviceId() });
  }
  for (const extra of meta?.extras ?? []) await store.remove(extra).catch(() => {});
  if (!active()) return;
  save({ lastSync: new Date().toISOString() });
  // Profil eşitlenemezse kayıtların eşitlemesi başarısız sayılmaz; sonraki eşitlemede yeniden denenir.
  await exchangeProfile(store, active).catch(() => {});
  if (active()) update('synced');
}

const profileMark = row => [row.name, row.nameAt, row.photoAt, row.photo?.length ?? 0].join('|');
async function exchangeProfile(store, active) {
  const saved = settings().profile;
  const meta = await store.findProfile();
  if (!active()) return;
  const local = profileRecord();
  if (meta && meta.id === saved?.id && meta.version === saved.version && profileMark(local) === saved.mark) return;
  if (!meta && !local.name && !local.photo) return;
  const remote = meta ? cleanRecord(await store.readProfile(meta)) : null;
  if (!active()) return;
  // Okurken yapılan değişiklik de hesaba katılır.
  const merged = mergeProfile(profileRecord(), remote);
  if (JSON.stringify(merged) !== JSON.stringify(profileRecord())) ctx.applyProfile(merged);
  const written = JSON.stringify(merged) === JSON.stringify(remote) ? meta : await store.writeProfile(meta, merged);
  if (active()) save({ profile: { id: written.id, version: written.version, mark: profileMark(merged) } });
}

export function syncNow() {
  if (!settings().enabled || code === 'auth') return;
  if (connecting && !running) return;
  return enqueueSync();
}

function enqueueSync(access) {
  if (running) { queued = true; return running; }
  running = (async () => {
    let retried = false;
    do {
      queued = false;
      const session = generation;
      update('syncing');
      try { await exchange(access, session); }
      catch (error) {
        // Başka cihaz arada yazdı (If-Match 412): bir kez baştan okuyup birleştir.
        if (error.code === 'conflict' && !retried && session === generation) {
          retried = true;
          queued = true;
          continue;
        }
        if (session === generation) {
          if (error.code === 'auth') {
            token = null;
            expiresAt = 0;
            if (provider === webAuth) keepToken();
          }
          update(['auth', 'setup', 'offline'].includes(error.code) ? error.code : 'error');
        }
      }
      access = null;
    } while (queued && settings().enabled && code !== 'auth');
  })().finally(() => { running = null; });
  return running;
}

export function schedule() {
  if (!settings().enabled) return;
  clearTimeout(timer);
  timer = setTimeout(syncNow, 2000);
}

export function disconnect() {
  generation++;
  queued = false;
  clearTimeout(timer);
  const { lastSync, backedUp } = settings();
  localStorage.setItem(settingsKey, JSON.stringify({ enabled: false, lastSync, backedUp }));
  try { provider.signOut(); } finally { update(''); }
}

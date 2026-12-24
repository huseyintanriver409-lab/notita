// Arkadaşlar sunucusuyla konuşma. Paylaşım kapalıyken (hesap yokken) buradan hiç istek çıkmaz.
import * as cache from './friends-db.js?v=49';
import { itemKey, makeIndex, ownWorks, snapshot } from './friends-core.js?v=49';
import { normalizeCover } from './model.js?v=49';

const accountKey = 'notita.friends';
const serverKey = 'notita.friends.server';
const live = 'https://notita-arkadas.spor-defteri.workers.dev';
const failure = code => Object.assign(new Error(code), { code });

// Deneme sunucusu yalnız geliştirme makinesinde seçilebilir.
function server() {
  const native = globalThis.Capacitor?.isNativePlatform?.() === true;
  if (!native && ['localhost', '127.0.0.1'].includes(location.hostname)) {
    const local = localStorage.getItem(serverKey);
    if (/^http:\/\/(?:localhost|127\.0\.0\.1):\d+$/.test(local ?? '')) return local;
  }
  return live;
}

// Anahtar yalnız bu cihazda durur; yedeğe ve Drive'a yazılmaz.
export function account() {
  try {
    const value = JSON.parse(localStorage.getItem(accountKey));
    return typeof value?.token === 'string' ? value : null;
  } catch { return null; }
}

const empty = () => ({ state: null, libraries: {}, matches: {}, published: '', publishedAt: null, at: null });
let data = empty();
let loaded;
let generation = 0;
const listeners = new Set();
export const subscribe = listener => { listeners.add(listener); return () => listeners.delete(listener); };
const notify = () => listeners.forEach(listener => listener());
export const current = () => data;

// Son görülen hâl; çevrimdışıyken ekran bununla açılır.
export function load() {
  loaded ??= cache.getState().then(saved => { if (saved && account()) data = { ...empty(), ...saved }; }).catch(() => {});
  return loaded;
}
const keep = () => cache.putState(data).catch(() => {});

export async function call(method, path, body) {
  const token = account()?.token;
  const session = generation;
  let response;
  try {
    response = await fetch(server() + path, {
      method, cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(20000),
      headers: { ...(token && { Authorization: 'Bearer ' + token }), ...(body && { 'Content-Type': 'application/json' }) },
      ...(body && { body: JSON.stringify(body) }),
    });
  } catch { throw failure('offline'); }
  const answer = await response.json().catch(() => null);
  if (session !== generation) throw failure('eski');
  if (method !== 'GET') writes++;
  if (response.ok && answer) return answer;
  // Anahtar başka cihazdan iptal edildiyse arkadaşların verisi de burada kalmaz.
  if (response.status === 401 && token) await forget();
  throw failure(typeof answer?.error === 'string' ? answer.error : 'hata');
}

export async function join({ code, name, device = false }) {
  const answer = await call('POST', '/join', device ? { code, as: 'device' } : { code, as: 'new', name });
  await forget();
  localStorage.setItem(accountKey, JSON.stringify({ token: answer.token, id: answer.me.id, second: device }));
  await refresh().catch(() => {});
}

export async function forget() {
  generation++;
  clearTimeout(timer);
  localStorage.removeItem(accountKey);
  data = empty();
  await cache.clear().catch(() => {});
  notify();
}

// Yenileme sürerken bir değişiklik yazılırsa gelen yanıt eskidir; kullanılmaz, yeniden sorulur.
let writes = 0;
let refreshing;
export function refresh() {
  refreshing ??= (async () => {
    let seen;
    do {
      seen = writes;
      await pull();
    } while (seen !== writes);
  })().finally(() => { refreshing = undefined; });
  return refreshing;
}

async function pull() {
  await load();
  if (!account()) return;
  const session = generation;
  const written = writes;
  const state = arrange(await call('GET', '/state'));
  // Artık arkadaş olmayanın verisi cihazda da kalmaz.
  const libraries = {};
  await Promise.all(state.friends.map(async friend => {
    const saved = data.libraries[friend.id];
    if (saved && saved.at === friend.libraryAt) libraries[friend.id] = saved;
    else {
      try { libraries[friend.id] = { at: friend.libraryAt, ...clean(await call('GET', '/library/' + friend.id)) }; }
      catch (error) {
        if (error.code !== 'offline') throw error;
        if (saved) libraries[friend.id] = saved;
      }
    }
  }));
  if (session !== generation || written !== writes) return;
  // Değişen yoksa ekran yeniden çizilmez; parmağın altındaki düğme kaybolmasın.
  const same = JSON.stringify(data.state) === JSON.stringify(state)
    && Object.keys(libraries).length === Object.keys(data.libraries).length
    && Object.entries(libraries).every(([id, library]) => data.libraries[id] === library);
  // Onay yeni geldiyse ya da yayın başka cihazdan değiştiyse kütüphanem yeniden yayınlanır.
  const before = data.state?.me;
  const fresh = state.me.trusted && !before?.trusted;
  const foreign = !fresh && state.me.trusted && before.libraryAt !== state.me.libraryAt;
  const people = new Set(['me', ...state.friends.map(friend => friend.id)]);
  const matches = Object.fromEntries(Object.entries(data.matches).filter(([key]) => people.has(key.slice(0, key.indexOf('|')))));
  data = { ...data, state, matches, libraries: same ? data.libraries : libraries, at: Date.now() };
  if (fresh) schedulePublish(0);
  if (foreign) publishedElsewhere();
  await keep();
  if (same) return;
  // Artık görünmeyen eserlerin afişi de silinir.
  cache.pruneCovers(new Set([...Object.values(libraries).flatMap(library => library.works), ...state.lists.flatMap(item => item.items)]
    .flatMap(work => [itemKey(work.kind, work.title), ...(work.cover ? ['liste|' + work.id] : [])]))).catch(() => {});
  notify();
}

// Sunucunun satır sırası belirsizdir; ekranda sabit sıra, listede en yeni üstte.
function arrange(state) {
  const byName = (a, b) => a.name.localeCompare(b.name, 'tr') || a.id.localeCompare(b.id);
  for (const rows of [state.friends, state.requests, state.lists]) rows.sort(byName);
  state.sent.sort((a, b) => a.id.localeCompare(b.id));
  for (const item of state.lists) {
    item.members.sort((a, b) => (b.id === state.me.id) - (a.id === state.me.id) || byName(a, b));
    // Eski sunucu yanıtında kapak ve not bulunmaz.
    for (const work of item.items) {
      work.cover = normalizeCover(work.cover);
      work.remarks = list(work.remarks).filter(row => typeof row?.id === 'string' && typeof row.text === 'string')
        .sort((a, b) => String(a.at).localeCompare(String(b.at)) || a.id.localeCompare(b.id));
    }
    item.items.sort((a, b) => b.addedAt.localeCompare(a.addedAt) || a.id.localeCompare(b.id));
  }
  return state;
}

const list = value => (Array.isArray(value) ? value : []);
// Karşı taraftan gelen veri çizilmeden önce biçimi denetlenir.
function clean(value) {
  return {
    works: list(value?.works).filter(work => typeof work?.k === 'string' && typeof work.title === 'string' && typeof work.kind === 'string')
      .map(({ k, title, kind, status, score, review }) => ({ k, title, kind, status: status === 'done' ? 'done' : 'todo',
        score: Number.isInteger(score) && score >= 1 && score <= 100 ? score : null, review: typeof review === 'string' ? review : '' })),
    kinds: list(value?.kinds).filter(row => typeof row?.id === 'string' && typeof row.name === 'string'),
  };
}

const indexes = new WeakMap();
export function libraryOf(id) {
  const library = data.libraries[id];
  if (!library) return null;
  if (!indexes.has(library)) indexes.set(library, makeIndex(library.works, library.kinds));
  return { ...library, index: indexes.get(library) };
}

// Elle eşleme: kişi + eser → o kişinin kütüphanesindeki eser. '' "eşi yok" demektir.
export const matchKey = (person, key) => person + '|' + key;
export async function setMatch(person, key, k) {
  data = { ...data, matches: { ...data.matches, [matchKey(person, key)]: k } };
  await keep();
  notify();
}

// ---- Yayın
let timer;
let getNotes = () => [];
let driveSync = async () => {};
let changedAt = 0;
let answeredAt = -Infinity;
let publishing = Promise.resolve();
export function init(context) {
  getNotes = context.notes;
  driveSync = context.driveSync;
}

const driveSettings = () => {
  try { return JSON.parse(localStorage.getItem('notita.sync')) ?? {}; }
  catch { return {}; }
};

// Yayını öteki cihaz değiştirdi. Önce Drive'dan onun değişikliği alınır; hemen yazmak silineni geri getirirdi.
// Drive kapalıysa yanıt seyrek verilir: içerikleri farklı iki cihaz birbirini durmadan ezmesin.
function publishedElsewhere() {
  if (driveSettings().enabled === true) {
    if (data.state.me.devices > 1) changedAt = Date.now();
    Promise.resolve().then(driveSync).then(() => schedulePublish(0)).catch(() => {});
  } else if (performance.now() - answeredAt > 600_000) {
    answeredAt = performance.now();
    schedulePublish(0);
  }
}

// Birden çok cihazda yalnız bu açılışta Drive ile eşitlenmiş olan yayınlar: boş ya da bayat bir kitaplık
// asıl yayını ezmesin, silinmiş eser arkadaşlara geri görünmesin.
export function canPublish() {
  const sync = driveSettings();
  const enabled = sync.enabled === true;
  if (enabled && Date.parse(sync.lastSync) >= Math.max(performance.timeOrigin, changedAt)) return true;
  return !account()?.second && (!enabled || (data.state?.me.devices ?? 1) < 2);
}

export function schedulePublish(delay = 4000) {
  clearTimeout(timer);
  if (account()) timer = setTimeout(() => publish().catch(() => {}), delay);
}

export function publish() {
  publishing = publishing.catch(() => {}).then(send);
  return publishing;
}

async function send() {
  if (!account() || !navigator.onLine) return;
  await refresh();
  const me = data.state?.me;
  if (!me?.trusted || !canPublish()) return;
  const body = snapshot(await ownWorks(getNotes()), me);
  const text = JSON.stringify(body);
  // Sunucudaki yayın benim son gönderdiğim değilse (başka cihaz, gizleme) yeniden gönderilir.
  if (text === data.published && me.libraryAt === data.publishedAt) return;
  const session = generation;
  const { libraryAt } = await call('PUT', '/library', body);
  if (session !== generation) return;
  data = { ...data, published: text, publishedAt: libraryAt, state: { ...data.state, me: { ...data.state.me, libraryAt } } };
  await keep();
}

export async function settings(change) {
  await call('POST', '/settings', change);
  await refresh();
  schedulePublish(0);
}

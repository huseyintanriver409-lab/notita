import { getCover, putCoverIfCurrent } from './db.js?v=42';
import { coverDataLimit, isMedia, normalizeCover } from './model.js?v=42';

const month = 30 * 86400000;

export function coverQueries(title) {
  let base = (title || '').trim();
  const names = [];
  let year = null;
  let part;
  while ((part = /\s*\(([^()]+)\)$/.exec(base)) && part.index > 0) {
    const value = part[1].trim();
    if (/^\d{4}$/.test(value)) year = Number(value);
    else if (value) names.unshift(value);
    base = base.slice(0, part.index).trim();
  }
  return { names: [...new Set([base, ...names].filter(Boolean))], year };
}

function result(names, url, year, extra) {
  names = names.filter(name => typeof name === 'string' && name.trim());
  url = normalizeCover(url);
  if (!names.length || !url || url === 'none') return [];
  return [{ title: names[0], names, url, year: Number(year) || null, ...extra }];
}

export function parseAniList(data) {
  return data.data.Page.media.flatMap(item => result(
    [item.title.romaji, item.title.english, item.title.native, ...(item.synonyms || [])],
    item.coverImage?.extraLarge || item.coverImage?.large, item.startDate?.year, { popularity: item.popularity },
  ));
}

export function parseTVMaze(data) {
  return data.flatMap(({ show }) => result([show.name], show.image?.medium || show.image?.original,
    show.premiered?.slice(0, 4)));
}

// Yönlendirmeler ve Türkçe sayfa adı, özgün ya da Türkçe adla yazılmış eseri de yakalar.
export function parseWikipedia(data, series = false) {
  const wanted = series ? /\b(series|show|drama|sitcom)\b/i : /\b(film|movie)\b/i;
  const plain = title => title.replace(/\s*\([^()]*\b(?:film|movie|series|drama|dizi)\b[^()]*\)$/i, '');
  return Object.values(data.query?.pages || {}).sort((a, b) => a.index - b.index)
    .flatMap(({ title, description, thumbnail, redirects = [], langlinks = [] }) => {
      if (!wanted.test(description) || !(thumbnail?.width > 0 && thumbnail.height > thumbnail.width)) return [];
      return result([title, ...redirects.map(row => row.title), ...langlinks.map(row => row['*'])].filter(Boolean).map(plain),
        thumbnail.source, description.match(/\b\d{4}\b/)?.[0]);
    });
}

export function parseOpenLibrary(data) {
  return data.docs.flatMap(item => item.cover_i > 0
    ? result([item.title], `https://covers.openlibrary.org/b/id/${item.cover_i}-L.jpg`, item.first_publish_year,
      { author: item.author_name?.[0] })
    : []);
}

const fold = value => value.normalize('NFKD').toLowerCase().replace(/ı/g, 'i')
  .replace(/[\p{M}'’]/gu, '').replace(/\p{P}/gu, ' ').replace(/\s+/g, ' ').trim();

export function matchCover({ names, year }, rows) {
  const titles = new Set(names.map(fold).filter(Boolean));
  const matches = rows.filter(row => row.names.some(name => titles.has(fold(name)))
    && (!year || (row.year && Math.abs(row.year - year) <= 1)));
  const [first] = matches;
  if (!first) return null;
  // Aynı adlı birden çok eser varsa yalnız açık ara bilineni ya da aynı yazarın baskılarını kabul et.
  if (matches.every(row => row.url === first.url || (first.author && row.author === first.author))) return first;
  const [top, next] = [...matches].sort((a, b) => (b.popularity || 0) - (a.popularity || 0));
  return top.popularity >= 5 * (next.popularity || 1) ? top : null;
}

// Kitap türünde saklanan manga: bütün adlar tutmalı ve bilinen bir manga olmalı;
// yoksa aynı adlı bir romanın kapağı gelebilir.
export function matchManga(query, rows) {
  const match = matchCover(query, rows);
  const names = new Set(match?.names.map(fold));
  return match?.popularity >= 2000 && query.names.every(name => names.has(fold(name))) ? match : null;
}

// Arama penceresi ve görünür kartlar her sunucuda aynı istek sırasını kullanır.
const pending = new Map();
let nextAniList = 0;
const backoff = new Map();
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
function request(url, options, format, active) {
  const host = new URL(url).hostname;
  const job = (pending.get(host) ?? Promise.resolve()).then(async () => {
    const retryAt = backoff.get(host);
    if (retryAt > Date.now()) throw Object.assign(new Error('İstek sınırı'), { retryAt });
    if (host === 'graphql.anilist.co' && nextAniList > Date.now()) await delay(nextAniList - Date.now());
    if (!active() || !navigator.onLine) throw new Error('İstek durdu');
    if (host === 'graphql.anilist.co') nextAniList = Date.now() + 2100;
    const response = await fetch(url, { ...options, credentials: 'omit', referrerPolicy: 'no-referrer',
      signal: AbortSignal.timeout(20000) });
    if (response.status === 429) {
      const after = response.headers.get('Retry-After');
      const time = after && /^\d+$/.test(after) ? Date.now() + Number(after) * 1000 : Date.parse(after);
      const retryAt = Math.max(Date.now() + 2100, time || Date.now() + 60000);
      backoff.set(host, retryAt);
      throw Object.assign(new Error('İstek sınırı'), { retryAt });
    }
    if (!response.ok) throw new Error('Kapak alınamadı');
    return response[format]();
  });
  pending.set(host, job.catch(() => {}));
  return job;
}

const wikipedia = (name, series) => ['https://en.wikipedia.org/w/api.php?' + new URLSearchParams({
  action: 'query', generator: 'search', gsrsearch: name + (series ? ' TV series' : ' film'), gsrlimit: 6,
  prop: 'pageimages|description|redirects|langlinks', piprop: 'thumbnail', pithumbsize: 500, pilicense: 'any',
  rdlimit: 'max', lllang: 'tr', lllimit: 'max', format: 'json', origin: '*',
}), {}, data => parseWikipedia(data, series)];
const aniList = (name, type) => ['https://graphql.anilist.co', {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    query: 'query($search:String!,$type:MediaType!){Page(perPage:6){media(search:$search,type:$type){title{romaji english native} synonyms popularity startDate{year} coverImage{extraLarge large}}}}',
    // AniList aksanlı Latin harfli aramayı bulamıyor; Japonca dakuten korunur.
    variables: { search: name.normalize('NFD').replace(/(\p{Script=Latin})\p{M}+/gu, '$1').normalize('NFC'), type },
  }),
}, parseAniList];
const sources = {
  anime: name => aniList(name, 'ANIME'),
  manga: name => aniList(name, 'MANGA'),
  dizi: name => ['https://api.tvmaze.com/search/shows?q=' + encodeURIComponent(name), {}, parseTVMaze],
  diziWiki: name => wikipedia(name, true),
  film: name => wikipedia(name, false),
  kitap: name => ['https://openlibrary.org/search.json?' + new URLSearchParams({
    q: name, limit: 6, fields: 'title,author_name,cover_i,first_publish_year',
  }), {}, parseOpenLibrary],
};
const automatic = { anime: ['anime'], manga: ['manga'], dizi: ['dizi', 'diziWiki'], film: ['film'], belgesel: ['film'], kitap: ['kitap'] };

async function searchSource(source, name, active) {
  const [url, options, parse] = sources[source](name);
  const data = await request(url, options, 'json', active);
  if (data.error || data.errors?.length) throw new Error('Arama yapılamadı');
  return parse(data).slice(0, 6);
}

// Pencere: kitaplarda mangalar da gösterilir. Bir kaynak düşerse ötekinin sonucu kalır.
export async function searchCovers(kind, name, active = () => true) {
  const list = kind === 'kitap' ? ['kitap', 'manga'] : automatic[kind] ?? ['film'];
  const answers = await Promise.allSettled(list.map(source => searchSource(source, name, active)));
  if (answers.every(answer => answer.status === 'rejected')) throw answers[0].reason;
  return answers.flatMap(answer => answer.value ?? []);
}

export async function findCover(note, active = () => true) {
  const query = coverQueries(note.title);
  if (note.kind === 'kitap' && query.names.length) {
    const manga = matchManga(query, await searchSource('manga', query.names[0], active));
    if (manga) return manga;
  }
  for (const source of automatic[note.kind] ?? []) {
    for (const name of query.names) {
      const match = matchCover(query, await searchSource(source, name, active));
      if (match) return match;
    }
  }
  return null;
}

async function shrink(blob, width = 480, quality = 0.84) {
  const url = URL.createObjectURL(blob);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = document.createElement('canvas');
    const scale = Math.min(1, width / image.naturalWidth, 2 * width / image.naturalHeight);
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
    const encode = type => new Promise(resolve => canvas.toBlob(resolve, type, quality));
    const webp = await encode('image/webp');
    const resized = webp?.type === 'image/webp' ? webp : await encode('image/jpeg');
    if (!resized) throw new Error('Kapak küçültülemedi');
    return resized;
  } finally {
    URL.revokeObjectURL(url);
  }
}

// Kullanıcının seçtiği görsel: sınırın altına inene kadar küçültülür.
export async function coverFromFile(file) {
  for (const [width, quality] of [[480, 0.8], [400, 0.7], [320, 0.6], [240, 0.5]]) {
    const blob = await shrink(file, width, quality);
    const data = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    });
    if (data.length <= coverDataLimit) return data;
  }
  throw new Error('Görsel küçültülemedi');
}

export function fetchCoverImage(url, active = () => true) {
  const source = normalizeCover(url);
  if (!source || !source.startsWith('https:')) return Promise.reject(new Error('Geçersiz kapak'));
  return request(source, {}, 'blob', active);
}

const fresh = (saved, key) => saved?.key === key && (saved.blob || Date.now() - saved.checkedAt < month);
const coverKey = note => JSON.stringify([note.kind, note.title || '', normalizeCover(note.cover)]);
async function load(note, active) {
  if (note.cover?.startsWith('data:')) return { blob: await (await fetch(note.cover)).blob() };
  const key = coverKey(note);
  const saved = await getCover(note.id);
  if (fresh(saved, key)) return saved;
  if (warming.has(key)) return warming.get(key);
  if (!active()) return;
  return retrieve(note, key, active);
}

// Kapağı bulur, küçültür ve cihazda saklar.
async function retrieve(note, key, active) {
  const chosen = normalizeCover(note.cover);
  if (chosen === 'none' || (!chosen && !automatic[note.kind])) return;
  const match = chosen ? { url: chosen } : await findCover(note, active);
  const blob = match ? await shrink(await fetchCoverImage(match.url, active)) : null;
  if (!active()) return;
  const row = { id: note.id, key, url: match?.url ?? null, year: match?.year ?? null, blob, checkedAt: Date.now() };
  if (await putCoverIfCurrent(row, coverKey)) return row;
}

// Önceden indirme: Kütüphane'nin afişleri arka planda, sırayla cihaza alınır; ekrana gelince hazırdır.
// Görünen kart aynı eseri isterse süren iş paylaşılır. Her hat bir sunucu grubudur, sırada en çok birer iş tutar.
const warming = new Map();
const warmed = new Set();
let warmNotes = [];
const running = new Set();
const aniListKind = note => ['anime', 'manga', 'kitap'].includes(note.kind);
const lanes = [aniListKind, note => !aniListKind(note)];
// Android uygulaması arkadayken de indirmeyi sürdürür; tarayıcı sekmesi durur.
const canWarm = () => navigator.onLine && (!document.hidden || Boolean(globalThis.Capacitor)) && !navigator.connection?.saveData;

async function warmLane(mine) {
  for (;;) {
    if (!canWarm()) return;
    const note = warmNotes.find(item => mine(item) && !warmed.has(coverKey(item)));
    if (!note) return;
    const key = coverKey(note);
    try {
      if (!fresh(await getCover(note.id), key)) {
        const job = retrieve(note, key, () => true);
        warming.set(key, job);
        await job;
      }
    } catch (error) {
      if (!navigator.onLine) return;
      // İstek sınırında sunucunun verdiği süre beklenir; başka hatada eser bu oturumda atlanır.
      if (error.retryAt) { await delay(Math.max(0, error.retryAt - Date.now())); continue; }
    } finally { warming.delete(key); }
    warmed.add(key);
  }
}

export function warmCovers(notes) {
  // En yeni eklenen önce: Kütüphane'nin en üstünde o durur.
  warmNotes = notes.filter(note => isMedia(note.kind) && !note.cover?.startsWith('data:')).reverse();
  if (!canWarm()) return;
  for (const mine of lanes) {
    if (running.has(mine)) continue;
    running.add(mine);
    warmLane(mine).finally(() => running.delete(mine));
  }
}

const cards = new Map();
const feeds = new WeakMap();

function show(card, image, year) {
  Object.assign(card, { image, year, done: true });
  card.paint(image, year);
}

function start(card) {
  const active = () => card.visible && cards.get(card.element) === card && card.element.isConnected;
  clearTimeout(card.timer);
  if (card.loading || card.done || !active()) return;
  if (card.retryAt > Date.now()) {
    card.timer = setTimeout(() => start(card), card.retryAt - Date.now());
    return;
  }
  card.loading = true;
  load(card.note, active).then(row => {
    if (!active() || !row) return;
    card.done = true;
    if (!row.blob) return;
    const image = new Image();
    image.alt = '';
    image.src = URL.createObjectURL(row.blob);
    show(card, image, row.year);
  }).catch(error => {
    // Hata "bulunamadı" sayılmaz; her kaydırmada yeniden istenmesin diye beklenir.
    if (active()) card.retryAt = Math.max(error.retryAt || 0, Date.now() + 60000);
  }).finally(() => {
    card.loading = false;
    start(card);
  });
}

function release(element, card) {
  const { observer, byId } = card.feed;
  observer.unobserve(element);
  clearTimeout(card.timer);
  if (card.image) URL.revokeObjectURL(card.image.src);
  cards.delete(element);
  if (byId.get(card.note.id) === card) byId.delete(card.note.id);
}

export function observeCover(element, note, paint) {
  if (!element.isConnected) return;
  const root = element.closest('.feed');
  let feed = feeds.get(root);
  if (!feed) {
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        const card = cards.get(entry.target);
        if (!card) continue;
        card.visible = entry.isIntersecting;
        if (card.visible) start(card);
      }
    }, { root, rootMargin: '200px' });
    feed = { observer, byId: new Map() };
    feeds.set(root, feed);
    // Yerine gelen kart afişi devralabilsin diye ayrılan kart biraz sonra bırakılır.
    let sweep;
    new MutationObserver(() => {
      clearTimeout(sweep);
      sweep = setTimeout(() => {
        for (const [row, card] of cards) if (card.feed === feed && !row.isConnected) release(row, card);
      }, 1000);
    }).observe(root, { childList: true, subtree: true });
    window.addEventListener('online', () => cards.forEach(card => {
      if (card.feed !== feed) return;
      card.retryAt = 0;
      start(card);
    }));
  }
  const { observer, byId } = feed;
  const previous = byId.get(note.id);
  const card = { element, note, paint, feed };
  cards.set(element, card);
  byId.set(note.id, card);
  // Kart yeniden çizilince (durum, puan, eşitleme) aynı afiş titremeden yeni karta geçer.
  if (previous?.image && !previous.element.isConnected && coverKey(previous.note) === coverKey(note)) {
    show(card, previous.image, previous.year);
    previous.image = null;
  }
  observer.observe(element);
}

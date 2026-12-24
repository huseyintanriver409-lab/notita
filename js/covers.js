import { getCover, putCoverIfCurrent } from './db.js?v=50';
import * as shared from './friends-db.js?v=50';
import { coverDataLimit, isMedia, normalizeCover } from './model.js?v=50';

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

// Commons görselleri artık thumb.wikimedia.org ile geliyor; kayıtlarda tanınan adres aynı dosyayı verir.
const posterUrl = source => source.replace(/^https:\/\/thumb\.wikimedia\.org\/([^?]+).*$/, 'https://upload.wikimedia.org/$1');
const plain = title => title.replace(/\s*\([^()]*\b(?:film|movie|series|drama|dizi)\b[^()]*\)$/i, '');

// Yönlendirmeler ve Türkçe sayfa adı, özgün ya da Türkçe adla yazılmış eseri de yakalar.
export function parseWikipedia(data, series = false) {
  const wanted = series ? /\b(series|show|drama|sitcom)\b|\bdizi/i : /\b(film|movie)\b|\bfilm(?:i|dir)/i;
  return Object.values(data.query?.pages || {}).sort((a, b) => a.index - b.index)
    .flatMap(({ title, description, thumbnail, redirects = [], langlinks = [] }) => {
      // Dizi sayfasındaki yatay görsel çoğunlukla logodur; filmde yatay basılmış afiş de olur.
      if (!wanted.test(description) || !(thumbnail?.width > 0 && thumbnail.height * (series ? 0.99 : 1.5) > thumbnail.width)) return [];
      return result([title, ...redirects.map(row => row.title), ...langlinks.map(row => row['*'])].filter(Boolean).map(plain),
        posterUrl(thumbnail.source), description.match(/\b\d{4}\b/)?.[0]);
    });
}

// Sorguya uyan baskı (ör. Türkçe çeviri) kendi adı ve kapağıyla gelir; aranan kitap öyle tanınır.
export function parseOpenLibrary(data) {
  return data.docs.flatMap(item => {
    const edition = item.editions?.docs?.[0];
    const cover = [edition?.cover_i, item.cover_i].find(id => id > 0);
    return cover ? result([...new Set([item.title, edition?.title])], `https://covers.openlibrary.org/b/id/${cover}-L.jpg`,
      item.first_publish_year, { author: item.author_name?.[0], editions: item.edition_count || 1 }) : [];
  });
}

export const fold = value => value.normalize('NFKD').toLowerCase().replace(/ı/g, 'i')
  .replace(/[\p{M}'’]/gu, '').replace(/\p{P}/gu, ' ').replace(/\s+/g, ' ').trim();

export function matchCover({ names, year }, rows) {
  const titles = new Set(names.map(fold).filter(Boolean));
  const matches = rows.filter(row => row.names.some(name => titles.has(fold(name)))
    && (!year || (row.year && Math.abs(row.year - year) <= 1)));
  const [first] = matches;
  if (!first) return null;
  if (matches.every(row => row.url === first.url)) return first;
  if (matches.every(row => row.author)) return matchAuthor(matches);
  // Aynı adlı birden çok eser varsa yalnız açık ara bilineni kabul et.
  const [top, next] = [...matches].sort((a, b) => (b.popularity || 0) - (a.popularity || 0));
  return top.popularity >= 5 * (next.popularity || 1) ? top : null;
}

// Aynı adlı kitaplar: tek yazarın baskılarıysa ya da bir yazarınki açık ara yaygınsa kabul et.
function matchAuthor(matches) {
  const authors = new Map();
  for (const row of matches) {
    const surname = fold(row.author).split(' ').at(-1);
    const entry = authors.get(surname) ?? { rows: [], editions: 0 };
    entry.rows.push(row);
    entry.editions += row.editions || 1;
    authors.set(surname, entry);
  }
  const [top, next] = [...authors.values()].sort((a, b) => b.editions - a.editions);
  const clear = !next || top.editions >= 5 * next.editions || (top.rows.length > 1 && top.editions >= 2 * next.editions);
  return clear ? top.rows[0] : null;
}

// Kitap türünde saklanan manga: bütün adlar tutmalı ve bilinen bir manga olmalı;
// yoksa aynı adlı bir romanın kapağı gelebilir.
export function matchManga(query, rows) {
  const match = matchCover(query, rows);
  const names = new Set(match?.names.map(fold));
  return match?.popularity >= 2000 && query.names.every(name => names.has(fold(name))) ? match : null;
}

// Arama penceresi ve görünür kartlar her sunucuda aynı istek sırasını kullanır.
// Görseller aynı anda birkaç tane iner; aramalar sunucunun sınırına göre aralıklıdır (ms).
const gaps = { 'en.wikipedia.org': 1500, 'tr.wikipedia.org': 1500, 'api.tvmaze.com': 550 };
const imageLines = 4;
const pending = new Map();
const nextAt = new Map();
const backoff = new Map();
let imageCount = 0;
// AniList dakikada 30 arama verir ve toplu istekteki her aramayı sayar. Arka plan bir kısmını
// boş bırakır; ekrandaki kart ve elle arama beklemesin.
const spent = [];
async function aniListBudget(count, background, active) {
  for (;;) {
    const now = Date.now();
    while (spent.length && spent[0] <= now - 61000) spent.shift();
    if (spent.length + count <= (background ? 22 : 30)) break;
    if (!active()) throw new Error('İstek durdu');
    await delay(Math.min(1000, spent[0] + 61000 - now));
  }
  for (let i = 0; i < count; i++) spent.push(Date.now());
}
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
// urgent: kullanıcının beklediği arama. Kendi sırasından gider, arka planda inenleri beklemez.
function request(url, options, format, active, urgent = false) {
  const host = new URL(url).hostname;
  const line = (format === 'blob' ? `${host}#${imageCount++ % imageLines}` : host) + (urgent ? '!' : '');
  const job = (pending.get(line) ?? Promise.resolve()).then(async () => {
    const limited = () => {
      const retryAt = backoff.get(host);
      if (retryAt > Date.now()) throw Object.assign(new Error('İstek sınırı'), { retryAt });
    };
    limited();
    if (!urgent && nextAt.get(host) > Date.now()) await delay(nextAt.get(host) - Date.now());
    limited();
    if (!active() || !navigator.onLine) throw new Error('İstek durdu');
    if (gaps[host]) nextAt.set(host, Date.now() + gaps[host]);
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
  pending.set(line, job.catch(() => {}));
  return job;
}

// Kısa sürede gelen aramaları tek istekte toplar. run(öğeler, active) öğe sırasıyla sonuç döner.
export function batched(limit, run, wait = 40) {
  let queue = [];
  let timer;
  function flush() {
    timer = undefined;
    const all = queue;
    queue = [];
    while (all.length) {
      const part = all.splice(0, limit);
      run(part.map(entry => entry.item), () => part.some(entry => entry.active()))
        .then(rows => part.forEach((entry, i) => entry.resolve(rows[i])), error => part.forEach(entry => entry.reject(error)));
    }
  }
  return (item, active) => new Promise((resolve, reject) => {
    queue.push({ item, active, resolve, reject });
    timer ??= setTimeout(flush, wait);
  });
}

const aniListPage = i => `q${i}:Page(perPage:6){media(search:$s${i},type:$t${i}){title{romaji english native} synonyms popularity startDate{year} coverImage{extraLarge large}}}`;
const aniList = batched(10, async (items, active) => {
  await aniListBudget(items.length, items.every(item => item.background), active);
  const data = await request('https://graphql.anilist.co', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      query: `query(${items.map((_, i) => `$s${i}:String!,$t${i}:MediaType!`).join()}){${items.map((_, i) => aniListPage(i)).join(' ')}}`,
      // AniList aksanlı Latin harfli aramayı bulamıyor; Japonca dakuten korunur.
      variables: Object.fromEntries(items.flatMap(({ name, type }, i) => [
        ['s' + i, name.normalize('NFD').replace(/(\p{Script=Latin})\p{M}+/gu, '$1').normalize('NFC')], ['t' + i, type]])),
    }),
  }, 'json', active, items.some(item => item.urgent));
  if (!data.data || data.errors?.length) throw new Error('Arama yapılamadı');
  return items.map((_, i) => parseAniList({ data: { Page: data.data['q' + i] } }));
});

const wikiFields = lang => ({ action: 'query', prop: 'pageimages|description|langlinks', piprop: 'thumbnail', pithumbsize: 500, pilimit: 50,
  pilicense: 'any', lllang: lang, lllimit: 'max', format: 'json', origin: '*' });

// Sayfa adını doğrudan sorar: onlarca eser tek istekte. Her öğe için { adı: sayfa } döner; yönlendirme izlenir.
export function pagesByTitle(query, titles) {
  const steps = new Map([...(query?.normalized ?? []), ...(query?.redirects ?? [])].map(({ from, to }) => [from, to]));
  const pages = new Map(Object.values(query?.pages ?? {}).filter(page => page.missing === undefined).map(page => [page.title, page]));
  return titles.flatMap(title => {
    let at = title;
    for (let i = 0; i < 4 && steps.has(at); i++) at = steps.get(at);
    const page = pages.get(at);
    return page ? [{ ...page, index: 0, redirects: at === title ? [] : [{ title }] }] : [];
  });
}
const wikiTitles = (lang, other) => batched(8, async (items, active) => {
  const titles = [...new Set(items.flat())].slice(0, 50);
  const data = await request(`https://${lang}.wikipedia.org/w/api.php?` + new URLSearchParams({ ...wikiFields(other), titles: titles.join('|'), redirects: 1 }),
    {}, 'json', active);
  if (data.error) throw new Error('Arama yapılamadı');
  return items.map(names => pagesByTitle(data.query, names));
});
const englishPages = wikiTitles('en', 'tr');
const turkishPages = wikiTitles('tr', 'en');

const wikipedia = (name, series) => ['https://en.wikipedia.org/w/api.php?' + new URLSearchParams({
  ...wikiFields('tr'), generator: 'search', gsrsearch: name + (series ? ' TV series' : ' film'), gsrlimit: 6,
  prop: 'pageimages|description|redirects|langlinks', rdlimit: 'max',
}), {}, data => parseWikipedia(data, series)];
const sources = {
  dizi: name => ['https://api.tvmaze.com/search/shows?q=' + encodeURIComponent(name), {}, parseTVMaze],
  diziWiki: name => wikipedia(name, true),
  film: name => wikipedia(name, false),
  kitap: name => ['https://openlibrary.org/search.json?' + new URLSearchParams({
    q: name, limit: 6,
    // key istenmezse baskılar boş gelir.
    fields: 'key,title,author_name,cover_i,first_publish_year,edition_count,editions,editions.title,editions.cover_i',
  }), {}, parseOpenLibrary],
};
const automatic = { anime: ['anime'], manga: ['manga'], dizi: ['dizi', 'diziWiki'], film: ['film'], belgesel: ['film'], kitap: ['kitap'] };

async function searchSource(source, name, active, background = false, urgent = false) {
  if (source === 'anime' || source === 'manga') return aniList({ name, type: source.toUpperCase(), background, urgent }, active);
  const [url, options, parse] = sources[source](name);
  const data = await request(url, options, 'json', active, urgent);
  if (data.error || data.errors?.length) throw new Error('Arama yapılamadı');
  return parse(data).slice(0, 6);
}

// Pencere: kitaplarda mangalar da gösterilir. Bir kaynak düşerse ötekinin sonucu kalır.
// Aynı arama bu açılışta yinelenmez. onRows: bir kaynağın sonucu gelir gelmez çağrılır.
const searched = new Map();
export async function searchCovers(kind, name, active = () => true, onRows = () => {}) {
  const list = kind === 'kitap' ? ['kitap', 'manga'] : automatic[kind] ?? ['film'];
  const answers = await Promise.allSettled(list.map(async source => {
    const key = source + '|' + name.toLocaleLowerCase('tr');
    const rows = searched.get(key) ?? await searchSource(source, name, active, false, true);
    searched.set(key, rows);
    if (searched.size > 60) searched.delete(searched.keys().next().value);
    onRows(rows);
    return rows;
  }));
  if (answers.every(answer => answer.status === 'rejected')) throw answers[0].reason;
  return answers.flatMap(answer => answer.value ?? []);
}

// Vikipedi'de sayfa adıyla arama. Ad tutan ama anlam ayrımı sayfasına çıkan eser eşleşmez.
async function findPage(query, series, active) {
  const rows = pages => parseWikipedia({ query: { pages } }, series);
  const kind = series ? 'TV series' : 'film';
  const titles = query.names.slice(0, 2).flatMap(name => [...(query.year ? [`${name} (${query.year} ${kind})`] : []), `${name} (${kind})`, name]);
  const english = matchCover(query, rows(await englishPages(titles, active)));
  if (english) return english;
  // Türkçe ad: yalnız adı tek başına o eserin olan sayfa; başka eserlerle paylaşılan ad çeviriye güvenmez.
  const local = await turkishPages(query.names.slice(0, 2), active);
  const direct = matchCover(query, rows(local));
  if (direct) return direct;
  const translated = local.flatMap(page => page.langlinks?.[0]?.['*'] ?? []);
  if (!translated.length) return null;
  const pages = (await englishPages(translated, active)).map(page => ({ ...page,
    redirects: [...page.redirects, ...local.map(({ title }) => ({ title })), ...local.flatMap(({ redirects }) => redirects)] }));
  return matchCover(query, rows(pages));
}

export async function findCover(note, active = () => true, background = false) {
  const query = coverQueries(note.title);
  if (!query.names.length) return null;
  const search = async source => {
    for (const name of query.names) {
      const match = matchCover(query, await searchSource(source, name, active, background));
      if (match) return match;
    }
    return null;
  };
  // Türkçe harfli ad AniList'te tutmaz; sınırlı aramalar ona harcanmaz.
  if (note.kind === 'kitap' && !/[çğışöü]/iu.test(query.names[0])) {
    const manga = matchManga(query, await searchSource('manga', query.names[0], active, background));
    if (manga) return manga;
  }
  for (const source of automatic[note.kind] ?? []) {
    const wiki = source === 'film' || source === 'diziWiki';
    const match = (wiki && await findPage(query, source === 'diziWiki', active)) || await search(source);
    if (match) return match;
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

export function fetchCoverImage(url, active = () => true, urgent = false) {
  const source = normalizeCover(url);
  if (!source || !source.startsWith('https:')) return Promise.reject(new Error('Geçersiz kapak'));
  return request(source, {}, 'blob', active, urgent);
}

// Arama gelişince artar: önceki aramanın bulamadığı eserler bir ay beklemeden yeniden aranır.
const searchVersion = 2;
const fresh = (saved, key) => saved?.key === key && (saved.blob || (saved.search === searchVersion && Date.now() - saved.checkedAt < month));
// Arkadaştan gelen eser benim kaydım değildir; afişi ayrı depoda durur.
const readCover = note => note.shared ? shared.getCover(note.id) : getCover(note.id);
const saveCover = (note, row) => note.shared ? shared.putCover(row).then(() => true) : putCoverIfCurrent(row, coverKey);
const coverKey = note => JSON.stringify([note.kind, note.title || '', normalizeCover(note.cover)]);
async function load(note, active) {
  if (note.cover?.startsWith('data:')) return { blob: await (await fetch(note.cover)).blob() };
  const key = coverKey(note);
  const saved = await readCover(note);
  if (fresh(saved, key)) return saved;
  if (warming.has(key)) return warming.get(key);
  if (!active()) return;
  return retrieve(note, key, active);
}

// Kapağı bulur, küçültür ve cihazda saklar.
async function retrieve(note, key, active, background = false) {
  const chosen = normalizeCover(note.cover);
  if (chosen === 'none' || (!chosen && !automatic[note.kind])) return;
  const match = chosen ? { url: chosen } : await findCover(note, active, background);
  const blob = match ? await shrink(await fetchCoverImage(match.url, active)) : null;
  if (!active()) return;
  const row = { id: note.id, key, url: match?.url ?? null, year: match?.year ?? null, blob, search: searchVersion, checkedAt: Date.now() };
  if (await saveCover(note, row)) return row;
}

// Tek eserin afişi (pencerelerde).
export const coverBlob = note => load(note, () => true).then(row => row?.blob ?? null);

// Düzenleyicide seçilmiş ama kaydedilmemiş kapak; cihaza yazılmaz.
export async function previewCover(note, cover) {
  if (normalizeCover(cover) === normalizeCover(note.cover)) return coverBlob(note);
  if (cover?.startsWith('data:')) return (await fetch(cover)).blob();
  if (cover === 'none' || (!cover && !automatic[note.kind])) return null;
  const url = cover ?? (await findCover({ ...note, cover: null }))?.url;
  return url ? shrink(await fetchCoverImage(url)) : null;
}

// Önceden indirme: Kütüphane'nin afişleri arka planda, sırayla cihaza alınır; ekrana gelince hazırdır.
// Görünen kart aynı eseri isterse süren iş paylaşılır. Her hat bir sunucu grubudur.
const warming = new Map();
const warmed = new Set();
let warmNotes = [];
const running = new Set();
const aniListKind = note => ['anime', 'manga', 'kitap'].includes(note.kind);
const lanes = [aniListKind, note => !aniListKind(note)];
// Android uygulaması arkadayken de indirmeyi sürdürür; tarayıcı sekmesi durur.
const canWarm = () => navigator.onLine && (!document.hidden || Boolean(globalThis.Capacitor)) && !navigator.connection?.saveData;

async function warmNote(note) {
  const key = coverKey(note);
  try {
    if (!fresh(await getCover(note.id), key) && !warming.has(key)) {
      const job = retrieve(note, key, () => true, true);
      warming.set(key, job);
      await job;
    }
  } catch (error) {
    // Çevrimdışıyken ya da istek sınırında eser atlanmış sayılmaz; başka hatada bu oturumda atlanır.
    if (!navigator.onLine) return 0;
    if (error.retryAt) return error.retryAt;
  } finally { warming.delete(key); }
  warmed.add(key);
  return 0;
}

// Birlikte başlayan aramalar tek istekte toplanır.
async function warmLane(mine) {
  for (;;) {
    if (!canWarm()) return;
    const group = warmNotes.filter(item => mine(item) && !warmed.has(coverKey(item))).slice(0, 10);
    if (!group.length) return;
    const retryAt = Math.max(...await Promise.all(group.map(warmNote)));
    // İstek sınırında sunucunun verdiği süre beklenir.
    if (retryAt) await delay(Math.max(0, retryAt - Date.now()));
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

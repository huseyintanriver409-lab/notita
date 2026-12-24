// Arkadaşlar ekranı: arkadaşlar, onların kütüphaneleri ve ortak listeler.
import * as db from './db.js?v=48';
import * as sync from './friends-sync.js?v=48';
import { coverBlob, observeCover } from './covers.js?v=48';
import { averageScore, itemKey, kindInfo, makeIndex, ownWorks, unfinished } from './friends-core.js?v=48';
import { catalog, customKinds, libraryKinds, makeKind } from './kinds.js?v=48';
import { createNote, nextUpdatedAt, parseScore, statusFields } from './model.js?v=48';
import { profile } from './profile.js?v=48';
import { currentSort, showFirst, sortWorks } from './sort.js?v=48';
import { open as openPick } from './pick-dialog.js?v=48';
import { cloneIcon, element, setupIcons, showMessage, updateStatusButton } from './ui.js?v=48';

const byId = id => document.getElementById(id);
const markup = `
<header class="header detail-header">
  <button id="friends-back" type="button" class="icon-button" data-icon="back" aria-label="Geri"></button>
  <div id="friends-actions" class="toolbar-actions"></div>
</header>
<main id="friends-body" class="feed" tabindex="0" aria-labelledby="friends-title"></main>
<footer class="footer"><div id="friends-undo" class="undo-bar" hidden><span></span><span aria-hidden="true">·</span><button type="button">Geri al</button></div>
<p id="friends-message" class="message" role="status" hidden></p></footer>`;

let ctx;
let screen;
let body;
let footer;
let query = '';
let dialog;
let route = null;
let mine = { works: [], index: makeIndex([]) };
let filters = { kind: 'all', status: null };
const scrolls = new Map();
let lastKey;
let poll;
let busy = false;

const errors = {
  offline: 'Bağlantı kurulamadı. Son görülen hâl gösteriliyor.', kod: 'Kod geçersiz ya da süresi dolmuş.',
  kendi: 'Bu senin kodun. Arkadaşın girmeli.', bekle: 'Çok deneme yapıldı. Bir saat sonra yeniden dene.',
  dolu: 'Sınıra ulaşıldı.', onay: 'Önce arkadaşın isteğini onaylamalı.', yok: 'Bu kayıt artık yok.', var: 'Bu eser listede zaten var.',
  son: 'Bu son cihazın. Çıkmak için paylaşımı kapat.', kimlik: 'Bu cihazın bağlantısı kesilmiş.',
};
const say = message => showMessage(byId('friends-message'), message);
// Biten işin haberi bir süre sonra kalkar.
function told(message) {
  say(message);
  setTimeout(() => { if (byId('friends-message').textContent === message) say(''); }, 5000);
}

// Sunucu isteği yapan düğmeler: aynı anda bir iş, hata okunur biçimde.
async function act(work, message = say) {
  if (busy) return false;
  busy = true;
  message('');
  try { await work(); return true; }
  catch (error) {
    if (error.code !== 'eski') message(error.shown ?? (error.code === 'offline' ? 'Bağlantı kurulamadı.' : errors[error.code]) ?? 'Olmadı, yeniden dene.');
    return false;
  } finally { busy = false; }
}

function button(label, onclick, { className = 'friends-button', symbol } = {}) {
  const node = element('button', className);
  node.type = 'button';
  if (symbol) node.append(cloneIcon(symbol));
  if (className.includes('icon-button')) { node.setAttribute('aria-label', label); node.title = label; }
  else node.append(element('span', '', label));
  node.onclick = onclick;
  return node;
}

const state = () => sync.current().state;
const friendOf = id => state()?.friends.find(friend => friend.id === id);
const listOf = id => state()?.lists.find(row => row.id === id);
const plainTitle = title => title.replace(/(?:\s*\([^()]*\))+$/u, '') || title;

function go(view, id) {
  history.pushState({ notitaTab: 'library', notitaFriends: { view, id } }, '');
  open({ view, id });
}

// ---- Kişiler ve eşleme
const libraryOf = person => person === 'me' ? mine : sync.libraryOf(person);
function workOf(person, { kind, title, defs }) {
  const library = libraryOf(person);
  if (!library) return null;
  const manual = sync.current().matches[sync.matchKey(person, itemKey(kind, title))];
  if (manual === '') return null;
  return (manual && library.index.get(manual)) || library.index.find(title, kind, defs);
}

function scoreText(work, info) {
  if (work.score) return String(work.score);
  return info.labels[work.status === 'done' ? 1 : 0].toLocaleLowerCase('tr');
}

// Bir eserin yanında kimin ne dediği. Kütüphanesini göremediğim üye yazılmaz.
function peopleFor(item, members) {
  return members.filter(member => libraryOf(member.id)).map(member => ({ ...member, work: workOf(member.id, item) }));
}
const everyone = members => members.map(member => member.id === state().me.id ? { id: 'me', name: 'Sen' } : member);
// Satırlarda yalnız puan ya da bitirilmişlik yazılır; bitirilmemiş olmak zaten beklenen hâldir.
const hasView = work => Boolean(work?.score || work?.status === 'done');
// Ekranda bitmiş eser tikle, ekran okuyucuda sözle anlatılır.
const mark = work => String(work.score ?? '') || (work.status === 'done' ? '✓' : '');
const peopleLine = (people) => people.filter(person => hasView(person.work))
  .map(person => `${person.name} ${mark(person.work)}`).join(' · ');
const spokenLine = (people, info) => people.filter(person => hasView(person.work))
  .map(person => `${person.name} ${scoreText(person.work, info)}`).join(', ');

function coverNote({ id, kind, title, cover }) {
  // Listede seçilen kapak herkeste aynıdır.
  if (cover) return { id: 'liste|' + id, kind, title, cover, shared: true };
  const own = workOf('me', { kind, title, defs: [] });
  return own?.note ?? { id: itemKey(kind, title), kind, title, cover: null, shared: true };
}

// ---- Ekranlar
function heading(title, line) {
  const node = element('header', 'friends-heading');
  const name = element('h1', '', title);
  name.id = 'friends-title';
  node.append(name);
  if (line) node.append(element('p', '', line));
  return node;
}

function section(title, ...children) {
  const node = element('section', 'friends-section');
  node.append(element('h2', 'eyebrow', title), ...children);
  return node;
}

function rows(items, className = '') {
  const node = element('ul', 'friends-rows ' + className);
  node.append(...items);
  return node;
}

function row(title, line, onclick, ...extra) {
  const node = element('li', 'friends-row');
  const main = element(onclick ? 'button' : 'div', 'friends-open');
  if (onclick) { main.type = 'button'; main.onclick = onclick; }
  main.append(element('strong', '', title));
  if (line) main.append(element('small', '', line));
  node.append(main, ...extra);
  return node;
}

function drawJoin() {
  const form = element('form', 'friends-form');
  form.innerHTML = `
    <div class="field" data-name><label for="friends-name">Arkadaşlarının göreceği ad</label>
      <input id="friends-name" type="text" maxlength="40" autocomplete="off" required></div>
    <div class="field"><label for="friends-code">Kod</label>
      <input id="friends-code" type="text" maxlength="64" autocomplete="off" autocapitalize="characters" spellcheck="false" required></div>
    <p class="friends-note" data-hint>Kodu arkadaşın verir: Arkadaşlar → Arkadaş ekle → Kod göster. Sunucuyu sen kurduysan kurulum kodunu gir.</p>
    <button type="submit" class="save accent">Bağlan</button>`;
  form.querySelector('#friends-name').value = profile().name;
  let device = false;
  const change = button('Bu benim ikinci cihazım', () => {
    device = !device;
    form.querySelector('[data-name]').hidden = device;
    form.querySelector('#friends-name').required = !device;
    form.querySelector('[data-hint]').textContent = device
      ? 'Kodu ilk cihazında bul: Arkadaşlar → Paylaşımım → Cihaz ekle.' : 'Kodu arkadaşın verir: Arkadaşlar → Arkadaş ekle → Kod göster. Sunucuyu sen kurduysan kurulum kodunu gir.';
    change.firstElementChild.textContent = device ? 'İlk kez bağlanıyorum' : 'Bu benim ikinci cihazım';
  }, { className: 'friends-link' });
  form.onsubmit = event => {
    event.preventDefault();
    act(async () => {
      const name = form.querySelector('#friends-name').value.trim();
      await sync.join({ code: form.querySelector('#friends-code').value.trim(), name, device });
      // Burada yazılan ad profilin de adıdır.
      if (!device) ctx.adoptName(name);
      sync.schedulePublish(0);
      draw();
    });
  };
  return [heading('Arkadaşlar'),
    element('p', 'friends-note', 'Arkadaşların yalnız kütüphaneni görür: eserin adı, türü, durumu ve puanın. Notların, takvimin, görevlerin ve hatırlatıcıların paylaşılmaz.'),
    form, change];
}

const when = at => new Date(at).toLocaleString('tr-TR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

function drawHome() {
  const { friends, requests, sent, lists, me } = state();
  const parts = [heading('Arkadaşlar')];
  if (requests.length) {
    parts.push(section('Seni eklemek isteyen', rows(requests.map(person => row(person.name, 'Kütüphaneni görmek istiyor', null,
      button('Reddet', () => answer(person, false)), button('Onayla', () => answer(person, true), { className: 'friends-button accent' }))))));
  }
  const people = friends.map(friend => row(friend.name, `${sync.libraryOf(friend.id)?.works.length ?? 0} eser`, () => go('friend', friend.id), cloneIcon('next')));
  for (const request of sent) {
    people.push(row('Onay bekliyor', 'Kodu veren arkadaşın onaylayınca açılır', null,
      button('Vazgeç', () => act(async () => { await sync.call('DELETE', '/requests/' + request.id); await sync.refresh(); }))));
  }
  parts.push(section('Arkadaşların', rows(people), button('Arkadaş ekle', me.trusted ? addFriend : enterCode, { symbol: 'plus' })));
  if (friends.length || lists.length) {
    parts.push(section('Ortak listeler', rows(lists.map(item => row(item.name,
      [`${item.items.length} eser`, others(item)].filter(Boolean).join(' · '), () => go('list', item.id), cloneIcon('next')))),
    button('Yeni liste', () => editList(), { symbol: 'plus' })));
  }
  parts.push(rows([row('Paylaşımım', 'Neyin göründüğü, cihazlar, kapatma', () => go('mine'), cloneIcon('next'))], 'friends-last'));
  return parts;
}

const others = item => everyone(item.members).filter(member => member.id !== 'me').map(member => member.name).join(', ');

const answer = (person, accept) => act(async () => {
  await sync.call('POST', '/requests/' + person.id, { accept });
  await sync.refresh();
  sync.schedulePublish(0);
});

function filterBar(kinds, withStatus = true) {
  const bar = element('div', 'friends-filters');
  bar.setAttribute('role', 'group');
  bar.setAttribute('aria-label', 'Süzgeç');
  const chip = (label, active, change) => {
    const node = button(label, () => { change(); scrolls.delete(routeKey()); draw(); }, { className: 'chip' });
    node.setAttribute('aria-pressed', String(active));
    return node;
  };
  bar.append(chip('Tümü', filters.kind === 'all', () => { filters.kind = 'all'; }),
    ...kinds.map(info => chip(info.name, filters.kind === info.id, () => { filters.kind = info.id; })));
  if (withStatus) {
    const labels = (kinds.find(info => info.id === filters.kind) ?? kinds[0])?.labels ?? [];
    bar.append(element('span', 'friends-gap'),
      ...['todo', 'done'].map((status, index) => {
        const node = chip(labels[index], filters.status === status, () => { filters.status = filters.status === status ? null : status; });
        node.replaceChildren(cloneIcon(status));
        node.setAttribute('aria-label', labels[index]);
        node.title = labels[index];
        return node;
      }));
  }
  return bar;
}

function usedKinds(items) {
  const infos = new Map();
  for (const { kind, defs } of items) if (!infos.has(kind)) infos.set(kind, kindInfo(kind, defs));
  if (!infos.has(filters.kind)) filters.kind = 'all';
  const order = [...libraryKinds(), ...infos.keys()];
  return [...infos.values()].sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
}

// Uzun listeler parça parça çizilir.
let pager;
function fill(list, items, make) {
  let shown = 0;
  pager?.disconnect();
  const more = () => {
    const last = list.lastElementChild;
    list.append(...items.slice(shown, shown += 60).map(make));
    if (last) pager.unobserve(last);
    if (shown < items.length) pager.observe(list.lastElementChild);
  };
  pager = new IntersectionObserver(entries => { if (entries.some(entry => entry.isIntersecting)) more(); }, { root: body, rootMargin: '400px' });
  more();
  // Geri dönülen yerde kaydırma konumu için yeterince satır çizilir.
  while (shown < items.length && (shown / 3) * 180 < (scrolls.get(routeKey()) ?? 0) + 900) more();
}

function poster(item) {
  const cover = element('span', 'poster');
  cover.append(element('span', 'poster-blank', plainTitle(item.title)));
  return cover;
}
const paintCover = (node, item, cover) => queueMicrotask(() => observeCover(node, coverNote(item), image => cover.append(image)));

function drawFriend(friend) {
  const library = sync.libraryOf(friend.id);
  const items = (library?.works ?? []).map(work => ({ ...work, defs: library.kinds, work }));
  const kinds = usedKinds(items);
  const shown = items.filter(item => (filters.kind === 'all' || item.kind === filters.kind) && (!filters.status || item.status === filters.status));
  const list = element('ul', 'poster-grid');
  const parts = [heading(friend.name, `${items.length} eser`)];
  if (items.length) parts.push(filterBar(kinds));
  parts.push(list);
  if (!shown.length) parts.push(element('p', 'friends-note', items.length ? 'Bu süzgeçte eser yok.' : 'Henüz paylaşılan eser yok.'));
  return [parts, () => fill(list, shown, item => {
    const info = kinds.find(kind => kind.id === item.kind);
    const people = [{ id: friend.id, name: friend.name, work: item.work }, { id: 'me', name: 'Sen', work: workOf('me', item) }];
    const node = element('li', 'poster-row');
    const open = button(item.title, () => openWork({ item, info, people }), { className: 'card poster-card' });
    const cover = poster(item);
    const caption = element('span', 'poster-caption');
    caption.append(element('span', 'card-title', plainTitle(item.title)),
      element('span', 'poster-meta', [mark(item.work), hasView(people[1].work) && 'Sen ' + mark(people[1].work)].filter(Boolean).join(' · ') || info.name));
    open.replaceChildren(cover, caption);
    open.setAttribute('aria-label', [item.title, info.name, spokenLine(people, info)].filter(Boolean).join(', '));
    node.append(open);
    paintCover(node, item, cover);
    return node;
  })];
}

const listItems = list => list.items.map(item => ({ ...item, defs: item.custom ? [{ id: item.kind, ...item.custom }] : [] }));

function drawList(list) {
  const items = listItems(list);
  const kinds = usedKinds(items);
  const members = everyone(list.members);
  const fold = text => text.toLocaleLowerCase('tr');
  const wanted = fold(query.trim());
  const found = items.filter(item => (filters.kind === 'all' || item.kind === filters.kind)
    && (!wanted || fold(item.title).includes(wanted) || item.remarks?.some(remark => fold(remark.text).includes(wanted))));
  // Puanda üyelerin ortalaması, bitirmede benim tarihim geçer.
  const shown = sortWorks(found, currentSort(), item => {
    const works = peopleFor(item, members).map(person => person.work);
    const scores = works.flatMap(work => work?.score ?? []);
    const own = workOf('me', item);
    return { title: item.title, added: item.addedAt, score: scores.length ? scores.reduce((sum, score) => sum + score, 0) / scores.length : null,
      finished: own?.status === 'done' ? own.note.doneAt : null };
  });
  const node = element('ul', 'poster-grid friends-works');
  const head = element('div', 'friends-list-head');
  head.append(element('p', '', [members.map(member => member.name).join(', '), `${items.length} eser`].join(' · ')),
    button('Listeyi düzenle', () => editList(list), { className: 'icon-button', symbol: 'edit' }));
  const parts = [head];
  if (kinds.length > 1) parts.push(filterBar(kinds, false));
  parts.push(node);
  if (!items.length) parts.push(element('p', 'friends-note', 'Liste boş.'), button('Eser ekle', () => addItem(list), { symbol: 'plus' }));
  else if (!shown.length) parts.push(element('p', 'friends-note', 'Sonuç yok.'));
  return [parts, () => fill(node, shown, item => {
    const info = kinds.find(kind => kind.id === item.kind);
    const people = peopleFor(item, members);
    const adder = members.find(member => member.id === item.addedBy || (member.id === 'me' && item.addedBy === state().me.id));
    const line = element('li', 'poster-row');
    const added = adder && (adder.id === 'me' ? 'Sen ekledin' : adder.name + ' ekledi');
    const remarks = item.remarks?.length ? `${item.remarks.length} not` : '';
    const average = list.average ? averageScore(people) : null;
    const scores = [average && `Ortalama ${average}`, peopleLine(people), remarks].filter(Boolean).join(' · ');
    const open = button(item.title, () => openWork({ item, info, people, list }), { className: 'card poster-card' });
    const cover = poster(item);
    const caption = element('span', 'poster-caption');
    caption.append(element('span', 'card-title', plainTitle(item.title)), element('span', 'poster-meta', scores || added || info.name));
    open.replaceChildren(cover, caption);
    open.setAttribute('aria-label', [item.title, info.name, added, average && `ortalama ${average}`, spokenLine(people, info), remarks].filter(Boolean).join(', '));
    line.append(open);
    const own = people.find(person => person.id === 'me')?.work;
    if (own) {
      const status = statusToggle(info, own, fields => act(() => saveMine(item, info, own, fields)));
      status.classList.add('card-status');
      line.append(status);
    }
    paintCover(line, item, cover);
    return line;
  })];
}

function drawMine() {
  const { me } = state();
  const hidden = new Set(me.hidden);
  const list = element('ul', 'friends-rows');
  const toggle = (label, on, change) => {
    const node = button(label, () => act(change), { className: 'alarm-switch' });
    node.replaceChildren();
    node.setAttribute('role', 'switch');
    node.setAttribute('aria-label', label);
    node.setAttribute('aria-checked', String(on));
    return node;
  };
  const parts = [heading('Paylaşımım', me.name),
    element('p', 'friends-note', 'Arkadaşların bu listede açık olan eserlerin adını, türünü, durumunu ve puanını görür. Başka hiçbir şey gitmez.'),
    rows([row('Eleştirilerimi de göster', 'Eserlerin eleştiri alanı', null,
      toggle('Eleştirilerimi de göster', me.reviews, () => sync.settings({ reviews: !me.reviews })))])];
  if (!sync.canPublish()) {
    parts.push(element('p', 'friends-note', sync.account().second ? 'Kütüphanen ilk cihazından yayınlanıyor. Bu cihazdan da yayınlanması için Google Drive eşitlemesini aç.'
      : 'Bu cihazdaki değişiklikler Google Drive eşitlemesi tamamlanınca yayınlanır.'));
  }
  parts.push(section('Cihazlar', button('Cihaz ekle', () => showCode('device'), { symbol: 'plus' }),
    ...(me.devices > 1 ? [button(`Diğer cihazları çıkar (${me.devices - 1})`, () => confirm('Diğer cihazlar çıkarılsın mı?', 'Yalnız bu cihaz bağlı kalır.', 'Çıkar', async () => {
      await sync.call('POST', '/devices/clear', {}); await sync.refresh();
    })), button('Bu cihazdan çık', () => confirm('Bu cihazdan çıkılsın mı?', 'Paylaşımın öteki cihazında sürer.', 'Çık', async () => {
      await sync.call('POST', '/signout', {}); await sync.forget();
    }))] : [])));
  const works = section(`Eserlerim (${mine.works.length - mine.works.filter(work => hidden.has(work.k)).length} açık)`, list);
  parts.push(button('Paylaşımı kapat ve verimi sil', () => confirm('Paylaşım kapatılsın mı?',
    'Sunucudaki kütüphanen, arkadaşlıkların, listelere eklediklerin, yazdığın notlar ve kurduğun listeler herkesten silinir. Geri alınamaz. Bu cihazdaki kütüphanene dokunulmaz.', 'Kapat ve sil', async () => {
      await sync.call('DELETE', '/me'); await sync.forget();
    }), { className: 'friends-link danger' }), works);
  return [parts, () => fill(list, mine.works, work => {
    const on = !hidden.has(work.k);
    const line = row(plainTitle(work.title), kindInfo(work.kind).name, null,
      toggle(work.title, on, () => sync.settings(on ? { hide: [work.k] } : { show: [work.k] })));
    return line;
  })];
}

// ---- Pencereler
function show(title, ...children) {
  dialog.replaceChildren();
  const content = element('div', 'dialog-content');
  const head = element('div', 'dialog-heading');
  const name = element('h2', '', title);
  name.id = 'friends-dialog-title';
  head.append(name, button('Kapat', () => dialog.close(), { className: 'icon-button', symbol: 'close' }));
  const message = element('p', 'message');
  message.setAttribute('role', 'status');
  message.hidden = true;
  content.append(head, ...children, message);
  dialog.append(content);
  if (!dialog.open) dialog.showModal();
  return text => showMessage(message, text);
}

function confirm(title, text, label, work) {
  const actions = element('div', 'dialog-actions');
  const yes = button(label, () => act(async () => { await work(); dialog.close(); draw(); }, message), { className: 'danger' });
  const no = button('Vazgeç', () => dialog.close(), { className: '' });
  actions.append(no, yes);
  const message = show(title, element('p', 'friends-note', text), actions);
  no.focus();
}

function addFriend() {
  show('Arkadaş ekle', rows([row('Kod göster', 'Arkadaşın bu kodu kendi Notita’sına girer', () => showCode('friend')),
    row('Kod gir', 'Arkadaşın sana bir kod verdiyse', enterCode)]));
}

function showCode(kind) {
  const output = element('output', 'friends-code', '…');
  const hint = element('p', 'friends-note', kind === 'friend'
    ? 'Arkadaşın Kütüphane → Arkadaşlar’da bu kodu girer. Sen onaylayınca birbirinizin kütüphanesini görürsünüz.'
    : 'Yalnız kendi ikinci cihazına gir. Bu kodu kimseyle paylaşma: giren kişi senin yerine geçer.');
  const life = element('p', 'friends-note');
  const message = show(kind === 'friend' ? 'Arkadaş kodu' : 'Cihaz kodu', output, life, hint);
  act(async () => {
    const { code, expiresAt } = await sync.call('POST', '/code', { kind });
    output.textContent = code.slice(0, 4) + ' ' + code.slice(4);
    life.textContent = `Bir kez kullanılır, saat ${new Date(expiresAt).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' })} olunca biter.`;
  }, message);
}

function enterCode() {
  const form = element('form');
  form.innerHTML = `<div class="field"><label for="friend-code">Arkadaşının kodu</label>
    <input id="friend-code" type="text" maxlength="20" autocomplete="off" autocapitalize="characters" spellcheck="false" required></div>
    <div class="dialog-actions friends-top"><button type="submit" class="accent">Gönder</button></div>`;
  const message = show('Kod gir', form);
  form.onsubmit = event => {
    event.preventDefault();
    act(async () => {
      await sync.call('POST', '/request', { code: form.querySelector('input').value.trim() });
      await sync.refresh();
      dialog.close();
    }, message);
  };
  form.querySelector('input').focus();
}

function editList(list) {
  const { friends, me } = state();
  const owner = !list || list.owner === me.id;
  const inside = new Set(list?.members.map(member => member.id));
  const people = [...friends, ...(list?.members ?? []).filter(member => member.id !== me.id && !friendOf(member.id))]
    .filter(person => owner || inside.has(person.id));
  const form = element('form');
  form.innerHTML = `<div class="field"><label for="friends-list-name">Liste adı</label>
    <input id="friends-list-name" type="text" maxlength="60" autocomplete="off" placeholder="Birlikte izlenecekler" required></div>
    <fieldset class="friends-people"><legend>Kiminle?</legend></fieldset>
    <label class="friends-person friends-option"><input id="friends-average" type="checkbox"><span>Ortalama puanı göster <small>En az iki kişi puan verince eserin yanında çıkar</small></span></label>
    <div class="dialog-actions friends-top"><button type="submit" class="accent">Kaydet</button></div>`;
  form.querySelector('input').value = list?.name ?? '';
  const average = form.querySelector('#friends-average');
  average.checked = list?.average ?? false;
  form.querySelector('fieldset').append(...people.map(person => {
    const label = element('label', 'friends-person');
    const input = element('input');
    input.type = 'checkbox';
    input.value = person.id;
    input.checked = list ? inside.has(person.id) : friends.length === 1;
    input.disabled = !owner;
    label.append(input, element('span', '', person.name));
    return label;
  }));
  if (list) {
    form.querySelector('.dialog-actions').prepend(button(owner ? 'Listeyi sil' : 'Listeden ayrıl', () => confirm(
      owner ? 'Liste silinsin mi?' : 'Listeden ayrılınsın mı?', owner ? 'Bütün üyelerden silinir. Geri alınamaz.' : 'Eklediğin eserler kalır, yazdığın notlar silinir.', owner ? 'Sil' : 'Ayrıl', async () => {
        await sync.call('DELETE', owner ? `/lists/${list.id}` : `/lists/${list.id}/members/${me.id}`);
        await sync.refresh();
        history.back();
      }), { className: 'danger friends-start' }));
  }
  const message = show(list ? 'Listeyi düzenle' : 'Yeni liste', form);
  form.onsubmit = event => {
    event.preventDefault();
    const name = form.querySelector('input').value.trim();
    const chosen = [...form.querySelectorAll('fieldset input:checked')].map(input => input.value);
    let created;
    act(async () => {
      if (!list) created = (await sync.call('POST', '/lists', { name, members: chosen, average: average.checked })).id;
      else {
        if (name !== list.name || average.checked !== list.average) await sync.call('POST', '/lists/' + list.id, { name, average: average.checked });
        if (owner) {
          for (const id of chosen) if (!inside.has(id)) await sync.call('POST', `/lists/${list.id}/members`, { id });
          for (const id of inside) if (id !== me.id && !chosen.includes(id)) await sync.call('DELETE', `/lists/${list.id}/members/${id}`);
        }
      }
      await sync.refresh();
      dialog.close();
      if (created) go('list', created);
    }, message);
  };
  if (!list) form.querySelector('input').focus();
}

// Bir kütüphaneden eser seçme: ortak listeye ekleme ve elle eşleme aynı pencereyi kullanır.
function chooseWork(title, works, choose, { typed, first } = {}) {
  const search = element('input');
  search.type = 'search';
  search.placeholder = 'Ara';
  search.setAttribute('aria-label', 'Eser ara');
  search.autocomplete = 'off';
  const list = element('ul', 'friends-rows friends-choices');
  const field = element('div', 'field');
  field.append(search);
  const fold = text => text.toLocaleLowerCase('tr');
  const drawChoices = () => {
    const query = fold(search.value.trim());
    const found = works.filter(work => fold(work.title).includes(query)).slice(0, 40)
      .map(work => row(work.title, work.info.name, () => choose(work, message)));
    list.replaceChildren(...(first && !query ? [first] : []), ...(typed && query ? [typed(search.value.trim(), message)] : []), ...found);
  };
  search.oninput = drawChoices;
  // Klavyenin gönder tuşu: adı birebir tutan eser, yoksa yazılan ad.
  search.enterKeyHint = typed ? 'send' : 'search';
  search.onkeydown = event => {
    if (event.key !== 'Enter' || event.isComposing) return;
    event.preventDefault();
    const query = fold(search.value.trim());
    if (!query) return;
    const same = works.filter(work => fold(work.title) === query);
    if (same.length === 1) choose(same[0], message);
    else if (typed) list.querySelector('[data-typed]')?.click();
  };
  const message = show(title, field, list);
  drawChoices();
}

const customFor = (kind, defs) => {
  const { custom } = kindInfo(kind, defs ?? customKinds());
  return custom && { custom };
};

async function putItem(list, kind, title, defs) {
  const { id } = await sync.call('POST', `/lists/${list.id}/items`, { kind, title, ...customFor(kind, defs) });
  showFirst(id);
  await sync.refresh();
}

function addItem(list) {
  const works = mine.works.map(work => ({ ...work, info: kindInfo(work.kind) }));
  const add = (kind, title, message) => act(async () => { await putItem(list, kind, title);
    // Eklenen eser açık süzgeçte ya da aramada gizli kalmasın.
    if (filters.kind !== kind) filters.kind = 'all';
    if (query) { query = ''; ctx.clearSearch(); }
    dialog.close(); draw(0); told(`Eklendi: ${title}`); }, message);
  chooseWork('Eser ekle', works, (work, message) => add(work.kind, work.title, message), {
    // Kütüphanemde olmayan eser yazılarak eklenir; türü yanındaki düğmeden seçilir.
    typed: (title, message) => {
      const select = element('select');
      select.setAttribute('aria-label', 'Tür');
      select.append(...libraryKinds().map(kind => {
        const option = element('option', '', kindInfo(kind).name);
        option.value = kind;
        return option;
      }));
      if (filters.kind !== 'all' && libraryKinds().includes(filters.kind)) select.value = filters.kind;
      const put = button('Ekle', () => add(select.value, title, message), { className: 'friends-button accent' });
      put.dataset.typed = '';
      return row(`“${title}”`, 'Yazdığını ekle', null, select, put);
    },
  });
}

function matchPerson(person, context) {
  const { item } = context;
  const library = libraryOf(person.id);
  const key = itemKey(item.kind, item.title);
  const save = async k => { await sync.setMatch(person.id, key, k); reopen(context); };
  chooseWork(person.id === 'me' ? 'Kütüphanende hangisi?' : `${person.name} kütüphanesinde hangisi?`,
    library.works.map(work => ({ ...work, info: kindInfo(work.kind, library.kinds) })), work => save(work.k),
    { first: row('Hiçbiri', 'Bu eser orada yok', () => save('')) });
}

// Eşleme değişince pencere güncel puanlarla yeniden açılır.
function reopen({ item, info, people, list, friend }) {
  openWork({ item, info, list, friend, people: people.map(person => person.work === item.work && item.work ? person : { ...person, work: workOf(person.id, item) }) });
}

// Listedeki eser değişince pencere sunucudan gelen hâliyle yeniden çizilir.
async function editItem(context, change) {
  await sync.call('POST', `/lists/${context.list.id}/items/${context.item.id}`, change);
  await sync.refresh();
  const list = listOf(context.list.id);
  const item = list && listItems(list).find(row => row.id === context.item.id);
  if (item) openWork({ ...context, list, item });
  else dialog.close();
}

async function changeCover(context, opener, message) {
  const covers = await import('./covers-dialog.js?v=48');
  covers.open(opener, context.item.title, context.item.kind, context.item.cover ?? null,
    cover => act(() => editItem(context, { cover }), message), { upload: false });
}

// Ad ve tür düzeltme; notlar ve kapak yerinde kalır.
function renameItem(context) {
  const { item, list } = context;
  const form = element('form');
  form.innerHTML = `<div class="field"><label for="friends-title-input">Ad</label><input id="friends-title-input" type="text" maxlength="300" autocomplete="off" required></div>
    <div class="field"><label for="friends-kind-input">Tür</label><select id="friends-kind-input" class="pick-kind"></select></div>
    <div class="dialog-actions friends-top"><button type="submit" class="accent">Kaydet</button></div>`;
  const input = form.querySelector('input');
  const select = form.querySelector('select');
  const options = [...new Set([item.kind, ...libraryKinds()])];
  select.append(...options.map(kind => {
    const option = element('option', '', kindInfo(kind, kind === item.kind ? item.defs : undefined).name);
    option.value = kind;
    return option;
  }));
  input.value = item.title;
  select.value = item.kind;
  const message = show('Eseri düzenle', form);
  form.onsubmit = event => {
    event.preventDefault();
    const kind = select.value;
    act(() => editItem({ ...context, list }, { title: input.value.trim(), kind, ...customFor(kind, kind === item.kind ? item.defs : undefined) }), message);
  };
}

// Kendi durumum ve puanım. Eser kütüphanemde yoksa eklenir; ikisi de her zaman benim kütüphanemde durur.
async function saveMine(item, info, own, fields) {
  const saved = own && await db.getNote(own.note.id);
  if (saved) {
    const changed = { ...saved, ...(fields.status && statusFields(saved, fields.status)), ...('score' in fields && { score: fields.score }), updatedAt: nextUpdatedAt(saved.updatedAt) };
    if (!await db.updateNote(saved, changed)) throw Object.assign(new Error(), { shown: 'Kayıt değişti. Tekrar dene.' });
    ctx.scheduleSync();
    await ctx.refreshNote(saved.id);
  } else await createOwn(item, info, { score: null, ...fields, ...statusFields({}, fields.status) });
  await readMine();
  draw();
}

// Kütüphane'deki simge: yer imi bekleyen, tik bitmiş eser. Dokununca değişir.
function statusToggle(info, own, change) {
  const node = element('button', 'icon-button status-button');
  node.type = 'button';
  updateStatusButton(node, own.kind, own.status);
  node.onclick = () => change({ status: own.status === 'done' ? 'todo' : 'done' });
  return node;
}

function myView(context, own, message) {
  const { item, info } = context;
  const save = fields => act(async () => {
    await saveMine(item, info, own, fields);
    const list = context.list && listOf(context.list.id);
    const fresh = list ? listItems(list).find(row => row.id === item.id) ?? item : item;
    const members = context.people.map(({ id, name }) => ({ id, name }));
    openWork({ ...context, item: fresh, people: peopleFor(fresh, members).map(person => person.id === 'me' ? person
      : context.people.find(old => old.id === person.id && old.work === item.work && item.work) ?? person) });
  }, message);
  const box = element('div', 'friends-mine');
  const score = element('input');
  score.type = 'number';
  score.min = 1;
  score.max = 100;
  score.inputMode = 'numeric';
  score.placeholder = 'Puan';
  score.setAttribute('aria-label', 'Puanın, 100 üzerinden');
  score.value = own?.score ?? '';
  score.onchange = () => {
    const value = parseScore(score.value);
    if (value === (own?.score ?? null)) return;
    save({ score: value, status: value === null ? own?.status ?? 'todo' : 'done' });
  };
  if (own) box.append(statusToggle(info, own, save));
  box.append(score);
  return box;
}

// Kişi başına bir not; herkes hepsini okur, yalnız kendininkini yazar.
function remarksOf(context, message) {
  const { item, list } = context;
  const box = element('section', 'friends-remarks');
  const mineId = state().me.id;
  for (const { id, text } of item.remarks ?? []) {
    if (id === mineId) continue;
    const quote = element('div', 'friends-remark');
    quote.append(element('strong', '', list.members.find(member => member.id === id)?.name ?? 'Eski üye'), element('p', '', text));
    box.append(quote);
  }
  const form = element('form', 'field');
  const label = element('label', '', 'Notun');
  label.htmlFor = 'friends-remark';
  const input = element('textarea');
  input.id = 'friends-remark';
  input.rows = 2;
  input.maxLength = 1000;
  input.placeholder = 'Listedeki herkes görür';
  const saved = input.value = item.remarks?.find(remark => remark.id === mineId)?.text ?? '';
  const save = element('button', 'friends-button accent', 'Notu kaydet');
  save.type = 'submit';
  save.hidden = true;
  input.oninput = () => { save.hidden = input.value.trim() === saved; };
  form.onsubmit = event => {
    event.preventDefault();
    act(() => editItem(context, { remark: input.value }), message);
  };
  form.append(label, input, save);
  box.append(form);
  return box;
}

// Puan yoksa Kütüphane'deki durum simgesi.
function personMark(work, info) {
  const node = element('strong', '', work ? work.score ?? '' : 'yok');
  if (work && !work.score) {
    node.append(cloneIcon(work.status === 'done' ? 'done' : 'todo'));
    node.setAttribute('role', 'img');
    node.setAttribute('aria-label', scoreText(work, info));
    node.dataset.status = work.status;
  }
  return node;
}

function openWork(context) {
  const { item, info, people, list } = context;
  const box = element('div', 'friends-work');
  const cover = poster(item);
  const left = element('div');
  left.append(cover);
  const lines = element('ul', 'friends-people-lines');
  for (const person of people) {
    const line = element('li');
    line.append(element('span', '', person.name), personMark(person.work, info));
    // Kendi eserinin sahibi yanlış eşlenmiş olamaz.
    if (person.work !== item.work || !item.work) {
      line.append(button(person.work ? 'Değiştir' : 'Eşle', () => matchPerson(person, context), { className: 'friends-link' }));
    }
    lines.append(line);
    if (person.work?.review) lines.append(element('li', 'friends-review', person.work.review));
  }
  const average = list?.average ? averageScore(people) : null;
  if (average) {
    const line = element('li', 'friends-average');
    line.append(element('span', '', 'Ortalama'), element('strong', '', String(average)));
    lines.prepend(line);
  }
  box.append(left, lines);
  coverBlob(coverNote(item)).then(blob => {
    if (!blob || !cover.isConnected) return;
    const image = new Image();
    image.alt = '';
    image.src = URL.createObjectURL(blob);
    image.onload = image.onerror = () => URL.revokeObjectURL(image.src);
    cover.append(image);
  }).catch(() => {});
  const actions = element('div', 'friends-actions');
  const own = people.find(person => person.id === 'me')?.work;
  const mineBox = myView(context, own, text => message(text));
  if (own) actions.append(button('Kütüphanemde aç', () => { dialog.close(); ctx.openWork(own.note.id); }));
  else actions.append(button('Kütüphaneme ekle', () => addToLibrary(item, info, message), { symbol: 'plus' }));
  const lists = state().lists.filter(other => other.id !== list?.id);
  if (lists.length) actions.append(button('Ortak listeye ekle', () => chooseList(item, lists), { symbol: 'plus' }));
  if (list) {
    actions.append(button('Düzenle', () => renameItem(context), { symbol: 'edit' }));
    const others = item.remarks?.some(remark => remark.id !== state().me.id);
    actions.append(button('Listeden çıkar', () => (others
      ? confirm('Listeden çıkarılsın mı?', 'Arkadaşlarının bu esere yazdığı notlar da silinir.', 'Çıkar', () => sync.call('DELETE', `/lists/${list.id}/items/${item.id}`).then(sync.refresh))
      : removeItem(list, item, message)), { className: 'friends-button danger' }));
  }
  const tell = text => message(text);
  if (list) left.append(button('Kapağı değiştir', event => changeCover(context, event.currentTarget, tell).catch(() => tell('Kapak seçimi açılamadı.')), { className: 'friends-link' }));
  const message = show(item.title, element('p', 'friends-note', info.name), box, mineBox, ...(list ? [remarksOf(context, tell)] : []), actions);
}

function chooseList(item, lists) {
  const put = target => act(async () => { await putItem(target, item.kind, item.title, item.defs); dialog.close(); told(`${target.name}: eklendi`); }, message);
  const message = show('Hangi listeye?', rows(lists.map(target => row(target.name, others(target), () => put(target)))));
}

let undoTimer;
const removeItem = (list, item, message) => act(async () => {
  await sync.call('DELETE', `/lists/${list.id}/items/${item.id}`);
  await sync.refresh();
  dialog.close();
  const bar = byId('friends-undo');
  bar.firstElementChild.textContent = 'Listeden çıkarıldı';
  bar.hidden = false;
  clearTimeout(undoTimer);
  undoTimer = setTimeout(() => { bar.hidden = true; }, 5200);
  bar.lastElementChild.onclick = () => { bar.hidden = true; act(async () => {
    await putItem(list, item.kind, item.title, item.defs);
    // Seçilen kapak ve kendi notum da geri gelir.
    const own = item.remarks?.find(remark => remark.id === state().me.id)?.text;
    const again = listOf(list.id)?.items.find(row => itemKey(row.kind, row.title) === itemKey(item.kind, item.title));
    if (!again || (!own && !item.cover)) return;
    await sync.call('POST', `/lists/${list.id}/items/${again.id}`, { cover: item.cover ?? null, ...(own && { remark: own }) });
    await sync.refresh();
  }); };
}, message);

// Bende olmayan özel tür önce tür listeme eklenir.
async function localKind(info) {
  if (libraryKinds().includes(info.id)) return info.id;
  const same = libraryKinds().find(id => kindInfo(id).name.toLocaleLowerCase('tr') === info.name.toLocaleLowerCase('tr'));
  if (same) return same;
  const preset = catalog.find(item => item.id === info.id);
  let made;
  try { made = makeKind(preset ?? { ...info.custom, name: info.name }); }
  catch (error) { throw Object.assign(error, { shown: `${info.name} türü eklenemedi: ${error.message}` }); }
  await db.putKind(made);
  await ctx.refreshKinds();
  return made.id;
}

async function createOwn(item, info, fields = {}) {
  const kind = await localKind(info);
  const note = { ...createNote(item.title, kind), title: item.title, kind, url: null, source: null, status: 'todo', cover: item.cover ?? null, ...fields };
  await db.addIfMissing(note);
  ctx.scheduleSync();
  await ctx.refreshNote(note.id);
}

const addToLibrary = (item, info, message) => act(async () => {
  await createOwn(item, info);
  dialog.close();
  told(`Kütüphanene eklendi: ${plainTitle(item.title)}`);
}, message);

function pick(list) {
  const members = everyone(list.members);
  const items = listItems(list).map(item => ({ ...item, info: kindInfo(item.kind, item.defs), people: peopleFor(item, members) }));
  openPick({
    title: list.name, kind: filters.kind, empty: 'Hepinizin bitirmediği eser kalmadı.',
    rows: unfinished(items).map(item => ({ id: item.id, title: item.title, info: item.info, cover: coverNote(item), line: peopleLine(item.people) })),
  });
}

// ---- Çizim ve gezinme
const routeKey = () => route && route.view + '|' + (route.id ?? '');

function headerActions() {
  const box = byId('friends-actions');
  box.replaceChildren();
  if (route.view === 'friend' && friendOf(route.id)) {
    const friend = friendOf(route.id);
    box.append(button('Arkadaşlıktan çıkar', () => confirm(`${friend.name} arkadaşlıktan çıkarılsın mı?`,
      'İkiniz de birbirinizin kütüphanesini göremezsiniz. Birbirinizin kurduğu ortak listelerden de çıkarsınız.', 'Çıkar', async () => {
        await sync.call('DELETE', '/friends/' + friend.id);
        await sync.refresh();
        history.back();
      }), { className: 'icon-button', symbol: 'trash' }));
  }
}

// top: çizimden sonraki kaydırma yeri; verilmezse olduğu yerde kalır.
function draw(top = body.scrollTop) {
  if (!route) return;
  const focus = body.contains(document.activeElement) ? document.activeElement.getAttribute('aria-label') ?? document.activeElement.textContent : null;
  scrolls.set(routeKey(), top);
  pager?.disconnect();
  headerActions();
  let parts;
  let after;
  if (!sync.account()) parts = drawJoin();
  else if (!state()) parts = [heading('Arkadaşlar'), element('p', 'friends-note', 'Yükleniyor…')];
  else if (route.view === 'friend') [parts, after] = friendOf(route.id) ? drawFriend(friendOf(route.id)) : [[heading('Arkadaşlar'), element('p', 'friends-note', 'Artık arkadaş değilsiniz.')]];
  else if (route.view === 'list') [parts, after] = listOf(route.id) ? drawList(listOf(route.id)) : [[heading('Arkadaşlar'), element('p', 'friends-note', 'Bu liste artık yok.')]];
  else if (route.view === 'mine') [parts, after] = drawMine();
  else parts = drawHome();
  body.replaceChildren(...parts);
  after?.();
  body.scrollTop = top;
  if (focus) [...body.querySelectorAll('button')].find(node => (node.getAttribute('aria-label') ?? node.textContent) === focus)?.focus({ preventScroll: true });
}

async function readMine() {
  const works = await ownWorks(ctx.notes());
  mine = { works, index: makeIndex(works, customKinds()), kinds: customKinds() };
}

async function update() {
  if (!sync.account() || !route || document.hidden) return;
  try {
    await sync.refresh();
    if (byId('friends-message').textContent.startsWith(errors.offline.slice(0, 10))) say('');
  } catch (error) {
    if (!route || error.code === 'eski') return;
    const at = sync.current().at;
    say(error.code === 'offline' && at ? `Bağlantı yok. ${when(at)} tarihli hâl gösteriliyor.` : errors[error.code] ?? 'Arkadaşlar yenilenemedi.');
  }
}

// Liste Kütüphane'nin içinde çizilir, öteki ekranlar kendi sayfasında. İleti satırı görünen yerde durur.
function place(inside) {
  const next = inside ? byId('shared-feed') : byId('friends-body');
  if (next !== body) {
    body.replaceChildren();
    body = next;
    if (inside) body.after(footer);
    else screen.append(footer);
  }
  screen.hidden = inside;
  query = '';
  if (inside) ctx.enterList(route.id);
  else {
    ctx.leaveList();
    ctx.hideHome();
  }
}

export function search(text) {
  query = text;
  if (route?.view === 'list') draw(0);
}
const openList = () => route?.view === 'list' && listOf(route.id);
export function addToList() { if (openList()) addItem(openList()); }
export function pickFromList() { if (openList()) pick(openList()); }
export async function newList() {
  await sync.load();
  if (state()) editList();
}

export async function open(next) {
  const first = !route;
  if (!first) scrolls.set(routeKey(), body.scrollTop);
  route = next;
  const same = routeKey() === lastKey;
  if (!same) filters = { kind: 'all', status: null };
  lastKey = routeKey();
  place(next.view === 'list');
  if (dialog.open) dialog.close();
  if (!same) say('');
  await Promise.all([sync.load(), readMine()]);
  if (route !== next) return;
  draw(scrolls.get(routeKey()) ?? 0);
  if (!body.contains(document.activeElement)) (route.view === 'list' ? body : byId('friends-back')).focus({ preventScroll: true });
  clearInterval(poll);
  poll = setInterval(update, 30000);
  void update();
}

// Ekran açıksa kapatır.
export function close() {
  if (!route) return false;
  scrolls.set(routeKey(), body.scrollTop);
  route = null;
  clearInterval(poll);
  screen.hidden = true;
  if (dialog.open) dialog.close();
  body.replaceChildren();
  say('');
  ctx.leaveList();
  return true;
}

// Kütüphanem değişti.
export async function changed() {
  if (!route) return;
  await readMine();
  draw();
}

export function init(context) {
  ctx = context;
  screen = byId('friends');
  screen.innerHTML = markup;
  setupIcons(screen);
  body = byId('friends-body');
  footer = screen.querySelector('footer');
  footer.classList.add('friends-footer');
  dialog = element('dialog');
  dialog.id = 'friends-dialog';
  dialog.setAttribute('aria-labelledby', 'friends-dialog-title');
  document.body.append(dialog);
  byId('friends-back').onclick = () => history.back();
  sync.init(ctx);
  sync.subscribe(() => { draw(); ctx.markRequests(sync); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) void update(); });
  window.addEventListener('online', () => void update());
}

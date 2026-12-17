import { icon } from './icons.js?v=30';
import { groupChecks, noteMatches, groupColorNames, groupColorOrder, groupColors, normalizeGroupColor, isValidDateKey, kinds, isMedia, recentNotes, routineStreak, routinesForDay, suggestions, upcomingNotes, urlDomain } from './model.js?v=30';

import { kindLabel, kindIcon, statusLabels } from './kinds.js?v=30';

const clock = new Intl.DateTimeFormat('tr', { hour: '2-digit', minute: '2-digit' });
const calendar = new Intl.DateTimeFormat('tr', { day: 'numeric', month: 'short' });
const shortDate = new Intl.DateTimeFormat('tr-TR', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const longDate = new Intl.DateTimeFormat('tr-TR', { day: 'numeric', month: 'long', timeZone: 'UTC' });
const weekday = new Intl.DateTimeFormat('tr-TR', { weekday: 'long', timeZone: 'UTC' });
const shortWeekday = new Intl.DateTimeFormat('tr-TR', { weekday: 'short', timeZone: 'UTC' });

export function dayDate(key) {
  return new Date(`${key}T00:00:00Z`);
}

export function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

export function setupIcons(root = document) {
  for (const node of root.querySelectorAll('[data-icon]')) {
    node.insertAdjacentHTML('afterbegin', icon(node.dataset.icon));
  }
}

const icons = new Map();

export function cloneIcon(name) {
  if (!icons.has(name)) {
    const template = document.createElement('template');
    template.innerHTML = icon(name);
    icons.set(name, template.content.firstElementChild);
  }
  return icons.get(name).cloneNode(true);
}

function labelIcon(button, symbol, label) {
  button.replaceChildren(cloneIcon(symbol));
  button.title = label;
  button.setAttribute('aria-label', label);
}

export function renderChips(container, iconsOnly = false, scope = kinds) {
  const options = iconsOnly ? ['all', ...scope] : scope;
  container.replaceChildren(...options.map((kind) => {
    const button = element('button', 'chip');
    button.type = 'button';
    button.dataset.kind = kind;
    labelIcon(button, kindIcon(kind), kindLabel(kind));
    if (!iconsOnly) button.append(element('span', '', kindLabel(kind)));
    return button;
  }));
}

export function kindManagerButton(text = false) {
  const button = element('button','chip');
  button.type = 'button';
  button.dataset.manageKinds = '';
  labelIcon(button, 'tag', 'Türler');
  button.title = 'Tür ekle';
  if (text) button.append(element('span','','Tür ekle'));
  return button;
}

export function selectChip(container, selected) {
  for (const chip of container.children) {
    if (!chip.dataset.kind) continue;
    const active = chip.dataset.kind === selected;
    chip.setAttribute('aria-pressed', String(active));
  }
}

export function groupColor(node, color) {
  if (!color) return;
  node.dataset.color = groupColors.indexOf(normalizeGroupColor(color));
}

export function dot(color) {
  const node = element('span', 'group-dot');
  groupColor(node, color);
  node.setAttribute('aria-hidden', 'true');
  return node;
}

export function renderGroupChips(container, groups, selected) {
  const chips = groups.map((group) => {
    const item = element('div', 'group-chip');
    const button = element('button', 'chip');
    button.type = 'button';
    button.dataset.group = group.id;
    button.title = group.name;
    button.setAttribute('aria-pressed', String(group.id === selected));
    button.append(dot(group.color), element('span', 'group-label', group.name));
    item.append(button);
    if (group.id === selected) {
      const edit = element('button', 'chip group-edit');
      edit.type = 'button';
      edit.dataset.editGroup = group.id;
      labelIcon(edit, 'edit', `${group.name} grubunu düzenle`);
      item.append(edit);
    }
    return item;
  });
  const add = element('button', 'chip group-add');
  add.type = 'button';
  add.dataset.newGroup = '';
  labelIcon(add, 'plus', 'Yeni grup');
  container.replaceChildren(add, ...chips);
}

export function renderGroupColors(container) {
  const names = groupColorNames;
  container.replaceChildren(...groupColorOrder.map((index) => {
    const color = groupColors[index];
    const label = element('label', 'color-option');
    label.title = names[index];
    const input = element('input', 'sr-only');
    input.type = 'radio';
    input.name = 'color';
    input.value = color;
    input.setAttribute('aria-label', names[index]);
    label.append(input, dot(color));
    return label;
  }));
}

export function updateStatusFilter(button, kind, status) {
  const labels = kind === 'all' ? ['İzlenecek / Okunacak', 'İzlendi / Okundu'] : statusLabels(kind);
  button.hidden = kind !== 'all' && !isMedia(kind);
  button.setAttribute('aria-pressed', String(status !== null));
  labelIcon(button, status ?? 'status', status ? labels[status === 'todo' ? 0 : 1] : 'Tüm durumlar');
}

export function updateStatusButton(button, kind, status) {
  const labels = statusLabels(kind);
  labelIcon(button, status ?? 'unset', status ? labels[status === 'todo' ? 0 : 1] : 'Durum seçilmedi');
  button.dataset.status = status ?? '';
}

// Kartta 100 üzerinden puan: "87" ve soluk "/100". Puansız kayıtta hiçbir şey gösterilmez.
export function scoreBadge(score) {
  const badge = element('span', 'card-score');
  badge.setAttribute('role', 'img');
  badge.setAttribute('aria-label', `${score}/100 puan`);
  badge.append(element('strong', '', String(score)), element('span', '', '/100'));
  return badge;
}

function timeLabel(iso, today) {
  const date = new Date(iso);
  return date.toDateString() === today ? clock.format(date) : calendar.format(date);
}

function statusButton(note) {
  const status = element('button', 'icon-button status-button card-status');
  status.type = 'button';
  status.dataset.id = note.id;
  updateStatusButton(status, note.kind, note.status);
  return status;
}

const clothColors = ['#23406f', '#405140', '#703d38', '#4e485d', '#365765', '#654a32'];

function notebookCard(note) {
  const row = element('li', 'notebook-row');
  const title = note.title || 'Başlıksız';
  // Rafta yalnız asıl ad; parantezdeki özgün ad ve yıl düzenleyicide ve erişilebilir adda durur.
  const name = title.replace(/(?:\s*\([^()]*\))+$/u, '') || title;
  const button = element('button', 'card notebook-card');
  button.type = 'button';
  button.dataset.id = note.id;
  const status = statusButton(note);
  button.setAttribute('aria-label', [title, kindLabel(note.kind), status.title,
    note.score ? `${note.score}/100 puan` : 'Puansız'].join(', '));

  const book = element('span', 'notebook');
  let hash = 0;
  for (const letter of note.id) hash = (31 * hash + letter.charCodeAt(0)) >>> 0;
  book.style.setProperty('--cloth', clothColors[hash % clothColors.length]);
  const cover = element('span', 'notebook-cover');
  const cloth = element('span', 'notebook-cloth');
  const symbol = element('span', 'card-icon');
  symbol.title = kindLabel(note.kind);
  symbol.append(cloneIcon(kindIcon(note.kind)));
  cloth.append(element('b', '', name), symbol);
  cover.append(cloth);
  book.append(cover);
  if (note.status) book.append(element('span', note.status === 'done' ? 'notebook-ribbon' : 'notebook-band'));

  const caption = element('span', 'notebook-caption');
  const year = element('span', 'notebook-year', title.match(/\((\d{4})\)/u)?.[1]);
  caption.append(element('span', 'card-title', name), year);
  if (note.score) caption.append(scoreBadge(note.score));
  button.append(book, caption);
  row.append(button, status);
  import('./covers.js?v=30').then(({ observeCover }) => {
    if (!row.isConnected) return;
    observeCover(row, note, (image, foundYear) => {
      if (foundYear) year.textContent = foundYear;
      cover.append(image);
    });
  }).catch(() => {});
  return row;
}

function noteCard(note, today, group, layout = 'archive') {
  const row = element('li', 'note-row');
  const scheduled = isValidDateKey(note.date) ? dayDate(note.date) : null;
  const week = layout === 'week';
  const compact = layout !== 'archive';
  const button = element('button', 'card');
  button.type = 'button';
  button.dataset.id = note.id;
  if (note.repeat && note.occurrence) button.dataset.occurrence = note.occurrence;
  if (note.color || group) groupColor(button, note.color || group.color);

  const symbol = element('span', 'card-icon');
  symbol.title = kindLabel(note.kind);
  symbol.append(cloneIcon(note.kind === 'link' ? note.source ?? 'link' : kindIcon(note.kind)));
  const info = element('span', 'card-info');
  const heading = element('span', 'card-heading');
  heading.append(element('span', 'card-title', note.title || 'Başlıksız'));
  if (!week && (scheduled || !compact)) {
    const time = element('time', 'card-time', scheduled ? shortDate.format(scheduled) : timeLabel(note.createdAt, today));
    time.dateTime = scheduled ? note.date : note.createdAt;
    heading.append(time);
  }
  info.append(heading);

  if (!compact) {
    // Başlığı ve bağlantıyı tekrar etme; film, anime ve kitapta eleştiriyi göster.
    const title = (note.title || '').trim();
    const source = isMedia(note.kind) ? note.review || '' : note.text || note.review || '';
    let summary = source.replace(/https?:\/\/\S+/giu, ' ').replace(/\s+/gu, ' ').trim();
    if (title && summary.toLocaleLowerCase('tr').startsWith(title.toLocaleLowerCase('tr'))) {
      summary = summary.slice(title.length).replace(/^[\s:.,\-–—]+/u, '');
    }
    if (summary) info.append(element('span', 'card-summary', summary));
  }

  if (!compact && (note.url || (isMedia(note.kind) && note.score))) {
    const meta = element('span', 'card-meta');
    if (note.url) meta.append(element('span', 'card-domain', urlDomain(note.url)));
    if (isMedia(note.kind) && note.score) meta.append(scoreBadge(note.score));
    info.append(meta);
  }
  if (week) {
    row.classList.add('week-row');
    const date = element('time', 'week-date');
    date.dateTime = note.date;
    date.setAttribute('aria-label', longDate.format(scheduled));
    date.append(element('span', 'week-number', String(scheduled.getUTCDate())),
      element('span', 'eyebrow', shortWeekday.format(scheduled)));
    row.append(date);
  } else {
    button.append(symbol);
  }
  if (compact) button.classList.add('card-compact');
  button.append(info);
  row.append(button);
  if (isMedia(note.kind)) row.append(statusButton(note));
  return row;
}

const pages = new WeakMap();
const pageSize = 50;

export function renderCards(list, items, groups, today, layout, reset = false) {
  const backwards = layout === 'archive';
  let page = pages.get(list);
  if (page?.layout !== layout) {
    page?.observer.disconnect();
    list.replaceChildren();
    page = { count: pageSize, rows: new Map(), layout };
    page.observer = new IntersectionObserver((entries) => {
      if (page !== pages.get(list)) return;
      const edge = backwards ? list.firstElementChild : list.lastElementChild;
      if (!entries.some((entry) => entry.isIntersecting && entry.target === edge)) return;
      if (page.count >= page.items.length || !list.getClientRects().length) return;
      const top = backwards && edge.getBoundingClientRect().top;
      page.count += pageSize;
      updatePage();
      if (backwards) list.closest('.feed').scrollTop += edge.getBoundingClientRect().top - top;
    }, { root: list.closest('.feed'), rootMargin: '200px' });
    pages.set(list, page);
  }
  if (reset) page.count = pageSize;
  Object.assign(page, { items, groups, today });
  updatePage();

  function updatePage() {
    const shown = backwards ? page.items.slice(-page.count) : page.items.slice(0, page.count);
    const keep = new Set(shown.map((note) => note.id));
    for (const [id, entry] of page.rows) {
      if (keep.has(id)) continue;
      entry.row.remove();
      page.rows.delete(id);
    }
    let cursor = list.firstElementChild;
    for (const note of shown) {
      const color = page.groups.get(note.groupId)?.color;
      let entry = page.rows.get(note.id);
      if (!entry || entry.note !== note || entry.color !== color || entry.today !== page.today) {
        const row = layout === 'library' ? notebookCard(note) : noteCard(note, page.today, page.groups.get(note.groupId), layout);
        if (entry) {
          if (cursor === entry.row) cursor = row;
          entry.row.replaceWith(row);
        }
        entry = { row, note, color, today: page.today };
        page.rows.set(note.id, entry);
      }
      if (entry.row !== cursor) list.insertBefore(entry.row, cursor);
      cursor = entry.row.nextElementSibling;
    }
    page.observer.disconnect();
    if (shown.length < page.items.length) {
      page.observer.observe(backwards ? list.firstElementChild : list.lastElementChild);
    }
  }
}

// scope: sekmenin gösterdiği türler (Notlar: not/link/tarif, Kütüphane: film/anime/kitap).
export function renderNotes(list, empty, notes, query, filter, groupMap, groupId, status, reset, scope = kinds, layout = 'archive') {
  const needle = query.trim();
  const turkishNeedle = needle.toLocaleLowerCase('tr');
  const defaultNeedle = needle.toLowerCase();
  const visible = notes.filter((note) => (
    (filter === 'all' ? (scope.includes(note.kind) || scope.includes('film') && isMedia(note.kind)) : filter === note.kind)
    && (groupId === null || groupId === note.groupId)
    && (status === null || (isMedia(note.kind) && status === note.status))
    && (!needle || noteMatches(note, turkishNeedle, defaultNeedle))
  ));
  const today = new Date().toDateString();
  if (layout === 'library') visible.reverse();
  renderCards(list, visible, groupMap, today, layout, reset);
  empty.hidden = visible.length !== 0;
  if (!visible.length) empty.replaceChildren(cloneIcon(needle ? 'search' : kindIcon(filter === 'all' ? scope[0] : filter)));
  empty.setAttribute('aria-label', needle ? 'Sonuç yok' : 'Kayıt yok');
}

export function renderDayHeader(name, date, key) {
  const day = dayDate(key);
  name.textContent = weekday.format(day);
  date.textContent = longDate.format(day);
  date.dateTime = key;
}

export function renderInbox(list, items) {
  const limit = 4;
  // En son paylaşılan en üstte: az önce atılan kayıt hemen görünsün.
  const rows = items.slice(-limit).reverse().map((note) => compactRow(note.kind === 'link' ? note.source ?? 'link' : kindIcon(note.kind), note.title || 'Başlıksız', note));
  if (items.length > limit) {
    const more = element('li', 'inbox-more', '+' + (items.length - limit));
    more.setAttribute('aria-label', (items.length - limit) + ' kayıt daha');
    rows.push(more);
  }
  list.replaceChildren(...rows);
  list.closest('section').hidden = !items.length;
}

export function renderTodayNotes(week, recent, suggested, notes, groups, key) {
  // Gelen kutusundakiler kendi bölümünde durur, "Kaldığın yer"i doldurmaz.
  // Bugünün saatli etkinlikleri de "Bugünün planı"nda durur.
  // Tekrarlanan kayıt listede bir kez, en yakın günüyle görünür.
  const listed = new Set();
  const upcoming = upcomingNotes(notes, key).filter((note) => !(note.event && note.date === key)
    && !listed.has(note.id) && listed.add(note.id));
  const shown = new Set([...upcoming, ...notes.filter((note) => note.inbox === true || (note.event && note.date === key))]
    .map(({ id }) => id));
  const rest = notes.filter(({ id }) => !shown.has(id));
  const latest = recentNotes(rest);
  for (const { id } of latest) shown.add(id);
  const todo = suggestions(rest.filter(({ id }) => !shown.has(id)));
  for (const [list, visible, layout] of [
    [week, upcoming, 'week'], [recent, latest, 'compact'], [suggested, todo, 'compact'],
  ]) {
    renderCards(list, visible, groups, null, layout);
    list.parentElement.hidden = !visible.length;
  }
}

export function renderTodayRoutines(list, routines, checks, date) {
  const checked = groupChecks(checks);
  const rows = routinesForDay(routines, date).map((routine) => {
    const row = element('li', 'routine-row');
    const button = element('button', 'routine-toggle');
    button.type = 'button';
    button.dataset.checkRoutine = routine.id;
    button.setAttribute('aria-label', routine.name);
    button.dataset.date = date;
    button.setAttribute('aria-pressed', String(checked.get(routine.id)?.has(date) ?? false));
    const mark = element('span', 'routine-mark');
    mark.append(cloneIcon('check'));
    button.append(mark);
    const name = element('button', 'routine-label', routine.name);
    name.type = 'button';
    name.dataset.openRoutine = routine.id;
    row.append(button, name);
    const streak = routineStreak(routine, checked, date);
    if (streak) {
      const badge = element('span', 'routine-streak');
      badge.append(cloneIcon('flame'));
      badge.append(element('span', 'sr-only', 'Seri '), String(streak));
      row.append(badge);
    }
    return row;
  });
  list.replaceChildren(...rows);
  list.closest('section').hidden = !rows.length;
}

export function showMessage(node, message) {
  node.textContent = message;
  node.hidden = !message;
}

export function compactRow(symbol, label, note) {
  const row = element('li', 'compact-row');
  const body = element(note ? 'button' : 'span', note ? 'compact-body card' : 'compact-body');
  if (note) {
    body.type = 'button';
    body.dataset.id = note.id;
    if (note.repeat && note.occurrence) body.dataset.occurrence = note.occurrence;
  }
  body.append(cloneIcon(symbol), element('span', '', label));
  row.append(body);
  return row;
}

// Bugün'ün uygulama içi etkinlikleri: saat aralığı ve başlık, dokununca not açılır.
export function renderTodayEvents(list, events) {
  (list.closest('.today-section') ?? list).hidden = !events.length;
  list.replaceChildren(...events.map(note => {
    const row = compactRow('calendar', `${note.event.start}–${note.event.end} · ${note.title || 'Başlıksız'}`, note);
    row.classList.add('event-row');
    return row;
  }));
}

const renderedDue = new WeakMap();

export function renderDue(list, notes) {
  const previous = renderedDue.get(list);
  renderedDue.set(list, notes);
  if (previous?.length === notes.length && notes.every((note, i) => note.id === previous[i].id)) {
    notes.forEach((note, i) => {
      if (note.title !== previous[i].title) {
        list.children[i].querySelector('.compact-body span').textContent = note.title || 'Başlıksız';
      }
    });
    return;
  }
  const focused = document.activeElement;
  const focusedRow = list.contains(focused) ? focused.closest('.reminder-card') : null;
  const rowIndex = Array.from(list.children).indexOf(focusedRow);
  const actionIndex = focusedRow ? Array.from(focusedRow.children).indexOf(focused) : -1;
  list.hidden = !notes.length;
  list.replaceChildren(...notes.map(note => {
    const row = compactRow('bell', note.title || 'Başlıksız', note);
    row.classList.add('reminder-card');
    const done = element('button', 'icon-button reminder-done');
    labelIcon(done, 'check', 'Hatırlatmayı tamamla');
    const later = element('button', 'reminder-snooze', 'Yarın');
    later.setAttribute('aria-label', 'Yarına ertele');
    for (const button of [done, later]) button.dataset.id = note.id;
    row.append(done, later);
    return row;
  }));
  if (actionIndex >= 0) {
    const same = notes.findIndex(note => note.id === focused.dataset.id);
    const row = list.children[same >= 0 ? same : Math.min(rowIndex, notes.length - 1)];
    (row?.children[actionIndex] ?? document.getElementById('today')).focus();
  }
}

export function renderAnniversaries(list, matches) {
  list.parentElement.hidden = !matches.length;
  list.replaceChildren(...matches.map(({ note, yearsAgo }) => {
    const finished = note.status === 'done' && note.doneAt;
    const row = compactRow(finished ? 'check' : kindIcon(note.kind),
      yearsAgo + ' yıl önce' + (finished ? ' bitirdin' : '') + ' · ' + (note.title || 'Başlıksız'), note);
    row.classList.add('anniversary-card');
    return row;
  }));
}

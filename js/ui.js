import { icon } from './icons.js?v=9';
import { groupChecks, noteMatches, groupColorNames, groupColors, normalizeGroupColor, isValidDateKey, kinds, mediaKinds, recentNotes, routineStreak, routinesForDay, suggestions, upcomingNotes, urlDomain } from './model.js?v=9';

const labels = {
  all: 'Tümü', not: 'Not', link: 'Link', tarif: 'Tarif', film: 'Film',
  anime: 'Anime', kitap: 'Kitap',
};

const clock = new Intl.DateTimeFormat('tr', { hour: '2-digit', minute: '2-digit' });
const calendar = new Intl.DateTimeFormat('tr', { day: 'numeric', month: 'short' });
const shortDate = new Intl.DateTimeFormat('tr-TR', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const longDate = new Intl.DateTimeFormat('tr-TR', { day: 'numeric', month: 'long', timeZone: 'UTC' });
const weekday = new Intl.DateTimeFormat('tr-TR', { weekday: 'long', timeZone: 'UTC' });
const shortWeekday = new Intl.DateTimeFormat('tr-TR', { weekday: 'short', timeZone: 'UTC' });
const routineDays = ['Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt', 'Paz'];

function calendarDay(key) {
  return new Date(`${key}T00:00:00Z`);
}

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

export function setupIcons() {
  for (const node of document.querySelectorAll('[data-icon]')) {
    node.insertAdjacentHTML('afterbegin', icon(node.dataset.icon));
  }
}

const icons = new Map();

function cloneIcon(name) {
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

export function renderChips(container, iconsOnly = false) {
  const options = iconsOnly ? ['all', ...kinds] : kinds;
  container.replaceChildren(...options.map((kind) => {
    const button = element('button', 'chip');
    button.type = 'button';
    button.dataset.kind = kind;
    labelIcon(button, kind, labels[kind]);
    if (!iconsOnly) button.append(element('span', '', labels[kind]));
    return button;
  }));
}

export function selectChip(container, selected) {
  for (const chip of container.children) {
    if (!chip.dataset.kind) continue;
    const active = chip.dataset.kind === selected;
    chip.setAttribute('aria-pressed', String(active));
  }
}

function groupColor(node, color) {
  if (!color) return;
  node.dataset.color = groupColors.indexOf(normalizeGroupColor(color));
}

function dot(color) {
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
  container.replaceChildren(...chips, add);
}

export function renderGroupOptions(container, groups) {
  container.replaceChildren(...[{ id: '', name: 'Grupsuz' }, ...groups].map((group) => {
    const label = element('label', 'group-option');
    const input = element('input');
    input.type = 'radio';
    input.name = 'note-group';
    input.value = group.id;
    label.append(input, dot(group.color), element('span', '', group.name));
    return label;
  }));
}

export function selectGroup(summary, options, group) {
  summary.replaceChildren(dot(group?.color), element('span', 'group-label', group?.name ?? 'Grupsuz'));
  summary.setAttribute('aria-label', `Kayıt grubu: ${group?.name ?? 'Grupsuz'}`);
  summary.insertAdjacentHTML('beforeend', icon('chevron'));
  for (const input of options.querySelectorAll('input')) input.checked = input.value === (group?.id ?? '');
}

export function renderGroupColors(container) {
  const names = groupColorNames;
  container.replaceChildren(...groupColors.map((color, index) => {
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
  const labels = kind === 'kitap' ? ['Okunacak', 'Okundu']
    : kind === 'all' ? ['İzlenecek / Okunacak', 'İzlendi / Okundu'] : ['İzlenecek', 'İzlendi'];
  button.hidden = kind !== 'all' && !mediaKinds.includes(kind);
  button.setAttribute('aria-pressed', String(status !== null));
  labelIcon(button, status ?? 'status', status ? labels[status === 'todo' ? 0 : 1] : 'Tüm durumlar');
}

export function updateStatusButton(button, kind, status) {
  const labels = kind === 'kitap' ? ['Okunacak', 'Okundu'] : ['İzlenecek', 'İzlendi'];
  labelIcon(button, status ?? 'unset', status ? labels[status === 'todo' ? 0 : 1] : 'Durum seçilmedi');
  button.dataset.status = status ?? '';
}

function renderStars(container, rating, interactive) {
  container.replaceChildren(...Array.from({ length: 5 }, (_, index) => {
    const value = index + 1;
    const node = element(interactive ? 'button' : 'span', 'star');
    node.classList.toggle('filled', value <= rating);
    node.append(cloneIcon('star'));
    if (interactive) {
      node.type = 'button';
      node.dataset.rating = value;
      node.setAttribute('aria-label', `${value} yıldız`);
      node.setAttribute('aria-pressed', String(rating === value));
    }
    return node;
  }));
}

export function updateRating(container, rating) {
  if (!container.children.length) renderStars(container, rating, true);
  for (const star of container.children) {
    const value = Number(star.dataset.rating);
    star.classList.toggle('filled', value <= rating);
    star.setAttribute('aria-pressed', String(rating === value));
  }
}

function timeLabel(iso, today) {
  const date = new Date(iso);
  return date.toDateString() === today ? clock.format(date) : calendar.format(date);
}

function noteCard(note, today, group, layout = 'archive') {
  const row = element('li', 'note-row');
  const scheduled = isValidDateKey(note.date) ? calendarDay(note.date) : null;
  const week = layout === 'week';
  const compact = layout !== 'archive';
  const button = element('button', 'card');
  button.type = 'button';
  button.dataset.id = note.id;
  if (group) groupColor(button, group.color);

  const symbol = element('span', 'card-icon');
  symbol.append(cloneIcon(note.kind === 'link' ? note.source ?? 'link' : note.kind));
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
    const source = mediaKinds.includes(note.kind) ? note.review || '' : note.text || note.review || '';
    let summary = source.replace(/https?:\/\/\S+/giu, ' ').replace(/\s+/gu, ' ').trim();
    if (title && summary.toLocaleLowerCase('tr').startsWith(title.toLocaleLowerCase('tr'))) {
      summary = summary.slice(title.length).replace(/^[\s:.,\-–—]+/u, '');
    }
    if (summary) info.append(element('span', 'card-summary', summary));
  }

  if (!compact && (note.url || mediaKinds.includes(note.kind))) {
    const meta = element('span', 'card-meta');
    if (note.url) meta.append(element('span', 'card-domain', urlDomain(note.url)));
    if (mediaKinds.includes(note.kind)) {
      const stars = element('span', 'card-stars');
      stars.setAttribute('role', 'img');
      stars.setAttribute('aria-label', note.rating ? `${note.rating}/5 yıldız` : 'Puansız');
      renderStars(stars, note.rating, false);
      meta.append(stars);
    }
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
  if (mediaKinds.includes(note.kind)) {
    const status = element('button', 'icon-button status-button card-status');
    status.type = 'button';
    status.dataset.id = note.id;
    updateStatusButton(status, note.kind, note.status);
    row.append(status);
  }
  return row;
}

const pages = new WeakMap();
const pageSize = 50;

function renderCards(list, items, groups, today, layout, reset = false) {
  const backwards = layout === 'archive';
  let page = pages.get(list);
  if (!page) {
    page = { count: pageSize, rows: new Map() };
    page.observer = new IntersectionObserver((entries) => {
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
        const row = noteCard(note, page.today, page.groups.get(note.groupId), layout);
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

export function renderNotes(list, empty, notes, query, filter, groupMap, groupId, status, reset) {
  const needle = query.trim();
  const turkishNeedle = needle.toLocaleLowerCase('tr');
  const defaultNeedle = needle.toLowerCase();
  const visible = notes.filter((note) => (
    (filter === 'all' || filter === note.kind)
    && (groupId === null || groupId === note.groupId)
    && (status === null || (mediaKinds.includes(note.kind) && status === note.status))
    && (!needle || noteMatches(note, turkishNeedle, defaultNeedle))
  ));
  const today = new Date().toDateString();
  renderCards(list, visible, groupMap, today, 'archive', reset);
  empty.hidden = visible.length !== 0;
  if (!visible.length) empty.replaceChildren(cloneIcon(needle ? 'search' : filter === 'all' ? 'not' : filter));
  empty.setAttribute('aria-label', needle ? 'Sonuç yok' : 'Kayıt yok');
}

export function renderDayHeader(name, date, key) {
  const day = calendarDay(key);
  name.textContent = weekday.format(day);
  date.textContent = longDate.format(day);
  date.dateTime = key;
}

export function renderTodayNotes(week, recent, suggested, notes, groups, key) {
  const upcoming = upcomingNotes(notes, key);
  const shown = new Set(upcoming.map(({ id }) => id));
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
    const row = element('li');
    const button = element('button', 'routine-row');
    button.type = 'button';
    button.dataset.checkRoutine = routine.id;
    button.dataset.date = date;
    button.setAttribute('aria-pressed', String(checked.get(routine.id)?.has(date) ?? false));
    const mark = element('span', 'routine-mark');
    mark.append(cloneIcon('check'));
    button.append(mark, element('span', 'routine-label', routine.name));
    const streak = routineStreak(routine, checked, date);
    if (streak) {
      const badge = element('span', 'routine-streak');
      badge.append(cloneIcon('flame'));
      badge.append(element('span', 'sr-only', 'Seri '), String(streak));
      button.append(badge);
    }
    row.append(button);
    return row;
  });
  list.replaceChildren(...rows);
  list.closest('section').hidden = !rows.length;
}

export function renderRoutineDays(container) {
  container.replaceChildren(...routineDays.map((day, index) => {
    const label = element('label', 'chip day-chip');
    const input = element('input', 'sr-only');
    input.type = 'checkbox';
    input.name = 'days';
    input.value = (index + 1) % 7;
    label.append(input, day);
    return label;
  }));
}

export function renderRoutineList(list, routines) {
  list.replaceChildren(...routines.map((routine) => {
    const row = element('li');
    const button = element('button', 'routine-row');
    button.type = 'button';
    button.dataset.editRoutine = routine.id;
    button.append(cloneIcon('edit'));
    const days = routineDays.filter((_, index) => routine.days.includes((index + 1) % 7));
    button.append(element('span', 'routine-label', routine.name), element('span', 'routine-days', days.join(' ')));
    row.append(button);
    return row;
  }));
  list.hidden = !routines.length;
}

export function showMessage(node, message) {
  node.textContent = message;
  node.hidden = !message;
}

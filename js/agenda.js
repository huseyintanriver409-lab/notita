import { addDays, isTaskDone } from './model.js?v=45';
import { weekOffset } from './calendar-data.js?v=45';
import { repeatText } from './recurrence.js?v=45';
import { addTick, cloneIcon, dayDate, element, groupColor, showsTask } from './ui.js?v=45';

const CHUNK = 45;
const LIMIT = 731;                      // en çok iki yıl ileri aranır
const monthName = new Intl.DateTimeFormat('tr-TR', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const onlyMonth = new Intl.DateTimeFormat('tr-TR', { month: 'long', timeZone: 'UTC' });
const weekdayName = new Intl.DateTimeFormat('tr-TR', { weekday: 'short', timeZone: 'UTC' });
const longDay = new Intl.DateTimeFormat('tr-TR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });

let observer;

function eventRow(item, time, key, past) {
  const { note } = item;
  const row = element('li', 'agenda-row');
  const button = element('button', 'card agenda-item');
  button.type = 'button';
  button.dataset.id = note.id;
  if (note.repeat && !item.reminder) button.dataset.occurrence = item.date;
  if (item.color) groupColor(button, item.color);
  button.classList.toggle('past', past);
  const body = element('span', 'agenda-body');
  const title = element('span', 'agenda-title', note.title || 'Başlıksız');
  if (note.repeat) title.append(cloneIcon('repeat'));
  if (item.reminder) title.append(cloneIcon('bell'));
  body.append(title);
  if (note.location) body.append(element('span', 'agenda-place', note.location));
  button.append(element('span', 'agenda-time', time), body);
  button.setAttribute('aria-label', [longDay.format(dayDate(key)), time, note.title || 'Başlıksız', !item.reminder && showsTask(note) && (isTaskDone(note, item.date) ? 'görev, tamamlandı' : 'görev'), item.reminder && 'hatırlatıcı', repeatText(note).toLocaleLowerCase('tr'), note.location].filter(Boolean).join(', '));
  row.append(button);
  if (!item.reminder) addTick(row, button, note, item.date, item.color);
  return row;
}

function daySection(key, entry, bars, today, nowMinutes) {
  const onDay = bars.filter(item => item.date <= key && (item.endDate ?? item.date) >= key);
  if (key !== today && !onDay.length && !entry.segments.length && !entry.holidays.length) return null;
  const section = element('section', 'agenda-day');
  section.dataset.day = key;
  const date = dayDate(key);
  const heading = element('h2', 'agenda-date');
  if (key === today) heading.setAttribute('aria-current', 'date');
  heading.append(element('span', 'date-number', String(date.getUTCDate())), element('span', 'eyebrow', key === today ? 'Bugün' : weekdayName.format(date)));
  const list = element('ul', 'agenda-list');
  for (const holiday of entry.holidays) list.append(element('li', 'agenda-holiday', holiday.name + (holiday.half ? ' · öğleden sonra' : '')));
  for (const item of onDay) {
    const time = item.start === undefined || (item.date < key && item.endDate > key) ? 'tüm gün'
      : item.date === key ? item.note.event.start : '–' + item.note.event.end;
    list.append(eventRow(item, time, key, (item.endDate ?? item.date) < today));
  }
  for (const block of entry.segments) {
    const time = block.kind === 'reminder' ? block.item.note.remindAt.slice(11) : `${block.item.note.event.start}–${block.item.note.event.end}`;
    list.append(eventRow(block.item, time, key, key < today || (key === today && block.end <= nowMinutes)));
  }
  if (!list.children.length) list.append(element('li', 'agenda-free', 'Plan yok'));
  section.append(heading, list);
  return section;
}

// build(from, to) aralığın içeriğini verir. Aşağı indikçe devamı, düğmeyle önceki günler gelir.
export function renderAgenda(host, start, today, build) {
  observer?.disconnect();
  let first = start;
  let next = start;
  let month = '';
  const now = new Date();
  const nowMinutes = now.getHours() * 60 + now.getMinutes();
  const list = element('div', 'agenda');
  const earlier = element('button', 'chip agenda-earlier', 'Önceki günler');
  earlier.type = 'button';
  const end = element('p', 'agenda-end');
  const sections = (from, to) => {
    const range = build(from, to);
    return [...range.days].map(([key, entry]) => daySection(key, entry, range.bars, today, nowMinutes)).filter(Boolean);
  };
  const withMonths = (items) => items.flatMap(section => {
    const key = section.dataset.day.slice(0, 7);
    if (key === month) return [section];
    month = key;
    const heading = element('p', 'agenda-month', monthName.format(dayDate(key + '-01')));
    return [heading, section];
  });
  const more = () => {
    const limit = addDays(start, LIMIT);
    while (next < limit) {
      const to = addDays(next, CHUNK - 1);
      const items = sections(next, to);
      next = addDays(to, 1);
      if (!items.length) continue;
      list.append(...withMonths(items));
      return true;
    }
    end.textContent = 'Sonrasında kayıt yok';
    observer.disconnect();
    return false;
  };
  earlier.addEventListener('click', () => {
    const items = [];
    for (let i = 0; !items.length && i < 8; i++) {
      const to = addDays(first, -1);
      first = addDays(first, -CHUNK);
      items.push(...sections(first, to));
    }
    if (!items.length) { earlier.disabled = true; earlier.textContent = 'Öncesinde kayıt yok'; return; }
    const pane = host.closest('.feed');
    const height = pane.scrollHeight;
    const later = month;
    month = '';
    list.prepend(...withMonths(items));
    // Aynı ayın başlığı iki kez görünmesin.
    let previous;
    for (const heading of list.querySelectorAll('.agenda-month')) {
      if (heading.textContent === previous) heading.remove();
      previous = heading.textContent;
    }
    month = later;
    pane.scrollTop += pane.scrollHeight - height;
  });
  const focus = focusIn(host);
  host.replaceChildren(earlier, list, end);
  observer = new IntersectionObserver(entries => {
    if (entries.some(entry => entry.isIntersecting)) {
      // Kısa içerikte gözlemci yeniden tetiklenmez; sayfa dolana kadar ekle.
      while (more() && end.getBoundingClientRect().top < innerHeight + 300) { /* sıradaki parça */ }
    }
  }, { root: host.closest('.feed'), rootMargin: '300px' });
  more();
  for (let i = 0; i < 8 && !focus() && more(); i++) { /* odaktaki kayıt sonraki parçalardadır */ }
  observer.observe(end);
}

export function renderYear(host, year, today, range) {
  observer?.disconnect();
  const grid = element('div', 'year-grid');
  for (let index = 1; index <= 12; index++) {
    const prefix = `${year}-${String(index).padStart(2, '0')}`;
    const first = dayDate(prefix + '-01');
    const button = element('button', 'year-month');
    button.type = 'button';
    button.dataset.month = prefix;
    if (today.startsWith(prefix)) button.setAttribute('aria-current', 'date');
    const days = element('span', 'year-days');
    days.setAttribute('aria-hidden', 'true');
    let busy = 0;
    for (let day = 1; day <= 31; day++) {
      const key = `${prefix}-${String(day).padStart(2, '0')}`;
      const entry = range.days.get(key);
      if (!entry) break;
      const cell = element('i', '', String(day));
      if (day === 1) cell.style.gridColumnStart = weekOffset(prefix + '-01') + 1;
      const full = entry.segments.length + entry.reminders.length + entry.planned > 0;
      busy += full;
      cell.classList.toggle('busy', full);
      cell.classList.toggle('now', key === today);
      cell.classList.toggle('holiday', entry.holidays.some(holiday => !holiday.half));
      days.append(cell);
    }
    button.setAttribute('aria-label', `${monthName.format(first)}, ${busy ? busy + ' dolu gün' : 'boş'}`);
    button.append(element('span', 'year-name', onlyMonth.format(first)), days);
    grid.append(button);
  }
  const focus = focusIn(host);
  host.replaceChildren(grid);
  focus();
}

// Yeniden çizimde odak aynı kayıtta ya da ayda kalır.
function focusIn(host) {
  const active = host.contains(document.activeElement) ? document.activeElement : null;
  const { id, occurrence, month, taskId, date } = active?.dataset ?? {};
  const again = active?.matches('.agenda-earlier');
  return () => {
    if (!active) return true;
    if (taskId) {
      const tick = [...host.querySelectorAll('.task-tick')].find(node => node.dataset.taskId === taskId && node.dataset.date === date);
      tick?.focus({ preventScroll: true });
      return Boolean(tick);
    }
    const same = [...host.querySelectorAll(month ? '[data-month]' : '[data-id]')].filter(node => (month ? node.dataset.month === month : node.dataset.id === id));
    const target = again ? host.querySelector('.agenda-earlier') : same.find(node => node.dataset.occurrence === occurrence) ?? same[0];
    target?.focus({ preventScroll: true });
    return Boolean(target);
  };
}

export function stopAgenda() { observer?.disconnect(); }

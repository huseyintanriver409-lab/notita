import { addDays, calendarDay, dayEvents, isValidDateKey, normalizeEvent, todayKey } from './model.js?v=27';
import { compactRow, dayDate, element, groupColor, renderCards, setupIcons } from './ui.js?v=27';

const monthName = new Intl.DateTimeFormat('tr-TR', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const fullDate = new Intl.DateTimeFormat('tr-TR', { dateStyle: 'full', timeZone: 'UTC' });
const shortWeekday = new Intl.DateTimeFormat('tr-TR', { weekday: 'short', timeZone: 'UTC' });

const contentLabels = { notes: 'not', checks: 'rutin tiki', reminders: 'hatırlatıcı', events: 'etkinlik' };
const HOUR = 56;                 // bir saatin piksel yüksekliği
const DAY_START = 8;             // boş günde gösterilen aralık
const DAY_END = 22;

const markup = `
<header class="calendar-heading">
  <button id="calendar-prev" class="icon-button" data-icon="prev" aria-label="Önceki ay"></button>
  <button id="calendar-month" title="Bugüne dön"></button>
  <button id="calendar-next" class="icon-button" data-icon="next" aria-label="Sonraki ay"></button>
</header>
<div class="week-labels" aria-hidden="true"><span>Pt</span><span>Sa</span><span>Ça</span><span>Pe</span><span>Cu</span><span>Ct</span><span>Pz</span></div>
<div id="calendar-grid" role="group" aria-labelledby="calendar-month"></div>
<section id="calendar-day" aria-labelledby="calendar-date">
  <header class="calendar-heading">
    <time id="calendar-date"></time>
    <button id="calendar-add" class="icon-button" data-icon="plus" aria-label="Bu güne not ekle"></button>
  </header>
  <ul id="calendar-items" class="compact-list"></ul>
  <div id="calendar-timeline" class="timeline">
    <div class="timeline-hours" role="group" aria-label="Saate etkinlik ekle"></div>
    <ul class="timeline-events" aria-label="Günün saatleri"></ul>
  </div>
  <ul id="calendar-notes" class="notes"></ul>
</section>`;

const byId = (id) => document.getElementById(id);
let ctx;
let feed;
let grid;
let timeline;
let selectedDay;
let dirty = true;
let nowTimer;
const calendarMonths = new Map();

// month: 1–12. Her hafta Pazartesi ile başlar.
export function monthGrid(year, month) {
  const first = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-01`;
  if (!isValidDateKey(first)) return [];
  const offset = (dayDate(first).getUTCDay() + 6) % 7;
  return Array.from({ length: 6 }, (_, row) => Array.from({ length: 7 }, (_, col) => {
    const key = addDays(first, row * 7 + col - offset);
    return { key, inMonth: key?.slice(0, 7) === first.slice(0, 7) };
  }));
}

const minutes = (clock) => Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3, 5));
const clock = (total) => `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;

// Çakışan blokları yan yana sütunlara dağıtır: her öğeye { column, columns } ekler.
export function layoutColumns(items) {
  const placed = [];
  let cluster = [];
  let clusterEnd = -1;
  const finish = () => {
    const columns = Math.max(1, ...cluster.map(item => item.column + 1));
    for (const item of cluster) item.columns = columns;
    cluster = [];
  };
  for (const item of [...items].sort((a, b) => a.start - b.start || b.end - a.end)) {
    if (cluster.length && item.start >= clusterEnd) finish();
    const used = new Set(cluster.filter(other => other.end > item.start).map(other => other.column));
    let column = 0;
    while (used.has(column)) column += 1;
    const entry = { ...item, column };
    cluster.push(entry);
    placed.push(entry);
    clusterEnd = Math.max(clusterEnd, item.end);
  }
  if (cluster.length) finish();
  return placed;
}

// Saatlik şeridin gösterdiği aralık (saat olarak): boş günde 08–22, etkinlik dışarı taşarsa genişler.
export function hourRange(items) {
  let first = DAY_START;
  let last = DAY_END;
  for (const item of items) {
    first = Math.min(first, Math.floor(item.start / 60));
    last = Math.max(last, Math.ceil(item.end / 60));
  }
  return [first, Math.min(24, last)];
}

function timelineItems(day, items, groups) {
  const blocks = dayEvents(ctx.notes(), day).map(note => ({
    note, kind: 'event', start: minutes(note.event.start), end: minutes(note.event.end),
    color: groups.get(note.groupId)?.color,
  }));
  for (const note of items.reminders) {
    if (note.remindAt.length !== 16) continue;
    const start = minutes(note.remindAt.slice(11));
    blocks.push({ note, kind: 'reminder', start, end: Math.min(start + 30, 24 * 60) });
  }
  return blocks;
}

function drawNowLine(first) {
  timeline.querySelector('.timeline-now')?.remove();
  clearTimeout(nowTimer);
  if (selectedDay !== ctx.day() || feed.hidden) return;
  const now = new Date();
  const total = now.getHours() * 60 + now.getMinutes();
  const top = (total - first * 60) / 60 * HOUR;
  if (top < 0 || top > timeline.querySelector('.timeline-events').offsetHeight) return;
  const line = element('div', 'timeline-now');
  line.style.top = `${top}px`;
  line.setAttribute('aria-hidden', 'true');
  timeline.append(line);
  nowTimer = setTimeout(() => drawNowLine(first), (60 - now.getSeconds()) * 1000);
}

function renderTimeline(day, items, groups) {
  const blocks = layoutColumns(timelineItems(day, items, groups));
  const [first, last] = hourRange(blocks);
  const hours = timeline.querySelector('.timeline-hours');
  const list = timeline.querySelector('.timeline-events');
  timeline.style.setProperty('--timeline-height', `${(last - first) * HOUR}px`);
  timeline.style.setProperty('--hour', `${HOUR}px`);
  timeline.dataset.first = String(first);
  hours.replaceChildren(...Array.from({ length: last - first }, (_, i) => {
    const hour = element('button', 'timeline-slot');
    hour.type = 'button';
    hour.dataset.time = clock((first + i) * 60);
    hour.tabIndex = -1;           // dokunma yolu; ekran okuyucu yine ulaşır, Tab sırasını şişirmez
    hour.setAttribute('aria-label', `${hour.dataset.time}'da etkinlik ekle`);
    hour.append(element('span', 'timeline-label', hour.dataset.time));
    return hour;
  }));
  list.replaceChildren(...blocks.map(block => {
    const row = element('li', 'timeline-item');
    const button = element('button', `card timeline-block timeline-${block.kind}`);
    button.type = 'button';
    button.dataset.id = block.note.id;
    if (block.color) groupColor(button, block.color);
    const title = block.note.title || 'Başlıksız';
    const range = block.kind === 'event' ? `${block.note.event.start}–${block.note.event.end}` : block.note.remindAt.slice(11);
    button.append(element('span', 'timeline-title', title), element('span', 'timeline-time', range));
    button.setAttribute('aria-label', `${range}, ${title}${block.kind === 'reminder' ? ', hatırlatıcı' : ''}`);
    row.style.top = `${(block.start - first * 60) / 60 * HOUR}px`;
    row.style.height = `${Math.max(block.end - block.start, 24) / 60 * HOUR}px`;
    row.style.left = `${block.column / block.columns * 100}%`;
    row.style.width = `${100 / block.columns}%`;
    row.classList.toggle('short', block.end - block.start < 45);
    row.classList.toggle('narrow', block.columns > 1 && block.end - block.start < 45);
    row.append(button);
    return row;
  }));
  drawNowLine(first);
}

// Hücre işaretleri kaydın grup rengini taşır: etkinlik uzun çizgi, not ve hatırlatıcı nokta,
// rutin tiki yeşil nokta. Aynı biçim ve renk bir kez çizilir, en fazla 3 işaret.
function cellMarks(entry, groups) {
  if (!entry) return [];
  const marks = new Map();
  for (const kind of ['events', 'reminders', 'notes']) {
    const shape = kind === 'events' ? 'line' : 'dot';
    for (const note of entry[kind]) {
      const color = groups.get(note.groupId)?.color || '';
      if (!marks.has(`${shape}|${color}`)) marks.set(`${shape}|${color}`, { kind, color });
    }
  }
  const list = [...marks.values()].slice(0, entry.checks.length ? 2 : 3);  // rutin tiki için yer ayrılır
  if (entry.checks.length) list.push({ kind: 'checks', color: '' });
  return list.map(({ kind, color }) => {
    const mark = element('i', 'calendar-dot dot-' + kind);
    groupColor(mark, color);
    return mark;
  });
}

function renderCalendar(cells, days, selected, today, groups) {
  const date = dayDate(selected);
  byId('calendar-month').textContent = monthName.format(date);
  const focused = grid.contains(document.activeElement);
  grid.replaceChildren(...cells.map(({ key, inMonth }) => {
    const button = element('button', 'calendar-cell');
    button.dataset.day = key;
    button.classList.toggle('outside', !inMonth);
    if (key === today) button.setAttribute('aria-current', 'date');
    button.setAttribute('aria-pressed', String(key === selected));
    button.append(element('span', 'cell-number', String(Number(key.slice(-2)))));
    const entry = days.get(key);
    const dots = element('span', 'cell-dots');
    const dotKinds = ['events', 'reminders', 'notes', 'checks'].filter(kind => entry?.[kind].length);
    button.setAttribute('aria-label', [fullDate.format(dayDate(key)), ...dotKinds.map(kind => contentLabels[kind])].join(', '));
    dots.append(...cellMarks(entry, groups));
    button.append(dots);
    return button;
  }));
  if (focused) grid.querySelector('[aria-pressed="true"]').focus({ preventScroll: true });
  const heading = byId('calendar-date');
  heading.dateTime = selected;
  heading.replaceChildren(element('span', 'date-number', String(date.getUTCDate())),
    element('span', 'eyebrow', shortWeekday.format(date)));
  const items = days.get(selected);
  const rows = items.reminders.filter(note => note.remindAt.length === 10)
    .map(note => compactRow('bell', note.title || 'Başlıksız', note));
  for (const routine of items.checks) rows.push(compactRow('check', routine.name));
  byId('calendar-items').replaceChildren(...rows);
  renderTimeline(selected, items, groups);
  renderCards(byId('calendar-notes'), items.notes, groups, new Date().toDateString(), 'calendar');
}

export function draw() {
  dirty = true;
  if (feed.hidden || ctx.homeHidden() || !ctx.ready()) return;
  selectedDay ??= ctx.day();
  const month = selectedDay.slice(0, 7);
  let cached = calendarMonths.get(month);
  if (!cached) {
    const [year, number] = month.split('-').map(Number);
    const cells = monthGrid(year, number).flat();
    const days = new Map(cells.map(({ key }) => [key, { notes: [], reminders: [], checks: [], events: [] }]));
    for (const note of ctx.notes()) {
      if (note.date && normalizeEvent(note.event)) days.get(note.date)?.events.push(note);
      else days.get(calendarDay(note))?.notes.push(note);
      if (!note.remindDone) days.get(note.remindAt?.slice(0, 10))?.reminders.push(note);
    }
    for (const entry of days.values()) {
      entry.reminders.sort((a, b) => a.remindAt.localeCompare(b.remindAt));
    }
    const routineMap = new Map(ctx.routines().map(routine => [routine.id, routine]));
    for (const check of ctx.checks()) {
      const routine = routineMap.get(check.routineId);
      if (routine) days.get(check.date)?.checks.push(routine);
    }
    cached = { cells, days };
  }
  calendarMonths.delete(month);
  calendarMonths.set(month, cached);
  if (calendarMonths.size > 12) calendarMonths.delete(calendarMonths.keys().next().value);
  renderCalendar(cached.cells, cached.days, selectedDay, ctx.day(), ctx.groups());
  dirty = false;
}

export function restore() {
  if (dirty) draw();
  else if (selectedDay === ctx.day()) drawNowLine(Number(timeline.dataset.first));
}

export function invalidate(keys) {
  for (const [month, cached] of calendarMonths) {
    if (!keys || keys.some(key => cached.days.has(key))) calendarMonths.delete(month);
  }
  draw();
}

export function dayChanged(previous, key) {
  if (previous && selectedDay === previous) selectedDay = key;
}

function selectDay(key) {
  if (!isValidDateKey(key)) return;
  selectedDay = key;
  if (ctx.captureDay() && ctx.captureDay() !== key) ctx.toggleCapture(false);
  draw();
}

function moveMonth(offset) {
  if (!selectedDay) return;
  const [year, month] = selectedDay.split('-').map(Number);
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1 + offset, 1);
  const first = date.toISOString().slice(0, 10);
  selectDay(first.slice(0, 7) === ctx.day().slice(0, 7) ? ctx.day() : first);
}

// Boş bir saate dokununca o saatten bir saatlik etkinlik yazılır.
function slotStart(event) {
  const rect = timeline.querySelector('.timeline-hours').getBoundingClientRect();
  const offset = Math.max(0, event.clientY - rect.top);
  const total = Number(timeline.dataset.first) * 60 + Math.floor(offset / HOUR * 2) * 30;
  return Math.min(total, 23 * 60);
}

export function init(context) {
  ctx = context;
  feed = byId('calendar');
  feed.innerHTML = markup;
  setupIcons(feed);
  grid = byId('calendar-grid');
  timeline = byId('calendar-timeline');
  byId('calendar-month').addEventListener('click', () => selectDay(todayKey()));
  byId('calendar-prev').addEventListener('click', () => moveMonth(-1));
  byId('calendar-next').addEventListener('click', () => moveMonth(1));
  byId('calendar-add').addEventListener('click', () => ctx.toggleCapture(true, selectedDay));
  timeline.querySelector('.timeline-hours').addEventListener('click', event => {
    if (!event.target.closest('.timeline-slot')) return;
    const start = event.detail ? slotStart(event) : minutes(event.target.closest('.timeline-slot').dataset.time);
    ctx.toggleCapture(true, selectedDay, { start: clock(start), end: clock(Math.min(start + 60, 23 * 60 + 59)) });
  });
  grid.addEventListener('click', event => {
    const cell = event.target.closest('[data-day]');
    if (cell) selectDay(cell.dataset.day);
  });
  let touch;
  grid.addEventListener('touchstart', event => {
    touch = event.touches.length === 1 ? event.touches[0] : null;
  }, { passive: true });
  grid.addEventListener('touchcancel', () => { touch = null; });
  grid.addEventListener('touchend', event => {
    if (!touch) return;
    const end = event.changedTouches[0];
    const dx = end.clientX - touch.clientX;
    if (Math.abs(dx) > 45 && Math.abs(dx) > 1.5 * Math.abs(end.clientY - touch.clientY)) {
      if (event.cancelable) event.preventDefault();
      moveMonth(dx < 0 ? 1 : -1);
    }
    touch = null;
  }, { passive: false });
}

import * as gcal from './gcal.js?v=15';
import { addDays, calendarDay, isValidDateKey, todayKey } from './model.js?v=15';
import { compactRow, dayDate, element, renderCards, setupIcons } from './ui.js?v=15';

const monthName = new Intl.DateTimeFormat('tr-TR', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const fullDate = new Intl.DateTimeFormat('tr-TR', { dateStyle: 'full', timeZone: 'UTC' });
const shortWeekday = new Intl.DateTimeFormat('tr-TR', { weekday: 'short', timeZone: 'UTC' });

const contentLabels = { notes: 'not', checks: 'rutin tiki', reminders: 'hatırlatıcı', event: 'etkinlik' };

const markup = `
<header class="calendar-heading">
  <button id="calendar-prev" class="icon-button" data-icon="prev" aria-label="Önceki ay"></button>
  <button id="calendar-month" title="Bugüne dön"></button>
  <button id="gcal-refresh" type="button" class="icon-button" data-icon="refresh" aria-label="Google Takvim’i yenile" hidden></button>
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
  <ul id="calendar-notes" class="notes"></ul>
</section>`;

const byId = (id) => document.getElementById(id);
let ctx;
let feed;
let grid;
let googleRows = [];
let googleMonth;
let googleFailed = false;
let googleViewVersion = 0;
let silentAttempted = false;
let authorizing = false;
let selectedDay;
let dirty = true;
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

function eventRow(event) {
  const row = compactRow('calendar', [event.time, event.title].filter(Boolean).join(' · '));
  row.classList.add('event-row');
  return row;
}

function renderEvents(list, events = []) {
  list.hidden = !events.length;
  list.replaceChildren(...events.map(eventRow));
}

function renderCalendar(cells, days, selected, today, groups, events) {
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
    const dotKinds = ['notes', 'checks', 'reminders'].filter(kind => entry?.[kind].length);
    if (events.some(event => event.day === key)) dotKinds.push('event');
    button.setAttribute('aria-label', [fullDate.format(dayDate(key)), ...dotKinds.map(kind => contentLabels[kind])].join(', '));
    for (const kind of dotKinds.slice(0, 3)) dots.append(element('i', 'calendar-dot dot-' + kind));
    button.append(dots);
    return button;
  }));
  if (focused) grid.querySelector('[aria-pressed="true"]').focus({ preventScroll: true });
  const heading = byId('calendar-date');
  heading.dateTime = selected;
  heading.replaceChildren(element('span', 'date-number', String(date.getUTCDate())),
    element('span', 'eyebrow', shortWeekday.format(date)));
  const items = days.get(selected);
  const rows = items.reminders.map(note => compactRow('bell',
    [note.remindAt.slice(11), note.title || 'Başlıksız'].filter(Boolean).join(' · '), note));
  rows.push(...events.filter(event => event.day === selected).map(eventRow));
  for (const routine of items.checks) rows.push(compactRow('check', routine.name));
  byId('calendar-items').replaceChildren(...rows);
  renderCards(byId('calendar-notes'), items.notes, groups, new Date().toDateString(), 'calendar');
}

function updateGoogleControls() {
  const connected = gcal.isConnected();
  const button = byId('gcal-menu');
  button.setAttribute('aria-pressed', String(connected));
  button.querySelector('span').hidden = !connected;
  byId('gcal-refresh').hidden = !connected || (gcal.hasToken() && !googleFailed) || authorizing;
}

export function drawTodayEvents() {
  renderEvents(byId('today-events'), googleRows.filter(row => row.day === ctx.day()));
}

function drawGoogleRows() {
  if (!feed.hidden) draw();
  if (ctx.todayVisible()) drawTodayEvents();
}

export async function update() {
  if (!ctx.ready()) return;
  const version = ++googleViewVersion;
  const calendar = !feed.hidden;
  const day = ctx.day();
  const month = (calendar ? selectedDay ?? day : day).slice(0, 7);
  if (month !== googleMonth || !gcal.isConnected()) {
    googleRows = [];
    googleFailed = false;
    googleMonth = month;
    drawGoogleRows();
  }
  updateGoogleControls();
  if (!gcal.isConnected() || (!calendar && !ctx.todayVisible())) {
    gcal.cancelGoogleMonth();
    return;
  }
  const show = rows => {
    if (version !== googleViewVersion || !gcal.isConnected()) return;
    googleRows = rows;
    drawGoogleRows();
  };
  if (!calendar && !gcal.hasToken()) {
    gcal.cancelGoogleMonth();
    show(await gcal.cachedGoogleDay(day));
  } else {
    const [year, number] = month.split('-').map(Number);
    const cells = monthGrid(year, number).flat();
    const failed = await gcal.loadGoogleMonth(month, cells[0].key, cells.at(-1).key, show);
    if (version === googleViewVersion) googleFailed = Boolean(failed);
  }
  updateGoogleControls();
}

async function authorize(prompt) {
  if (authorizing) return;
  authorizing = true;
  try {
    if (await gcal.authorizeGoogle(prompt)) {
      googleRows = [];
      googleMonth = undefined;
      drawTodayEvents();
      silentAttempted = false;
      await update();
    }
  } finally {
    authorizing = false;
    updateGoogleControls();
  }
}

export function tabTap() {
  if (gcal.isConnected() && !gcal.hasToken() && !silentAttempted) {
    silentAttempted = true;
    void authorize('');
  }
}

export async function toggleConnection() {
  if (!gcal.isConnected()) return authorize('consent');
  if (!window.confirm('Google Takvim bağlantısı kesilsin mi?')) return;
  ++googleViewVersion;
  await gcal.disconnectGoogle();
  silentAttempted = false;
  await update();
}

export function visible() {
  if (gcal.hasToken()) void update();
  updateGoogleControls();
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
    const days = new Map(cells.map(({ key }) => [key, { notes: [], reminders: [], checks: [] }]));
    for (const note of ctx.notes()) {
      days.get(calendarDay(note))?.notes.push(note);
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
  renderCalendar(cached.cells, cached.days, selectedDay, ctx.day(), ctx.groups(),
    month === googleMonth ? googleRows : []);
  dirty = false;
}

export function restore() {
  if (dirty) draw();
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
  if (key.slice(0, 7) !== googleMonth) void update();
}

function moveMonth(offset) {
  if (!selectedDay) return;
  const [year, month] = selectedDay.split('-').map(Number);
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1 + offset, 1);
  const first = date.toISOString().slice(0, 10);
  selectDay(first.slice(0, 7) === ctx.day().slice(0, 7) ? ctx.day() : first);
}

export function init(context) {
  ctx = context;
  feed = byId('calendar');
  feed.innerHTML = markup;
  setupIcons(feed);
  grid = byId('calendar-grid');
  byId('gcal-refresh').addEventListener('click', () => gcal.hasToken() ? update() : authorize(gcal.needsConsent() ? 'consent' : ''));
  byId('calendar-month').addEventListener('click', () => selectDay(todayKey()));
  byId('calendar-prev').addEventListener('click', () => moveMonth(-1));
  byId('calendar-next').addEventListener('click', () => moveMonth(1));
  byId('calendar-add').addEventListener('click', () => ctx.toggleCapture(true, selectedDay));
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

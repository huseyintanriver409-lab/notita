import { addDays, isTaskDone, isValidDateKey, normalizeEvent, todayKey } from './model.js?v=51';
import { buildRange, clock, daysBetween, minutes, prefs, savePrefs, spanFields, views, weekday, weekFirst, weekNumber, weekOffset, weekRows } from './calendar-data.js?v=51';
import { attachDayDrag } from './day-drag.js?v=51';
import { attachDrag } from './drag.js?v=51';
import { renderAgenda, renderYear, stopAgenda } from './agenda.js?v=51';
import {
  attachWeek, HOUR, keyChange, layoutColumns, pauseNow, renderWeek, restoreWeek, scrollerOf, scrollToNow, segmentOf, showDraft, timeBlock, toggleAllDay,
} from './week.js?v=51';
import { change, copy } from './change.js?v=51';
import { addTick, compactRow, dayDate, element, groupColor, renderCards, setupIcons, showsTask, taskTick } from './ui.js?v=51';

export { layoutColumns };

const monthName = new Intl.DateTimeFormat('tr-TR', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const shortMonth = new Intl.DateTimeFormat('tr-TR', { month: 'short', timeZone: 'UTC' });
const fullDate = new Intl.DateTimeFormat('tr-TR', { dateStyle: 'full', timeZone: 'UTC' });
const shortWeekday = new Intl.DateTimeFormat('tr-TR', { weekday: 'short', timeZone: 'UTC' });

const contentLabels = { notes: 'not', checks: 'rutin tiki', reminders: 'hatırlatıcı', events: 'etkinlik' };
const DAY_START = 8;             // boş günde gösterilen aralık
const DAY_END = 22;
const spans = { day: 1, days3: 3, week: 7 };
const stepNames = { day: 'gün', days3: '3 gün', week: 'hafta', month: 'ay', agenda: 'ay', year: 'yıl' };
const viewKeys = { p: 'agenda', g: 'day', 3: 'days3', h: 'week', a: 'month', y: 'year' };

const markup = `
<header class="calendar-heading">
  <button id="calendar-prev" class="icon-button" data-icon="prev" aria-label="Önceki ay"></button>
  <span class="calendar-title"><button id="calendar-month" title="Tarihe git"></button>
    <input id="calendar-goto" type="date" min="1900-01-01" max="2199-12-31" tabindex="-1" aria-label="Tarihe git"></span>
  <button id="calendar-next" class="icon-button" data-icon="next" aria-label="Sonraki ay"></button>
</header>
<div class="calendar-bar">
  <div id="calendar-views" role="group" aria-label="Görünüm">${Object.entries(views).map(([id, name]) => `<button type="button" data-view="${id}">${name}</button>`).join('')}</div>
  <button id="calendar-options" type="button" class="icon-button" data-icon="tune" aria-label="Takvim seçenekleri" aria-haspopup="dialog"></button>
</div>
<div id="calendar-month-view">
  <div class="month-main">
    <div class="week-labels" aria-hidden="true"></div>
    <div id="calendar-grid" role="group" aria-labelledby="calendar-month"></div>
  </div>
  <section id="calendar-day" aria-labelledby="calendar-date">
    <header class="calendar-heading">
      <time id="calendar-date"></time>
      <button id="calendar-add" class="icon-button" data-icon="plus" aria-label="Bu güne not ekle"></button>
    </header>
    <ul id="calendar-items" class="compact-list"></ul>
    <div class="day-allday" role="group" aria-label="Tüm gün">
      <span class="eyebrow" aria-hidden="true">Tüm gün</span>
      <ul id="calendar-allday" class="notes"></ul>
      <button id="calendar-add-note" type="button" data-icon="plus">Gün notu ya da görev ekle</button>
    </div>
    <div id="calendar-timeline" class="timeline">
      <div class="timeline-hours" role="group" aria-label="Saate etkinlik ekle"></div>
      <div class="tg-col"><ul class="timeline-events" aria-label="Günün saatleri"></ul></div>
    </div>
    <ul id="calendar-notes" class="notes"></ul>
  </section>
</div>
<div id="calendar-week-view" class="tg" hidden></div>
<div id="calendar-list-view" hidden></div>
<button id="calendar-today" type="button" hidden>Bugün</button>`;

const byId = (id) => document.getElementById(id);
// Telefonda Gün, küçük ay ile seçili günün çizelgesidir; Ay ise adları gösteren tam aydır.
// Geniş ekranda Gün saatlik ızgara, Ay iki parçanın yan yana hâlidir.
const isCompactDay = (view = prefs.view) => view === 'day' && !wide.matches;
const isHours = (view = prefs.view) => view in spans && !isCompactDay(view);
const isMonth = (view = prefs.view) => view === 'month' || isCompactDay(view);
const hasDayPanel = () => isCompactDay() || (wide.matches && prefs.view === 'month');
let wide;
let ctx;
let feed;
let grid;
let timeline;
let selectedDay;
let dirty = true;
let nowTimer;
let settled = false;             // saatlik ızgara bir kez şu ana kaydırıldı mı
let drags = [];
let clip = null;                 // Ctrl+C ile alınan etkinlik
const named = new WeakMap();     // ay hücresindeki ad → kayıt
const ranges = new Map();

// month: 1–12. Hafta seçenekteki günle (varsayılan Pazartesi) başlar.
export function monthGrid(year, month, start = prefs.weekStart) {
  const first = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-01`;
  if (!isValidDateKey(first)) return [];
  const offset = weekOffset(first, start);
  return Array.from({ length: 6 }, (_, row) => Array.from({ length: 7 }, (_, col) => {
    const key = addDays(first, row * 7 + col - offset);
    return { key, inMonth: key?.slice(0, 7) === first.slice(0, 7) };
  }));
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

function rangeOf(from, to) {
  const key = from + to;
  let range = ranges.get(key);
  if (!range) {
    range = buildRange({ notes: ctx.notes(), groups: ctx.groups(), routines: ctx.routines(), checks: ctx.checks() }, from, to, prefs);
    if (ranges.size > 14) ranges.delete(ranges.keys().next().value);
    ranges.set(key, range);
  }
  return range;
}

function drawNowLine(first) {
  timeline.querySelector('.timeline-now')?.remove();
  clearTimeout(nowTimer);
  if (selectedDay !== ctx.day() || feed.hidden || !hasDayPanel()) return;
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

function renderTimeline(day, segments) {
  const blocks = layoutColumns(segments);
  const [first, last] = hourRange(blocks);
  const column = timeline.querySelector('.tg-col');
  timeline.style.setProperty('--timeline-height', `${(last - first) * HOUR}px`);
  timeline.style.setProperty('--hour', `${HOUR}px`);
  timeline.dataset.first = String(first);
  column.dataset.first = String(first);
  column.dataset.day = day;
  timeline.querySelector('.timeline-hours').replaceChildren(...Array.from({ length: last - first }, (_, i) => {
    const hour = element('button', 'timeline-slot');
    hour.type = 'button';
    hour.dataset.time = clock((first + i) * 60);
    hour.tabIndex = -1;           // dokunma yolu; ekran okuyucu yine ulaşır, Tab sırasını şişirmez
    hour.setAttribute('aria-label', `${hour.dataset.time}'da etkinlik ekle`);
    hour.append(element('span', 'timeline-label', hour.dataset.time));
    return hour;
  }));
  timeline.querySelector('.timeline-events').replaceChildren(...blocks.map(block => timeBlock(block, first)));
  drawNowLine(first);
}

// Hücre işaretleri kaydın rengini taşır: etkinlik uzun çizgi, not ve hatırlatıcı nokta,
// rutin tiki yeşil nokta. Aynı biçim ve renk bir kez çizilir, en fazla 3 işaret.
function cellMarks(entry, groups) {
  const marks = new Map();
  const colorOf = note => note.color || groups.get(note.groupId)?.color || '';
  for (const kind of ['events', 'reminders', 'notes']) {
    const shape = kind === 'events' ? 'line' : 'dot';
    for (const entryItem of entry[kind]) {
      const color = colorOf(entryItem.note ?? entryItem);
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

// Ay görünümünde hücre, noktalar yerine en çok üç ad gösterir. Çok günlü kayıt tek çubuktur:
// ilk hücrede çizilir, sonraki günlerin üstünden uzanır; o günlerde yeri boş tutulur.
function cellNames(key, column, { rows, more }) {
  const list = rows.map(entry => {
    const { bar, block } = entry ?? {};
    if (!entry || (bar && bar.column !== column)) return element('span', 'cell-name gap');
    if (bar?.item.holiday) return element('span', 'cell-holiday', bar.item.holiday.name);
    const { item } = bar ?? block;
    const row = element('span', 'cell-name');
    const label = element('span');
    if (block) label.append(element('span', 'cell-time', clock(block.start) + ' '));
    label.append(item.note.title || 'Başlıksız');
    row.append(label);
    groupColor(row, item.color);
    if (bar) {
      row.classList.add('all-day');
      row.classList.toggle('before', bar.before);
      row.classList.toggle('after', bar.after);
      row.style.setProperty('--span', bar.span);
      if (!bar.after && !item.fixed) row.append(element('i', 'day-grip'));
    }
    if (showsTask(item.note)) {
      row.classList.toggle('task-done', isTaskDone(item.note, item.date));
      label.prepend(taskTick(item.note, item.date, item.color, false));
    }
    named.set(row, item);
    return row;
  });
  if (more) list.push(element('span', 'cell-more', '+' + more));
  return list;
}

function drawCell({ key, inMonth }, range, column, rows) {
  const entry = range.days.get(key);
  const button = element('button', 'calendar-cell');
  button.dataset.day = key;
  button.classList.toggle('outside', !inMonth);
  button.classList.toggle('holiday', entry.holidays.some(day => !day.half));
  if (key === ctx.day()) button.setAttribute('aria-current', 'date');
  button.setAttribute('aria-pressed', String(key === selectedDay));
  const kinds = ['events', 'reminders', 'notes', 'checks'].filter(kind => entry[kind].length);
  const tasks = [...entry.events, ...range.bars.filter(item => item.date <= key && (item.endDate ?? item.date) >= key)]
    .filter(item => !item.reminder && showsTask(item.note));
  const task = tasks.length && (tasks.every(item => isTaskDone(item.note, item.date)) ? 'görev tamamlandı' : 'görev');
  button.setAttribute('aria-label', [fullDate.format(dayDate(key)), ...entry.holidays.map(day => day.name), ...kinds.map(kind => contentLabels[kind]), task].filter(Boolean).join(', '));
  const content = element('span', rows ? 'cell-names' : 'cell-dots');
  content.append(...(rows ? cellNames(key, column, rows) : cellMarks(entry, ctx.groups())));
  button.append(element('span', 'cell-number', String(Number(key.slice(-2)))), content);
  return button;
}

function renderMonth() {
  const [year, number] = selectedDay.split('-').map(Number);
  const cells = monthGrid(year, number).flat().filter(({ key }) => key);
  const range = rangeOf(cells[0].key, cells.at(-1).key);
  const focused = grid.contains(document.activeElement);
  const open = ({ key }) => prefs.weekends || weekday(key) % 6 !== 0;
  const labels = cells.slice(0, 7).filter(open).map(({ key }) => element('span', '', ['Pz', 'Pt', 'Sa', 'Ça', 'Pe', 'Cu', 'Ct'][weekday(key)]));
  if (prefs.weekNumbers) labels.unshift(element('span'));
  const main = feed.querySelector('.month-main');
  main.style.setProperty('--cols', prefs.weekends ? 7 : 5);
  main.classList.toggle('numbered', prefs.weekNumbers);
  feed.querySelector('.week-labels').replaceChildren(...labels);
  const weeks = Array.from({ length: cells.length / 7 }, (_, i) => cells.slice(i * 7, i * 7 + 7));
  grid.replaceChildren(...weeks.flatMap(week => {
    const shown = week.filter(open);
    const rows = prefs.view === 'month' ? weekRows(range, shown.map(({ key }) => key)) : null;
    const buttons = shown.map((cell, column) => drawCell(cell, range, column, rows?.get(cell.key)));
    if (!prefs.weekNumbers) return buttons;
    const number = weekNumber(week.find(({ key }) => weekday(key) === 4)?.key ?? week[0].key);
    const label = element('span', 'cell-week', String(number));
    label.setAttribute('role', 'img');
    label.setAttribute('aria-label', number + '. hafta');
    return [label, ...buttons];
  }));
  if (focused) (grid.querySelector('[aria-pressed="true"]') ?? grid.querySelector('button')).focus({ preventScroll: true });
  byId('calendar-day').hidden = !hasDayPanel();
  if (hasDayPanel()) renderDay(range);
}

function renderDay(range) {
  const date = dayDate(selectedDay);
  const heading = byId('calendar-date');
  heading.dateTime = selectedDay;
  heading.replaceChildren(element('span', 'date-number', String(date.getUTCDate())),
    element('span', 'eyebrow', shortWeekday.format(date)));
  const items = range.days.get(selectedDay);
  const rows = items.holidays.map(day => {
    const row = compactRow('flag', day.name + (day.half ? ' · öğleden sonra' : ''));
    row.classList.add('holiday-row');
    return row;
  });
  // Şeride sığmayan uzun etkinlikler ve saati olmayan hatırlatıcılar.
  for (const item of items.events) {
    if (item.end - item.start < 1440) continue;
    const row = compactRow('calendar', item.note.title || 'Başlıksız', item.note);
    if (item.note.repeat) row.querySelector('.card').dataset.occurrence = item.date;
    addTick(row, row.querySelector('.card'), item.note, item.date, item.color);
    rows.push(row);
  }
  for (const note of items.reminders) if (note.remindAt.length === 10) rows.push(compactRow('bell', note.title || 'Başlıksız', note));
  for (const routine of items.checks) rows.push(compactRow('check', routine.name));
  byId('calendar-items').replaceChildren(...rows);
  renderTimeline(selectedDay, items.segments);
  const startOf = note => range.bars.find(item => item.note === note && item.date <= selectedDay && (item.endDate ?? item.date) >= selectedDay)?.date;
  // Güne tarihli saatsizler (gün notu, görev) çizelgenin üstünde; o gün yazılan tarihsizler altta.
  const dated = [], undated = [];
  for (const note of items.notes) {
    (isValidDateKey(note.date) && !normalizeEvent(note.event, note.endDate) ? dated : undated)
      .push(note.repeat ? { ...note, occurrence: startOf(note) } : note);
  }
  for (const [id, list] of [['calendar-allday', dated], ['calendar-notes', undated]]) {
    renderCards(byId(id), list, ctx.groups(), new Date().toDateString(), 'calendar');
  }
}

function visibleDays() {
  const isWeek = prefs.view === 'week';
  const first = isWeek ? weekFirst(selectedDay) : selectedDay;
  return Array.from({ length: spans[prefs.view] }, (_, i) => addDays(first, i))
    .filter(key => key && (!isWeek || prefs.weekends || weekday(key) % 6 !== 0));
}

function headingText(days) {
  if (prefs.view === 'year') return selectedDay.slice(0, 4);
  const first = days?.[0] ?? selectedDay;
  const last = days?.at(-1) ?? selectedDay;
  if (first.slice(0, 7) === last.slice(0, 7)) return monthName.format(dayDate(first));
  const [a, b] = [first, last].map(key => shortMonth.format(dayDate(key)));
  const [from, to] = [first, last].map(key => key.slice(0, 4));
  return from === to ? `${a} – ${b} ${to}` : `${a} ${from} – ${b} ${to}`;
}

export function draw() {
  dirty = true;
  if (feed.hidden || ctx.homeHidden() || !ctx.ready() || drags.some(drag => drag.active())) return;
  const today = ctx.day();
  selectedDay ??= today;
  const { view } = prefs;
  const isWeek = isHours();
  feed.dataset.view = isWeek ? 'week' : view;
  byId('calendar-month-view').hidden = !isMonth();
  byId('calendar-week-view').hidden = !isWeek;
  byId('calendar-list-view').hidden = isWeek || isMonth();
  for (const button of byId('calendar-views').children) button.setAttribute('aria-pressed', String(button.dataset.view === view));
  const step = stepNames[isCompactDay() ? 'month' : view];
  byId('calendar-prev').setAttribute('aria-label', 'Önceki ' + step);
  byId('calendar-next').setAttribute('aria-label', 'Sonraki ' + step);
  const days = isWeek ? visibleDays() : null;
  byId('calendar-month').textContent = headingText(days);
  let hasToday = selectedDay === today;
  if (isWeek) {
    hasToday = days.includes(today);
    const range = rangeOf(days[0], days.at(-1));
    renderWeek(range, days, today, prefs);
    if (!settled) scrollToNow(range, today);
    settled = true;
  } else pauseNow();
  if (isMonth()) renderMonth();
  const list = byId('calendar-list-view');
  if (view === 'agenda') renderAgenda(list, selectedDay, today, rangeOf);
  else stopAgenda();
  if (view === 'year') {
    const year = selectedDay.slice(0, 4);
    renderYear(list, year, today, rangeOf(year + '-01-01', year + '-12-31'));
    hasToday = year === today.slice(0, 4);
  }
  byId('calendar-today').hidden = hasToday;
  dirty = false;
}

export function restore() {
  if (dirty) draw();
  if (isHours()) restoreWeek(ctx.day());
  else if (selectedDay === ctx.day()) drawNowLine(Number(timeline.dataset.first));
}

export function invalidate() {
  ranges.clear();
  // Program'da okunan yer, arka plandaki değişiklikte kaybolmasın.
  const top = prefs.view === 'agenda' && !feed.hidden ? feed.scrollTop : null;
  draw();
  if (top !== null) feed.scrollTop = top;
}

export function dayChanged(previous, key) {
  if (!previous || selectedDay !== previous) return;
  selectedDay = key;
  const { state } = history;
  if (state?.notitaPlace?.day === previous) history.replaceState({ ...state, notitaPlace: { ...state.notitaPlace, day: key } }, '');
}

export const currentDay = () => selectedDay ?? ctx.day();
export const draft = (day, range) => { if (isHours()) showDraft(day, range); };

const place = () => ({ view: prefs.view, day: selectedDay });

// from: geri tuşunun döneceği yer; null ise geçmişe yazılmaz (geri dönülüyordur).
function selectDay(key, from = place()) {
  if (!isValidDateKey(key)) return;
  selectedDay = key;
  if (from?.day) ctx.step('notitaPlace', from, place(), from.view !== prefs.view);
  if (ctx.captureDay() && ctx.captureDay() !== key) ctx.toggleCapture(false);
  draw();
}

export function showPlace({ view, day }) {
  if (view !== prefs.view || day !== selectedDay) setView(view, day, null);
}

function setView(view, day = selectedDay, from = place()) {
  if (isHours(view) && !isHours()) settled = false;
  const changed = view !== prefs.view;
  savePrefs({ view });
  if (changed) feed.scrollTop = 0;
  selectDay(day, from);
}

function move(offset) {
  if (!selectedDay) return;
  const { view } = prefs;
  const today = ctx.day();
  if (isHours()) {
    const from = place();
    selectedDay = addDays(selectedDay, offset * spans[view]) ?? selectedDay;
    // Haftada bugün varsa seçili gün odur; Gün ve 3 Gün kaldığı günden ilerler.
    selectDay(view === 'week' && visibleDays().includes(today) ? today : selectedDay, from);
    return;
  }
  const [year, month] = selectedDay.split('-').map(Number);
  const date = new Date(0);
  if (view === 'year') date.setUTCFullYear(year + offset, 0, 1);
  else date.setUTCFullYear(year, month - 1 + offset, 1);
  const first = date.toISOString().slice(0, 10);
  const size = view === 'year' ? 4 : 7;
  if (view === 'agenda') feed.scrollTop = 0;
  selectDay(first.slice(0, size) === today.slice(0, size) ? today : first);
}

function goToday() {
  if (prefs.view === 'agenda') feed.scrollTop = 0;
  selectDay(todayKey());
  if (isHours()) {
    const days = visibleDays();
    scrollToNow(rangeOf(days[0], days.at(-1)), ctx.day());
  }
  byId('calendar-month').focus({ preventScroll: true });
}

function openPicker() {
  const input = byId('calendar-goto');
  input.value = selectedDay;
  try { input.showPicker(); } catch { input.focus(); }
}

function create(day, start, end = start + 60) {
  ctx.toggleCapture(true, day, { start: clock(start), end: clock(Math.min(end, 23 * 60 + 59)) });
}

const createDays = (first, last) => ctx.toggleCapture(true, first, null, last);

async function removeItem(item) {
  const { note } = item;
  if (item.fixed) return;
  try {
    // Hatırlatıcıda silinen, kayıt değil hatırlatmadır.
    const result = item.reminder ? await change(ctx, note, note.date, { remindAt: null, remindDone: false }, { label: 'Hatırlatma kaldırıldı' })
      : await change(ctx, note, item.date, null, { title: 'Hangileri silinsin?', label: 'Silindi' });
    if (result === false) ctx.announce('Kayıt değişti. Tekrar deneyin.');
    if (result) byId('calendar-month').focus({ preventScroll: true });
  } catch { ctx.showMessage('Kayıt silinemedi.'); }
}

// Kopya seçili güne, saat düğmesi odaktaysa o saate konur.
async function paste(target) {
  const { note, date, endDate, start, end } = clip;
  const slot = target.closest?.('.tg-slot');
  const day = slot?.closest('.tg-col').dataset.day ?? segmentOf(target)?.day ?? selectedDay;
  const changes = slot && start !== undefined ? spanFields(day, Number(slot.value), Number(slot.value) + end - start)
    : { date: day, endDate: endDate ? addDays(day, daysBetween(date, endDate)) : null };
  try { await copy(ctx, note, changes); } catch { ctx.showMessage('Kopyalanamadı.'); }
}

async function apply(item, changes, duplicate = false) {
  const { note } = item;
  if (duplicate) {
    try { await copy(ctx, note, changes); } catch { ctx.showMessage('Kopyalanamadı.'); }
    return;
  }
  const focus = document.activeElement?.dataset?.id === note.id;
  const label = item.date === changes.date && !changes.event && Object.hasOwn(changes, 'endDate') && !Object.hasOwn(changes, 'event') ? 'Süre değişti' : item.start !== undefined && changes.event && item.date === changes.date && changes.event.start === note.event.start ? 'Süre değişti' : 'Taşındı';
  try {
    const result = await change(ctx, note, item.reminder ? note.date : item.date, changes, { label });
    if (result === false) ctx.announce('Kayıt değişti. Tekrar deneyin.');
    if (focus && result) findItem(result.create?.id ?? note.id, changes.date)?.focus({ preventScroll: true });
  } catch {
    ctx.showMessage('Değişiklik kaydedilemedi.');
  }
}

function findItem(id, date) {
  const all = [...feed.querySelectorAll('.timeline-block[data-id], .tg-bar[data-id]')].filter(button => button.dataset.id === id);
  return all.find(button => button.dataset.occurrence === date) ?? all[0];
}

// Boş bir saate dokununca o saatten bir saatlik etkinlik yazılır.
function tappedMinute(column, event) {
  const offset = Math.max(0, event.clientY - column.getBoundingClientRect().top);
  return Math.min(Number(column.dataset.first) * 60 + Math.floor(offset / HOUR * 2) * 30, 23 * 60);
}

function attachSwipe(node, step) {
  let touch;
  node.addEventListener('touchstart', event => {
    touch = event.touches.length === 1 ? event.touches[0] : null;
  }, { passive: true });
  node.addEventListener('touchcancel', () => { touch = null; });
  node.addEventListener('touchmove', () => { if (drags.some(drag => drag.active())) touch = null; }, { passive: true });
  node.addEventListener('touchend', event => {
    if (!touch) return;
    const end = event.changedTouches[0];
    const dx = end.clientX - touch.clientX;
    if (Math.abs(dx) > 45 && Math.abs(dx) > 1.5 * Math.abs(end.clientY - touch.clientY)) {
      step(dx < 0 ? 1 : -1);
    }
    touch = null;
  }, { passive: true });
}

function setPrefs(changes) {
  savePrefs(changes);
  invalidate();
}

const openOptions = (withKeys = false) => import('./calendar-options.js?v=51')
  .then(mod => mod.open(ctx, setPrefs, withKeys)).catch(() => ctx.showMessage('Seçenekler açılamadı.'));

function shortcut(event) {
  if (event.defaultPrevented || feed.hidden || ctx.homeHidden() || !ctx.ready() || document.querySelector('dialog[open]')) return;
  if (event.target.closest?.('input, textarea, select, [contenteditable]')) return;
  if (event.ctrlKey || event.metaKey) {
    const name = event.key.toLocaleLowerCase('en');
    const segment = segmentOf(event.target);
    if (event.altKey || event.shiftKey || event.repeat) return;
    if (name === 'c' && segment && !segment.item.reminder && getSelection().isCollapsed) {
      clip = segment.item;
      ctx.announce('Kopyalandı. Yapıştırmak için gün seçin.');
    } else if (name === 'v' && clip) paste(event.target);
    else return;
    event.preventDefault();
    return;
  }
  if (event.altKey) {
    const segment = segmentOf(event.target);
    if (!segment || !event.key.startsWith('Arrow')) return;
    event.preventDefault();
    const changes = keyChange(segment, event.key, event.shiftKey);
    if (changes) apply(segment.item, changes);
    return;
  }
  if (event.key === 'Delete' || event.key === 'Backspace') {
    const segment = segmentOf(event.target);
    if (!segment || event.repeat) return;
    event.preventDefault();
    removeItem(segment.item);
    return;
  }
  const key = event.key.toLocaleLowerCase('tr');
  if (Object.hasOwn(viewKeys, key)) setView(viewKeys[key]);
  else if (key === 'b') goToday();
  else if (key === 't') openPicker();
  else if (key === 'n') ctx.toggleCapture(true, selectedDay, null, true);
  else if (key === '/') ctx.openSearch();
  else if (key === '?') openOptions(true);
  else if (key === 'arrowleft' || key === 'arrowright') move(key === 'arrowleft' ? -1 : 1);
  else return;
  event.preventDefault();
}

export function init(context) {
  ctx = context;
  wide = matchMedia('(min-width: 900px)');
  // Telefonda uygulama hep Gün sayfasıyla (ay + gün çizelgesi) açılır; geniş ekranda son görünüm hatırlanır (arch, 2026-12-17).
  if (!wide.matches) savePrefs({ view: 'day' });
  feed = byId('calendar');
  feed.innerHTML = markup;
  setupIcons(feed);
  grid = byId('calendar-grid');
  timeline = byId('calendar-timeline');
  const week = byId('calendar-week-view');
  attachWeek(week);
  byId('calendar-month').addEventListener('click', openPicker);
  byId('calendar-goto').addEventListener('change', event => {
    if (!event.target.value) return;
    if (prefs.view === 'agenda') feed.scrollTop = 0;
    selectDay(event.target.value);
  });
  byId('calendar-prev').addEventListener('click', () => move(-1));
  byId('calendar-next').addEventListener('click', () => move(1));
  byId('calendar-today').addEventListener('click', goToday);
  byId('calendar-options').addEventListener('click', () => openOptions());
  byId('calendar-views').addEventListener('click', event => {
    const button = event.target.closest('[data-view]');
    if (button) setView(button.dataset.view);
  });
  byId('calendar-add').addEventListener('click', () => ctx.toggleCapture(true, selectedDay));
  byId('calendar-add-note').addEventListener('click', () => ctx.toggleCapture(true, selectedDay, null, true));
  timeline.addEventListener('click', event => {
    const slot = event.target.closest('.timeline-slot');
    if (slot) create(selectedDay, event.detail ? tappedMinute(timeline.querySelector('.tg-col'), event) : minutes(slot.dataset.time));
  });
  week.addEventListener('click', event => {
    if (event.target.closest('.task-tick')) return;
    const day = event.target.closest('[data-open-day]');
    const cell = event.target.closest('[data-new-day]');
    const column = event.target.closest('.tg-col');
    const slot = event.target.closest('.tg-slot');
    if (slot) return create(column.dataset.day, Number(slot.value));
    if (day) setView('day', day.dataset.openDay);
    else if (event.target.closest('[data-expand]')) { toggleAllDay(); draw(); }
    else if (cell) ctx.toggleCapture(true, cell.dataset.newDay, null, true);
    else if (column && !event.target.closest('.card')) create(column.dataset.day, tappedMinute(column, event));
  });
  byId('calendar-list-view').addEventListener('click', event => {
    const month = event.target.closest('[data-month]')?.dataset.month;
    if (month) setView('month', ctx.day().startsWith(month) ? ctx.day() : month + '-01');
  });
  grid.addEventListener('click', event => {
    // Çok günlü çubuk ilk günün hücresindedir; dokunulan gün yerinden bulunur.
    const cell = (event.detail && days.cellAt(event.clientX, event.clientY)) || event.target.closest('[data-day]');
    if (!cell) return;
    if (hasDayPanel()) selectDay(cell.dataset.day);
    else setView('day', cell.dataset.day);
  });
  const redraw = () => { if (dirty) draw(); };
  const days = attachDayDrag(grid, {
    cells: '.calendar-cell', name: 'day', change: apply, create: createDays, settled: redraw,
    itemOf: target => (prefs.view === 'month' ? named.get(target.closest('.cell-name')) ?? null : undefined),
  });
  const strip = attachDayDrag(week, {
    cells: '.tg-cell', name: 'newDay', change: apply, create: createDays, settled: redraw,
    // Çubuğun gövdesini saatlik ızgaraya da taşıyabilen drag.js sürükler; burada yalnız boş gün ve çubuğun ucu.
    itemOf: target => (target.closest('.day-grip') ? segmentOf(target.closest('.tg-bar'))?.item : target.closest('.tg-cell') ? null : undefined),
  });
  drags = [days, strip,
    attachDrag(week, { scroller: scrollerOf, change: apply, create, settled: redraw }),
    attachDrag(timeline, { scroller: () => feed, change: apply, create, settled: redraw }),
  ];
  attachSwipe(grid, move);
  attachSwipe(week, move);
  wide.addEventListener('change', draw);
  document.addEventListener('keydown', shortcut);
}

import { addDays, calendarDay, isValidDateKey, normalizeEvent } from './model.js?v=28';
import { occurrences } from './recurrence.js?v=28';
import { holidaysFor } from './holidays.js?v=28';

const storageKey = 'notita.calendar';
export const views = { agenda: 'Program', day: 'Gün', days3: '3 Gün', week: 'Hafta', month: 'Ay', year: 'Yıl' };
export const NO_GROUP = '-';

export function cleanPrefs(value) {
  return {
    view: Object.hasOwn(views, value?.view) ? value.view : 'month',
    weekends: value?.weekends !== false,
    weekNumbers: value?.weekNumbers === true,
    holidays: value?.holidays !== false,
    hidden: Array.isArray(value?.hidden) ? value.hidden.filter(id => typeof id === 'string') : [],
  };
}

function load() {
  try { return cleanPrefs(JSON.parse(localStorage.getItem(storageKey))); }
  catch { return cleanPrefs(); }
}

export let prefs = load();

export function savePrefs(changes) {
  prefs = cleanPrefs({ ...prefs, ...changes });
  try { localStorage.setItem(storageKey, JSON.stringify(prefs)); } catch { /* Seçim açık sayfada geçerli kalır. */ }
}

export const minutes = (clock) => Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3, 5));
export const clock = (total) => `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
export const dayNumber = (key) => Date.parse(key + 'T00:00:00Z') / 86400000;
export const daysBetween = (from, to) => dayNumber(to) - dayNumber(from);
export const weekday = (key) => (((dayNumber(key) + 4) % 7) + 7) % 7;
export const monday = (key) => addDays(key, -((weekday(key) + 6) % 7));

// ISO 8601 hafta numarası: haftanın Perşembe günü hangi yıldaysa o yılın haftasıdır.
export function weekNumber(key) {
  const thursday = addDays(monday(key), 3);
  return Math.floor(daysBetween(thursday.slice(0, 4) + '-01-01', thursday) / 7) + 1;
}

// Başlangıç gününün gece yarısından ölçülen dakika aralığını kayıt alanlarına çevirir.
export function spanFields(day, start, end) {
  const shift = Math.floor(start / 1440);
  const days = Math.floor(end / 1440);
  const date = addDays(day, shift);
  return {
    date, endDate: days > shift ? addDays(day, days) : null,
    event: { start: clock(start - shift * 1440), end: clock(end - days * 1440) },
  };
}

// 24 saatten kısa etkinlik gece yarısında bölünür; uzunu tüm gün şeridinde çubuk olur.
export function segmentsOf(item) {
  const { start, end } = item;
  if (end <= 1440) return [{ item, day: item.date, start, end, first: true, last: true }];
  const rest = end - 1440;
  return [{ item, day: item.date, start, end: 1440, first: true, last: false },
    { item, day: addDays(item.date, 1), start: 0, end: rest, first: false, last: true }];
}

// from–to aralığındaki her günün içeriği ve tüm gün çubukları.
export function buildRange({ notes, groups, routines, checks }, from, to, { hidden = [], holidays = true } = {}) {
  const days = new Map();
  for (let key = from; key && key <= to; key = addDays(key, 1)) {
    days.set(key, { events: [], notes: [], reminders: [], checks: [], holidays: [], segments: [], planned: 0 });
  }
  const bars = [];
  const eachDay = (item, work) => {
    const last = item.endDate && item.endDate < to ? item.endDate : item.endDate ? to : item.date;
    for (let key = item.date > from ? item.date : from; key && key <= last; key = addDays(key, 1)) {
      const entry = days.get(key);
      if (entry) work(entry);
    }
  };
  for (const note of notes) {
    if (hidden.length && hidden.includes(groups.has(note.groupId) ? note.groupId : NO_GROUP)) continue;
    const reminds = note.remindAt && !note.remindDone && note.remindBefore == null;
    // Aralığa hiç değmeyen tekrarsız kayıt: ayrıntısına bakılmaz.
    if (!reminds && !note.repeat && note.date && note.status !== 'done' && (note.date > to || (note.endDate ?? note.date) < from)) continue;
    const color = note.color || groups.get(note.groupId)?.color || '';
    const day = calendarDay(note);
    if (!isValidDateKey(note.date)) days.get(day)?.notes.push(note);
    else {
      const event = normalizeEvent(note.event, note.endDate);
      // Tamamlanan kayıt planlanan günde değil, bittiği günde durur; oradan taşınmaz.
      const moved = !event && !note.repeat && day !== note.date;
      for (const found of moved ? [{ note, date: day, endDate: null }] : occurrences(note, from, to)) {
        const item = { ...found, color, fixed: moved };
        if (event) {
          item.start = minutes(event.start);
          item.end = minutes(event.end) + (item.endDate ? daysBetween(item.date, item.endDate) * 1440 : 0);
          if (item.end - item.start < 1440) {
            for (const segment of segmentsOf(item)) {
              if (segment.end === segment.start) continue;
              const entry = days.get(segment.day);
              entry?.segments.push({ ...segment, kind: 'event', color });
              entry?.events.push(item);
            }
            continue;
          }
        }
        if (item.date > to || (item.endDate ?? item.date) < from) continue;
        bars.push(item);
        eachDay(item, entry => {
          entry.planned += 1;
          if (event) entry.events.push(item);
          else entry.notes.push(note);
        });
      }
    }
    // Önceden hatırlatma etkinliğin kendisidir; takvimde ikinci bir kayıt gibi durmaz.
    if (reminds) {
      const entry = days.get(note.remindAt.slice(0, 10));
      if (!entry) continue;
      entry.reminders.push(note);
      const item = { note, date: note.remindAt.slice(0, 10), endDate: null, color: '', reminder: true };
      if (note.remindAt.length === 16) {
        const start = minutes(note.remindAt.slice(11));
        entry.segments.push({ item, day: item.date, start, end: Math.min(start + 30, 1440), kind: 'reminder', color: '', first: true, last: true });
      } else bars.push(item);
    }
  }
  for (const entry of days.values()) {
    entry.reminders.sort((a, b) => a.remindAt.localeCompare(b.remindAt));
    entry.segments.sort((a, b) => a.start - b.start || b.end - a.end);
  }
  const names = new Map(routines.map(routine => [routine.id, routine]));
  for (const check of checks) {
    const routine = names.get(check.routineId);
    if (routine) days.get(check.date)?.checks.push(routine);
  }
  if (holidays) {
    for (let year = Number(from.slice(0, 4)); year <= Number(to.slice(0, 4)); year++) {
      for (const holiday of holidaysFor(year)) days.get(holiday.date)?.holidays.push(holiday);
    }
  }
  return { from, to, days, bars };
}

// Tüm gün çubuklarını görünen günlerin satırlarına yerleştirir: { item, row, column, span, before, after }.
export function layoutBars(bars, keys) {
  const rows = [];
  return [...bars].sort((a, b) => a.date.localeCompare(b.date)
    || daysBetween(b.date, b.endDate ?? b.date) - daysBetween(a.date, a.endDate ?? a.date))
    .flatMap(item => {
      const last = item.endDate ?? item.date;
      const column = keys.findIndex(key => key >= item.date && key <= last);
      if (column < 0) return [];
      const end = keys.findLastIndex(key => key >= item.date && key <= last);
      let row = rows.findIndex(until => until < column);
      if (row < 0) row = rows.length;
      rows[row] = end;
      return [{ item, row, column, span: end - column + 1, before: item.date < keys[0], after: last > keys.at(-1) }];
    });
}

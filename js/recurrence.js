import { addDays, isValidDateKey, todayKey } from './dates.js?v=51';
import { isTask, isTaskDone, normalizeTask } from './task.js?v=51';

const DAY = 86400000;
const LAST = '9999-12-31';
const dayNumber = key => Date.parse(key + 'T00:00:00Z') / DAY;
const dayKey = n => new Date(n * DAY).toISOString().slice(0, 10);
const lastDay = dayNumber(LAST);
const weekday = n => ((n + 4) % 7 + 7) % 7;
const mondayOffset = day => (day + 6) % 7;
const bounded = (value, max, fallback) => Number.isInteger(value) && value >= 1 && value <= max ? value : fallback;

export function normalizeRepeat(rule, date) {
  if (!isValidDateKey(date) || !['day', 'week', 'month', 'year'].includes(rule?.freq)) return null;
  const count = bounded(rule.count, 999, null);
  const days = rule.freq === 'week' && Array.isArray(rule.days)
    ? [0, 1, 2, 3, 4, 5, 6].filter(d => rule.days.includes(d)) : [];
  return {
    freq: rule.freq, interval: bounded(rule.interval, 99, 1), days, count,
    until: !count && isValidDateKey(rule.until) && rule.until >= date ? rule.until : null,
    except: Array.isArray(rule.except) ? [...new Set(rule.except.filter(isValidDateKey))].sort() : [],
    ...(rule.freq === 'month' && rule.monthBy === 'weekday' ? { monthBy: 'weekday',
      ...(rule.monthOrdinal === -1 ? { monthOrdinal: -1 } : {}) } : {}),
  };
}

export function normalizeEndDate(date, endDate) {
  if (!isValidDateKey(date) || !isValidDateKey(endDate) || endDate <= date) return null;
  return dayNumber(endDate) - dayNumber(date) > 366 ? null : endDate;
}

// Period arithmetic uses calendar days. Only reminder instants need a local time zone.
function* candidates(date, rule, lower, upper) {
  const start = dayNumber(date);
  if (start > upper) return;
  if (start >= lower) yield start;
  if (!rule) return;
  const step = rule.interval;
  if (rule.freq === 'day') {
    for (let n = start + Math.max(1, Math.ceil((lower - start) / step)) * step; n <= upper; n += step) yield n;
    return;
  }
  const wd = weekday(start);
  if (rule.freq === 'week') {
    const base = start - mondayOffset(wd);
    const offsets = (rule.days.length ? rule.days : [wd]).map(mondayOffset).sort((a,b) => a-b);
    for (let n = base + Math.max(0, Math.floor((lower - base) / (7 * step))) * 7 * step; n <= upper; n += 7 * step) {
      for (const offset of offsets) {
        const candidate = n + offset;
        if (candidate > start && candidate >= lower && candidate <= upper) yield candidate;
      }
    }
    return;
  }
  const anchor = new Date(start * DAY);
  const monthIndex = d => d.getUTCFullYear() * 12 + d.getUTCMonth();
  const base = monthIndex(anchor);
  const stride = rule.freq === 'year' ? 12 * step : step;
  const dom = anchor.getUTCDate();
  const ordinal = Math.floor((dom - 1) / 7);
  const month = new Date(0);
  const lastMonth = monthIndex(new Date(upper * DAY));
  for (let m = base + Math.max(1, Math.ceil((monthIndex(new Date(lower * DAY)) - base) / stride)) * stride; m <= lastMonth; m += stride) {
    month.setUTCFullYear(Math.floor(m / 12), m % 12 + 1, 0);
    const length = month.getUTCDate();
    let target = dom;
    if (rule.monthBy === 'weekday') {
      const lastMatch = length - ((month.getUTCDay() - wd + 7) % 7);
      target = ordinal === 4 || rule.monthOrdinal === -1 ? lastMatch : (lastMatch - 1) % 7 + 1 + ordinal * 7;
    }
    const candidate = +month / DAY - length + target;
    if (target <= length && candidate >= lower && candidate <= upper) yield candidate;
  }
}

function* starts(note, from, to, includeExcluded = false) {
  const rule = normalizeRepeat(note.repeat, note.date);
  const lower = dayNumber(from);
  const upper = dayNumber(rule?.until && rule.until < to ? rule.until : to);
  const except = new Set(rule?.except);
  let count = 0;
  for (const n of candidates(note.date, rule, rule?.count ? dayNumber(note.date) : lower, upper)) {
    if (rule?.count && ++count > rule.count) break;
    if (n < lower) continue;
    const date = dayKey(n);
    if (includeExcluded || !except.has(date)) yield date;
  }
}

function duration(note) {
  const end = normalizeEndDate(note.date, note.endDate);
  return end ? dayNumber(end) - dayNumber(note.date) : 0;
}

function occurrence(note, date, span) {
  return { note, date, endDate: span ? dayKey(Math.min(lastDay, dayNumber(date) + span)) : null };
}

export function occurrences(note, from, to) {
  if (![note?.date, from, to].every(isValidDateKey) || from > to) return [];
  if (!note.repeat) {
    const endDate = normalizeEndDate(note.date, note.endDate);
    return note.date <= to && (endDate || note.date) >= from ? [{ note, date: note.date, endDate }] : [];
  }
  const span = duration(note);
  const lower = addDays(from, -span) || '0000-01-01';
  return Array.from(starts(note, lower, to), date => occurrence(note, date, span));
}

export function nextOccurrence(note, from) {
  if (!isValidDateKey(note?.date) || !isValidDateKey(from)) return null;
  const date = starts(note, from, LAST).next().value;
  return date ? occurrence(note, date, duration(note)) : null;
}

// Ayların uzunluğu değiştiğinden aylık ve yıllık seride tik, kaydırılan güne en yakın oluşuma oturur.
function shiftTick(series, day, delta) {
  const date = addDays(day, delta);
  if (!date || !delta || !['month', 'year'].includes(series.repeat.freq)) return date;
  const near = occurrences({ ...series, endDate: null }, addDays(date, -4) ?? date, addDays(date, 4) ?? date).map(row => row.date);
  return near.sort((a, b) => Math.abs(dayNumber(a) - dayNumber(date)) - Math.abs(dayNumber(b) - dayNumber(date)))[0] ?? date;
}

function moved(note, anchor, changes, rule, fresh) {
  const date = Object.hasOwn(changes, 'date') ? changes.date : anchor;
  const delta = dayNumber(date) - dayNumber(anchor);
  const repeat = normalizeRepeat(Object.hasOwn(changes, 'repeat') ? changes.repeat : rule && {
    ...rule, except: rule.except.map(d => addDays(d, delta)),
    until: rule.until && addDays(rule.until, delta),
    days: rule.days.map(d => ((d + delta) % 7 + 7) % 7),
  }, date);
  const endDate = Object.hasOwn(changes, 'endDate') ? changes.endDate : isValidDateKey(date) && occurrence(note, date, duration(note)).endDate;
  const result = { ...note, ...changes, date, endDate: normalizeEndDate(date, endDate), repeat };
  // Tikler günleriyle birlikte kayar; seriden ayrılan tek gün yalnız kendi tikini taşır.
  if (isTask(note) && isTask(result) && !Object.hasOwn(changes, 'task')) {
    result.task = !repeat ? (isTaskDone(note, anchor) ? [date] : [])
      : note.task.filter(d => !fresh || d >= anchor).map(d => shiftTick(result, d, delta)).filter(Boolean);
  }
  if (fresh) {
    result.id = note.id + '~' + anchor + '~' + (Date.parse(note.updatedAt) || 0).toString(36);
    delete result.icsUid;
  }
  return result;
}

export function splitOccurrence(note, date, scope, changes, now = new Date()) {
  const result = { update: null, create: null, remove: null };
  if (!['all','this','following'].includes(scope) || nextOccurrence(note, date)?.date !== date) return result;
  const rule = normalizeRepeat(note.repeat, note.date);
  const revision = new Date(Math.max(+new Date(now), (Date.parse(note.updatedAt) || 0) + 1)).toISOString();
  if (!rule || scope === 'all' || (scope === 'following' && nextOccurrence(note, note.date)?.date === date)) {
    if (changes == null) result.remove = note.id;
    else {
      const patch = { ...changes };
      const shift = dayNumber(note.date) - dayNumber(date);
      if (isValidDateKey(patch.date)) patch.date = addDays(patch.date, shift);
      if (isValidDateKey(patch.endDate)) patch.endDate = addDays(patch.endDate, shift);
      result.update = { ...moved(note, note.date, patch, rule, false), updatedAt: revision };
      if (result.update.remindBefore != null) {
        result.update.remindAt = reminderAt(result.update, now);
        result.update.remindDone = !result.update.remindAt;
      }
    }
    return result;
  }
  let original;
  if (scope === 'this') {
    original = { ...rule, except: [...rule.except, date].sort() };
    if (changes) result.create = moved(note, date, { ...changes, repeat: null }, null, true);
  } else {
    const previous = addDays(date, -1);
    const used = rule.count ? [...starts(note, note.date, previous, true)].length : null;
    original = { ...rule, count: used, until: used ? null : previous, except: rule.except.filter(d => d < date) };
    const remaining = { ...rule, count: used ? rule.count - used : null, except: rule.except.filter(d => d >= date),
      ...(rule.monthBy === 'weekday' && Number(note.date.slice(-2)) >= 29 ? { monthOrdinal: -1 } : {}) };
    if (changes) result.create = moved(note, date, changes, remaining, true);
  }
  if (result.create) Object.assign(result.create, { createdAt: revision, updatedAt: revision });
  const update = { ...note, repeat: original, updatedAt: revision };
  if (isTask(note)) update.task = note.task.filter(d => (scope === 'this' ? d !== date : d < date));
  if (nextOccurrence(update, note.date)) result.update = update;
  else result.remove = note.id;
  for (const part of [result.update, result.create]) {
    if (part?.remindBefore != null) {
      part.remindAt = reminderAt(part, now);
      part.remindDone = !part.remindAt;
    }
  }
  return result;
}

const labels = { day: 'gün', week: 'hafta', month: 'ay', year: 'yıl' };
const shortDays = ['Paz', 'Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt'];

export function repeatText(note) {
  const rule = normalizeRepeat(note?.repeat, note?.date);
  if (!rule) return '';
  let text = 'Her ' + (rule.interval === 1 ? '' : rule.interval + ' ') + labels[rule.freq];
  if (rule.freq === 'week') {
    const days = rule.days.length ? rule.days : [weekday(dayNumber(note.date))];
    text += ' ' + [...days].sort((a,b) => mondayOffset(a)-mondayOffset(b)).map(d => shortDays[d]).join(', ');
  }
  if (rule.count) text += ' · ' + rule.count + ' kez';
  if (rule.until) {
    const end = new Date(rule.until + 'T00:00:00Z').toLocaleDateString('tr-TR', {day:'numeric', month:'long', timeZone:'UTC'});
    text += ' · ' + end + ' tarihine kadar';
  }
  return text;
}

export function reminderAt(note, now = new Date()) {
  const offset = note.remindBefore;
  if (!Number.isInteger(offset) || offset < -1440 || offset > 40320) return note.remindAt ?? null;
  const threshold = +new Date(now);
  if (!Number.isFinite(threshold) || !isValidDateKey(note.date)) return null;
  // Search one extra calendar day for timezone transitions.
  const first = addDays(todayKey(new Date(threshold + offset * 60000)), -1) || '0000-01-01';
  for (const date of starts(note, first, LAST)) {
    if (isTaskDone(note, date)) continue; // tiklenen görev hatırlatılmaz
    const instant = new Date(date + 'T' + (note.event?.start || '00:00'));
    if (!note.event && offset < 0) instant.setMinutes(-offset);
    else instant.setTime(+instant - offset * 60000);
    if (+instant >= threshold) return todayKey(instant) + 'T' + String(instant.getHours()).padStart(2,'0') + ':' + String(instant.getMinutes()).padStart(2,'0');
  }
  return null;
}

export function completeReminder(note, now = new Date()) {
  if (note.repeat && Number.isInteger(note.remindBefore)) {
    const current = note.remindAt && new Date(note.remindAt.length === 10 ? note.remindAt + 'T00:00' : note.remindAt);
    const next = reminderAt(note, new Date(Math.max(+new Date(now), +current || 0) + 1));
    return { ...note, remindAt: next, remindDone: !next };
  }
  return { ...note, remindDone: true };
}

// Bir günün tikini değiştirir; dönen alanlar kayda yazılır. Hatırlatma da tike uyar.
export function tickFields(note, date, done, now = new Date()) {
  const rest = (note.repeat ? note.task ?? [] : []).filter(d => d !== date);
  const task = normalizeTask(done ? [...rest, date] : rest, note.date, note.repeat) ?? [];
  const next = { ...note, task };
  if (note.remindBefore != null) {
    // Başka günün zamanı gelmiş, bekleyen hatırlatması bu tikle silinmez.
    const due = note.repeat && note.remindAt && !note.remindDone && new Date(note.remindAt.length === 10 ? note.remindAt + 'T00:00' : note.remindAt);
    if (due && due <= new Date(now) && todayKey(new Date(+due + note.remindBefore * 60000)) !== date) return { task };
    const remindAt = reminderAt(next, now);
    return { task, remindAt, remindDone: !remindAt };
  }
  if (!note.remindAt || note.repeat) return { task };
  const at = new Date(note.remindAt.length === 10 ? note.remindAt + 'T23:59' : note.remindAt);
  return { task, remindDone: done || at <= new Date(now) };
}

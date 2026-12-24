import { addDays, calendarDate, isValidDateKey, todayKey } from './dates.js?v=48';
import { builtins, isMedia, noteKinds } from './kinds.js?v=48';
import { normalizeEndDate, normalizeRepeat, occurrences } from './recurrence.js?v=48';
import { isTask, isTaskDone, normalizeTask } from './task.js?v=48';
export { addDays, isMedia, isTask, isTaskDone, isValidDateKey, todayKey };
export const kinds = builtins;

const archiveStores = ['notes', 'groups', 'routines', 'checks', 'kinds', 'alarms'];
const calendarDefaults = { endDate: null, repeat: null, location: '', color: null, remindBefore: null, icsUid: null, task: null };
const coverHosts = new Set(['s4.anilist.co', 'static.tvmaze.com', 'upload.wikimedia.org', 'covers.openlibrary.org']);

export const coverDataLimit = 150000;

export function normalizeCover(value) {
  if (value === 'none') return value;
  if (typeof value !== 'string') return null;
  // Kullanıcının kendi görseli: küçültülmüş hâliyle notun içinde durur, yedeğe ve eşitlemeye girer.
  if (value.startsWith('data:')) {
    return value.length <= coverDataLimit && /^data:image\/(?:webp|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/.test(value) ? value : null;
  }
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && coverHosts.has(url.host) && !url.username && !url.password) return url.href;
  } catch {}
  return null;
}

export function checkKey(routineId, date) {
  return `${routineId}|${date}`;
}

function rows(archive, store) {
  return Array.isArray(archive?.[store]) ? archive[store] : [];
}

function compareKeys(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function archiveTime(value) {
  const time = Date.parse(value);
  return Number.isFinite(time) ? time : -Infinity;
}

export function mergeArchives(local, remote, now = new Date()) {
  const result = { notes: [], groups: [], routines: [], checks: [], kinds: [], alarms: [], deleted: [] };
  const cutoff = +now - 90 * 86_400_000;
  const marks = new Map(archiveStores.map(store => [store, new Map()]));
  for (let mark of [...rows(local, 'deleted'), ...rows(remote, 'deleted')]) {
    const byId = marks.get(mark?.store);
    if (!byId || typeof mark.id !== 'string' || !mark.id.trim()) continue;
    if (typeof mark.deletedAt !== 'string' || !isValidDateKey(mark.deletedAt.slice(0, 10))) continue;
    const clock = mark.deletedAt.slice(10);
    if (clock && !/^T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d)$/u.test(clock)) continue;
    let time = archiveTime(mark.deletedAt);
    if (time < cutoff) continue;
    // Saati ileri bir cihazın izi sonraki her düzenlemeyi silmesin: gelecek tarih şimdiye çekilir.
    if (time > +now + 600_000) {
      time = +now;
      mark = { ...mark, deletedAt: new Date(time).toISOString() };
    }
    const previous = byId.get(mark.id);
    if (!previous || time > Date.parse(previous.deletedAt)
        || (time === Date.parse(previous.deletedAt) && mark.deletedAt < previous.deletedAt)) {
      byId.set(mark.id, mark);
    }
  }
  for (const store of archiveStores) {
    if (store === 'kinds') for (const note of result.notes) marks.get(store).delete(note.kind);
    const checks = store === 'checks';
    const latest = new Map();
    const stamp = row => archiveTime(checks ? row.checkedAt : row.updatedAt ?? row.createdAt);
    for (const row of [...rows(local, store), ...rows(remote, store)]) {
      const id = checks ? checkKey(row.routineId, row.date) : row.id;
      const previous = latest.get(id);
      if (!previous || stamp(row) > stamp(previous)
          || (store === 'kinds' && stamp(row) === stamp(previous) && canonicalRow(row) > canonicalRow(previous))) {
        latest.set(id, row);
      }
    }
    for (const [id, row] of latest) {
      const mark = marks.get(store).get(id);
      if (mark) {
        const time = Date.parse(mark.deletedAt);
        if (time > stamp(row) || (checks && time === stamp(row))) continue;
        marks.get(store).delete(id);
      }
      result[store].push(store === 'notes' && row.cover !== undefined
        ? { ...row, cover: normalizeCover(row.cover) } : row);
    }
    result[store].sort(checks
      ? (a, b) => compareKeys(a.routineId, b.routineId) || compareKeys(a.date, b.date)
      : (a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt) || compareKeys(a.id, b.id));
    for (const mark of marks.get(store).values()) result.deleted.push(mark);
  }
  const groups = new Set(result.groups.map(group => group.id));
  result.notes = result.notes.map(note => note.groupId != null && !groups.has(note.groupId)
    ? { ...note, groupId: null } : note);
  const routines = new Set(result.routines.map(routine => routine.id));
  result.checks = result.checks.filter(check => routines.has(check.routineId));
  result.deleted.sort((a, b) => compareKeys(a.store, b.store) || compareKeys(a.id, b.id));
  return result;
}

// Arşiv JSON'unda nesne alanlarının sırası önemsiz, kayıt içindeki dizilerin sırası önemlidir.
function canonicalRow(row) {
  return JSON.stringify(row, (_, value) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]]));
  });
}

export function archivesEqual(a, b) {
  return [...archiveStores, 'deleted'].every(store => {
    const left = rows(a, store);
    const right = rows(b, store);
    if (left.length !== right.length) return false;
    const canonical = store === 'notes' ? row => canonicalRow({ ...calendarDefaults, progress: null, ...row, cover: normalizeCover(row.cover) }) : canonicalRow;
    const sorted = right.map(canonical).sort();
    return left.map(canonical).sort().every((row, index) => row === sorted[index]);
  });
}
export const mediaKinds = builtins.filter(isMedia);
// Margin paleti: mavi, mercan, yeşil, orman, hardal, turuncu, mürekkep.
// Sıra kalıcıdır (data-color = indeks): yeni renk yalnız sona eklenir.
export const groupColors = ['#1F4FE0', '#E2553F', '#3E8E5E', '#405140', '#D7A850', '#D9682B', '#2A2A2A',
  '#23336B', '#3F7CC4', '#5A7A8C', '#2F7F86', '#4F9A80', '#7A7F3A', '#C98A1E', '#B5502F', '#8E2A3B',
  '#C9567A', '#D98C9A', '#6E3A6B', '#8A78B8', '#5B3FA8', '#7A5236', '#8C8579', '#4B4F57',
  '#1F5A3A', '#7FB3E0', '#4A2E1E'];
export const groupColorNames = ['Mavi', 'Mercan', 'Yeşil', 'Orman', 'Hardal', 'Turuncu', 'Mürekkep',
  'Lacivert', 'Gök', 'Çelik', 'Deniz', 'Nane', 'Zeytin', 'Kehribar', 'Kiremit', 'Vişne',
  'Gül', 'Pudra', 'Erik', 'Lavanta', 'Mor', 'Kahve', 'Taş', 'Kurşun',
  'Çam', 'Buz', 'Ceviz'];
// Renk seçicide gösterim sırası (renk çemberi): groupColors indeksleri.
export const groupColorOrder = [7, 0, 8, 25, 9, 10, 11, 2, 24, 3, 12, 4, 13, 5, 14, 1, 15, 16, 17, 18, 19, 20, 21, 26, 22, 23, 6];
// Eski paletteki renk, aynı sıradaki yeni renge geçer.
const legacyGroupColors = ['#5B9BF0', '#A78BFA', '#F472B6', '#F59E42', '#E9C46A', '#EF6461', '#C08457'];

export function progressUnit(kind) {
  if (!isMedia(kind)) return null;
  return kind === 'kitap' ? 'sayfa' : ['anime', 'dizi', 'manga'].includes(kind) ? 'bölüm' : null;
}

export function noteProgress({ kind, progress }) {
  return progressUnit(kind) && Number.isInteger(progress) && progress >= 1 && progress <= 9999 ? progress : null;
}

// Puan 100 üzerinden (score, 1–100). Eski kayıtlardaki 5 yıldızlık rating okunurken ×20 çevrilir.
export function parseScore(value) {
  const number = typeof value === 'string' && /^\s*\d{1,3}\s*$/u.test(value) ? Number(value) : value;
  return Number.isInteger(number) && number >= 1 && number <= 100 ? number : null;
}

export function noteScore(note) {
  const score = parseScore(note?.score);
  if (score !== null) return score;
  const rating = typeof note?.rating === 'string' && /^[1-5]$/u.test(note.rating.trim()) ? Number(note.rating) : note?.rating;
  return Number.isInteger(rating) && rating >= 1 && rating <= 5 ? rating * 20 : null;
}

export function normalizeGroupColor(color) {
  if (groupColors.includes(color)) return color;
  const legacy = legacyGroupColors.indexOf(color);
  return legacy >= 0 ? groupColors[legacy] : groupColors[0];
}

const weekdays = [0, 1, 2, 3, 4, 5, 6];

export function localDayKey(dateOrIso) {
  if (isValidDateKey(dateOrIso)) return dateOrIso;
  if (!(dateOrIso instanceof Date) && typeof dateOrIso !== 'string') return null;
  const date = new Date(dateOrIso);
  return Number.isFinite(+date) ? todayKey(date) : null;
}

export function noteDay(note) {
  return isValidDateKey(note.date) ? note.date : localDayKey(note.createdAt);
}

export function calendarDay(note) {
  return (note.status === 'done' && localDayKey(note.doneAt)) || noteDay(note);
}

export function onThisDay(notes, todayKey, limit = 3) {
  if (!isValidDateKey(todayKey)) return [];
  const year = Number(todayKey.slice(0, 4));
  const anniversary = todayKey.slice(5);
  const includeLeapDay = anniversary === '02-28' && !isValidDateKey(`${todayKey.slice(0, 4)}-02-29`);
  const matches = [];
  for (const note of notes) {
    const day = calendarDay(note);
    if (!day) continue;
    const yearsAgo = year - Number(day.slice(0, 4));
    if (yearsAgo > 0 && (day.slice(5) === anniversary || (includeLeapDay && day.endsWith('-02-29')))) {
      matches.push({ note, yearsAgo });
    }
  }
  return firstNotes(matches, limit, (a, b) => a.yearsAgo - b.yearsAgo);
}

export function validReminder(value) {
  if (isValidDateKey(value)) return true;
  return typeof value === 'string' && value.length === 16 && isValidDateKey(value.slice(0, 10))
    && /^T(?:[01]\d|2[0-3]):[0-5]\d$/u.test(value.slice(10));
}

const clockPattern = /^(?:[01]\d|2[0-3]):[0-5]\d$/u;

// Çok günlü etkinlikte bitiş saati son güne aittir.
export function normalizeEvent(event, endDate = null) {
  if (!event || typeof event !== 'object') return null;
  const { start, end } = event;
  return typeof start === 'string' && typeof end === 'string' && clockPattern.test(start) && clockPattern.test(end)
    && (end > start || isValidDateKey(endDate)) ? { start, end } : null;
}

export function calendarFields(note) {
  const endDate = normalizeEndDate(note.date, note.endDate);
  const repeat = normalizeRepeat(note.repeat, note.date);
  return {
    endDate,
    event: isValidDateKey(note.date) ? normalizeEvent(note.event, endDate) : null,
    repeat,
    task: normalizeTask(note.task, note.date, repeat),
    location: typeof note.location === 'string' ? note.location.slice(0, 200) : '',
    color: groupColors.includes(note.color) ? note.color : null,
    remindBefore: isValidDateKey(note.date) && Number.isInteger(note.remindBefore)
      && note.remindBefore >= -1440 && note.remindBefore <= 40320 ? note.remindBefore : null,
    icsUid: typeof note.icsUid === 'string' && note.icsUid.trim() && !/[\r\n\0]/u.test(note.icsUid) ? note.icsUid : null,
  };
}

export function dayEvents(notes, day) {
  return upcomingOccurrences(notes, day, 1).filter(({ note, endDate }) =>
    normalizeEvent(note.event, endDate) && !(endDate === day && note.event.end === '00:00'))
    .map(({ note, date, endDate }) => {
      if (endDate === null && date === note.date) return note;
      const start = date < day ? '00:00' : note.event.start;
      const end = endDate > day ? '24:00' : note.event.end;
      return { ...note, date: day, endDate: null, event: { start, end }, occurrence: date };
    })
    .sort((a, b) => a.event.start.localeCompare(b.event.start) || a.event.end.localeCompare(b.event.end)
      || a.id.localeCompare(b.id));
}

export function reminderDue(note, now = new Date()) {
  if (note.remindDone || !validReminder(note.remindAt)) return false;
  return note.remindAt.length === 10 ? localDayKey(now) >= note.remindAt
    : +new Date(now) >= +new Date(note.remindAt);
}

export function pendingReminders(notes, now = new Date()) {
  return notes.filter((note) => reminderDue(note, now))
    .sort((a, b) => a.remindAt.localeCompare(b.remindAt));
}

export function snoozeTomorrow(note, now = new Date()) {
  if (!validReminder(note.remindAt)) return note;
  const tomorrow = addDays(localDayKey(now), 1);
  return { ...note, remindAt: tomorrow + note.remindAt.slice(10), remindDone: false };
}

export function normalizeDays(days) {
  const normalized = Array.isArray(days) ? weekdays.filter((day) => days.includes(day)) : [];
  return normalized.length ? normalized : [...weekdays];
}

export function createRoutine(name, days, id = crypto.randomUUID()) {
  const trimmed = typeof name === 'string' ? name.trim() : '';
  if (!trimmed) return null;
  const now = new Date().toISOString();
  return { id, name: trimmed, days: normalizeDays(days), createdAt: now, updatedAt: now };
}

export function routinesForDay(routines, dateKey) {
  if (!isValidDateKey(dateKey)) return [];
  const day = calendarDate(dateKey).getUTCDay();
  return routines.filter((routine) => routine.days.includes(day));
}

const searchFields = new WeakMap();

export function noteMatches(note, turkish, plain) {
  let fields = searchFields.get(note);
  if (!fields) {
    fields = [note.title, note.text, note.url, note.review].filter(Boolean)
      .map((value) => [value.toLocaleLowerCase('tr'), value.toLowerCase()]);
    searchFields.set(note, fields);
  }
  return fields.some(([tr, lower]) => tr.includes(turkish) || lower.includes(plain));
}

export function groupChecks(checks) {
  const dates = new Map();
  for (const { routineId, date } of checks) {
    if (!dates.has(routineId)) dates.set(routineId, new Set());
    dates.get(routineId).add(date);
  }
  return dates;
}

export function routineStreak(routine, checks, dateKey) {
  const created = new Date(routine.createdAt);
  if (!isValidDateKey(dateKey) || !Number.isFinite(+created) || !routine.days.length) return 0;
  const start = todayKey(created);
  const checked = (checks instanceof Map ? checks : groupChecks(checks)).get(routine.id);
  let streak = 0;
  for (let key = dateKey; key !== null && key >= start; key = addDays(key, -1)) {
    if (!routine.days.includes(calendarDate(key).getUTCDay())) continue;
    if (checked?.has(key)) streak += 1;
    else if (key !== dateKey) break;
  }
  return streak;
}

export function upcomingOccurrences(notes, dateKey, days = 7) {
  if (!isValidDateKey(dateKey) || !Number.isInteger(days) || days <= 0) return [];
  const lastDay = addDays(dateKey, days - 1) ?? '9999-12-31';
  return notes.flatMap(note => occurrences(note, dateKey, lastDay))
    .sort((a, b) => a.date.localeCompare(b.date) || (a.note.title ?? '').localeCompare(b.note.title ?? '', 'tr'));
}

// Günü geçmiş, tiklenmemiş görevler; eskiden yeniye. days: son gününden bu yana geçen gün.
// Seride yalnız en son kaçan gün gelir; ondan sonra (bugünden önce) tiklenen bir gün varsa hiç gelmez.
export function overdueTasks(notes, today) {
  const rows = [];
  const yesterday = addDays(today, -1);
  for (const note of notes) {
    if (!isTask(note) || !isValidDateKey(note.date) || note.date >= today) continue;
    const from = note.repeat ? [note.date, addDays(today, -400)].sort().at(-1) : note.date;
    const last = occurrences(note, from, yesterday).filter(({ date, endDate }) => (endDate ?? date) < today).at(-1);
    if (!last || isTaskDone(note, last.date)) continue;
    rows.push({ ...last, days: Math.round((Date.parse(today) - Date.parse(last.endDate ?? last.date)) / 86400000) });
  }
  return rows.sort((a, b) => a.date.localeCompare(b.date) || compareKeys(a.note.id, b.note.id));
}

export function upcomingNotes(notes, dateKey, days = 7) {
  return upcomingOccurrences(notes, dateKey, days).map(({ note, date, endDate }) =>
    date === note.date && date >= dateKey ? note : { ...note, date: date < dateKey ? dateKey : date, endDate, occurrence: date });
}

// Dashboard limits are small. Keep only the best rows, preserving input order on ties.
function firstNotes(notes, n, compare) {
  const limit = Math.max(0, Math.trunc(n));
  if (!limit) return [];
  if (limit > 16) return notes.sort(compare).slice(0, limit);
  const best = [];
  for (const note of notes) {
    const index = best.findIndex((other) => compare(note, other) < 0);
    if (index >= 0) best.splice(index, 0, note);
    else if (best.length < limit) best.push(note);
    if (best.length > limit) best.pop();
  }
  return best;
}

export function recentNotes(notes, n = 2) {
  return firstNotes([...notes], n, (a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

const sourceDomains = {
  youtube: ['youtube.com', 'youtu.be'],
  instagram: ['instagram.com'],
  tiktok: ['tiktok.com'],
  x: ['x.com', 'twitter.com'],
};

export function normalizeUrl(value) {
  if (typeof value !== 'string' || !/^https?:\/\//i.test(value.trim())) return null;
  try {
    const url = new URL(value.trim());
    return url.username || url.password ? null : url.href;
  } catch {
    return null;
  }
}

function trimLink(link) {
  const pairs = { ')': '(', ']': '[', '}': '{' };
  let trimmed = link.replace(/[.,!?;:…]+$/u, '');
  while (pairs[trimmed.at(-1)]) {
    const closing = trimmed.at(-1);
    const count = (char) => trimmed.split(char).length - 1;
    if (count(closing) <= count(pairs[closing])) break;
    trimmed = trimmed.slice(0, -1).replace(/[.,!?;:…]+$/u, '');
  }
  return trimmed;
}

function linksIn(text) {
  return Array.from(text.matchAll(/https?:\/\/[^\s<>"'`“”‘’]+/giu), ({ 0: match, index }) => {
    const raw = trimLink(match);
    return { raw, index, url: normalizeUrl(raw) };
  }).filter(({ url }) => url);
}

export function urlDomain(url) {
  return url ? new URL(url).hostname.replace(/^www\./, '').replace(/\.$/, '') : '';
}

export function sourceFor(url) {
  if (!url) return null;
  const host = urlDomain(url);
  for (const [source, domains] of Object.entries(sourceDomains)) {
    if (domains.some((domain) => host === domain || host.endsWith(`.${domain}`))) return source;
  }
  return 'web';
}

function firstLine(text) {
  return text.split(/\r?\n/u).find((line) => line.trim())?.trim() ?? '';
}

export function detectNote(text, filter = 'all') {
  const links = linksIn(text);
  const url = links[0]?.url ?? null;
  let titleText = text;
  const wrappers = { '(': ')', '[': ']', '{': '}', '<': '>', '"': '"', "'": "'", '“': '”', '‘': '’' };
  for (const { raw, index } of links.reverse()) {
    let start = index;
    let end = index + raw.length;
    if (start > 0 && end < titleText.length && wrappers[titleText[start - 1]] === titleText[end]) {
      start -= 1;
      end += 1;
    }
    const trailing = /^[.,!?;:…]+(?=\s|$)/u.exec(titleText.slice(end));
    titleText = `${titleText.slice(0, start)} ${titleText.slice(end + (trailing?.[0].length ?? 0))}`;
  }
  const title = firstLine(url
    ? titleText.replace(/^[ \t()\[\]{}.,!?;:…|—-]+$/gmu, '').replace(/[ \t]{2,}/gu, ' ')
    : text);
  return {
    kind: (filter === 'tarif' || isMedia(filter) || (noteKinds().includes(filter) && filter !== 'not' && filter !== 'link')) ? filter : (url && noteKinds().includes('link') ? 'link' : 'not'),
    title: Array.from(title || urlDomain(url)).slice(0, 80).join(''),
    url,
    source: sourceFor(url),
  };
}

export function createNote(value, filter, id = crypto.randomUUID()) {
  const text = value.trim();
  const now = new Date().toISOString();
  const detected = detectNote(text, filter);
  return {
    id,
    createdAt: now,
    updatedAt: now,
    ...detected,
    text,
    cover: null,
    score: null,
    progress: null,
    review: '',
    groupId: null,
    date: null,
    ...calendarDefaults,
    doneAt: null,
    remindAt: null,
    remindDone: false,
    event: null,
    inbox: false,
    status: isMedia(detected.kind) ? 'todo' : null,
  };
}

export function nextStatus(status) {
  return status === 'todo' ? 'done' : 'todo';
}

export function statusFields(note, status) {
  if (status !== 'done') return { status, doneAt: null };
  const doneAt = note.status === 'done' ? note.doneAt ?? null : new Date().toISOString();
  return { status, doneAt };
}

// Elle seçilen bitirme günü. Gün değişmediyse kayıtlı saat korunur; geçmiş bir gün öğlene yazılır.
export function finishedAt(note, status, day, now = new Date()) {
  if (status !== 'done' || !isValidDateKey(day)) return null;
  if (localDayKey(note.doneAt) === day) return note.doneAt;
  return (day === todayKey(now) ? now : new Date(day + 'T12:00:00')).toISOString();
}

export function nextUpdatedAt(updatedAt) {
  const previous = Date.parse(updatedAt);
  const base = Number.isFinite(previous) ? previous + 1 : 0;
  return new Date(Math.max(Date.now(), base)).toISOString();
}

// Paylaşım menüsünden gelen, henüz gruplanmamış kayıtlar; eskiden yeniye.
export function inboxNotes(notes) {
  return notes.filter((note) => note.inbox === true)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

// Gelen kutusu önerisi: aynı siteden daha önce en çok hangi türe (grup) kayıt kondu.
// Yalnız tarihsiz, Gelen'de olmayan, bilinen bir türdeki kayıtlar sayılır.
export function suggestKind(note, notes, allowed) {
  const domain = note.url ? urlDomain(note.url) : '';
  if (!domain) return null;
  const counts = new Map();
  for (const other of notes) {
    if (other.id === note.id || other.inbox === true || !other.url || isValidDateKey(other.date)
        || other.kind === 'not' || other.kind === 'link' || !allowed.includes(other.kind)) continue;
    if (urlDomain(other.url) !== domain) continue;
    const entry = counts.get(other.kind) ?? { count: 0, last: '' };
    entry.count++;
    if (other.updatedAt > entry.last) entry.last = other.updatedAt;
    counts.set(other.kind, entry);
  }
  let best = null;
  for (const [id, entry] of counts) {
    if (!best || entry.count > best.count || (entry.count === best.count && entry.last > best.last)) best = { id, ...entry };
  }
  return best?.id ?? null;
}

export function combineShare(params) {
  const title = params.get('title')?.trim() ?? '';
  const text = params.get('text')?.trim() ?? '';
  const url = params.get('url')?.trim() ?? '';
  const parts = [];
  if (title && !text.split(/\r?\n/u).some((line) => line.trim() === title)) parts.push(title);
  if (text) parts.push(text);
  const body = parts.join('\n');
  const normalized = normalizeUrl(url);
  const alreadyPresent = normalized
    ? linksIn(body).some((link) => link.url === normalized)
    : parts.includes(url);
  if (url && !alreadyPresent) {
    parts.push(url);
  }
  return parts.join('\n');
}

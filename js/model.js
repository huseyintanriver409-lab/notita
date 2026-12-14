export const kinds = ['not', 'link', 'tarif', 'film', 'anime', 'kitap'];
export const mediaKinds = ['film', 'anime', 'kitap'];
// Margin paleti: mavi, mercan, yeşil, orman, hardal, turuncu, mürekkep.
export const groupColors = ['#1F4FE0', '#E2553F', '#3E8E5E', '#405140', '#D7A850', '#D9682B', '#2A2A2A'];
export const groupColorNames = ['Mavi', 'Mercan', 'Yeşil', 'Orman', 'Hardal', 'Turuncu', 'Mürekkep'];
// Eski paletteki renk, aynı sıradaki yeni renge geçer.
const legacyGroupColors = ['#5B9BF0', '#A78BFA', '#F472B6', '#F59E42', '#E9C46A', '#EF6461', '#C08457'];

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
const captureKinds = ['tarif', ...mediaKinds];
const weekdays = [0, 1, 2, 3, 4, 5, 6];

export function todayKey(d = new Date()) {
  const year = String(d.getFullYear()).padStart(4, '0');
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

// UTC is a calendar coordinate here. Local time is used when deriving a key from an instant.
function calendarDate(key) {
  return new Date(`${key}T00:00:00.000Z`);
}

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

// Etkinlik: notun tarihindeki saat aralığı ({ start: 'HH:MM', end: 'HH:MM' }, bitiş başlangıçtan sonra).
export function normalizeEvent(event) {
  if (!event || typeof event !== 'object') return null;
  const { start, end } = event;
  return clockPattern.test(start) && clockPattern.test(end) && end > start ? { start, end } : null;
}

export function dayEvents(notes, day) {
  return notes.filter(note => note.date === day && normalizeEvent(note.event))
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

export function isValidDateKey(s) {
  if (typeof s !== 'string' || s.length !== 10 || !/^\d{4}-\d{2}-\d{2}$/u.test(s)) return false;
  const date = calendarDate(s);
  return Number.isFinite(+date) && date.toISOString().slice(0, 10) === s;
}

export function addDays(key, n) {
  if (!isValidDateKey(key) || !Number.isInteger(n)) return null;
  const date = calendarDate(key);
  date.setUTCDate(date.getUTCDate() + n);
  if (!Number.isFinite(+date) || date.getUTCFullYear() < 0 || date.getUTCFullYear() > 9999) return null;
  return date.toISOString().slice(0, 10);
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

export function upcomingNotes(notes, dateKey, days = 7) {
  if (!isValidDateKey(dateKey) || !Number.isInteger(days) || days <= 0) return [];
  const lastDay = addDays(dateKey, days - 1) ?? '9999-12-31';
  return notes.filter(({ date }) => isValidDateKey(date) && date >= dateKey && date <= lastDay)
    .sort((a, b) => a.date.localeCompare(b.date) || a.title.localeCompare(b.title, 'tr'));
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

export function suggestions(notes, n = 3) {
  return firstNotes(notes.filter(({ status }) => status === 'todo'), n, (a, b) => {
    if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? 1 : -1;
    if (a.id === b.id) return 0;
    return a.id < b.id ? -1 : 1;
  });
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
    kind: captureKinds.includes(filter) ? filter : (url ? 'link' : 'not'),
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
    score: null,
    review: '',
    groupId: null,
    date: null,
    doneAt: null,
    remindAt: null,
    remindDone: false,
    event: null,
    inbox: false,
    status: mediaKinds.includes(detected.kind) ? 'todo' : null,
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

const fold = (value) => (value ?? '').toLocaleLowerCase('tr').normalize('NFKD').replace(/\p{M}/gu, '').replace(/ı/gu, 'i');

// Grup önerisi: önce başlıkta veya metinde geçen grup adı (en uzun eşleşme),
// sonra aynı siteden daha önce en çok hangi gruba kayıt konduysa o.
export function suggestGroup(note, notes, groups) {
  const haystack = fold(`${note.title ?? ''}\n${note.text ?? ''}`);
  let named = null;
  for (const group of groups.values()) {
    const name = fold(group.name).trim();
    if (name.length < 2 || (named && name.length <= fold(named.name).length)) continue;
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
    if (new RegExp(`(^|[^\\p{L}\\p{N}])${escaped}($|[^\\p{L}\\p{N}])`, 'u').test(haystack)) named = group;
  }
  if (named) return named.id;
  const domain = note.url ? urlDomain(note.url) : '';
  if (!domain) return null;
  const counts = new Map();
  for (const other of notes) {
    if (other.id === note.id || other.inbox === true || !other.url || !groups.has(other.groupId)) continue;
    if (urlDomain(other.url) !== domain) continue;
    const entry = counts.get(other.groupId) ?? { count: 0, last: '' };
    entry.count++;
    if (other.updatedAt > entry.last) entry.last = other.updatedAt;
    counts.set(other.groupId, entry);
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

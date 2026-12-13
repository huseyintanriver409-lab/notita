export const kinds = ['not', 'link', 'tarif', 'film', 'anime', 'kitap'];
export const mediaKinds = ['film', 'anime', 'kitap'];
// Margin paleti: mavi, mercan, yeşil, orman, hardal, turuncu, mürekkep.
export const groupColors = ['#1F4FE0', '#E2553F', '#3E8E5E', '#405140', '#D7A850', '#D9682B', '#2A2A2A'];
export const groupColorNames = ['Mavi', 'Mercan', 'Yeşil', 'Orman', 'Hardal', 'Turuncu', 'Mürekkep'];
// Eski paletteki renk, aynı sıradaki yeni renge geçer.
const legacyGroupColors = ['#5B9BF0', '#A78BFA', '#F472B6', '#F59E42', '#E9C46A', '#EF6461', '#C08457'];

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

function normalizeDays(days) {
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
    rating: null,
    review: '',
    groupId: null,
    date: null,
    status: mediaKinds.includes(detected.kind) ? 'todo' : null,
  };
}

export function nextStatus(status) {
  return status === 'todo' ? 'done' : 'todo';
}

export function nextUpdatedAt(updatedAt) {
  const previous = Date.parse(updatedAt);
  const base = Number.isFinite(previous) ? previous + 1 : 0;
  return new Date(Math.max(Date.now(), base)).toISOString();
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

function isoDate(value) {
  if (typeof value !== 'string') return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/u.exec(value.trim());
  if (!match) return null;
  const [, year, month, day] = match;
  const date = new Date(value.trim());
  if (!Number.isFinite(+date) || !isValidDateKey(`${year}-${month}-${day}`)) return null;
  return date.toISOString();
}

function normalizeNote(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const id = typeof value.id === 'string' ? value.id.trim() : '';
  const kind = typeof value.kind === 'string' ? value.kind.trim().toLowerCase() : '';
  const createdAt = isoDate(value.createdAt);
  const updatedAt = isoDate(value.updatedAt);
  if (!id || !kinds.includes(kind) || !createdAt || !updatedAt || updatedAt < createdAt) return null;

  const text = typeof value.text === 'string' ? value.text : '';
  const url = normalizeUrl(value.url);
  const title = typeof value.title === 'string' ? value.title.trim() : '';
  const rating = typeof value.rating === 'string' && /^[1-5]$/u.test(value.rating.trim())
    ? Number(value.rating) : value.rating;
  return {
    id, createdAt, updatedAt, kind,
    title: title || detectNote(text).title || urlDomain(url),
    text,
    url,
    source: sourceFor(url),
    rating: mediaKinds.includes(kind) && Number.isInteger(rating) && rating >= 1 && rating <= 5 ? rating : null,
    review: typeof value.review === 'string' ? value.review : '',
  };
}

function normalizeGroup(value) {
  const id = typeof value?.id === 'string' ? value.id.trim() : '';
  const name = typeof value?.name === 'string' ? value.name.trim() : '';
  const createdAt = isoDate(value?.createdAt);
  if (!id || !name || !createdAt) return null;
  const updatedAt = isoDate(value?.updatedAt) ?? createdAt;
  const color = normalizeGroupColor(value.color);
  return { id, name, color, createdAt, updatedAt };
}

function normalizeRoutine(value) {
  const id = typeof value?.id === 'string' ? value.id.trim() : '';
  const name = typeof value?.name === 'string' ? value.name.trim() : '';
  const createdAt = isoDate(value?.createdAt);
  const updatedAt = isoDate(value?.updatedAt);
  const days = value?.days;
  if (!id || !name || !createdAt || !updatedAt || updatedAt < createdAt
      || !Array.isArray(days) || !days.every((day) => weekdays.includes(day))) return null;
  return { id, name, days: normalizeDays(days), createdAt, updatedAt };
}

function normalizeCheck(value, routineIds) {
  const routineId = typeof value?.routineId === 'string' ? value.routineId.trim() : '';
  return routineIds.has(routineId) && isValidDateKey(value.date) ? { routineId, date: value.date } : null;
}

export function validateImport(value) {
  if (value?.app !== 'notita' || ![1, 2, 3].includes(value.schema) || !Array.isArray(value.notes)
      || (value.schema >= 2 && !Array.isArray(value.groups))
      || (value.schema === 3 && (!Array.isArray(value.routines) || !Array.isArray(value.checks)))) {
    throw new Error('Geçersiz Notita yedeği.');
  }
  const legacy = value.schema === 1;
  const incomingGroups = legacy ? [] : value.groups;
  const groups = incomingGroups.map(normalizeGroup).filter(Boolean);
  const groupIds = new Set(groups.map((group) => group.id));
  const hasRoutines = value.schema === 3;
  const incomingRoutines = hasRoutines ? value.routines : [];
  const incomingChecks = hasRoutines ? value.checks : [];
  const routines = incomingRoutines.map(normalizeRoutine).filter(Boolean);
  const routineIds = new Set(routines.map((routine) => routine.id));
  const checks = incomingChecks.map((check) => normalizeCheck(check, routineIds)).filter(Boolean);
  const notes = [];
  for (const incoming of value.notes) {
    const note = normalizeNote(incoming);
    if (!note) continue;
    const groupId = typeof incoming.groupId === 'string' ? incoming.groupId.trim() : null;
    note.groupId = !legacy && groupIds.has(groupId) ? groupId : null;
    note.date = hasRoutines && isValidDateKey(incoming.date) ? incoming.date : null;
    note.status = null;
    if (mediaKinds.includes(note.kind)) {
      note.status = !legacy && ['todo', 'done'].includes(incoming.status)
        ? incoming.status
        : (note.rating === null ? 'todo' : 'done');
    }
    notes.push(note);
  }
  const skipped = value.notes.length - notes.length + incomingGroups.length - groups.length
    + incomingRoutines.length - routines.length + incomingChecks.length - checks.length;
  return { notes, groups, routines, checks, skipped };
}

export function makeExport(notes, groups, routines = [], checks = []) {
  const groupIds = new Set(groups.map((group) => group.id));
  return {
    app: 'notita',
    schema: 3,
    exportedAt: new Date().toISOString(),
    groups: groups.map(({ id, name, color, createdAt, updatedAt }) => ({ id, name, color, createdAt, updatedAt: updatedAt ?? createdAt })),
    notes: notes.map((note) => ({
      ...note,
      groupId: groupIds.has(note.groupId) ? note.groupId : null,
      date: isValidDateKey(note.date) ? note.date : null,
      status: mediaKinds.includes(note.kind) ? note.status ?? null : null,
    })),
    routines,
    checks,
  };
}

import { addDays, dayEvents, isMedia, isTaskDone, normalizeEvent, upcomingOccurrences } from './model.js?v=45';

// Gün içindeki hesaplar yerel gece yarısından itibaren dakika cinsinden.
export const minutes = time => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
export const clock = value => [Math.floor(value / 60), value % 60].map(n => String(n).padStart(2, '0')).join(':');
const title = note => note.title || 'Başlıksız';
// Cümlede ders kodu yer kaplamasın: "COM1007 - Computer Programming I" → "Computer Programming I".
const shortTitle = note => title(note).replace(/^\p{Lu}{2,5}\s?\d{3,5}\s*[-–:]\s*(?=\S)/u, '');
const days = (a, b) => (Date.parse(b) - Date.parse(a)) / 86400000;

export const planState = (start, end, now) => end <= now ? 'past' : start <= now ? 'now' : 'next';

// Tiklenen görev: planda görünür ama sıradaki iş sayılmaz.
const done = note => isTaskDone(note, note.occurrence || note.date) && { done: true };

export function plan(notes, day, now) {
  const candidates = notes.filter(n => n.repeat || (n.date && n.date <= day && (n.endDate || n.date) >= day));
  const timed = dayEvents(candidates.filter(n => n.event), day).map(note => {
    const start = minutes(note.event.start);
    // dayEvents gece yarısında keser. Kalan süre için asıl bitişi kullan.
    let end = minutes(note.event.end);
    if (end === 1440) {
      const source = candidates.find(n => n.id === note.id);
      const span = days(source.date, source.endDate);
      end = (span - days(note.occurrence, day)) * 1440 + minutes(source.event.end);
    }
    return { note, start, end, state: planState(start, end, now), ...done(note) };
  });
  const rest = upcomingOccurrences(candidates.filter(n => !normalizeEvent(n.event, n.endDate)), day, 1);
  return timed.concat(rest.map(({ note, date }) => ({ note: { ...note, occurrence: date }, ...done({ ...note, occurrence: date }) })));
}

function duration(value) {
  const hours = Math.floor(value / 60);
  return [hours && `${hours} saat`, value % 60 && `${value % 60} dakika`].filter(Boolean).join(' ');
}

export function dayLine(rows, now, tomorrow) {
  // Çakışmada önce biten anlatılır, süren diğeri ardından söylenir.
  const open = rows.filter(row => !row.done);
  const [current, other] = open.filter(row => row.state === 'now').sort((a, b) => a.end - b.end);
  const next = open.find(row => row.state === 'next');
  if (current) {
    const after = other ? `${shortTitle(other.note)} sürüyor` : next ? `sonraki ${next.note.event.start}` : 'sonra gün boş';
    return `Şu an ${shortTitle(current.note)}. ${duration(current.end - now)} kaldı, ${after}.`;
  }
  if (next) return `Şu an boşsun. ${duration(next.start - now)} sonra ${shortTitle(next.note)}.`;
  const line = rows.some(row => row.state) ? 'Bugünlük saatli işin bitti.' : 'Bugün saatli işin yok.';
  return now >= 1080 && tomorrow ? `${line} Yarın ilk iş ${tomorrow.event.start}, ${shortTitle(tomorrow)}.` : line;
}

export function mealLine(text, now) {
  const meals = [];
  const labels = { sabah: 0, kahvaltı: 0, öğle: 1, 'ara öğün': 2, akşam: 3 };
  for (const line of (text || '').split(/\r?\n/)) {
    const key = line.split(':', 1)[0].trim().toLocaleLowerCase('tr');
    if (Object.hasOwn(labels, key) && /:\s*\S/.test(line)) meals[labels[key]] = line.trim();
  }
  if (meals.filter(Boolean).length < 2) return null;
  const index = now < 660 ? 0 : now < 900 ? 1 : now < 1050 ? 2 : 3;
  return meals.slice(index).find(Boolean) ?? meals.at(-1);
}

export function freeEvening(rows, now) {
  let start = Math.max(now, 1020);
  let best = null;
  const consider = end => {
    if (end - start >= 45 && (!best || end - start > best.end - best.start)) best = { start, end };
  };
  for (const row of rows) {
    if (!row.state || row.start >= 1410) break;
    if (row.done) continue;
    consider(row.start);
    start = Math.max(start, row.end);
  }
  consider(1410);
  return best;
}

function rank(id, day) {
  let hash = 2166136261;
  for (const c of id + day) hash = Math.imul(hash ^ c.charCodeAt(0), 16777619);
  return hash >>> 0;
}

export function pickWork(notes, day, slot, offset = 0) {
  const options = notes.filter(n => isMedia(n.kind) && n.status === 'todo' && n.date == null
    && (slot ? n.kind !== 'film' || slot.end - slot.start >= 150 : n.progress > 0));
  if (!options.length) return null;
  options.sort((a, b) => Number(!!b.progress) - Number(!!a.progress)
    || (a.progress ? b.updatedAt.localeCompare(a.updatedAt) : rank(a.id, day) - rank(b.id, day))
    || a.id.localeCompare(b.id));
  return options[offset % options.length];
}

export function workReason(note, day) {
  if (note.progress) return `${note.progress}. ${note.kind === 'kitap' ? 'sayfada' : 'bölümde'} kaldın`;
  const created = new Date(note.createdAt);
  const [year, month, date] = day.split('-').map(Number);
  const count = (year - created.getFullYear()) * 12 + month - 1 - created.getMonth() - Number(date < created.getDate());
  return count > 0 ? `${count} aydır listende` : 'Bu ay ekledin';
}

export function workEvent(note, slot) {
  const start = Math.ceil(slot.start / 15) * 15;
  const length = note.kind === 'film' ? 120 : note.kind === 'kitap' ? 45 : 60;
  return { start: clock(start), end: clock(Math.min(slot.end, start + length)) };
}

export function weekDays(notes, day) {
  const counts = new Map();
  const week = Array.from({ length: 6 }, (_, i) => {
    const date = addDays(day, i + 1);
    const rows = plan(notes, date, 0).filter(r => !r.done);
    for (const name of new Set(rows.filter(r => !r.state).map(r => r.note.title))) {
      counts.set(name, (counts.get(name) || 0) + 1);
    }
    return { date, rows };
  });
  return week.flatMap(({ date, rows }) => {
    const items = rows.filter(r => r.state || counts.get(r.note.title) < 3).map(r => r.note);
    return items.length ? [{ date, items: items.slice(0, 3), more: Math.max(0, items.length - 3) }] : [];
  });
}

export function upcoming(notes, day) {
  const counts = new Map();
  for (const n of notes) if (n.date && n.title) counts.set(n.title, (counts.get(n.title) || 0) + 1);
  const from = addDays(day, 7), to = addDays(day, 21);
  return notes.filter(n => !n.repeat && n.date >= from && n.date <= to && counts.get(n.title) === 1 && !isTaskDone(n, n.date))
    .sort((a, b) => a.date.localeCompare(b.date) || (a.event?.start || '').localeCompare(b.event?.start || ''))
    .slice(0, 2).map(note => ({ note, label: `${days(day, note.date)} gün sonra` }));
}

export function pastPlans(notes, day, now) {
  const from = addDays(day, -2);
  // Tekrarlı eser sorulmaz: planı kaldırmak ya da bitirmek bütün seriyi değiştirirdi.
  const works = notes.filter(n => n.status === 'todo' && !n.repeat && isMedia(n.kind) && normalizeEvent(n.event, n.endDate));
  let latest = null;
  for (const { note, date, endDate } of upcomingOccurrences(works, from, 3)) {
    const last = endDate || date;
    const end = last + 'T' + note.event.end;
    if (end > day + 'T' + clock(now) || last < from || (latest && end <= latest.end)) continue;
    const when = date === day ? 'Bugün' : date === addDays(day, -1) ? 'Dün' : date.split('-').reverse().join('.');
    latest = { note, date, end, label: `${when} ${note.event.start} · ${title(note)}` };
  }
  return latest;
}

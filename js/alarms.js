// Hatırlatıcılar: ilaç, takviye gibi şeyler için her gün aynı saatte çalan mini alarmlar.
// Görev ya da rutin değildir: tiklenmez, serisi yoktur, takvimde görünmez (saf mantık).
const week = [1, 2, 3, 4, 5, 6, 0];
const dayLabels = ['Paz', 'Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt'];
export const maxTimes = 8;
export const maxName = 80;

const isTime = value => typeof value === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/u.test(value);
export const normalizeTimes = value => (Array.isArray(value) ? [...new Set(value.filter(isTime))].sort().slice(0, maxTimes) : []);
const normalizeDays = value => (Array.isArray(value) ? week.filter(day => value.includes(day)) : []);

function isoTime(value) {
  const time = typeof value === 'string' ? Date.parse(value) : NaN;
  return Number.isFinite(time) ? new Date(time).toISOString() : null;
}

// Silinen hatırlatıcı satır olarak kalır (removed): eski sürümler tanımadıkları silme izinde eşitlemeyi durduruyor.
export function normalizeAlarm(value) {
  const id = typeof value?.id === 'string' ? value.id.trim() : '';
  const name = typeof value?.name === 'string' ? value.name.trim().slice(0, maxName) : '';
  const times = normalizeTimes(value?.times);
  const days = normalizeDays(value?.days);
  const createdAt = isoTime(value?.createdAt);
  const updatedAt = isoTime(value?.updatedAt);
  if (!id || !name || !times.length || !days.length || !createdAt || !updatedAt) return null;
  return { id, name, times, days, on: value.on !== false, removed: value.removed === true, createdAt, updatedAt };
}

export function normalizeAlarms(list) {
  const seen = new Set();
  return (Array.isArray(list) ? list : []).map(normalizeAlarm).filter(row => row && !seen.has(row.id) && seen.add(row.id));
}

export function createAlarm(name, times, days = week, id = crypto.randomUUID(), now = new Date().toISOString()) {
  return normalizeAlarm({ id, name, times, days, on: true, createdAt: now, updatedAt: now });
}

export const listAlarms = alarms => alarms.filter(alarm => !alarm.removed)
  .sort((a, b) => a.times[0].localeCompare(b.times[0]) || a.name.localeCompare(b.name, 'tr'));

export function daysLabel(days) {
  if (days.length === 7) return 'Her gün';
  if (days.length === 5 && !days.includes(0) && !days.includes(6)) return 'Hafta içi';
  if (days.length === 2 && days.includes(0) && days.includes(6)) return 'Hafta sonu';
  return week.filter(day => days.includes(day)).map(day => dayLabels[day]).join(' ');
}

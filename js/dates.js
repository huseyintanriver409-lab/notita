export function todayKey(d = new Date()) {
  const year = String(d.getFullYear()).padStart(4, '0');
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

// UTC is a calendar coordinate here. Local time is used when deriving a key from an instant.
export function calendarDate(key) {
  return new Date(`${key}T00:00:00.000Z`);
}

export function isValidDateKey(s) {
  if (typeof s !== 'string' || s.length !== 10 || !/^\d{4}-\d{2}-\d{2}$/u.test(s)) return false;
  // Takvim her çizimde binlerce tarih denetler; Date nesnesi kurmadan hesaplanır.
  const [year, month, day] = [+s.slice(0, 4), +s.slice(5, 7), +s.slice(8)];
  if (month < 1 || month > 12 || day < 1) return false;
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  return day <= (month === 2 ? (leap ? 29 : 28) : [4, 6, 9, 11].includes(month) ? 30 : 31);
}

export function addDays(key, n) {
  if (!isValidDateKey(key) || !Number.isInteger(n)) return null;
  const date = calendarDate(key);
  date.setUTCDate(date.getUTCDate() + n);
  if (!Number.isFinite(+date) || date.getUTCFullYear() < 0 || date.getUTCFullYear() > 9999) return null;
  return date.toISOString().slice(0, 10);
}

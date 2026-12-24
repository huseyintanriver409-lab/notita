import { addDays, isValidDateKey, todayKey as localToday } from './dates.js?v=46';

const months = 'ocak şubat mart nisan mayıs haziran temmuz ağustos eylül ekim kasım aralık'.split(' ');
const weekdays = 'pazar pazartesi salı çarşamba perşembe cuma cumartesi'.split(' ');
const inflected = 'pazara pazartesiye salıya çarşambaya perşembeye cumaya cumartesiye'.split(' ');
const weekdayWords = [...weekdays, ...inflected].join('|');
const ending = "(?:['’](?:ta|te|da|de))?";
const pad = value => String(value).padStart(2, '0');
const clock = minutes => pad(Math.floor(minutes / 60)) + ':' + pad(minutes % 60);
const weekday = key => new Date(key + 'T12:00:00Z').getUTCDay();

function nextWeekday(today, day, modifier) {
  const elapsed = (weekday(today) + 6) % 7;
  const offset = (day + 6) % 7 - elapsed;
  if (modifier === 'gelecek') return addDays(today, offset + 7);
  if (modifier === 'bu') return addDays(today, offset);
  return addDays(today, (offset + 7) % 7);
}

function calendarDate(today, day, month, year) {
  const first = year ? Number(year) : Number(today.slice(0, 4));
  for (let y = first; y <= first + (year ? 0 : 8); y++) {
    const key = String(y).padStart(4, '0') + '-' + pad(month) + '-' + pad(day);
    if (isValidDateKey(key) && (year || key >= today)) return key;
  }
  return null;
}

function tokenize(pattern) {
  return new RegExp('(?<![^\\s(])(?:' + pattern + ')(?=$|[\\s,;)!?])', 'gu');
}

const dateTokens = tokenize([
  'hafta\\s+içi', 'her\\s+(?:gün|ay|yıl|' + weekdays.join('|') + ')',
  '(?:bu\\s+|gelecek\\s+)?(?:' + weekdayWords + ')',
  'bugün|yarın|öbür\\s+gün|haftaya|\\d{1,3}\\s+gün\\s+sonra',
  '\\d{1,2}\\s+(?:' + months.join('|') + ')(?:\\s+\\d{4})?' + ending,
  '\\d{1,2}\\.(?:0[1-9]|1[012])' + ending,
].join('|'));
const timeTokens = tokenize([
  '\\d{1,2}(?::\\d{2})?\\s*[-–]\\s*\\d{1,2}(?::\\d{2})?' + ending,
  '(?:akşam|saat)\\s+\\d{1,2}(?:[:.]\\d{2})?' + ending,
  '\\d{1,2}[:.]\\d{2}' + ending, "\\d{1,2}['’](?:te|ta|de|da)",
].join('|'));

function quantity(match) {
  // "sayfa 5-6", "bölüm 3.10" saat değildir.
  if (/^\d/u.test(match[0]) && /(?:^|\s)(?:sayfa|sayfalar|bölüm|ünite|konu|soru|madde|sürüm)\s+$/u.test(match.input.slice(0, match.index))) return true;
  return /^\d/u.test(match[0]) && /^\s*(?:₺|(?:tl|lira|kişi|yaş|adet|kg|km)(?!\p{L}))/u
    .test(match.input.slice(match.index + match[0].length));
}

function readDate(token, today) {
  const words = token.replace(/['’](?:ta|te|da|de)$/u, '').split(/\s+/u);
  let date = today;
  let repeat = null;
  if (words[0] === 'her' || words[0] === 'hafta') {
    const freq = ({ gün: 'day', ay: 'month', yıl: 'year' })[words[1]] || 'week';
    let days = [];
    if (words[0] === 'hafta') {
      days = [1, 2, 3, 4, 5];
      if (!days.includes(weekday(today))) date = nextWeekday(today, 1);
    } else if (freq === 'week') {
      days = [weekdays.indexOf(words[1])];
      date = nextWeekday(today, days[0]);
    }
    repeat = { freq, interval: 1, days, until: null, count: null, except: [] };
  } else if (words.includes('sonra')) date = addDays(today, Number(words[0]));
  else if (months.includes(words[1])) date = calendarDate(today, words[0], months.indexOf(words[1]) + 1, words[2]);
  else if (token.includes('.')) {
    const [day, month] = words[0].split('.');
    date = calendarDate(today, day, month);
  } else if (['bugün', 'yarın', 'öbür', 'haftaya'].includes(words[0])) {
    date = addDays(today, ({ bugün: 0, yarın: 1, öbür: 2, haftaya: 7 })[words[0]]);
  } else {
    const name = words.at(-1);
    const day = Math.max(weekdays.indexOf(name), inflected.indexOf(name));
    date = nextWeekday(today, day, words[0]);
  }
  return { date, repeat };
}

function readTime(token) {
  const [startText, endText] = token.replace(/['’].*$/u, '').replace(/^(saat|akşam)\s+/u, '').split(/\s*[-–]\s*/u);
  function minutes(text) {
    const [h, m = 0] = text.split(/[:.]/u).map(Number);
    return h < 24 && m < 60 ? h * 60 + m : NaN;
  }
  let start = minutes(startText);
  if (token.startsWith('akşam')) {
    if (start < 60 || start >= 13 * 60) return null;
    if (start < 12 * 60) start += 12 * 60;
  }
  const end = endText ? minutes(endText) : Math.min(start + 60, 1439);
  return end > start ? { start: clock(start), end: clock(end) } : null;
}

export function parseQuick(text, todayKey = localToday(), nowClock = '') {
  if (typeof text !== 'string' || !isValidDateKey(todayKey)) return null;
  const source = text.normalize('NFC');
  const folded = source.toLocaleLowerCase('tr-TR');
  const clockMatches = [...folded.matchAll(timeTokens)].filter(match => !quantity(match));
  const dateMatches = [...folded.matchAll(dateTokens)].filter(match => !quantity(match) &&
    !clockMatches.some(time => time.index < match.index && time.index + time[0].length >= match.index + match[0].length));
  // Bir gün zaten belirtilmişse "yarın 12.01" içindeki ikinci ifade saattir.
  const hasNamedDate = dateMatches.some(match => !match[0].includes('.'));
  const dates = dateMatches.filter(match => !hasNamedDate || !match[0].includes('.'));
  const times = clockMatches.filter(match =>
    !dates.some(date => date.index === match.index && date[0] === match[0]));
  if (dates.length > 1 || times.length > 1 || (!dates.length && !times.length)) return null;
  // Tek başına "5-6" ya da cümle içindeki "3.10" sayı olabilir: saat, gün adı veya ek yoksa tarih sayılmaz.
  if (!dates.length && /^\d{1,2}\s*[-–]\s*\d{1,2}$/u.test(times[0][0])) return null;
  if (!times.length && /^\d{1,2}\.\d{2}$/u.test(dates[0][0]) && folded.slice(0, dates[0].index).trim()
    && folded.slice(dates[0].index + dates[0][0].length).trim()) return null;
  let { date, repeat } = dates.length ? readDate(dates[0][0], todayKey) : { date: todayKey, repeat: null };
  const event = times.length ? readTime(times[0][0]) : null;
  if (!date || (times.length && !event)) return null;
  if (!dates.length && event && nowClock && event.start < nowClock) date = addDays(date, 1);
  const matches = [...dates, ...times].sort((a, b) => a.index - b.index);
  let title = source;
  for (const match of matches.slice().reverse()) {
    title = title.slice(0, match.index) + title.slice(match.index + match[0].length).replace(/^\s*[,;]\s*/u, ' ');
  }
  title = title.replace(/[^\S\n]+/gu, ' ').replace(/ ?\n ?/gu, '\n').trim();
  const label = matches.map(match => source.slice(match.index, match.index + match[0].length)).join(' ');
  return date ? { date, event, repeat, title, label } : null;
}

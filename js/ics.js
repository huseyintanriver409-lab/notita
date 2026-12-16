import { addDays, createNote, groupColors, isValidDateKey } from './model.js?v=29';
import { normalizeEndDate, normalizeRepeat, occurrences, reminderAt } from './recurrence.js?v=29';

const weekdays = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
const frequencies = { day: 'DAILY', week: 'WEEKLY', month: 'MONTHLY', year: 'YEARLY' };
const encoder = new TextEncoder();
const compact = date => date.replaceAll('-', '');
const escapeText = value => String(value ?? '').replaceAll('\\', '\\\\').replace(/\r\n?|\n/g, '\\n').replace(/[,;]/g, '\\$&');
const unescapeText = value => (value ?? '').replace(/\\([nN,;\\])/g, (_, c) => /n/i.test(c) ? '\n' : c);
const stamp = (date, time) => compact(date) + (time ? 'T' + time.replace(':', '') + '00' : '');
const dateLine = (key, date, time) => key + (time ? ':' : ';VALUE=DATE:') + stamp(date, time);
const overridePrefix = 'notita:recurrence:';

function originalInstance(uid) {
  if (!uid?.startsWith(overridePrefix)) return null;
  try {
    const instance = JSON.parse(uid.slice(overridePrefix.length));
    if (Array.isArray(instance) && typeof instance[0] === 'string' && isValidDateKey(instance[1]) &&
        (instance[2] === null || /^([01]\d|2[0-3]):[0-5]\d$/.test(instance[2]))) return instance;
  } catch { /* Other applications may use a UID with this prefix. */ }
  return null;
}

function fold(line) {
  let result = '', bytes = 0;
  for (const char of line) {
    const cp = char.codePointAt(0);
    const size = cp < 128 ? 1 : cp < 2048 ? 2 : cp < 65536 ? 3 : 4;
    if (bytes + size > 75) { result += '\r\n '; bytes = 1; }
    result += char;
    bytes += size;
  }
  return result;
}

function monthlyDay(date, ordinal) {
  const d = new Date(date + 'T12:00:00Z');
  const week = Math.ceil(d.getUTCDate() / 7);
  return (ordinal === -1 || week === 5 ? -1 : week) + weekdays[d.getUTCDay()];
}

export function toIcs(notes, groups = []) {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Notita//Takvim//TR', 'CALSCALE:GREGORIAN'];
  const byId = new Map(groups.map(group => [group.id, group]));
  for (const n of notes) {
    if (!isValidDateKey(n.date)) continue;
    const end = normalizeEndDate(n.date, n.endDate) || n.date;
    const group = byId.get(n.groupId);
    const instance = n.id?.startsWith('ics-override-') ? originalInstance(n.icsUid) : null;
    lines.push('BEGIN:VEVENT', 'UID:' + escapeText(instance?.[0] || n.icsUid || n.id + '@notita'),
      'DTSTAMP:' + new Date().toISOString().replace(/[-:]/g, '').split('.')[0] + 'Z',
      dateLine('DTSTART', n.date, n.event?.start),
      dateLine('DTEND', n.event ? end : addDays(end, 1) || end, n.event?.end),
      'SUMMARY:' + escapeText(n.title || n.text), 'DESCRIPTION:' + escapeText(n.text));
    if (instance) lines.push(dateLine('RECURRENCE-ID', instance[1], instance[2]));
    if (n.location) lines.push('LOCATION:' + escapeText(n.location));
    if (group) lines.push('CATEGORIES:' + escapeText(group.name), 'X-NOTITA-GROUP-COLOR:' + escapeText(group.color));
    if (groupColors.includes(n.color)) lines.push('COLOR:' + n.color);
    const r = normalizeRepeat(n.repeat, n.date);
    if (r) {
      const rule = ['FREQ=' + frequencies[r.freq], 'INTERVAL=' + r.interval];
      if (r.freq === 'week' && r.days.length) rule.push('BYDAY=' + r.days.map(d => weekdays[d]).join(','));
      if (r.freq === 'month' && r.monthBy === 'weekday') rule.push('BYDAY=' + monthlyDay(n.date, r.monthOrdinal));
      if (r.count) rule.push('COUNT=' + r.count);
      if (r.until) rule.push('UNTIL=' + (n.event ? compact(r.until) + 'T235959' : compact(r.until)));
      lines.push('RRULE:' + rule.join(';'));
      if (r.except.length) lines.push('EXDATE' + (n.event ? ':' : ';VALUE=DATE:') + r.except.map(d => stamp(d, n.event?.start)).join(','));
    }
    if (Number.isInteger(n.remindBefore)) lines.push('BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:Hatırlatma',
      'TRIGGER:' + (n.remindBefore > 0 ? '-' : '') + 'PT' + Math.abs(n.remindBefore) + 'M', 'END:VALARM');
    lines.push('END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return lines.map(fold).join('\r\n') + '\r\n';
}

// Keep parameters separate from property text, including quoted TZID values.
function property(line) {
  const m = /^([A-Z0-9-]+)((?:;[A-Z0-9-]+=(?:"[^"]*"|[^:;"\r\n]*))*):(.*)$/i.exec(line);
  if (!m) return null;
  const params = new Map();
  for (const p of m[2].matchAll(/;([A-Z0-9-]+)=("[^"]*"|[^;]*)/gi)) params.set(p[1].toUpperCase(), p[2].replace(/^"|"$/g, ''));
  return { key: m[1].toUpperCase(), value: m[3], params };
}

function clock(zone, instant, cache) {
  if (!cache.has(zone)) cache.set(zone, new Intl.DateTimeFormat('en-GB', {
    timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }));
  const p = Object.fromEntries(cache.get(zone).formatToParts(instant).map(v => [v.type, v.value]));
  return { date: p.year + '-' + p.month + '-' + p.day, time: p.hour + ':' + p.minute };
}

function dateTime(field, zone, cache) {
  const m = /^(\d{4})(\d\d)(\d\d)(?:T([01]\d|2[0-3])([0-5]\d)(?:[0-5]\d)?(Z)?)?$/i.exec(field?.value ?? '');
  if (!m) return null;
  const date = m[1] + '-' + m[2] + '-' + m[3];
  if (!isValidDateKey(date)) return null;
  if (!m[4]) return { date, time: null };
  const time = m[4] + ':' + m[5];
  const source = m[6] ? 'UTC' : field.params.get('TZID');
  if (!source) return { date, time };
  const wall = Date.parse(date + 'T' + time + ':00Z');
  let instant = wall;
  try {
    if (source !== 'UTC') {
      // Sample the offset before the requested day, then correct across DST transitions.
      const offset = at => {
        const local = clock(source, at, cache);
        return Date.parse(local.date + 'T' + local.time + ':00Z') - at;
      };
      const earlier = offset(wall - 86400000);
      instant = wall - earlier;
      const actual = offset(instant);
      if (actual < earlier || offset(wall - actual) === actual) instant = wall - actual;
    }
    return clock(zone, instant, cache);
  } catch { return null; }
}

// Intl has no transition-list API. A bounded preview proves short series
// exactly. For longer cross-zone series we keep the first event when the
// remaining offset relation cannot be guaranteed.
function stableLocalStarts(rule, startField, start, source, zone, dayShift, cache) {
  if (!source || !start.time || source === zone) return true;
  const canonical = tz => cache.get(tz)?.resolvedOptions().timeZone || tz;
  const fixed = tz => /^(?:UTC|GMT|Etc\/(?:UTC|GMT(?:[+-]\d+)?))$/i.test(tz);
  if (canonical(source) === canonical(zone) || (fixed(canonical(source)) && fixed(canonical(zone)))) return true;
  const limit = 128;
  const preview = {...rule, count: Math.min(rule.count ?? limit + 1, limit + 1), until: null};
  const starts = occurrences({date:start.date, repeat:preview}, start.date, rule.until || '9999-12-31');
  if (starts.length > limit) return false;
  for (const occurrence of starts.slice(1)) {
    const date = addDays(occurrence.date, -dayShift);
    if (!date) return false;
    const field = {...startField, value:compact(date) + startField.value.slice(8)};
    const local = dateTime(field, zone, cache);
    if (local?.date !== occurrence.date || local.time !== start.time) return false;
  }
  return true;
}

function readRule(value, start, startField, zone, cache) {
  const date = start.date;
  const parts = new Map();
  for (const pair of value.toUpperCase().split(';')) {
    const [k, v, extra] = pair.split('=');
    if (!v || extra !== undefined || parts.has(k) || !['FREQ','INTERVAL','COUNT','UNTIL','BYDAY','WKST'].includes(k)) return null;
    parts.set(k, v);
  }
  const freq = Object.keys(frequencies).find(key => frequencies[key] === parts.get('FREQ'));
  const interval = Number(parts.get('INTERVAL') ?? 1);
  const count = parts.has('COUNT') ? Number(parts.get('COUNT')) : null;
  if (!freq || !Number.isInteger(interval) || interval < 1 || interval > 99 ||
      (count !== null && (!Number.isInteger(count) || count < 1 || count > 999 || parts.has('UNTIL'))) ||
      (parts.has('WKST') && parts.get('WKST') !== 'MO' && freq === 'week' && interval > 1)) return null;
  const original = startField.value.slice(0, 8);
  const sourceDate = original.slice(0, 4) + '-' + original.slice(4, 6) + '-' + original.slice(6);
  const dayShift = (Date.parse(date) - Date.parse(sourceDate)) / 86400000;
  // If a zone conversion moves an ordinal weekday into another month, the
  // local monthly ordinal is no longer the same recurrence.
  if (dayShift && freq === 'month' && (parts.has('BYDAY') ||
      Math.max(+sourceDate.slice(-2), +date.slice(-2)) > 28)) return null;
  if (dayShift && freq === 'year') {
    // Compare common and leap years, including month/year boundaries.
    for (const year of [2023, 2024]) {
      const source = year + sourceDate.slice(4);
      const local = (year + Number(date.slice(0, 4)) - Number(sourceDate.slice(0, 4))) + date.slice(4);
      if ((isValidDateKey(source) ? addDays(source, dayShift) : null) !== (isValidDateKey(local) ? local : null)) return null;
    }
  }
  const source = /Z$/i.test(startField.value) ? 'UTC' : startField.params.get('TZID');
  const untilValue = parts.get('UNTIL');
  const cutoff = dateTime({value: untilValue, params:startField.params}, source || zone, cache);
  let until = cutoff?.date;
  if (until) {
    const sourceTime = startField.value.slice(9, 13);
    const seconds = raw => raw.slice(13, 15).replace(/Z/i, '') || '00';
    const afterCutoff = cutoff.time && sourceTime &&
      sourceTime + seconds(startField.value) > cutoff.time.replace(':','') + seconds(untilValue);
    until = addDays(until, dayShift - (afterCutoff ? 1 : 0));
  }
  if (parts.has('UNTIL') && (!until || until < date)) return null;
  let days = [], monthBy, monthOrdinal;
  if (parts.has('BYDAY')) {
    const by = parts.get('BYDAY');
    if (freq === 'month' && by === monthlyDay(date, -1) &&
        addDays(date, 7)?.slice(0, 7) !== date.slice(0, 7)) {
      monthBy = 'weekday';
      monthOrdinal = -1;
    }
    else if (freq === 'month' && by === monthlyDay(date)) monthBy = 'weekday';
    else if (freq === 'week') {
      days = by.split(',').map(d => weekdays.indexOf(d));
      if (days.includes(-1)) return null;
      if (dayShift) {
        const weekOffset = d => Math.floor(((d + 6) % 7 + dayShift) / 7);
        const anchorOffset = weekOffset(new Date(sourceDate).getUTCDay());
        if (interval > 1 && days.some(d => weekOffset(d) !== anchorOffset)) return null;
        days = days.map(d => (d + dayShift + 7) % 7);
      }
    } else return null;
  }
  const rule = normalizeRepeat({freq, interval, days, until, count, monthBy, monthOrdinal}, date);
  return stableLocalStarts(rule, startField, start, source, zone, dayShift, cache) ? rule : null;
}

function reminder(trigger) {
  if (trigger?.params.get('RELATED')?.toUpperCase() === 'END') return null;
  const m = /^([+-]?)P(?:(\d+)W|(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?)$/i.exec(trigger?.value ?? '');
  if (!m || !m.slice(2).some(Boolean)) return null;
  const mins = ((+m[2] || 0) * 10080 + (+m[3] || 0) * 1440 + (+m[4] || 0) * 60 + (+m[5] || 0) + (+m[6] || 0) / 60) * (m[1] === '-' ? 1 : -1);
  return Number.isInteger(mins) && mins >= -1440 && mins <= 40320 ? mins || 0 : null;
}

// Apple ve Outlook bitiş yerine süre yazabilir (PT2H, P1D).
function afterDuration(start, text) {
  const m = /^\+?P(?:(\d+)W|(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:\d+S)?)?)$/i.exec(text);
  if (!m) return null;
  const mins = (+m[1] || 0) * 10080 + (+m[2] || 0) * 1440 + (+m[3] || 0) * 60 + (+m[4] || 0);
  const end = new Date(Date.parse(start.date + 'T' + (start.time || '00:00') + ':00Z') + mins * 60000);
  if (!mins || !Number.isFinite(+end)) return null;
  const iso = end.toISOString();
  return { ...start, date: iso.slice(0, 10), time: start.time ? iso.slice(11, 16) : start.time };
}

export function fromIcs(text, { zone = Intl.DateTimeFormat().resolvedOptions().timeZone } = {}) {
  if (typeof text !== 'string' || text.length > 5 * 1024 * 1024 || encoder.encode(text).length > 5 * 1024 * 1024) throw new Error('Takvim dosyası en fazla 5 MB olabilir.');
  const result = { notes: [], groups: [], skipped: 0, simplified: 0 };
  const calendar = text.replace(/^\uFEFF/, '').replace(/\r\n?|\n/g, '\n').replace(/\n[ \t]/g, '');
  const stack = [], events = [];
  let fields, eventCount = 0, hasCalendar = false;
  for (const line of calendar.split('\n')) {
    const p = property(line);
    if (!p) continue;
    if (p.key === 'BEGIN') {
      const component = p.value.toUpperCase();
      if (component === 'VCALENDAR' && !stack.length) hasCalendar = true;
      if (component === 'VEVENT' && stack.length === 1 && stack[0] === 'VCALENDAR') {
        if (++eventCount > 5000) throw new Error('Takvim dosyası en fazla 5000 etkinlik içerebilir.');
        fields = new Map();
      }
      stack.push(component);
    } else if (p.key === 'END') {
      if (stack.pop() !== p.value.toUpperCase()) throw new Error('Geçersiz takvim dosyası.');
      if (fields && stack.length === 1 && p.value.toUpperCase() === 'VEVENT') { events.push(fields); fields = null; }
    } else if (fields && ((stack.length === 2 && p.key !== 'TRIGGER') ||
        (stack.length === 3 && stack[2] === 'VALARM' && p.key === 'TRIGGER'))) {
      if (!fields.has(p.key)) fields.set(p.key, []);
      fields.get(p.key).push(p);
    }
  }
  if (!hasCalendar || stack.length) throw new Error('Geçersiz takvim dosyası.');
  const cache = new Map(), seen = new Set(), masters = new Map(), overrides = new Map(), groupMap = new Map();
  for (const f of events) {
    const first = key => f.get(key)?.[0];
    const value = key => unescapeText(first(key)?.value);
    const uid = value('UID');
    const recurrenceId = dateTime(first('RECURRENCE-ID'), zone, cache);
    const start = dateTime(first('DTSTART'), zone, cache);
    const cancelled = value('STATUS').toUpperCase() === 'CANCELLED';
    if (!uid.trim() || /[\u0000-\u001f\u007f\uD800-\uDFFF]/u.test(uid) || (f.has('RECURRENCE-ID') && !recurrenceId) || (!start && !(cancelled && recurrenceId))) { result.skipped++; continue; }
    const id = recurrenceId ? overridePrefix + JSON.stringify([uid, recurrenceId.date, recurrenceId.time]) : uid;
    const noteId = (recurrenceId ? 'ics-override-' : 'ics-event-') + encodeURIComponent(id);
    if (seen.has(noteId)) { result.skipped++; continue; }
    let end = dateTime(first('DTEND'), zone, cache);
    if (!cancelled && f.has('DTEND') && (!end || !!start.time !== !!end.time)) { result.skipped++; continue; }
    if (!end && start && f.has('DURATION')) end = afterDuration(start, value('DURATION'));
    // Süresiz yazılmış etkinlik, bitişi hiç verilmemiş sayılır.
    if (end && start && end.date === start.date && end.time === start.time) end = null;
    if (!cancelled && !end && start.time) {
      const d = new Date(Date.parse(start.date + 'T' + start.time + ':00Z') + 3600000).toISOString();
      end = {date: d.slice(0,10), time: d.slice(11,16)};
    }
    if (!cancelled && end && (end.date < start.date || (end.date === start.date && (!start.time || end.time <= start.time)))) { result.skipped++; continue; }
    const lastDate = !cancelled && end && !start.time ? addDays(end.date, -1) : end?.date;
    const endDate = normalizeEndDate(start?.date, lastDate);
    if (!cancelled && lastDate && lastDate !== start.date && !endDate) { result.skipped++; continue; }
    seen.add(noteId);
    if (recurrenceId) {
      if (!overrides.has(uid)) overrides.set(uid, []);
      overrides.get(uid).push(recurrenceId.date);
    }
    if (cancelled) { result.skipped++; continue; }
    const title = value('SUMMARY') || 'Etkinlik';
    const note = Object.assign(createNote('', 'not', noteId), {
      title, text: f.has('DESCRIPTION') ? value('DESCRIPTION') : title,
      date: start.date, event: start.time ? {start: start.time, end: end.time} : null,
      endDate, repeat: null, icsUid: id,
      location: value('LOCATION').slice(0, 200), color: groupColors.includes(value('COLOR')) ? value('COLOR') : null,
      remindBefore: reminder(first('TRIGGER')),
    });
    if ((f.has('RRULE') || f.has('RDATE')) && !recurrenceId) {
      if (f.get('RRULE')?.length === 1 && !f.has('RDATE')) note.repeat = readRule(value('RRULE'), start, first('DTSTART'), zone, cache);
      if (!note.repeat) result.simplified++;
      else {
        const except = (f.get('EXDATE') || []).flatMap(p => p.value.split(',').map(v => dateTime({...p, value:v}, zone, cache)?.date)).filter(Boolean);
        note.repeat = normalizeRepeat({...note.repeat, except}, start.date);
      }
    }
    const name = unescapeText(first('CATEGORIES')?.value.match(/^(?:\\.|[^,\\])*/)?.[0]).trim();
    if (name && !/[\u0000\uD800-\uDFFF]/u.test(name)) {
      if (!groupMap.has(name)) {
        const color = value('X-NOTITA-GROUP-COLOR');
        const group = { id: 'ics-group-' + encodeURIComponent(name), name, color: groupColors.includes(color) ? color : groupColors[0], createdAt: note.createdAt, updatedAt: note.updatedAt };
        groupMap.set(name, group);
        result.groups.push(group);
      }
      note.groupId = groupMap.get(name).id;
    }
    if (!recurrenceId) masters.set(uid, note);
    result.notes.push(note);
  }
  for (const [uid, dates] of overrides) {
    const master = masters.get(uid);
    if (master?.repeat) master.repeat = normalizeRepeat({...master.repeat, except: [...master.repeat.except, ...dates]}, master.date);
  }
  for (const note of result.notes) {
    if (note.remindBefore !== null) note.remindAt = reminderAt(note);
  }
  return result;
}

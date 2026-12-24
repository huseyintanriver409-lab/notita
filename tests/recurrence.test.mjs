import assert from 'node:assert/strict';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { occurrences, nextOccurrence, splitOccurrence, reminderAt, completeReminder, normalizeRepeat, normalizeEndDate, repeatText } from '../js/recurrence.js?v=49';

const day = 86400000;
const key = n => new Date(n).toISOString().slice(0,10);
const utc = date => Date.parse(date + 'T00:00:00Z');

function reference(note, from, to) {
  const origin = new Date(utc(note.date));
  const span = note.endDate ? utc(note.endDate) - +origin : 0;
  const r = note.repeat;
  const result = [];
  let used = 0;
  for (let t = +origin; t <= utc(to); t += day) {
    const d = new Date(t);
    const date = key(t);
    if (r.until && date > r.until) break;
    const elapsed = (t - origin) / day;
    const months = (d.getUTCFullYear() - origin.getUTCFullYear()) * 12 + d.getUTCMonth() - origin.getUTCMonth();
    const week = Math.floor((elapsed + (origin.getUTCDay() + 6) % 7) / 7);
    let match;
    if (r.freq === 'day') match = elapsed % r.interval === 0;
    if (r.freq === 'week') match = week % r.interval === 0 && (r.days.length ? r.days : [origin.getUTCDay()]).includes(d.getUTCDay());
    if (r.freq === 'year') match = months % (12*r.interval) === 0 && origin.getUTCDate() === d.getUTCDate();
    if (r.freq === 'month') {
      const nth = Math.ceil(origin.getUTCDate()/7);
      const sameWeek = nth === 5 ? new Date(t + 7*day).getUTCMonth() !== d.getUTCMonth() : Math.ceil(d.getUTCDate()/7) === nth;
      match = months % r.interval === 0 && (r.monthBy === 'weekday' ? sameWeek && d.getUTCDay() === origin.getUTCDay() : d.getUTCDate() === origin.getUTCDate());
    }
    if (!match && elapsed !== 0) continue;
    if (r.count && ++used > r.count) break;
    if (r.except.includes(date) || key(t + span) < from) continue;
    result.push({note, date, endDate:span ? key(t + span) : null});
  }
  return result;
}

test('2000 kuralı bağımsız gün gün takvimle karşılaştırır', () => {
  let seed = 20261216;
  const pick = max => {
    seed = (Math.imul(seed,1664525) + 1013904223) >>> 0;
    return Math.floor(seed / 4294967296 * max);
  };
  for (let i = 0; i < 2000; i++) {
    const start = utc('1990-01-01') + pick(16000)*day;
    const from = start + (pick(430)-15)*day;
    const to = from + pick(430)*day;
    const limit = pick(3);
    const note = {date:key(start), endDate:key(start+pick(32)*day), repeat:{
      freq:['day','week','month','year'][pick(4)], interval:1+pick(4),
      days:[0,1,2,3,4,5,6].filter(() => pick(2)), monthBy:pick(2) ? 'weekday' : undefined,
      count:limit === 1 ? 1+pick(50) : null, until:limit === 2 ? key(start+pick(440)*day) : null,
      except:[key(start + pick(2)*day),key(start+pick(100)*day)],
    }};
    const expected = reference(note,key(from),key(to));
    assert.deepEqual(occurrences(note,key(from),key(to)),expected, JSON.stringify(note));
    if (expected.length) {
      const date = expected[pick(expected.length)].date;
      const scope = i % 2 ? 'following' : 'this';
      const split = splitOccurrence(note, date, scope, { title: 'Yeni' });
      const after = [split.update, split.create].filter(Boolean)
        .flatMap(part => occurrences(part, key(from), key(to))).map(o => [o.date, o.endDate]).sort();
      assert.deepEqual(after, expected.map(o => [o.date, o.endDate]), JSON.stringify({ note, date, scope }));
    }
  }
});

const dates = note => occurrences(note,'2024-01-01','2025-12-31').map(o => o.date);
test('eksiltme, bölme ve bütün seriyi taşıma', () => {
  const note = {id:'a', date:'2024-01-29', endDate:'2024-01-30', repeat:{freq:'month',monthBy:'weekday',count:5, except:['2024-04-29']}};
  assert.equal(nextOccurrence(note,'2024-01-30').date, '2024-02-26');
  const following = splitOccurrence(note,'2024-02-26','following',{title:'yeni'});
  assert.deepEqual(dates(following.update),['2024-01-29']);
  assert.deepEqual(dates(following.create),['2024-02-26','2024-03-25','2024-05-27']);
  assert.equal(following.create.repeat.count, 4);
  assert.notEqual(following.create.id, note.id);
  const one = splitOccurrence(note,'2024-03-25','this',{date:'2024-03-28'});
  assert.equal(one.create.endDate,'2024-03-29');
  assert.equal(one.create.repeat,null);
  assert.equal(dates(one.update).includes('2024-03-25'),false);
  const all = splitOccurrence(note,'2024-03-25','all',{date:'2024-03-26'}).update;
  assert.equal(all.date,'2024-01-30');
  assert.deepEqual(all.repeat.except,['2024-04-30']);
  assert.equal(splitOccurrence(note,note.date,'following',null).remove,'a');
  assert.equal(splitOccurrence({...note,repeat:{freq:'day',count:1}},note.date,'this',null).remove,'a');
});

test('normalleştirme, uzak tarihler, artık gün ve hatırlatma bitişi', () => {
  assert.equal(normalizeRepeat({freq:'day'},null),null);
  assert.equal(normalizeEndDate('2024-01-01','2029-01-01'),null);
  const invalid = normalizeRepeat({freq:'week',count:1000,interval:100},'2024-01-01');
  assert.equal(invalid.count,null);
  assert.equal(invalid.interval,1);
  const note = {date:'2000-02-29',repeat:{freq:'year'},remindBefore:60,event:{start:'10:00'}};
  assert.equal(nextOccurrence(note,'9899-01-01').date,'9904-02-29');
  assert.equal(reminderAt(note,new Date('2024-02-29T08:59')), '2024-02-29T09:00');
  const first = {...note,remindAt:'2024-02-29T09:00'};
  assert.equal(completeReminder(first,new Date('2024-02-29T08:59')).remindAt,'2028-02-29T09:00');
  assert.equal(completeReminder({...first,repeat:{freq:'year',until:'2024-03-01'}},new Date('2024-03-01T09:00')).remindDone,true);
  assert.match(repeatText({date:'2024-01-01',repeat:{freq:'week',days:[4,2]}}),/Sal, Per/);
});

test('yaz saatinin iki geçişinde takvim günleri ve yerel saat korunur', () => {
  const script = `
    import assert from 'node:assert/strict';
    import { reminderAt, occurrences } from ${JSON.stringify(new URL('../js/recurrence.js?v=49',import.meta.url).href)};
    for (const d of ['2024-03-10','2024-11-03']) {
      const note = {date:d,repeat:{freq:'day',count:2},remindBefore:-540};
      assert.equal(reminderAt(note,new Date(d+'T00:00')),d+'T09:00');
      assert.equal(occurrences(note,d,'2024-12-31').length,2);
    }
    assert.equal(reminderAt({date:'2024-03-10',event:{start:'03:30'},remindBefore:60},new Date('2024-03-10T00:00')), '2024-03-10T01:30');
  `;
  const proc = spawnSync(process.execPath,['--input-type=module','-e',script],{env:{...process.env,TZ:'America/New_York'},encoding:'utf8'});
  assert.equal(proc.status,0,proc.stderr || String(proc.error));
});

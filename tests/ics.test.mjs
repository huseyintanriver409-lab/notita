import assert from 'node:assert/strict';
import test from 'node:test';
import { fromIcs, toIcs } from '../js/ics.js';
import { occurrences } from '../js/recurrence.js';

const calendar = (...events) => ['BEGIN:VCALENDAR', ...events, 'END:VCALENDAR'].join('\r\n');
const event = (...fields) => ['BEGIN:VEVENT', ...fields, 'END:VEVENT'].join('\r\n');
const dates = note => occurrences(note, '2024-01-01', '2030-12-31').map(o => [o.date, o.endDate]);

test('ICS tekrarları ve özellikleri UTF-8 satır katlamasından sonra korunur', () => {
  const group = { id:'g', name:'İş, ev', color:'#1F4FE0' };
  for (const repeat of [
    {freq:'day', interval:3, count:8}, {freq:'week', interval:2, days:[0,3], count:12},
    {freq:'month', monthBy:'weekday', until:'2026-01-01'}, {freq:'month', count:8}, {freq:'year', count:3},
  ]) {
    const note = {id:'n', icsUid:'n@test', date:'2024-01-31', endDate:'2024-02-02', groupId:'g',
      title:'İstanbul 🌞'.repeat(12), text:'Bir; iki, üç\\dört\n<b>beş</b>', location:'Ev, İstanbul',
      event: {start:'23:45', end:'00:15'}, repeat:{...repeat, except:['2024-01-31']}, remindBefore:90};
    const exported = toIcs([note], [group]);
    assert.ok(exported.split('\r\n').every(line => Buffer.byteLength(line) <= 75));
    const {notes:[copy], groups:[imported], simplified} = fromIcs(exported);
    assert.equal(simplified, 0);
    assert.deepEqual(dates(copy), dates(note));
    assert.deepEqual(copy.event, note.event);
    for (const k of ['icsUid','title','text','location','endDate','remindBefore']) assert.equal(copy[k], note[k]);
    assert.equal(imported.name, group.name);
    assert.equal(copy.groupId, imported.id);
  }
});

test('TZID ve UTC gün sınırını yerel saatte aşar', () => {
  const {notes:[n]} = fromIcs(calendar(event('UID:tz','DTSTART;TZID="America/New_York":20260704T210000','DTEND:20260705T023000Z')), {zone:'Europe/Istanbul'});
  assert.equal(n.date,'2026-07-05');
  assert.deepEqual(n.event,{start:'04:00',end:'05:30'});
});

test('tüm gün bitişi dışlayıcıdır ve pozitif alarm ofseti korunur', () => {
  const {notes:[n]} = fromIcs(calendar(event('UID:a','DTSTART;VALUE=DATE:20261201','DTEND;VALUE=DATE:20261204','BEGIN:VALARM','TRIGGER:PT9H','END:VALARM')));
  assert.equal(n.endDate,'2026-12-03');
  assert.equal(n.remindBefore,-540);
  assert.match(toIcs([n]), /DTEND;VALUE=DATE:20261204/);
});

test('seri değişiklikleri sıradan bağımsızdır ve yeniden dışa aktarılır', () => {
  const override = event('UID:s','RECURRENCE-ID;VALUE=DATE:20261202','DTSTART;VALUE=DATE:20261205');
  const master = event('UID:s','DTSTART;VALUE=DATE:20261201','RRULE:FREQ=DAILY;COUNT=3');
  const cancelled = event('UID:s','RECURRENCE-ID;VALUE=DATE:20261203','STATUS:CANCELLED');
  const imported = fromIcs(calendar(override, master, cancelled, master));
  assert.equal(imported.skipped,2);
  assert.deepEqual(imported.notes[1].repeat.except,['2026-12-02','2026-12-03']);
  const other = fromIcs(toIcs(imported.notes));
  assert.deepEqual(other.notes.map(n=>n.icsUid),imported.notes.map(n=>n.icsUid));
  assert.deepEqual(other.notes.map(dates),imported.notes.map(dates));
});

test('desteklenmeyen kurallar ilk güne indirgenir, iç içe bileşenler çalıştırılmaz', () => {
  const {notes:[n], simplified} = fromIcs(calendar(event('UID:unsupported','DTSTART:20261201','RRULE:FREQ=DAILY;BYSECOND=9','SUMMARY:<b>Metin</b>','BEGIN:VALARM','SUMMARY:sahte','END:VALARM')));
  assert.equal(simplified,1);
  assert.equal(n.title,'<b>Metin</b>');
  assert.equal(n.repeat,null);
});

test('dosya sınırları bayt ve etkinlik sayısına göre uygulanır', () => {
  assert.throws(() => fromIcs('ğ'.repeat(3 * 1024 * 1024)), /5 MB/);
  assert.throws(() => fromIcs(calendar(...Array(5001).fill(event('UID:x')))), /5000/);
  assert.throws(() => fromIcs('hatalı'), /Geçersiz/);
});

test('ayın son salısı dört ve beş salılı aylarda korunur', () => {
  const input = calendar(event('UID:last','DTSTART:20260224','CATEGORIES:İş','RRULE:FREQ=MONTHLY;BYDAY=-1TU;COUNT=3'));
  const {notes:[note], groups:[group]} = fromIcs(input);
  const copy = fromIcs(toIcs([note], [group]));
  assert.deepEqual(dates(note).map(([d])=>d), ['2026-02-24','2026-03-31','2026-04-28']);
  assert.deepEqual(dates(copy.notes[0]), dates(note));
  assert.equal(copy.notes[0].id,note.id);
  assert.equal(copy.groups[0].id,group.id);
});

test('bozuk değişiklik geçerli tekrarı korur, bileşik kurallar sadeleştirilir', () => {
  const {notes,simplified,skipped} = fromIcs(calendar(
    event('UID:s','DTSTART:20260101','RRULE:FREQ=DAILY;COUNT=2'),
    event('UID:s','RECURRENCE-ID:20260102','DTSTART:20260102','DTEND:bozuk'),
    event('UID:d','DTSTART:20260101','RRULE:FREQ=WEEKLY','RDATE:20260103'),
    event('UID:r','DTSTART:20260101','RRULE:FREQ=WEEKLY','RRULE:FREQ=DAILY')));
  assert.equal(skipped,1);
  assert.equal(simplified,2);
  assert.deepEqual(notes[0].repeat.except,[]);
});

test('içe aktarılan gelecekteki alarm için remindAt üretilir', () => {
  const {notes:[n]} = fromIcs(calendar(event('UID:alarm','DTSTART:20990101T120000','BEGIN:VALARM','TRIGGER:-PT1H','END:VALARM')));
  assert.equal(new Date(n.remindAt).getHours(),11);
});

test('TZID ve UTC dönüşümünde BYDAY yerel günleri kullanır', () => {
  const tz = {zone:'America/New_York'};
  for (const start of ['DTSTART;TZID=Asia/Tokyo:20260105T010000','DTSTART:20260105T010000Z']) {
    const {notes:[n],simplified} = fromIcs(calendar(event('UID:days',start,'RRULE:FREQ=WEEKLY;BYDAY=MO,WE;COUNT=4')),tz);
    assert.equal(simplified,0);
    assert.deepEqual(dates(n).map(([d])=>d), ['2026-01-04','2026-01-06','2026-01-11','2026-01-13']);
  }
});

test('iki haftalık seride aynı kaynak haftasındaki günler iki yerel haftaya bölünebilir', () => {
  const fromTokyo = by => fromIcs(calendar(event('UID:week','DTSTART;TZID=Asia/Tokyo:20260105T010000',
    'RRULE:FREQ=WEEKLY;INTERVAL=2;COUNT=3;BYDAY=' + by)), {zone:'America/New_York'});
  assert.equal(fromTokyo('MO,TU').simplified,1);
  assert.deepEqual(dates(fromTokyo('MO').notes[0]).map(([d])=>d), ['2026-01-04','2026-01-18','2026-02-01']);
});

test('ay başından önceki aya kayan aylık kural ilk güne indirgenir', () => {
  const {simplified,notes:[n]} = fromIcs(calendar(event('UID:month','DTSTART:20260201T010000Z','RRULE:FREQ=MONTHLY')), {zone:'America/New_York'});
  assert.equal(simplified,1);
  assert.equal(n.date,'2026-01-31');
  assert.equal(n.repeat,null);
});

test('geçersiz UID ve aşırı etkinlik süresi başka kayıtları bozmaz', () => {
  const {notes,skipped} = fromIcs(calendar(event('UID:bad\0x','DTSTART:20260101'),
    event('UID:bad\ud800','DTSTART:20260101'), event('UID:long','DTSTART:20260101T230000','DTEND:20280201T010000'),
    event('UID:valid🌿','DTSTART:20260101','CATEGORIES:bozuk\ud800')));
  assert.equal(skipped,3);
  assert.equal(notes[0].icsUid,'valid🌿');
  assert.equal(notes[0].groupId,null);
});

test('bitişi başlangıcına eşit yazılmış etkinlik atlanmaz', () => {
  const { notes, skipped } = fromIcs(calendar(event('UID:a', 'DTSTART:20261220T100000', 'DTEND:20261220T100000'),
    event('UID:b', 'DTSTART;VALUE=DATE:20261220', 'DTEND;VALUE=DATE:20261220')), { zone: 'Europe/Istanbul' });
  assert.equal(skipped, 0);
  assert.deepEqual(notes.map(row => [row.date, row.endDate ?? null, row.event ?? null]), [['2026-12-20', null, { start: '10:00', end: '11:00' }], ['2026-12-20', null, null]]);
});

test('bitiş yerine süre yazılmış etkinlik doğru uzunlukta alınır', () => {
  const { notes, skipped } = fromIcs(calendar(event('UID:a', 'DTSTART:20261216T103000', 'DURATION:PT2H'),
    event('UID:b', 'DTSTART;VALUE=DATE:20261220', 'DURATION:P3D')), { zone: 'Europe/Istanbul' });
  assert.equal(skipped, 0);
  assert.deepEqual(notes.map(row => [row.date, row.endDate ?? null, row.event ?? null]), [['2026-12-16', null, { start: '10:30', end: '12:30' }], ['2026-12-20', '2026-12-22', null]]);
});

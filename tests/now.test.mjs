import test from 'node:test';
import assert from 'node:assert/strict';
import { dayLine, freeEvening, mealLine, pastPlans, pickWork, plan, upcoming, weekDays, workEvent, workReason } from '../js/now.js?v=46';

const day = '2026-12-13';
const note = (title, date = day, extra = {}) => ({ title, id: title, date, kind: 'not', ...extra });
const timed = (title, start, end, date, extra) => note(title, date, { event: { start, end }, ...extra });
const work = (kind, extra) => note(kind, null, { kind, status: 'todo', ...extra });

test('saat cümlesi başlangıç, bitiş ve akşam sınırlarında değişir', () => {
  const a = timed('COM1007', '11:00', '12:35');
  const b = timed('COM1015', '15:30', '16:30');
  const first = timed('HIS103', '09:30', '10:00');
  const line = (notes, now) => dayLine(plan(notes, day, now), now, first);
  assert.equal(line([a], 720), 'Şu an COM1007. 35 dakika kaldı, sonra gün boş.');
  assert.equal(line([b, a], 720), 'Şu an COM1007. 35 dakika kaldı, sonraki 15:30.');
  assert.equal(line([first], 440), 'Şu an boşsun. 2 saat 10 dakika sonra HIS103.');
  assert.equal(line([a], 755), 'Bugünlük saatli işin bitti.');
  assert.equal(line([note('Plan')], 1079), 'Bugün saatli işin yok.');
  assert.equal(line([a], 1080), 'Bugünlük saatli işin bitti. Yarın ilk iş 09:30, HIS103.');
  assert.equal(line([timed('MTH0143 - Calculus I', '11:00', '12:35')], 720), 'Şu an Calculus I. 35 dakika kaldı, sonra gün boş.', 'ders kodu cümlede yer kaplamaz');
});

test('geceye sarkan tekrarın asıl günü korunur, saatsizler sona gelir', () => {
  const rows = plan([note('Gezi', '2026-12-11', { endDate: day }),
    timed('Gece', '23:10', '01:00', '2026-12-10', { endDate: '2026-12-11', repeat: { freq: 'day', interval: 1 } })], day, 30);
  assert.deepEqual(rows.map(r => [r.note.title, r.state, r.note.occurrence]), [
    ['Gece', 'now', '2026-12-12'], ['Gece', 'next', day], ['Gezi', undefined, '2026-12-11']]);
  assert.deepEqual([rows[0].start, rows[1].end], [0, 1500]);
  const late = plan([timed('Gece', '23:10', '01:00', day, { endDate: '2026-12-14' })], day, 1430);
  assert.equal(dayLine(late, 1430), 'Şu an Gece. 1 saat 10 dakika kaldı, sonra gün boş.');
});

test('öğün başlıkları, eşikler ve eksik öğün', () => {
  const text = 'Kahvaltı: Yumurta\nÖğle: Çorba\nAra öğün: Muz\nAkşam: Balık';
  assert.deepEqual([659, 660, 900, 1050].map(now => mealLine(text, now)), text.split('\n'));
  assert.equal(mealLine('Sabah: Yumurta\nAkşam: Balık', 720), 'Akşam: Balık');
  assert.equal(mealLine('Sabah: Yumurta\nÖğle: Çorba', 1200), 'Öğle: Çorba');
  assert.equal(mealLine('Bugün Sabah: Yumurta\nÖğle: Çorba', 720), null);
});

test('akşam boşluğu çakışmaları birleştirir ve yuvarlanmış planı sınırlar', () => {
  const rows = plan([timed('A', '16:00', '18:00'), timed('B', '17:00', '19:20'), timed('C', '23:45', '23:59')], day, 700);
  assert.deepEqual(freeEvening(rows, 700), { start: 1160, end: 1410 });
  assert.equal(freeEvening(rows, 1366), null);
  assert.deepEqual(workEvent(work('kitap'), freeEvening(rows, 1365)), { start: '22:45', end: '23:30' });
  assert.deepEqual(workEvent(work('film'), freeEvening(rows, 700)), { start: '19:30', end: '21:30' });
  assert.deepEqual(workEvent(work('anime'), { start: 1160, end: 1205 }), { start: '19:30', end: '20:05' });
});

test('öneri sırası, süre, ilerleme ve tam ay', () => {
  const film = work('film', { createdAt: '2026-02-13T10:00:00Z' });
  const a = work('anime', { progress: 9, updatedAt: '2026-11-30' });
  const b = work('kitap', { progress: 120, updatedAt: day });
  const list = [film, a, b, work('dizi'), work('manga', { date: day }), work('anime', { status: 'done' })];
  const slot = { start: 1020, end: 1170 };
  const order = items => [0, 1, 2, 3, 4].map(i => pickWork(items, day, slot, i));
  assert.deepEqual(order(list), order([...list].reverse()));
  assert.deepEqual(order(list).slice(0, 2), [b, a]);
  assert.equal(order(list)[4], b);
  assert.equal(pickWork([film], day, { ...slot, end: 1169 }), null);
  assert.equal(pickWork([film], day, slot), film);
  assert.equal(pickWork(list, day, null), b);
  assert.equal(workReason(film, day), '10 aydır listende');
  assert.equal(workReason(film, '2026-03-12'), 'Bu ay ekledin');
  assert.equal(workReason(a, day), '9. bölümde kaldın');
  assert.equal(workReason(b, day), '120. sayfada kaldın');
});

test('haftada rutinler elenir, yaklaşanlar tekil ve en yakın iki kayıttır', () => {
  const date = '2026-12-14';
  const list = [note('Rutin', date, { endDate: '2026-12-16' }), timed('Ders', '10:00', '11:00', date),
    timed('Önce', '09:00', '09:45', date), note('A', date), note('B', date), note('C', date),
    note('Final', '2026-12-24'), note('A', '2026-12-20'), note('Sergi', '2026-12-20'), note('Son', '2027-01-03')];
  const week = weekDays(list, day);
  assert.equal(week.length, 1);
  assert.deepEqual(week[0].items.map(n => n.title), ['Önce', 'Ders', 'A']);
  assert.equal(week[0].more, 2);
  assert.deepEqual(upcoming(list, day).map(r => [r.note.title, r.label]), [['Sergi', '7 gün sonra'], ['Final', '11 gün sonra']]);
});

test('Nasıldı yalnız son üç günde gerçekten bitmiş en yeni eseri sorar', () => {
  const film = { kind: 'film', status: 'todo' };
  const late = timed('Gece', '22:00', '01:00', '2026-12-12', { ...film, endDate: day });
  const old = timed('Eski', '20:00', '21:30', '2026-12-10', film);
  assert.equal(pastPlans([late, old], day, 59), null);
  assert.equal(pastPlans([late, old], day, 60).label, 'Dün 22:00 · Gece');
  assert.equal(pastPlans([late, timed('Yeni', '10:00', '11:00', day, film)], day, 720).end, day + 'T11:00');
});

test('çakışan etkinlikte süren iş atlanmaz; tekrarlı eser Nasıldı? sorulmaz', () => {
  const rows = plan([timed('A', '10:00', '11:00'), timed('B', '10:30', '13:00')], day, 645);
  assert.equal(dayLine(rows, 645), 'Şu an A. 15 dakika kaldı, B sürüyor.');
  const weekly = work('anime', { date: day, event: { start: '10:00', end: '11:00' }, repeat: { freq: 'week', interval: 1, days: [0] } });
  assert.equal(pastPlans([weekly], day, 720), null);
  assert.equal(pastPlans([{ ...weekly, repeat: null }], day, 720).note.id, 'anime');
});

test('tiklenen görev sıradaki iş, dolu akşam ya da yaklaşan sayılmaz', () => {
  const a = timed('Ders', '18:00', '19:00', day, { task: [day] });
  const rows = plan([a], day, 720);
  assert.equal(rows[0].done, true);
  assert.equal(dayLine(rows, 720), 'Bugünlük saatli işin bitti.');
  assert.deepEqual(freeEvening(rows, 720), { start: 1020, end: 1410 });
  assert.deepEqual(weekDays([note('Yarın', '2026-12-14', { task: ['2026-12-14'] })], day), []);
  assert.deepEqual(upcoming([note('Sınav', '2026-12-23', { task: ['2026-12-23'] })], day), []);
  assert.equal(plan([note('Açık', day, { task: [] })], day, 720)[0].done, undefined);
});

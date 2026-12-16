import assert from 'node:assert/strict';
import test from 'node:test';
import { makeExport, validateImport } from '../js/backup.js';
import { hourRange, layoutColumns } from '../js/calendar.js';
import { createNote, dayEvents, groupColors, normalizeEvent, upcomingNotes, upcomingOccurrences } from '../js/model.js';

test('normalizeEvent saat aralığını doğrular', () => {
  assert.deepEqual(normalizeEvent({ start: '09:00', end: '10:30', extra: 1 }), { start: '09:00', end: '10:30' });
  assert.equal(normalizeEvent({ start: '10:00', end: '10:00' }), null);
  assert.equal(normalizeEvent({ start: '11:00', end: '10:00' }), null);
  assert.equal(normalizeEvent({ start: '24:00', end: '24:30' }), null);
  assert.equal(normalizeEvent({ start: '9:00', end: '10:00' }), null);
  assert.equal(normalizeEvent(null), null);
  assert.equal(normalizeEvent('09:00'), null);
});

test('gece yarısını geçen haftalık kayıt asıl notu koruyarak ilgili güne taşınır', () => {
  const note = { ...createNote('Gece vardiyası', 'all', 'n1'), date: '2026-12-07', endDate: '2026-12-08',
    event: { start: '23:30', end: '06:30' }, repeat: { freq: 'week' } };
  assert.deepEqual(upcomingOccurrences([note], '2026-12-15', 7), [
    { note, date: '2026-12-14', endDate: '2026-12-15' }, { note, date: '2026-12-21', endDate: '2026-12-22' },
  ]);
  assert.deepEqual(upcomingNotes([note], '2026-12-15', 7).map(n => n.date), ['2026-12-15', '2026-12-21']);
  assert.deepEqual(dayEvents([note], '2026-12-15')[0].event, { start: '00:00', end: '06:30' });
  assert.equal(note.event.start, '23:30');
  assert.deepEqual(dayEvents([{ ...note, event: { start: '23:30', end: '00:00' } }], '2026-12-15'), []);
});

test('şema 5 takvim alanlarını korur, bozuk alanlar notu düşürmez', () => {
  const note = { ...createNote('Vardiya', 'all', 'n'), date: '2026-12-16', endDate: '2026-12-17',
    event: { start: '23:00', end: '02:00' }, color: groupColors[1], location: 'İzmir', remindBefore: 0,
    repeat: { freq: 'week', interval: 2, days: [3], count: 15, until: null, except: ['2026-12-30'] },
    icsUid: 'vardiya@example.test' };
  const archive = makeExport([note], []);
  assert.equal(archive.schema, 5);
  assert.deepEqual(validateImport(JSON.parse(JSON.stringify(archive))).notes, [note]);
  const bad = { ...note, endDate: note.date, color: 'mavi', remindBefore: 3.4, repeat: { freq: 'hour' },
    icsUid: 2, location: 4 };
  const imported = validateImport({ ...archive, notes: [bad] });
  assert.equal(imported.skipped, 0);
  assert.equal(imported.notes[0].location, '');
  for (const key of ['endDate', 'event', 'color', 'remindBefore', 'repeat', 'icsUid']) {
    assert.equal(imported.notes[0][key], null, key);
  }
});

test('dayEvents yalnız o günün etkinliklerini saat sırasıyla verir', () => {
  const make = (id, date, event) => ({ ...createNote(id, 'all', id), date, event });
  const notes = [
    make('b', '2026-12-14', { start: '14:00', end: '15:00' }),
    make('a', '2026-12-14', { start: '09:00', end: '10:00' }),
    make('c', '2026-12-15', { start: '08:00', end: '09:00' }),
    make('d', '2026-12-14', null),
    make('e', '2026-12-14', { start: '12:00', end: '11:00' }),
  ];
  assert.deepEqual(dayEvents(notes, '2026-12-14').map(note => note.id), ['a', 'b']);
});

test('layoutColumns çakışanları yan yana koyar, ayrı kümeleri tam genişlikte bırakır', () => {
  const placed = layoutColumns([
    { id: 1, start: 540, end: 600 },
    { id: 2, start: 570, end: 630 },
    { id: 3, start: 600, end: 660 },
    { id: 4, start: 720, end: 780 },
  ]);
  const byId = Object.fromEntries(placed.map(item => [item.id, item]));
  assert.equal(byId[1].column, 0);
  assert.equal(byId[2].column, 1);
  assert.equal(byId[3].column, 0);
  assert.equal(byId[1].columns, 2);
  assert.equal(byId[3].columns, 2);
  assert.equal(byId[4].column, 0);
  assert.equal(byId[4].columns, 1);
});

test('hourRange boş günde 08–22, taşan etkinlikte genişler', () => {
  assert.deepEqual(hourRange([]), [8, 22]);
  assert.deepEqual(hourRange([{ start: 6 * 60 + 30, end: 7 * 60 }, { start: 22 * 60, end: 23 * 60 + 15 }]), [6, 24]);
});

test('etkinlik yedekten geri gelir; tarihsiz etkinlik düşer', () => {
  const dated = { ...createNote('Toplantı', 'all', 'n1'), date: '2026-12-14', event: { start: '09:00', end: '10:00' } };
  const undated = { ...createNote('Tarihsiz', 'all', 'n2'), event: { start: '09:00', end: '10:00' } };
  const exported = makeExport([dated, undated], []);
  assert.deepEqual(exported.notes[0].event, { start: '09:00', end: '10:00' });
  assert.equal(exported.notes[1].event, null);
  const imported = validateImport(JSON.parse(JSON.stringify({ ...exported, notes: [{ ...exported.notes[0] }, { ...exported.notes[1], event: { start: '09:00', end: '10:00' } }] })));
  assert.deepEqual(imported.notes.find(note => note.id === 'n1').event, { start: '09:00', end: '10:00' });
  assert.equal(imported.notes.find(note => note.id === 'n2').event, null);
});

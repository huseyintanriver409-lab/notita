import assert from 'node:assert/strict';
import test from 'node:test';
import { buildRange, layoutBars, monday, spanFields, weekNumber, weekOffset, weekRows } from '../js/calendar-data.js?v=51';
import { createNote } from '../js/model.js?v=51';

const row = (id, more) => ({ ...createNote(id, 'all', id), createdAt: '2026-11-01T09:00:00.000Z', updatedAt: '2026-11-01T09:00:00.000Z', ...more });
const build = (notes, from, to, options = {}) => buildRange({ notes, groups: new Map([['g', { id: 'g', name: 'İş', color: '#1F4FE0' }]]), routines: [], checks: [] }, from, to, { hidden: [], holidays: false, ...options });

test('hafta pazartesi başlar, ISO hafta numarası yıl sınırında doğrudur', () => {
  assert.equal(monday('2026-12-20'), '2026-12-14');
  assert.equal(monday('2026-12-14'), '2026-12-14');
  assert.deepEqual(['2026-12-31', '2027-01-03', '2027-01-04', '2024-12-30'].map(weekNumber), [53, 53, 1, 1]);
});

test('gece yarısını geçen etkinlik iki güne bölünür, 24 saati aşan şeride çıkar', () => {
  const range = build([
    row('tren', { date: '2026-12-15', endDate: '2026-12-16', event: { start: '23:00', end: '02:00' } }),
    row('nobet', { date: '2026-12-14', endDate: '2026-12-16', event: { start: '08:00', end: '09:00' } }),
  ], '2026-12-14', '2026-12-20');
  const parts = day => range.days.get(day).segments.map(part => [part.start, part.end]);
  assert.deepEqual(parts('2026-12-15'), [[1380, 1440]]);
  assert.deepEqual(parts('2026-12-16'), [[0, 120]]);
  assert.deepEqual(range.bars.map(bar => bar.note.id), ['nobet']);
});

test('gizlenen grup görünmez, tekrar her güne düşer, atlanan gün boş kalır', () => {
  const repeat = { freq: 'day', interval: 1, days: [], until: null, count: null, except: ['2026-12-16'] };
  const notes = [row('spor', { date: '2026-12-14', event: { start: '07:00', end: '08:00' }, repeat }), row('is', { groupId: 'g', date: '2026-12-14', event: { start: '09:00', end: '10:00' } })];
  const count = range => [...range.days.values()].map(day => day.segments.length);
  assert.deepEqual(count(build(notes, '2026-12-14', '2026-12-17')), [2, 1, 0, 1]);
  assert.deepEqual(count(build(notes, '2026-12-14', '2026-12-17', { hidden: ['g'] })), [1, 1, 0, 1]);
});

test('çakışan şeritler ayrı satıra iner', () => {
  const range = build([
    row('a', { date: '2026-12-14', endDate: '2026-12-16' }), row('b', { date: '2026-12-15', endDate: '2026-12-17' }), row('c', { date: '2026-12-17', endDate: '2026-12-18' }),
  ], '2026-12-14', '2026-12-20');
  const bars = layoutBars(range.bars, [...range.days.keys()]);
  assert.deepEqual(bars.map(bar => [bar.item.note.id, bar.row, bar.column, bar.span]), [['a', 0, 0, 3], ['b', 1, 1, 3], ['c', 0, 3, 2]]);
});

test('dakikalar gün sınırını aşınca tarih ve bitiş günü birlikte hesaplanır', () => {
  assert.deepEqual(spanFields('2026-12-15', 1380, 1560), { date: '2026-12-15', endDate: '2026-12-16', event: { start: '23:00', end: '02:00' } });
  assert.deepEqual(spanFields('2026-12-15', -60, 30), { date: '2026-12-14', endDate: '2026-12-15', event: { start: '23:00', end: '00:30' } });
  assert.deepEqual(spanFields('2026-12-15', 600, 660), { date: '2026-12-15', endDate: null, event: { start: '10:00', end: '11:00' } });
});

test('haftanın ilk günü seçilebilir', () => {
  assert.deepEqual([1, 0, 6].map(first => weekOffset('2026-12-20', first)), [6, 0, 1]);
});

test('ayda çok günlü kayıt hafta boyunca aynı satırda kalır, sığmayan sayıya döner', () => {
  const keys = Array.from({ length: 7 }, (_, i) => `2026-12-${14 + i}`);
  const timed = (id, day, start) => row(id, { date: day, event: { start, end: '23:00' } });
  const rows = weekRows(build([
    row('gezi', { date: '2026-12-14', endDate: '2026-12-17' }), row('izin', { date: '2026-12-15', endDate: '2026-12-16' }),
    timed('a', '2026-12-14', '08:00'), timed('b', '2026-12-15', '09:00'), timed('c', '2026-12-16', '08:00'), timed('d', '2026-12-16', '09:00'), timed('e', '2026-12-17', '10:00'),
  ], keys[0], keys[6]), keys);
  const names = key => rows.get(key).rows.map(entry => entry && (entry.bar?.item ?? entry.block.item).note.id);
  assert.deepEqual(names('2026-12-14'), ['gezi', 'a']);
  assert.deepEqual(names('2026-12-15'), ['gezi', 'izin', 'b']);
  assert.deepEqual([names('2026-12-16'), rows.get('2026-12-16').more], [['gezi', 'izin'], 2]);
  assert.deepEqual(names('2026-12-17'), ['gezi', 'e']);
  assert.deepEqual(rows.get('2026-12-20'), { rows: [], more: 0 });
});

test('gün notu ve görev aynı yoldan tüm gün şeridine düşer, görev alanı korunur', () => {
  const range = build([row('yemek', { date: '2026-12-14' }), row('odev', { date: '2026-12-14', task: ['2026-12-14'] })], '2026-12-14', '2026-12-14');
  assert.deepEqual(range.bars.map(bar => [bar.note.id, bar.note.task]), [['yemek', null], ['odev', ['2026-12-14']]]);
});

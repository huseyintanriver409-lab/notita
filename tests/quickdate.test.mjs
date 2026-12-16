import test from 'node:test';
import assert from 'node:assert/strict';
import { parseQuick } from '../js/quickdate.js';

const parse = text => parseQuick(text, '2026-12-16', '12:30');

test('Türkçe tarihler ve ekler başlıktan ayrılır', () => {
  for (const [phrase, date] of [
    ['bugün', '2026-12-16'], ['YARIN', '2026-12-17'], ['ÖBÜR GÜN', '2026-12-18'],
    ['haftaya', '2026-12-23'], ['bu salı', '2026-12-15'], ['gelecek CUMA', '2026-12-25'],
    ['SALIYA', '2026-12-22'], ["12 Ocak’ta", '2027-01-12'], ['12.01', '2027-01-12'],
    ['12 ocak 2027', '2027-01-12'], ['3 gün sonra', '2026-12-19'],
  ]) {
    const result = parse(phrase + ' İpek ile görüş');
    assert.equal(result?.date, date, phrase);
    assert.equal(result?.title, 'İpek ile görüş');
    assert.ok(result.label);
  }
});

test('saat, açık aralık ve akşam saati', () => {
  for (const [time, start, end] of [
    ['15:00', '15:00', '16:00'], ['15.30', '15:30', '16:30'], ['12.01', '12:01', '13:01'],
    ['saat 12.01', '12:01', '13:01'],
    ["saat 3'te", '03:00', '04:00'], ["8’de", '08:00', '09:00'],
    ["15:00'te", '15:00', '16:00'], ['akşam 8', '20:00', '21:00'],
    ['14-16', '14:00', '16:00'], ['14:00–15:30', '14:00', '15:30'],
  ]) {
    const result = parse('yarın ' + time + ' dişçi');
    assert.deepEqual(result?.event, { start, end }, time);
    assert.equal(result.title, 'dişçi');
  }
  assert.equal(parse("8'de dişçi").date, '2026-12-17');
});

test('tekrarın başlangıç günü ve kuralı', () => {
  for (const [phrase, freq, date, days] of [
    ['her gün', 'day', '2026-12-16', []], ['HER SALI', 'week', '2026-12-22', [2]],
    ['her ay', 'month', '2026-12-16', []], ['her yıl', 'year', '2026-12-16', []],
    ['HAFTA İÇİ', 'week', '2026-12-16', [1, 2, 3, 4, 5]],
  ]) {
    const result = parse(phrase + ' çalış');
    assert.equal(result.date, date);
    assert.deepEqual(result.repeat, { freq, interval: 1, days, until: null, count: null, except: [] });
  }
});

test('belirsiz, bozuk ya da çelişkili girdide öneri yok', () => {
  for (const text of ['5 elma', '3 kişi', 'yarınki toplantı', '31 şubat', 'yarın bugün',
    '15:80 kahve', '16-14', '3.14.15', 'salıncak', '15:00 16:00',
    '14-16 kişi', '15.30 TL', '12.01 lira']) assert.equal(parse(text), null, text);
});

test('takvim günü hesabı saat geçişleri ve yıl sınırında ilerler', () => {
  assert.equal(parseQuick('öbür gün', '2026-03-28').date, '2026-03-30');
  assert.equal(parseQuick('yarın', '2026-10-25').date, '2026-10-26');
  assert.equal(parseQuick('yarın', '2026-12-31').date, '2027-01-01');
});

test('tek başına sayı aralığı ve cümle içindeki noktalı sayı tarih sanılmaz, satırlar korunur', () => {
  for (const text of ['5-6 elma al', 'Python 3.10 öğren']) assert.equal(parse(text), null, text);
  assert.equal(parse('3.10 dişçi')?.date, '2027-10-03');
  assert.equal(parse('yarın 5-6 ders')?.event.start, '05:00');
  assert.equal(parse('yarın sayfa 5-6 oku')?.event, null);
  assert.equal(parse('konu yarın toplantı')?.date, '2026-12-17');
  assert.equal(parse('yarın 15:00 dişçi\nröntgen  getir')?.title, 'dişçi\nröntgen getir');
});

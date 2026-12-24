import assert from 'node:assert/strict';
import test from 'node:test';
import { holidaysFor } from '../js/holidays.js?v=46';

test('dini bayramlar doğrulanmış tarihlerde, süreleri ve arifeleriyle çıkar', () => {
  const on = (year, date) => holidaysFor(year).filter(day => day.date === date).map(day => day.name);
  assert.deepEqual(on(2026, '2026-03-19'), ['Ramazan Bayramı arifesi']);
  assert.deepEqual(on(2026, '2026-03-22'), ['Ramazan Bayramı 3. gün']);
  assert.deepEqual(on(2026, '2026-05-30'), ['Kurban Bayramı 4. gün']);
  assert.deepEqual(on(2027, '2027-05-19'), ["Atatürk'ü Anma, Gençlik ve Spor Bayramı", 'Kurban Bayramı 4. gün']);
  assert.equal(holidaysFor(2027).filter(day => day.half).length, 3);
});

test('tabloda olmayan yılda yalnız sabit tatiller gösterilir', () => {
  assert.deepEqual(holidaysFor(2040).map(day => day.date.slice(5)),
    ['01-01', '04-23', '05-01', '05-19', '07-15', '08-30', '10-28', '10-29']);
});

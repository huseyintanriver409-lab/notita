import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { finishedAt, localDayKey } from '../js/model.js?v=51';
import { readSort, settle, showFirst, sortWorks } from '../js/sort.js?v=51';

const rows = [
  { title: 'Zodiac', score: 70, added: '2026-01-01', finished: '2026-03-01' },
  { title: 'Çağrı', score: null, added: '2026-01-02', finished: null },
  { title: 'Cars 10', score: 90, added: '2026-01-03', finished: null },
  { title: 'cars 2', score: 70, added: '2026-01-04', finished: '2026-02-01' },
  { title: 'İklimler', score: null, added: '2026-01-05', finished: '2026-04-01' },
];
const names = (by, down) => sortWorks(rows, { by, down }, row => row).map(row => row.title);

test('sıralama: ad Türkçe ve sayıya duyarlı, değeri olmayan iki yönde de sonda, eşitlikte yeni önce', () => {
  assert.deepEqual(names('title', false), ['cars 2', 'Cars 10', 'Çağrı', 'İklimler', 'Zodiac']);
  assert.deepEqual(names('score', true), ['Cars 10', 'cars 2', 'Zodiac', 'İklimler', 'Çağrı']);
  assert.deepEqual(names('score', false), ['cars 2', 'Zodiac', 'Cars 10', 'İklimler', 'Çağrı']);
  assert.deepEqual(names('finished', true), ['İklimler', 'Zodiac', 'cars 2', 'Cars 10', 'Çağrı']);
  assert.deepEqual(names('added', true), ['İklimler', 'cars 2', 'Cars 10', 'Çağrı', 'Zodiac']);
});

test('bitirme günü: değişmeyen gün saatini korur, geçmiş gün yerel öğlen, bitmemişte boş', () => {
  const note = { status: 'done', doneAt: '2026-12-01T18:20:00.000Z' };
  const now = new Date('2026-12-24T15:00:00');
  assert.equal(finishedAt(note, 'done', localDayKey(note.doneAt), now), note.doneAt);
  assert.equal(finishedAt(note, 'done', '2025-07-03', now), new Date('2025-07-03T12:00:00').toISOString());
  assert.equal(finishedAt(note, 'done', '2026-12-24', now), now.toISOString());
  for (const [status, day] of [['todo', '2026-12-01'], ['done', ''], ['done', '2026-02-30']]) assert.equal(finishedAt(note, status, day, now), null);
});

test('kayıtlı sıralama bozuksa eklenme tarihine döner', () => {
  assert.deepEqual(readSort('score:up'), { by: 'score', down: false });
  for (const bad of [null, '', 'x:down', '__proto__:down', 5]) assert.deepEqual(readSort(bad), { by: 'added', down: true });
});

test('Ayarlar’daki sürüm yayın sürümüyle aynıdır', async () => {
  const read = file => readFile(new URL('../' + file, import.meta.url), 'utf8');
  const [, cache] = (await read('sw.js')).match(/notita-v(\d+)/);
  const [, shown] = (await read('index.html')).match(/id="app-version">1\.(\d+)</);
  assert.equal(shown, cache);
});

test('sıralama: az önce eklenen başta durur, en son eklenen önce; sonra yerine geçer', () => {
  const list = rows.map(row => ({ ...row, id: row.title }));
  const order = () => sortWorks(list, { by: 'score', down: true }, row => row).map(row => row.title);
  showFirst('Çağrı'); showFirst('Zodiac');
  assert.deepEqual(order(), ['Zodiac', 'Çağrı', 'Cars 10', 'cars 2', 'İklimler']);
  settle();
  assert.deepEqual(order(), ['Cars 10', 'cars 2', 'Zodiac', 'İklimler', 'Çağrı']);
});

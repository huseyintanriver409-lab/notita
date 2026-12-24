import assert from 'node:assert/strict';
import { test } from 'node:test';
import { averageScore, itemKey, kindInfo, makeIndex, ownWorks, pickRandom, sameWork, snapshot, unfinished, workKey } from '../js/friends-core.js?v=48';
import { setKinds } from '../js/kinds.js?v=48';
import { createNote } from '../js/model.js?v=48';

const at = '2026-12-01T10:00:00.000Z';
const secret = 'GIZLI-';
// Her alanı gizli metin taşıyan kayıt: yalnız ad, tür, durum ve puan çıkabilir.
const loaded = (id, kind, title, over = {}) => ({
  ...createNote(title, 'film', id), id, kind, title, createdAt: at, updatedAt: at, status: 'done', score: 87, progress: 41,
  text: secret + 'metin', review: secret + 'elestiri', url: 'https://' + secret + 'link.example/', source: 'web', location: secret + 'yer',
  groupId: secret + 'takvim', date: '2026-12-24', event: { start: '21:07', end: '23:08' }, remindAt: '2026-12-24T20:09', doneAt: '2026-11-11T11:11:11.000Z',
  cover: 'data:image/webp;base64,R0laTEk=', icsUid: secret + 'uid', yeniAlan: secret + 'gelecek', ...over,
});

test('eser olmayan hiçbir kayıt ve hiçbir kişisel alan gönderilmez', async () => {
  setKinds([
    { id: 'k-gunluk', name: secret + 'Günlük', icon: 'heart', area: 'notes', verb: 'izle' },
    { id: 'k-bosgrup', name: secret + 'kullanılmayan tür', icon: 'heart', area: 'library', verb: 'izle' },
    { id: 'k-kisa', name: 'Kısa film', icon: 'ticket', area: 'library', verb: 'izle', createdAt: at, updatedAt: at, extra: secret },
  ]);
  const notes = [
    ...['not', 'link', 'tarif', 'k-gunluk', 'k-tanimsiz', 'opera'].map((kind, i) => loaded('n' + i, kind, secret + kind)),
    loaded('gorev', 'not', secret + 'görev', { task: [] }),
    loaded('gelen', 'film', secret + 'gelen kutusu', { inbox: true }),
    loaded('adsiz', 'film', '  '),
    loaded('film-1', 'film', 'Solaris (1972)'),
    loaded('kisa-1', 'k-kisa', 'La Jetée', { status: 'todo', score: null }),
  ];
  const works = await ownWorks(notes);
  const body = snapshot(works);
  const text = JSON.stringify(body);
  assert.deepEqual(body.works, [
    { k: await workKey('kisa-1'), title: 'La Jetée', kind: 'k-kisa', status: 'todo', score: null },
    { k: await workKey('film-1'), title: 'Solaris (1972)', kind: 'film', status: 'done', score: 87 },
  ]);
  assert.deepEqual(body.kinds, [{ id: 'k-kisa', name: 'Kısa film', icon: 'ticket', verb: 'izle' }]);
  for (const word of ['GIZLI', 'data:', '2026-', '21:07', 'film-1', 'kisa-1', '41']) assert.ok(!text.replace(/"k":"[^"]+"/g, '').includes(word), word);
  assert.match(body.works[0].k, /^[a-f0-9]{16}$/);
});

test('eleştiri yalnız açılınca, gizli eser hiç gitmez', async () => {
  setKinds([]);
  const works = await ownWorks([loaded('a', 'film', 'Bir'), loaded('b', 'kitap', 'İki')]);
  assert.ok(!JSON.stringify(snapshot(works, { hidden: [await workKey('a')] })).includes('Bir'));
  const open = snapshot(works, { reviews: true });
  assert.deepEqual(open.works.map(work => work.review), [secret + 'elestiri', secret + 'elestiri']);
  assert.ok(!JSON.stringify(open).includes('metin'));
});

const parsed = title => {
  const entries = [];
  const index = makeIndex([{ k: 'x', title, kind: 'film' }]);
  return other => { entries.push(other); return index.find(other, 'film') !== null; };
};

test('aynı eser farklı yazılınca tanınır, benzer adlar birleşmez', () => {
  setKinds([]);
  const yes = [["Pan'ın Labirenti (El laberinto del fauno)", 'El Laberinto del Fauno'], ['Yüzüklerin Efendisi', 'yüzüklerin efendisi'],
    ['Solaris (1972)', 'Solaris'], ['WALL·E', 'Wall E'], ['Aşk (Amour) (2012)', 'Amour'], ['IŞIK', 'ışık']];
  const no = [["Pan'ın Labirenti", "Pan's Labyrinth"], ['Solaris (1972)', 'Solaris (2002)'], ['Dark (2. sezon)', 'Elite (2. sezon)'],
    ['Dark (2. sezon)', 'Dark'], ['Alien', 'Aliens'], ['Rocky II', 'Rocky III'], ['Up (Animasyon)', 'Coco (Animasyon)'], ['!!!', '???']];
  for (const [a, b] of yes) assert.ok(parsed(a)(b) && parsed(b)(a), `${a} = ${b}`);
  for (const [a, b] of no) assert.ok(!parsed(a)(b) && !parsed(b)(a), `${a} ≠ ${b}`);
  assert.equal(sameWork({ base: '', others: [], full: '' }, { base: '', others: [], full: '' }), false);
});

test('birden çok aday varsa yalnız tam aynı ad eşleşir; tür de tutmalıdır', () => {
  setKinds([]);
  const index = makeIndex([{ k: '1', title: 'Dune (1984)', kind: 'film' }, { k: '2', title: 'Dune (2021)', kind: 'film' }, { k: '3', title: 'Dune', kind: 'kitap' }]);
  assert.equal(index.find('Dune', 'film'), null);
  assert.equal(index.find('Dune (2021)', 'film').k, '2');
  assert.equal(index.find('Dune', 'kitap').k, '3');
  assert.equal(index.find('Dune', 'dizi'), null);
});

test('kişinin kendi türü adıyla eşleşir, tanımı temizlenir', () => {
  setKinds([{ id: 'k-1', name: 'Kısa Film', icon: 'ticket', area: 'library', verb: 'izle' }]);
  const theirs = [{ id: 'k-2', name: 'kısa film', icon: '<img>', verb: 'yok' }];
  const index = makeIndex([{ k: 'a', title: 'La Jetée', kind: 'k-2' }], theirs);
  assert.equal(index.find('La Jetee', 'k-1', [{ id: 'k-1', name: 'Kısa Film', icon: 'ticket', verb: 'izle' }])?.k, 'a');
  const info = kindInfo('k-2', theirs);
  assert.deepEqual([info.icon, info.custom.verb], ['tag', 'izle']);
  assert.equal(kindInfo('film', [{ id: 'film', name: 'Sahte', icon: 'tag', verb: 'oku' }]).name, 'Film');
  assert.equal(itemKey('film', "Pan'ın"), 'film|panin');
});

test('rastgele havuzda bitirilen yok, turda aynı eser yinelenmez', () => {
  const rows = [['a', null, 'done'], ['b', 'todo', null], ['c', null, null], ['d', 'done', 'done'], ['e', 'todo', 'todo']]
    .map(([id, ...states]) => ({ id, people: states.map(status => ({ work: status && { status } })) }));
  const pool = unfinished(rows);
  assert.deepEqual(pool.map(row => row.id), ['b', 'c', 'e']);
  const seen = new Set();
  const picked = [0.99, 0.5, 0, 0.3].map(value => pickRandom(pool, seen, () => value)?.id);
  assert.deepEqual([...picked.slice(0, 3)].sort(), ['b', 'c', 'e']);
  assert.equal(picked[3], undefined);
  assert.equal(pickRandom([], new Set()), null);
});

test('ortalama: puansız sayılmaz, en az iki puan gerekir, tek ondalığa yuvarlanır', () => {
  const people = (...scores) => scores.map(score => ({ work: score === undefined ? null : { score } }));
  assert.equal(averageScore(people(50, 81)), 65.5);
  assert.equal(averageScore(people(77, 78, 78, 78)), 77.8);
  assert.equal(averageScore(people(70, 70, 71)), 70.3);
  assert.equal(averageScore(people(90, null, undefined, 60)), 75);
  assert.equal(averageScore(people(90, null)), null);
  assert.equal(averageScore([]), null);
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { batched, coverQueries, matchCover, matchManga, pagesByTitle, parseAniList, parseOpenLibrary, parseTVMaze, parseWikipedia } from '../js/covers.js?v=47';
import { archivesEqual, mergeArchives, normalizeCover } from '../js/model.js?v=47';
import { validateImport } from '../js/backup.js?v=47';

const al = 'https://s4.anilist.co/a.jpg';
const wiki = (id, title, description, extra = {}) => ({ [id]: { index: id, title, description,
  thumbnail: { source: `https://upload.wikimedia.org/${id}.jpg`, width: 250, height: 370 }, ...extra } });

test('cover queries split alternative names and the year', () => {
  assert.deepEqual(coverQueries("Pan'ın Labirenti (El laberinto del fauno)"),
    { names: ["Pan'ın Labirenti", 'El laberinto del fauno'], year: null });
  assert.deepEqual(coverQueries('Zama (2017)'), { names: ['Zama'], year: 2017 });
  assert.equal(coverQueries('Ran (Akira Kurosawa)').names[0], 'Ran');
  assert.deepEqual(coverQueries(''), { names: [], year: null });
});

test('parsers keep only titled works with an allowed portrait cover', () => {
  const media = (romaji, url) => ({ title: { romaji, english: null, native: null }, synonyms: ['Diğer'], popularity: 9,
    startDate: { year: 1998 }, coverImage: { extraLarge: url } });
  assert.deepEqual(parseAniList({ data: { Page: { media: [media('Lain', al), media('Kötü', 'https://evil.example/a.jpg')] } } }),
    [{ title: 'Lain', names: ['Lain', 'Diğer'], url: al, year: 1998, popularity: 9 }]);
  assert.equal(parseTVMaze([{ show: { name: 'Dark', premiered: '2017-12-01', image: { medium: 'https://static.tvmaze.com/a.jpg' } } },
    { show: { name: 'Resimsiz', image: null } }])[0].year, 2017);
  assert.equal(parseTVMaze([{ show: { name: 'Resimsiz', image: null } }]).length, 0);
  assert.equal(parseOpenLibrary({ docs: [{ title: 'Dune', cover_i: 5 }, { title: 'Dune', cover_i: -1 }] }).length, 1);
  const pages = { ...wiki(1, 'Ran (film)', '1985 film by Akira Kurosawa'), ...wiki(2, 'Akira Kurosawa', 'Japanese filmmaker'),
    ...wiki(3, 'Yatay', '2000 film', { thumbnail: { source: 'https://upload.wikimedia.org/3.jpg', width: 400, height: 200 } }) };
  assert.deepEqual(parseWikipedia({ query: { pages } }).map(row => [row.title, row.year]), [['Ran', 1985]]);
  assert.deepEqual(parseWikipedia({}), []);
  assert.equal(parseWikipedia({ query: { pages: wiki(1, 'Blossoms Shanghai', '2023 Chinese TV series') } }, true).length, 1);
});

test('redirects and the Turkish page name identify translated films', () => {
  const rows = parseWikipedia({ query: { pages: wiki(1, 'Dry Summer', '1963 film', {
    redirects: [{ title: 'Susuz Yaz (film)' }], langlinks: [{ lang: 'tr', '*': 'Susuz Yaz (film, 1963)' }] }) } });
  assert.equal(matchCover(coverQueries('Susuz Yaz'), rows).title, 'Dry Summer');
});

test('only a confident match is used', () => {
  const row = (title, year, n, extra) => ({ title, names: [title], year, url: al + n, ...extra });
  const pick = (title, ...rows) => matchCover(coverQueries(title), rows)?.url ?? null;
  assert.equal(pick('PERFECT blue', row('Perfect Blue', 1998, 1)), al + 1);
  assert.equal(pick('Işık', row('IŞIK', 2000, 1)), al + 1);
  assert.equal(pick('Zama (2017)', row('Zama', 1990, 1)), null);
  assert.equal(pick('Zama (2017)', row('Zama', null, 1)), null);
  assert.equal(pick('Zama (2017)', row('Zama', 2018, 1)), al + 1);
  assert.equal(pick('Ran', row('Ran Away', 1985, 1)), null);
  assert.equal(pick('Dersu Uzala', row('Dersu Uzala', 1975, 1), row('Dersu Uzala', 1961, 2)), null);
  assert.equal(pick('Paprika', row('Paprika', 2019, 1, { popularity: 10 }), row('Paprika', 2006, 2, { popularity: 900 })), al + 2);
  assert.equal(pick('Paprika', row('Paprika', 2019, 1, { popularity: 500 }), row('Paprika', 2006, 2, { popularity: 900 })), null);
  assert.equal(pick('Dune', row('Dune', 1965, 1, { author: 'H' }), row('Dune', 1990, 2, { author: 'H' })), al + 1);
  assert.equal(pick('', row('Dune', 1965, 1)), null);
});

test('a manga filed as a book must match every name and be well known', () => {
  const rows = popularity => [{ title: 'Aku no Hana', names: ['Aku no Hana', 'The Flowers of Evil'], url: al, year: 2009, popularity }];
  assert.equal(matchManga(coverQueries('Aku no Hana (The Flowers of Evil)'), rows(9000))?.url, al);
  assert.equal(matchManga(coverQueries('The Flowers of Evil (Kötülük Çiçekleri)'), rows(9000)), null);
  assert.equal(matchManga(coverQueries('Aku no Hana'), rows(10)), null);
});

test('cover values accept only known https hosts', () => {
  assert.equal(normalizeCover('none'), 'none');
  assert.equal(normalizeCover(al), al);
  const own = 'data:image/webp;base64,UklGRg==';
  assert.equal(normalizeCover(own), own);
  for (const bad of ['data:image/svg+xml;base64,PHN2Zz4=', 'data:text/html;base64,PHA+', 'data:image/webp;base64,a"onerror=x',
    'data:image/jpeg;base64,' + 'A'.repeat(150000)]) assert.equal(normalizeCover(bad), null, bad.slice(0, 40));
  for (const bad of [undefined, null, 5, '', 'http://s4.anilist.co/a.jpg', 'https://evil.example/a.jpg',
    'https://s4.anilist.co.evil.example/a', 'https://u:p@s4.anilist.co/a', 'https://s4.anilist.co:8443/a', 'javascript:alert(1)']) {
    assert.equal(normalizeCover(bad), null, String(bad));
  }
});

test('cover survives merge and import, and a missing field equals automatic', () => {
  const at = '2026-12-16T09:00:00.000Z';
  const note = { id: 'n', kind: 'film', title: 'Ran', text: '', createdAt: at, updatedAt: at };
  const archive = row => ({ notes: [row], groups: [], routines: [], checks: [], kinds: [], deleted: [] });
  assert.ok(archivesEqual(archive(note), archive({ ...note, cover: null })));
  assert.ok(!archivesEqual(archive(note), archive({ ...note, cover: 'none' })));
  const later = { ...note, cover: al, updatedAt: '2026-12-16T10:00:00.000Z' };
  assert.equal(mergeArchives(archive(note), archive(later), new Date('2026-12-17')).notes[0].cover, al);
  const read = cover => validateImport({ app: 'notita', schema: 5, ...archive({ ...note, cover }) }).notes[0].cover;
  assert.equal(read(al), al);
  assert.equal(read('data:image/webp;base64,UklGRg=='), 'data:image/webp;base64,UklGRg==');
  assert.equal(read('https://evil.example/a.jpg'), null);
  assert.equal(read(undefined), null);
});

test('Commons posters keep a known address, landscape posters count only for films', () => {
  const page = (source, width = 250, height = 370) => ({ query: { pages: wiki(1, 'Solaris', '1972 film', { thumbnail: { source, width, height } }) } });
  assert.equal(parseWikipedia(page('https://thumb.wikimedia.org/wikipedia/commons/thumb/6/62/J.jpg/500px-J.jpg?utm_source=en'))[0].url,
    'https://upload.wikimedia.org/wikipedia/commons/thumb/6/62/J.jpg/500px-J.jpg');
  assert.equal(parseWikipedia(page('https://thumb.wikimedia.org.evil.example/a.jpg')).length, 0);
  assert.equal(parseWikipedia(page('https://upload.wikimedia.org/a.jpg', 370, 278)).length, 1);
  assert.equal(parseWikipedia({ query: { pages: wiki(1, 'X', 'TV series', { thumbnail: { source: 'https://upload.wikimedia.org/a.jpg', width: 370, height: 278 } }) } }, true).length, 0);
});

test('pages asked by title follow redirects and skip missing ones', () => {
  const query = { redirects: [{ from: 'Susuz Yaz', to: 'Dry Summer' }], pages: { 1: { title: 'Dry Summer', description: '1963 film' }, '-1': { title: 'Yok', missing: '' } } };
  assert.deepEqual(pagesByTitle(query, ['Susuz Yaz', 'Yok']).map(page => [page.title, page.redirects[0].title]), [['Dry Summer', 'Susuz Yaz']]);
  assert.deepEqual(pagesByTitle(undefined, ['X']), []);
});

test('a translated edition identifies the book, same-title authors need a clear lead', () => {
  const doc = (title, author, edition_count, cover, edition) => ({ title, author_name: [author], edition_count, cover_i: cover, editions: { docs: [edition ?? { title, cover_i: cover }] } });
  const pick = (title, ...docs) => matchCover(coverQueries(title), parseOpenLibrary({ docs }))?.url.match(/\d+/)[0] ?? null;
  assert.equal(pick('Beden Kayıt Tutar', doc('The Body Keeps the Score', 'Bessel van der Kolk', 20, 1, { title: 'Beden Kayıt Tutar', cover_i: 2 })), '2');
  assert.equal(pick('Beden Kayıt Tutar', doc('The Body Keeps the Score', 'B. Kolk', 20, 1)), null);
  assert.equal(pick('Beasts, Men and Gods', doc('Beasts, men and gods', 'Ferdynand Ossendowski', 11, 1), doc('Beasts, Men and Gods', 'Ferdinand Ossendowski', 23, 2)), '1');
  assert.equal(pick('The Conscious Mind', doc('The Conscious Mind', 'David Chalmers', 3, 1), doc('The Conscious Mind', 'Zoltan Torey', 5, 2)), null);
  assert.equal(pick('Meditasyonlar', doc('Meditasyonlar', 'Rene Descartes', 3, 1), doc('Meditasyonlar', 'J.Krishnamurti', 1, 2)), null);
});

test('searches made together share one request, a failure reaches each of them', async () => {
  const calls = [];
  const ask = batched(2, async items => { calls.push(items); if (items.includes('kötü')) throw new Error('olmadı'); return items.map(item => item + '!'); }, 1);
  const on = () => true;
  assert.deepEqual(await Promise.all([ask('a', on), ask('b', on), ask('c', on)]), ['a!', 'b!', 'c!']);
  assert.deepEqual(calls, [['a', 'b'], ['c']]);
  const answers = await Promise.allSettled([ask('kötü', on), ask('d', on)]);
  assert.deepEqual(answers.map(answer => answer.status), ['rejected', 'rejected']);
});

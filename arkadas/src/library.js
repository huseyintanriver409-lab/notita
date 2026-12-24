import { check, custom, found, kind, name, now, object, ok, room, trusted } from './common.js';

function validKey(key) {
  return typeof key === 'string' && /^[a-f0-9]{16}$/.test(key);
}

function publication({ works, kinds }) {
  check(Array.isArray(works) && works.length <= 5000 && Array.isArray(kinds) && kinds.length <= 100);
  const seen = new Set();
  return {
    works: works.map(row => {
      check(object(row));
      const { k, status, score, review } = row;
      check(validKey(k) && !seen.has(k) && ['todo', 'done', null].includes(status));
      seen.add(k);
      check(score === null || (Number.isInteger(score) && score >= 1 && score <= 100));
      check(review === undefined || (typeof review === 'string' && [...review].length <= 5000));
      return { k, title: name(row.title, 300), kind: kind(row.kind), status, score, review };
    }),
    kinds: kinds.map(row => ({ ...custom(row), id: kind(row.id) })),
  };
}

export async function readLibrary({ sql }, id) {
  const row = await sql(`SELECT library FROM people WHERE id=?2 AND
    (id=${trusted} OR EXISTS(SELECT 1 FROM contacts WHERE person=${trusted} AND other=?2 AND accepted=1))`, id).first();
  found(row);
  return new Response(row.library, { headers: { 'Content-Type': 'application/json' } });
}

export async function updateLibrary({ sql, body }, publish) {
  const incoming = publish ? publication(body) : null;
  const { hide = [], show = [], reviews } = publish ? {} : body;
  const display = !publish && body.name !== undefined ? name(body.name) : null;
  check(Array.isArray(hide) && hide.every(validKey) && Array.isArray(show) && show.every(validKey));
  check(reviews === undefined || typeof reviews === 'boolean');
  // Ayarlar ve yayın aynı sürümü paylaşır. Çakışmada özgün girdiden tekrar süz.
  for (let retry = 0; retry < 24; retry++) {
    const row = await sql(`SELECT version,hidden,reviews,libraryAt,library
      FROM people WHERE id=${trusted}`).first();
    found(row);
    const hidden = new Set(JSON.parse(row.hidden));
    for (const k of show) hidden.delete(k);
    for (const k of hide) hidden.add(k);
    room(hidden.size <= 5000);
    const visible = reviews ?? Boolean(row.reviews);
    const source = incoming ?? JSON.parse(row.library);
    const works = source.works.filter(w => !hidden.has(w.k))
      .map(w => visible ? w : { ...w, review: undefined });
    const library = JSON.stringify({ works, kinds: source.kinds });
    // Aynı içerik yeni sürüm sayılmaz; iki cihaz birbirini boşuna tetiklemesin.
    const at = (row.libraryAt ? library !== row.library : publish) ? now() : row.libraryAt;
    const saved = await sql(`UPDATE people SET version=version+1,name=coalesce(?2,name),
      reviews=?3,hidden=?4,library=?5,libraryAt=?6 WHERE id=${trusted} AND version=?7 RETURNING id`,
      display, Number(visible), JSON.stringify([...hidden]), library, at, row.version).first();
    if (saved) return publish ? { libraryAt: at } : ok;
  }
  check(false, 500, 'hata');
}
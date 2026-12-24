import { check, custom, found, kind, name, now, ok, room, trusted, uuid } from './common.js';

const member = `EXISTS(SELECT 1 FROM members WHERE list=?2 AND person=${trusted})`;
const owner = `EXISTS(SELECT 1 FROM lists WHERE id=?2 AND owner=${trusted})`;
const friend = `EXISTS(SELECT 1 FROM contacts WHERE person=${trusted} AND other=?3 AND accepted=1)`;

function fold(title) {
  return title.normalize('NFKD').toLowerCase().replaceAll('ı', 'i')
    .replace(/[\p{M}'’‘ʼ]/gu, '').replace(/[\p{P}\s]+/gu, ' ').trim() || title;
}

export async function createList({ db, sql, body }) {
  const id = uuid(), title = name(body.name, 60);
  check(Array.isArray(body.members) && body.members.every(v => typeof v === 'string'));
  const members = [...new Set(body.members)];
  room(members.length < 20);
  const ids = JSON.stringify(members);
  const valid = `${trusted} IS NOT NULL AND NOT EXISTS(
    SELECT 1 FROM json_each(?2) j WHERE NOT EXISTS(
      SELECT 1 FROM contacts WHERE person=${trusted} AND other=j.value AND accepted=1))`;
  const [access, inserted] = await db.batch([
    sql(`SELECT ${valid} AS allowed`, ids),
    sql(`INSERT INTO lists(id,owner,name) SELECT ?3,${trusted},?4 WHERE ${valid}
      AND (SELECT count(*) FROM members WHERE person=${trusted})<50
      AND NOT EXISTS(SELECT 1 FROM json_each(?2) j
        WHERE (SELECT count(*) FROM members WHERE person=j.value)>=50) RETURNING id`, ids, id, title),
    sql(`INSERT INTO members(list,person) SELECT id,owner FROM lists WHERE id=?2 AND owner=${trusted}`, id),
    sql(`INSERT INTO members(list,person) SELECT l.id,j.value FROM lists l,json_each(?3) j
      WHERE l.id=?2 AND l.owner=${trusted}`, id, ids),
  ]);
  found(access.results[0].allowed);
  room(inserted.results.length);
  return Response.json({ id }, { status: 201 });
}

export async function listAction({ db, sql, body, method }, id, section, target) {
  const post = method === 'POST';
  const access = sql(`SELECT ${owner} AS creator WHERE ${member}`, id);
  if (!section && post) {
    found(await sql(`UPDATE lists SET name=?3 WHERE id=?2 AND ${member} RETURNING id`,
      id, name(body.name, 60)).first());
  } else if (!section) {
    const [result] = await db.batch([access,
      sql(`DELETE FROM items WHERE list=?2 AND ${owner}`, id),
      sql(`DELETE FROM members WHERE list=?2 AND ${owner}`, id),
      sql(`DELETE FROM lists WHERE id=?2 AND owner=${trusted}`, id),
    ]);
    found(result.results.length);
    check(result.results[0].creator, 403, 'kuran');
  } else if (section === 'members' && post) {
    check(typeof body.id === 'string');
    const [a, f, added] = await db.batch([access,
      sql(`SELECT ${friend} AS valid`, id, body.id),
      sql(`INSERT INTO members(list,person) SELECT ?2,?3 WHERE ${owner} AND ${friend}
        AND (((SELECT count(*) FROM members WHERE list=?2)<20
          AND (SELECT count(*) FROM members WHERE person=?3)<50)
          OR EXISTS(SELECT 1 FROM members WHERE list=?2 AND person=?3))
        ON CONFLICT DO UPDATE SET person=excluded.person RETURNING person`, id, body.id),
    ]);
    found(a.results.length);
    check(a.results[0].creator, 403, 'kuran');
    found(f.results[0].valid);
    room(added.results.length);
  } else if (section === 'members') {
    const [a, deleted] = await db.batch([
      sql(`SELECT owner=?3 AS removingOwner,owner=${trusted} OR ?3=${trusted} AS allowed
        FROM lists WHERE id=?2 AND ${member}`, id, target),
      sql(`DELETE FROM members WHERE list=?2 AND person=?3 AND ${member}
        AND (${owner} OR person=${trusted}) AND person<>(SELECT owner FROM lists WHERE id=?2)
        RETURNING person`, id, target),
    ]);
    const row = a.results[0];
    found(row);
    check(row.allowed, 403, 'kuran');
    check(!row.removingOwner);
    found(deleted.results.length);
  } else if (post) {
    const title = name(body.title, 300), type = kind(body.kind);
    const detail = body.custom === undefined ? null : JSON.stringify(custom(body.custom));
    const [a, item] = await db.batch([access,
      sql(`INSERT INTO items(id,list,kind,title,folded,custom,addedBy,addedAt)
        SELECT ?3,?2,?4,?5,?6,?7,${trusted},?8 WHERE ${member}
        AND ((SELECT count(*) FROM items WHERE list=?2)<500 AND (SELECT count(*) FROM items WHERE addedBy=${trusted})<2000
          OR EXISTS(SELECT 1 FROM items WHERE list=?2 AND kind=?4 AND folded=?6))
        ON CONFLICT(list,kind,folded) DO UPDATE SET id=items.id RETURNING id`,
        id, uuid(), type, title, fold(title), detail, now()),
    ]);
    found(a.results.length);
    room(item.results.length);
    return item.results[0];
  } else {
    found(await sql(`DELETE FROM items WHERE list=?2 AND id=?3 AND ${member} RETURNING id`, id, target).first());
  }
  return ok;
}
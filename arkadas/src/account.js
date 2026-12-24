import { check, current, found, ok, trusted } from './common.js';

export async function state({ db, sql }) {
  const mine = `(SELECT list FROM members WHERE person=${trusted})`;
  const [account, friends, requests, sent, lists, members, items, remarks] = (await db.batch([
    sql(`SELECT p.id,p.name,p.reviews,s.trusted,p.hidden,p.libraryAt,
      (SELECT count(*) FROM devices WHERE person=p.id) AS devices
      FROM sessions s JOIN people p ON p.id=s.id WHERE s.hash=?1`),
    sql(`SELECT id,name,libraryAt FROM people JOIN contacts ON other=id WHERE person=${current} AND accepted=1`),
    sql(`SELECT id,name FROM people JOIN relations ON sender=id WHERE recipient=${current} AND accepted=0`),
    sql(`SELECT recipient AS id FROM relations WHERE sender=${current} AND accepted=0`),
    sql(`SELECT id,name,owner,average FROM lists WHERE id IN ${mine}`),
    sql(`SELECT list,id,name FROM members JOIN people ON person=id WHERE list IN ${mine}`),
    sql(`SELECT list,id,kind,title,custom,cover,addedBy,addedAt FROM items WHERE list IN ${mine}`),
    sql(`SELECT item,person AS id,text,at FROM remarks WHERE item IN (SELECT id FROM items WHERE list IN ${mine})`),
    sql('DELETE FROM attempts WHERE at<=?2 AND EXISTS(SELECT 1 FROM devices WHERE hash=?1)', new Date(Date.now() - 3600000).toISOString()),
  ])).map(result => result.results);
  const me = account[0];
  check(me, 401, 'kimlik');
  me.reviews = Boolean(me.reviews);
  me.trusted = Boolean(me.trusted);
  me.hidden = JSON.parse(me.hidden);
  const index = new Map(lists.map(list => [list.id, Object.assign(list, { average: Boolean(list.average), members: [], items: [] })]));
  for (const { list, ...member } of members) index.get(list).members.push(member);
  const byId = new Map();
  for (const { list, ...item } of items) {
    item.custom = JSON.parse(item.custom);
    item.remarks = [];
    byId.set(item.id, item);
    index.get(list).items.push(item);
  }
  for (const { item, ...remark } of remarks) byId.get(item).remarks.push(remark);
  return { me, friends, requests, sent, lists };
}

export async function requestAction({ sql, method, body }, id) {
  if (method === 'POST') check(typeof body.accept === 'boolean');
  const change = method === 'DELETE' ? `DELETE FROM relations WHERE sender=${trusted} AND recipient=?2`
    : `${body.accept ? 'UPDATE relations SET accepted=1' : 'DELETE FROM relations'}
       WHERE sender=?2 AND recipient=${trusted}`;
  found(await sql(`${change} AND accepted=0 RETURNING sender`, id).first());
  return ok;
}

export async function unfriend({ db, sql }, id) {
  const pair = `((sender=${trusted} AND recipient=?2) OR (recipient=${trusted} AND sender=?2)) AND accepted=1`;
  const [, , removed] = await db.batch([
    sql(`DELETE FROM members WHERE EXISTS(SELECT 1 FROM relations WHERE ${pair}) AND
      ((person=?2 AND list IN (SELECT id FROM lists WHERE owner=${trusted}))
      OR (person=${trusted} AND list IN (SELECT id FROM lists WHERE owner=?2)))`, id),
    sql(`DELETE FROM remarks WHERE person IN (?2,${trusted}) AND NOT EXISTS(
      SELECT 1 FROM items JOIN members ON members.list=items.list
      WHERE items.id=remarks.item AND members.person=remarks.person)`, id),
    sql(`DELETE FROM relations WHERE ${pair} RETURNING sender`, id),
  ]);
  found(removed.results.length);
  return ok;
}

export async function clearDevices({ db, sql }) {
  await db.batch([
    sql(`DELETE FROM codes WHERE person=${current} AND kind='device'`),
    sql(`DELETE FROM devices WHERE person=${current} AND hash<>?1`),
  ]);
  return ok;
}

export async function erase({ db, sql }) {
  // Oturum silindikten sonra son sorgunun da aynı kişiye bağlı kalması gerekir.
  const owned = `(SELECT id FROM lists WHERE owner=${current})`;
  await db.batch([
    sql(`DELETE FROM items WHERE addedBy=${current} OR list IN ${owned}`),
    sql(`DELETE FROM members WHERE person=${current} OR list IN ${owned}`),
    sql(`DELETE FROM lists WHERE owner=${current}`),
    sql(`DELETE FROM relations WHERE sender=${current} OR recipient=${current}`),
    sql(`DELETE FROM attempts WHERE person=${current}`),
    sql(`DELETE FROM codes WHERE person=${current}`),
    sql(`DELETE FROM devices WHERE person=${current} AND hash<>?1`),
    sql(`DELETE FROM people WHERE id=${current}`),
    sql('DELETE FROM devices WHERE hash=?1'),
  ]);
  return ok;
}
import { check, current, name, now, ok, room, uuid } from './common.js';

const bytes = text => new TextEncoder().encode(text);
const encode = buffer => btoa(String.fromCharCode(...new Uint8Array(buffer)))
  .replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
const digest = text => crypto.subtle.digest('SHA-256', bytes(text));
export const hash = async text => encode(await digest(text));

function randomCode() {
  const alphabet = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
  let code = '';
  while (code.length < 8) {
    for (const n of crypto.getRandomValues(new Uint8Array(12))) {
      if (n < 248) code += alphabet[n % 31];
      if (code.length === 8) break;
    }
  }
  return code;
}

export async function issue({ sql, body }) {
  const { kind } = body;
  check(['friend', 'device'].includes(kind));
  const code = randomCode();
  const expiresAt = new Date(Date.now() + 900000).toISOString();
  const row = await sql(`INSERT INTO codes(hash,person,kind,expiresAt)
    SELECT ?2,id,?3,?4 FROM sessions WHERE hash=?1 AND (trusted OR ?3='device')
    ON CONFLICT(person,kind) DO UPDATE SET hash=excluded.hash, expiresAt=excluded.expiresAt
    RETURNING person`, await hash(code), kind, expiresAt).first();
  check(row, 403, 'onay');
  return { code, expiresAt };
}

// IPv6'da bir abone /64'ün tamamını kullanabilir; sınır ona göre sayılır.
export function network(ip) {
  if (!ip.includes(':')) return ip;
  const [head, tail] = ip.toLowerCase().split('::').map(part => part.split(':').filter(Boolean));
  const groups = tail ? [...head, ...Array(Math.max(0, 8 - head.length - tail.length)).fill('0'), ...tail] : head;
  return groups.slice(0, 4).map(group => group.replace(/^0+(?=.)/, '')).join(':');
}

async function ipHash(secret, ip) {
  const key = await crypto.subtle.importKey('raw', bytes(secret || '\0'),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return encode(await crypto.subtle.sign('HMAC', key, bytes(network(ip))));
}

export async function redeem({ db, body, auth, ip, secret }, joining) {
  check(typeof body.code === 'string');
  const mode = joining ? body.as : 'request';
  check(!joining || ['new', 'device'].includes(mode));
  const addr = await ipHash(secret, ip);
  const since = new Date(Date.now() - 3600000).toISOString();
  const stmt = (query, ...args) => db.prepare(query).bind(...args);
  const withinLimit = `(SELECT count(*) FROM attempts WHERE ipHash=?2 AND at>?3)<20
    AND (SELECT count(*) FROM attempts WHERE person=${current} AND at>?3)<20`;
  // Engellenen istekte kodu sınama. Yarışa karşı aynı koşul yazmada da var.
  check(await stmt(`SELECT 1 WHERE ${withinLimit}`, auth, addr, since).first(), 429, 'bekle');
  const display = mode === 'new' ? name(body.name) : null;
  const code = body.code.replace(/[\s-]/g, '').toUpperCase();
  const setupKey = secret.replace(/[\s-]/g, '').toUpperCase();
  const normalize = setupKey.length >= 16;
  const setup = mode === 'new' && [...secret].length >= 16 &&
    crypto.subtle.timingSafeEqual(await digest(normalize ? code : body.code),
      await digest(normalize ? setupKey : secret));
  const wanted = mode === 'device' ? 'device' : 'friend';
  const key = await hash(code);
  const token = encode(crypto.getRandomValues(new Uint8Array(32)));
  const device = await hash(token);
  const attempt = uuid(), person = uuid();
  const allowed = 'EXISTS(SELECT 1 FROM attempts WHERE id=?1)';
  const candidate = `SELECT person,person IS ${current} AS self,
    CASE WHEN kind='device' THEN (SELECT count(*) FROM devices WHERE person=c.person)>=10
    ELSE NOT EXISTS(SELECT 1 FROM contacts WHERE person=c.person AND other=${current})
      AND ((SELECT count(*) FROM contacts WHERE person=c.person)>=50
        OR (SELECT count(*) FROM contacts WHERE person=${current})>=50) END AS full
    FROM codes c WHERE hash=?2 AND kind=?3 AND expiresAt>?4`;
  const args = [auth, key, wanted, now()];
  // Deneme aynı işlemde yer ayırır. Başarıda silinir, sınırda hiç oluşmaz.
  const batch = [
    stmt(`INSERT INTO attempts(id,ipHash,person,at)
      SELECT ?4,?2,${current},?5 WHERE (?1 IS NULL OR ${current} IS NOT NULL)
      AND ${withinLimit} RETURNING id`, auth, addr, since, attempt, now()),
    stmt(`DELETE FROM attempts WHERE at<=?2 AND ${allowed}`, attempt, since),
    stmt(candidate, ...args),
  ];
  // Geçici işaret yalnız bu batch içinde görünür. Sonraki yazmalar ona bağlıdır.
  if (!setup) batch.push(stmt(`UPDATE codes SET hash=?5 WHERE hash=?2
    AND EXISTS(SELECT 1 FROM attempts WHERE id=?5)
    AND EXISTS(SELECT 1 FROM (${candidate}) WHERE NOT self AND NOT full)`, ...args, attempt));
  const claimed = '(SELECT person FROM codes WHERE hash=?1)';
  if (mode === 'new') batch.push(stmt(`INSERT INTO people(id,name,setup)
    SELECT ?2,?3,?4 WHERE ${allowed} AND (?4=1 OR ${claimed} IS NOT NULL)`,
    attempt, person, display, Number(setup)));
  if (!setup && wanted === 'friend') {
    batch.push(stmt(`INSERT INTO relations(sender,recipient)
      SELECT coalesce(?2,(SELECT id FROM sessions WHERE hash=?3)),person FROM codes WHERE hash=?1
      ON CONFLICT DO UPDATE SET accepted=1 WHERE relations.sender=excluded.recipient`,
      attempt, joining ? person : null, auth));
  }
  if (joining) {
    batch.push(stmt(`INSERT INTO devices(hash,person) SELECT ?2,id FROM people
      WHERE id=coalesce(?3,${claimed}) AND ${allowed}`, attempt, device, mode === 'new' ? person : null));
    batch.push(stmt('SELECT id,name FROM people JOIN devices ON person=id WHERE hash=?1', device));
  }
  batch.push(stmt(`DELETE FROM attempts WHERE id=?1 AND (?2=1 OR ${claimed} IS NOT NULL)`, attempt, Number(setup)));
  batch.push(stmt('DELETE FROM codes WHERE hash=?1', attempt));
  const results = await db.batch(batch);
  check(results[0].results.length, 429, 'bekle');
  const target = results[2].results[0];
  check(setup || target, 400, 'kod');
  if (!setup) {
    check(!target.self, 400, 'kendi');
    room(!target.full);
    check(results.at(-1).meta.changes, 400, 'kod');
  }
  if (!joining) return ok;
  return Response.json({ token, me: results.at(-3).results[0] }, { status: 201 });
}
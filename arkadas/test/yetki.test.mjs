import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { before, after, test } from 'node:test';
import { network } from '../src/codes.js';
import { convertV4MiniflareOptions, Miniflare } from 'miniflare';

const secret = randomBytes(24).toString('hex');
const origin = 'https://localhost';
const server = new Miniflare(convertV4MiniflareOptions({
  modules: ['index', 'common', 'account', 'codes', 'lists', 'library'].map(file =>
    ({ type: 'ESModule', path: 'src/' + file + '.js' })),
  cf: false, compatibilityDate: '2026-10-01', d1Databases: ['DB'],
  bindings: { SETUP_CODE: secret, ORIGINS: origin },
  outboundService: () => { throw Error('Dış bağlantı'); },
}));
let db;
before(async () => {
  db = await server.getD1Database('DB');
  const migration = (await Promise.all(['0001_ilk', '0002_liste_notlari', '0003_ortalama'].map(file => readFile(`migrations/${file}.sql`, 'utf8')))).join('\n');
  await db.batch(migration.split(';').filter(s => s.trim()).map(s => db.prepare(s)));
});
after(() => server.dispose());

async function call(user, endpoint, data, expected = 200, ip = '192.0.2.1') {
  const [method, path] = endpoint.split(' ');
  const headers = { 'Content-Type': 'application/json', 'CF-Connecting-IP': ip };
  if (user) headers.Authorization = 'Bearer ' + user.token;
  const r = await server.dispatchFetch('https://local' + path, { method, headers, body: JSON.stringify(data) });
  assert.equal(r.headers.get('cache-control'), 'no-store');
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
  const result = await r.json();
  assert.ok([expected].flat().includes(r.status), endpoint + ' ' + r.status + ' ' + (result.error || ''));
  return result;
}
const join = async (code = secret, name = 'Ada', mode = 'new', expected = 201, ip) => {
  const result = await call(null, 'POST /join', { code, name, as: mode }, expected, ip);
  return result.me ? { ...result.me, token: result.token } : result;
};
const issue = async (user, kind = 'friend') => (await call(user, 'POST /code', { kind })).code;
const state = user => call(user, 'GET /state');
async function connect(a, b) {
  await call(b, 'POST /request', { code: await issue(a) });
  await call(a, 'POST /requests/' + b.id, { accept: true });
}
const list = async (user, ...others) => (await call(user, 'POST /lists',
  { name: 'Liste', members: others.map(o => o.id) }, 201)).id;
const item = { title: 'Kış', kind: 'film' };
const add = (user, id, data = item) => call(user, 'POST /lists/' + id + '/items', data);

test('hesap, arkadaş, liste ve silme', async () => {
  const a = await join(), b = await join();
  await connect(a, b);
  const id = await list(a, b);
  await add(b, id);
  assert.equal((await state(a)).lists[0].items.length, 1);
  await call(b, 'DELETE /me');
  assert.equal((await state(a)).friends.length, 0);
});

const listRoutes = (id, user, entry) => [
  ['POST /lists', { name: 'Y', members: [user] }],
  ['POST /lists/' + id, { name: 'X' }],
  ['DELETE /lists/' + id],
  [`POST /lists/${id}/members`, { id: user }],
  [`DELETE /lists/${id}/members/${user}`],
  [`POST /lists/${id}/items`, { ...item, title: 'X' }],
  [`DELETE /lists/${id}/items/${entry}`],
];
const publication = { works: ['aaaaaaaaaaaaaaaa', 'bbbbbbbbbbbbbbbb'].map(k =>
  ({ k, title: 'Film', kind: 'film', status: null, score: 89, review: 'Güzel', private: 'sızma' })),
  kinds: [{ id: 'film', name: 'Film', icon: 'film', verb: 'izle', secret: 'sızma' }], extra: 'sızma' };

test('her korumalı uç kimlik ister', async () => {
  const routes = [...listRoutes('a', 'b', 'c'), ...[
    'GET /state', 'POST /code', 'POST /request', 'POST /requests/a', 'DELETE /requests/a',
    'DELETE /friends/a', 'GET /library/a', 'PUT /library', 'POST /settings', 'POST /signout',
    'POST /devices/clear', 'DELETE /me',
  ].map(route => [route])];
  for (const user of [null, { token: 'x'.repeat(43) }]) {
    for (const [route, data] of routes) await call(user, route, data, 401);
  }
});

test('yabancı, bekleyen, eski arkadaş ve eski üye', async () => {
  const a = await join(), b = await join(), c = await join();
  await connect(a, c);
  const id = await list(a, c);
  const entry = await add(a, id);
  await call(a, 'PUT /library', publication);
  const denied = async (user, library = true, status = 404) => {
    assert.deepEqual((await state(user)).lists, []);
    if (library) await call(user, 'GET /library/' + a.id, undefined, status);
    for (const [route, data] of listRoutes(id, a.id, entry.id)) {
      if (!library && route === 'POST /lists') continue;
      const result = await call(user, route, data, status);
      assert.equal(result.error, status === 404 ? 'yok' : 'onay');
    }
    assert.equal((await state(a)).lists[0].items[0].id, entry.id);
  };
  await denied(b);
  await call(b, 'POST /request', { code: await issue(a) });
  assert.deepEqual((await state(b)).sent, [{ id: a.id }]);
  await denied(b);
  await call(b, 'POST /requests/' + a.id, { accept: true }, 404);
  await call(a, 'POST /requests/' + b.id, { accept: true });
  await call(a, `POST /lists/${id}/members`, { id: b.id });
  await call(b, 'DELETE /lists/' + id, undefined, 403);
  await call(a, `DELETE /lists/${id}/members/${a.id}`, undefined, 400);
  await call(a, `DELETE /lists/${id}/members/${b.id}`);
  await denied(b, false);
  await call(a, `POST /lists/${id}/members`, { id: b.id });
  await list(b, a);
  await call(b, 'DELETE /friends/' + a.id);
  assert.equal((await state(b)).lists[0].members.length, 1);
  await call(b, 'DELETE /lists/' + (await state(b)).lists[0].id);
  await denied(b);
  const d = await join(await issue(a));
  await denied(d, true, 403);
  for (const [route, data] of [['POST /code', { kind: 'friend' }], ['PUT /library', publication],
    ['POST /settings', { reviews: true }], ['DELETE /requests/' + a.id]]) {
    assert.equal((await call(d, route, data, 403)).error, 'onay');
  }
  const device = await join(await issue(d, 'device'), '', 'device');
  assert.equal(device.id, d.id);
  await call(d, 'POST /devices/clear');
  await call(device, 'GET /state', undefined, 401);
  await call(a, 'POST /requests/' + d.id, { accept: true });
  assert.equal((await state(d)).me.trusted, true);
  await call(a, 'DELETE /friends/' + d.id);
  assert.equal((await state(d)).me.trusted, false);
  await call(d, 'DELETE /me');
});

test('kodun türü, yenilenmesi, süresi, yarış ve çift yönlü istek', async () => {
  const a = await join(), b = await join();
  const old = await issue(a), code = await issue(a);
  assert.match(code, /^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{8}$/);
  await join(old, 'X', 'new', 400);
  await join(code, '', 'device', 400);
  assert.equal((await call(a, 'POST /request', { code }, 400)).error, 'kendi');
  const formatted = code.toLowerCase().replace(/(.{4})/, '$1 - ');
  const results = await Promise.all([formatted, code].map(c => join(c, 'X', 'new', [201, 400])));
  assert.equal(results.filter(r => r.id).length, 1);
  assert.equal((await state(a)).requests.length, 1);
  await join(code, 'X', 'new', 400);
  const device = await issue(a, 'device');
  await join(device, 'X', 'new', 400);
  const second = await join(device, '', 'device');
  await call(second, 'POST /signout');
  await call(second, 'GET /state', undefined, 401);
  const expired = await issue(a);
  await db.prepare("UPDATE codes SET expiresAt='2001-01-01' WHERE person=?").bind(a.id).run();
  await join(expired, 'X', 'new', 400);
  for (let i = 0; i < 2; i++) await call(b, 'POST /request', { code: await issue(a) });
  assert.deepEqual((await state(b)).sent, [{ id: a.id }]);
  await call(a, 'POST /request', { code: await issue(b) });
  assert.equal((await state(b)).friends.length, 1);
});

test('gizleme ve eleştiri kapatma anında, sonraki ve eşzamanlı PUT sırasında geçerli', async () => {
  const a = await join();
  const read = () => call(a, 'GET /library/' + a.id);
  assert.deepEqual(await read(), { works: [], kinds: [] });
  const put = () => call(a, 'PUT /library', publication);
  const k = publication.works[0].k;
  const close = () => call(a, 'POST /settings', { reviews: false, hide: [k] });
  const verify = async () => {
    const { works } = await read();
    assert.deepEqual(works.map(w => w.k), ['bbbbbbbbbbbbbbbb']);
    assert.ok(!('review' in works[0]));
  };
  for (const race of [false, true]) {
    await call(a, 'POST /settings', { reviews: true, show: [k] });
    await put();
    assert.equal((await read()).works[0].review, 'Güzel');
    if (race) await Promise.all([put(), close(), put()]);
    else await close();
    await verify();
    await put();
    await verify();
  }
  for (const change of [{ kind: 'not' }, { kind: 'link' }, { kind: 'tarif' }, { score: 0 },
    { status: 'x' }, { review: 'x'.repeat(5001) }, { k: 'aaaaaaaaaaaaaaaa' }]) {
    const works = [publication.works[0], { ...publication.works[1], ...change }];
    await call(a, 'PUT /library', { ...publication, works }, 400);
  }
  await verify();
});

test('eşzamanlı eklemeler korunur, aynı katlanmış ad tek kimlik alır', async () => {
  const a = await join(), b = await join();
  await connect(a, b);
  const id = await list(a, b);
  const [first, other] = await Promise.all([add(a, id), add(b, id, { ...item, title: 'Yaz' })]);
  assert.notEqual(first.id, other.id);
  const same = await Promise.all(['KİŞ!', "K'ıs", 'Kış'].map(title => add(b, id, { ...item, title })));
  assert.ok(same.every(entry => entry.id === first.id));
  assert.equal((await state(a)).lists[0].items.length, 2);
  await call(b, `DELETE /lists/${id}/items/${first.id}`);
  await call(b, `DELETE /lists/${id}/members/${b.id}`);
  assert.equal((await state(a)).lists[0].items.length, 1);
});

async function dump() {
  const { results } = await db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all();
  const tables = {};
  for (const { name } of results) tables[name] = (await db.prepare(`SELECT * FROM "${name}"`).all()).results;
  return JSON.stringify(tables);
}

test('düz sırlar ve bilinmeyen alanlar saklanmaz, hesap silinince tüm izler gider', async () => {
  const a = await join(), b = await join(), c = await join();
  await connect(a, b);
  await call(c, 'POST /request', { code: await issue(a) });
  const mine = await list(a, b), theirs = await list(b, a);
  await add(b, mine);
  await add(a, theirs, { ...item, custom: publication.kinds[0], private: 'sızma' });
  await call(a, 'PUT /library', publication);
  await call(a, 'POST /settings', { hide: [publication.works[0].k], extra: 'sızma' });
  const device = await join(await issue(a, 'device'), '', 'device');
  const code = await issue(a), pending = await issue(a, 'device');
  const ip = '198.51.100.25';
  await call(a, 'POST /request', { code: 'yanlış' }, 400, ip);
  const before = await dump();
  for (const value of [secret, a.token, code, pending, device.token, ip, 'sızma']) {
    assert.ok(!before.includes(value));
  }
  await call(a, 'DELETE /me');
  const after = await dump();
  assert.ok(!after.includes(a.id) && !after.includes(mine));
  assert.equal((await state(b)).lists[0].items.length, 0);
  await call(device, 'GET /state', undefined, 401);
});

test('CORS, bozuk JSON ve uzunluğu bildirilmeyen akışlar', async () => {
  const a = await join();
  for (const originHeader of [origin, origin + '.example']) {
    for (const method of ['OPTIONS', 'GET']) {
      const r = await server.dispatchFetch('https://local/state', { method, headers: { Origin: originHeader } });
      assert.equal(r.headers.get('access-control-allow-origin'), originHeader === origin ? origin : null);
      assert.equal(r.headers.get('vary'), 'Origin');
      assert.equal(r.status, method === 'OPTIONS' ? 204 : 401);
      await r.text();
    }
  }
  for (const [path, method, size] of [['settings', 'POST', 16384], ['library', 'PUT', 1048576]]) {
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(new Uint8Array(size).fill(32));
        controller.enqueue(new TextEncoder().encode('{}'));
        controller.close();
      },
    });
    const r = await server.dispatchFetch('https://local/' + path, {
      method, headers: { Authorization: 'Bearer ' + a.token }, body: stream, duplex: 'half',
    });
    assert.equal(r.status, 413);
    assert.deepEqual(await r.json(), { error: 'buyuk' });
  }
  const r = await server.dispatchFetch('https://local/join', { method: 'POST', body: '{' });
  assert.equal(r.status, 400);
  assert.deepEqual(await r.json(), { error: 'gecersiz' });
});

test('IP ve kişi sınırları bağımsız, engellenen deneme yazmaz, eski denemeler temizlenir', async () => {
  await db.prepare('DELETE FROM attempts').run();
  const a = await join(), b = await join();
  const ip = '203.0.113.7', another = '203.0.113.8';
  const code = await issue(b);
  for (let i = 0; i < 20; i++) await call(a, 'POST /request', { code: 'X' }, 400, ip);
  const before = await dump();
  await call(a, 'POST /request', { code }, 429, another);
  await join(secret, 'Test', 'new', 429, ip);
  assert.equal(await dump(), before);
  await join(secret, 'Test', 'new', 201, another);
  await db.prepare("UPDATE attempts SET at='2000-01-01'").run();
  await call(a, 'POST /request', { code }, 200, ip);
  assert.equal(await db.prepare('SELECT count(*) FROM attempts').first('count(*)'), 0);
});

test('cihaz kapasitesi kodu tüketmez, işlem hatası bütün kaydı geri alır', async () => {
  const a = await join(secret.toLowerCase());
  await db.prepare(`INSERT INTO devices(hash,person)
    SELECT 'test-' || value,? FROM json_each('[1,2,3,4,5,6,7,8,9]')`).bind(a.id).run();
  const code = await issue(a, 'device');
  assert.equal((await join(code, '', 'device', 409)).error, 'dolu');
  await db.prepare("DELETE FROM devices WHERE hash='test-1'").run();
  assert.equal((await join(code, '', 'device')).id, a.id);
  const invite = await issue(a);
  await db.prepare(`CREATE TRIGGER stop_join BEFORE INSERT ON devices
    BEGIN SELECT RAISE(ABORT,'test'); END`).run();
  try {
    const snapshot = await dump();
    assert.deepEqual(await join(invite, 'Test', 'new', 500), { error: 'hata' });
    assert.equal(await dump(), snapshot);
  } finally {
    await db.prepare('DROP TRIGGER stop_join').run();
  }
  assert.ok((await join(invite)).id);
});

test('liste ve eser kapasitesi, dolu listede yinelenen eser', async () => {
  const a = await join(), b = await join();
  await connect(a, b);
  const id = await list(a);
  await db.prepare(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<50)
    INSERT INTO lists(id,owner,name) SELECT 'liste-'||i,?,'Test' FROM n`).bind(b.id).run();
  await db.prepare('INSERT INTO members SELECT id,owner FROM lists WHERE owner=?').bind(b.id).run();
  await call(b, 'POST /lists', { name: 'X', members: [] }, 409);
  await call(a, 'POST /lists', { name: 'X', members: [b.id] }, 409);
  await call(a, `POST /lists/${id}/members`, { id: b.id }, 409);
  const first = await add(a, id);
  await db.prepare(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<499)
    INSERT INTO items(id,list,kind,title,folded,addedBy,addedAt)
    SELECT 'eser-'||i,?,'film','Test',i,?,datetime('now') FROM n`).bind(id, a.id).run();
  assert.equal((await add(a, id)).id, first.id);
  await call(a, `POST /lists/${id}/items`, { ...item, title: 'Yeni' }, 409);
  assert.equal((await state(a)).lists.length, 1);
});

test('eşzamanlı cihaz kaydı ve istek, tek kodla tek başarı', async () => {
  const a = await join(), b = await join(), c = await join();
  const device = await issue(a, 'device');
  const devices = await Promise.all([1, 2].map(() => join(device, '', 'device', [201, 400])));
  assert.equal(devices.filter(row => row.id === a.id).length, 1);
  assert.equal((await state(a)).me.devices, 2);
  const code = await issue(a);
  const requests = await Promise.all([b, c].map(user => call(user, 'POST /request', { code }, [200, 400])));
  assert.equal(requests.filter(row => row.ok).length, 1);
  assert.equal((await state(a)).requests.length, 1);
});

test('eşzamanlı hatalar IP sınırını aşamaz', async () => {
  await db.prepare('DELETE FROM attempts').run();
  const attempts = await Promise.all(Array.from({ length: 24 }, () => join('X', 'Test', 'new', [400, 429])));
  assert.equal(attempts.filter(row => row.error === 'bekle').length, 4);
  assert.equal(await db.prepare('SELECT count(*) AS n FROM attempts').first('n'), 20);
  await db.prepare('DELETE FROM attempts').run();
});
test('denetim bulguları: aynı yayın, son cihaz, yasak tür, IPv6 ağı', async () => {
  const a = await join();
  const body = { works: publication.works.map(({ review, private: _, ...work }) => work), kinds: [] };
  const first = await call(a, 'PUT /library', body);
  assert.ok(first.libraryAt);
  assert.deepEqual(await call(a, 'PUT /library', body), first);
  await call(a, 'POST /settings', { hide: [body.works[0].k] });
  await call(a, 'POST /settings', { show: [body.works[0].k] });
  const { libraryAt } = (await state(a)).me;
  await call(a, 'PUT /library', body);
  assert.equal((await call(a, 'GET /library/' + a.id)).works.length, 2);
  assert.notEqual((await state(a)).me.libraryAt, null);
  assert.ok(libraryAt);
  await call(a, 'PUT /library', { works: [{ ...body.works[0], kind: 'all' }], kinds: [] }, 400);
  assert.deepEqual(await call(a, 'POST /signout', {}, 409), { error: 'son' });
  const second = await join(await issue(a, 'device'), undefined, 'device');
  await call(second, 'POST /signout', {});
  await call(second, 'GET /state', undefined, 401);
  await call(a, 'GET /state');
  assert.equal(network('2001:db8::1'), network('2001:0db8:0:0:ffff::2'));
  assert.notEqual(network('2001:db8::1'), network('2001:db8:0:1::1'));
  assert.equal(network('192.0.2.1'), '192.0.2.1');
});

test('eserin kapağı ve kişisel notu: yalnız üyeler, yalnız kendi notu, çıkanın izi kalmaz', async () => {
  const a = await join(), b = await join(), c = await join(), stranger = await join();
  await connect(a, b); await connect(a, c);
  const id = await list(a, b, c), other = await list(a);
  const work = (await add(a, id)).id, path = `POST /lists/${id}/items/${work}`;
  const poster = 'https://upload.wikimedia.org/a.jpg';
  const seen = async user => (await state(user)).lists.find(l => l.id === id)?.items[0];
  assert.deepEqual([(await seen(a)).cover, (await seen(a)).remarks], [null, []]);
  await call(b, path, { cover: poster, remark: '  Çok iyi\r\nikinci satır ' });
  await call(a, path, { remark: 'Ben sevmedim' });
  await call(c, path, { remark: 'c' });
  const now = await seen(a);
  assert.equal(now.cover, poster);
  assert.deepEqual(Object.fromEntries(now.remarks.map(r => [r.id, r.text])), { [a.id]: 'Ben sevmedim', [b.id]: 'Çok iyi\nikinci satır', [c.id]: 'c' });
  // Ad ve tür düzeltme: not ve kapak kalır, listede olan ada çevrilemez
  const second = (await add(a, id, { title: 'Yaz', kind: 'film' })).id;
  await call(b, `POST /lists/${id}/items/${second}`, { title: 'KIŞ', kind: 'film' }, 409);
  await call(b, path, { title: 'Kış Uykusu', kind: 'k-1', custom: { name: 'Bizim tür', icon: 'tag', verb: 'izle' } });
  const renamed = (await state(a)).lists.find(l => l.id === id).items.find(i => i.id === work);
  assert.deepEqual([renamed.title, renamed.kind, renamed.custom.name, renamed.cover, renamed.remarks.length], ['Kış Uykusu', 'k-1', 'Bizim tür', poster, 3]);
  await call(a, path, { title: 'Kış' }, 400);
  await call(stranger, path, { title: 'Kış', kind: 'film' }, 404);
  await call(a, path, { title: 'Kış', kind: 'film' });
  await call(a, `DELETE /lists/${id}/items/${second}`);
  // Yabancı, yanlış liste ve olmayan eser
  await call(stranger, path, { remark: 'x' }, 404);
  await call(stranger, path, { cover: 'none' }, 404);
  await call(a, `POST /lists/${other}/items/${work}`, { cover: 'none' }, 404);
  await call(a, `POST /lists/${id}/items/yok`, { remark: 'x' }, 404);
  await call(a, `POST /lists/${id}/members/${b.id}`, { id: b.id }, 404);
  assert.equal((await seen(a)).cover, poster);
  for (const bad of [{}, { cover: 'http://upload.wikimedia.org/a.jpg' }, { cover: 'https://ornek.com/a.jpg' }, { cover: 'data:image/webp;base64,AA' },
    { cover: 'https://k@upload.wikimedia.org/a.jpg' }, { cover: 5 }, { remark: 5 }, { remark: 'x'.repeat(1001) }, { remark: 'a\u0000b' }]) await call(a, path, bad, 400);
  await call(a, path, { remark: 'ş'.repeat(1000) });
  // Boş metin yalnız kendi notunu siler
  await call(a, path, { remark: ' ' });
  assert.deepEqual((await seen(a)).remarks.map(r => r.id).sort(), [b.id, c.id].sort());
  // Ayrılan, arkadaşlıktan çıkan ve hesabını silen
  await call(c, `DELETE /lists/${id}/members/${c.id}`);
  await call(c, path, { remark: 'x' }, 404);
  assert.deepEqual((await seen(a)).remarks.map(r => r.id), [b.id]);
  await call(a, `DELETE /friends/${b.id}`);
  assert.deepEqual((await seen(a)).remarks, []);
  await connect(a, b);
  await call(a, `POST /lists/${id}/members`, { id: b.id });
  assert.deepEqual((await seen(b)).remarks, []);
  await call(b, path, { remark: 'yine' });
  await call(b, 'DELETE /me');
  assert.deepEqual((await seen(a)).remarks, []);
  // Eser ve liste silinince notlar da gider
  await call(a, path, { remark: 'son' });
  await call(a, `DELETE /lists/${id}/items/${work}`);
  const again = (await add(a, id)).id;
  assert.deepEqual([(await seen(a)).cover, (await seen(a)).remarks], [null, []]);
  await call(a, `POST /lists/${id}/items/${again}`, { remark: 'liste' });
  await call(a, `DELETE /lists/${id}`);
  assert.equal((await db.prepare('SELECT count(*) AS n FROM remarks WHERE person=?').bind(a.id).first()).n, 0);
});

test('ortalama ayarı: kurarken ve sonra, her üye; yabancı değiştiremez', async () => {
  const a = await join(), b = await join(), stranger = await join();
  await connect(a, b);
  const id = (await call(a, 'POST /lists', { name: 'Ortalama', members: [b.id], average: true }, 201)).id;
  const plain = (await call(a, 'POST /lists', { name: 'Düz', members: [] }, 201)).id;
  const seen = async (user, list = id) => (({ name, average }) => [name, average])((await state(user)).lists.find(l => l.id === list));
  assert.deepEqual([await seen(b), await seen(a, plain)], [['Ortalama', true], ['Düz', false]]);
  await call(b, 'POST /lists/' + id, { average: false });
  assert.deepEqual(await seen(a), ['Ortalama', false]);
  await call(a, 'POST /lists/' + id, { name: 'Yeni', average: true });
  await call(a, 'POST /lists/' + id, { name: 'Yeni ad' });
  assert.deepEqual(await seen(b), ['Yeni ad', true]);
  await call(stranger, 'POST /lists/' + id, { average: false }, 404);
  for (const bad of [{}, { average: 1 }, { average: null }]) await call(a, 'POST /lists/' + id, bad, 400);
  await call(a, 'POST /lists', { name: 'X', members: [], average: 'evet' }, 400);
});

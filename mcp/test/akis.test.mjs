// Uçtan uca: paketlenmiş sunucu yerelde (miniflare) çalışır, Google ve Drive taklit edilir. Dışarıya istek gitmez.
// Çalıştırma: npm test
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { after, before, test } from 'node:test';
import { convertV4MiniflareOptions, Miniflare, Response as MockResponse } from 'miniflare';

const origin = 'https://notita-mcp.example';
const back = 'https://claude.ai/api/mcp/auth_callback';
const redirect = 'https://huseyintanriver409-lab.github.io/notita/baglayici.html';
const stamp = '2026-12-01T10:00:00.000Z';
const google = { email: 'izinli@example.com', verified: true, scope: 'openid email https://www.googleapis.com/auth/drive.appdata', version: 1, revoked: false, tokens: [],
  archive: { app: 'notita', schema: 5, rev: 1, writtenBy: 'telefon', groups: [], routines: [], checks: [], kinds: [], deleted: [],
    notes: [{ id: 'f1', kind: 'film', title: 'Solaris', text: 'Solaris', status: 'todo', createdAt: stamp, updatedAt: stamp }] } };

async function outbound(request) {
  const url = new URL(request.url);
  if (url.href === 'https://oauth2.googleapis.com/token') {
    const form = new URLSearchParams(await request.text());
    google.tokens.push(Object.fromEntries(form));
    if (google.revoked) return MockResponse.json({ error: 'invalid_grant' }, { status: 400 });
    if (form.get('grant_type') === 'refresh_token') return MockResponse.json({ access_token: 'erisim', expires_in: 30 });
    const claims = Buffer.from(JSON.stringify({ sub: '1', email: google.email, email_verified: google.verified })).toString('base64url');
    return MockResponse.json({ access_token: 'erisim', expires_in: 3600, refresh_token: 'yenileme', id_token: `a.${claims}.b`, scope: google.scope });
  }
  assert.equal(request.headers.get('Authorization'), 'Bearer erisim');
  const meta = { id: 'dosya', version: String(google.version), modifiedTime: stamp };
  if (request.method === 'PATCH') {
    google.archive = await request.json();
    google.version += 1;
    return MockResponse.json(meta);
  }
  return MockResponse.json(url.searchParams.get('alt') === 'media' ? google.archive : { files: [meta] });
}

let server;
const script = await readFile(new URL('../dist/index.js', import.meta.url), 'utf8');
const options = bindings => convertV4MiniflareOptions({
  modules: true, script, compatibilityDate: '2026-10-01', kvNamespaces: ['OAUTH_KV'], outboundService: outbound,
  bindings: { TIME_ZONE: 'Europe/Istanbul', GOOGLE_REDIRECT_URI: redirect, ...bindings },
});
const start = bindings => new Miniflare(options(bindings));
const ready = { GOOGLE_CLIENT_ID: 'istemci', GOOGLE_CLIENT_SECRET: 'deneme', ALLOWED_EMAILS: 'izinli@example.com' };
before(() => { server = start(ready); });
after(() => server.dispose());

const go = (path, options = {}, target = server) => target.dispatchFetch(origin + path, { redirect: 'manual', ...options });
const cookies = response => response.headers.getSetCookie().map(item => item.split(';')[0]).join('; ');

const register = redirectUri => go('/oauth/register', { method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ client_name: '<script>Claude', redirect_uris: [redirectUri], token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'] }) });

async function begin(decision = 'approve') {
  const registered = await register(back);
  assert.equal(registered.status, 201);
  const { client_id } = await registered.json();
  const verifier = randomBytes(32).toString('base64url');
  const query = new URLSearchParams({ response_type: 'code', client_id, redirect_uri: back, scope: 'notita', state: 'durum', resource: `${origin}/mcp`,
    code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256' });
  const consent = await go(`/authorize?${query}`);
  assert.equal(consent.status, 200);
  assert.equal(consent.headers.get('X-Frame-Options'), 'DENY');
  const html = await consent.text();
  assert.match(html, /&#60;script&#62;Claude/);
  assert.match(html, /claude\.ai/);
  const handle = html.match(/name="handle" value="([^"]+)"/)[1].replace(/&#(\d+);/g, (_, code) => String.fromCharCode(code));
  const jar = cookies(consent);
  const approved = await go('/authorize', { method: 'POST', headers: { Cookie: jar, Origin: origin, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ handle, decision }).toString() });
  assert.equal(approved.status, 302);
  return { client_id, verifier, jar: [jar, cookies(approved)].filter(Boolean).join('; '), location: new URL(approved.headers.get('Location')) };
}

async function connect() {
  const flow = await begin();
  const path = `/callback?${new URLSearchParams({ code: 'google-kodu', state: flow.location.searchParams.get('state') })}`;
  return { ...flow, path, callback: await go(path, { headers: { Cookie: flow.jar } }) };
}

const call = (token, method, params, target) => go('/mcp', { method: 'POST',
  headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) }, target);

test('anahtarsız istek reddedilir ve giriş adresi bildirilir', async () => {
  const response = await go('/mcp', { method: 'POST', body: '{}' });
  assert.equal(response.status, 401);
  assert.match(response.headers.get('WWW-Authenticate'), /resource_metadata/);
  const server = await (await go('/.well-known/oauth-authorization-server')).json();
  assert.equal(server.authorization_endpoint, `${origin}/authorize`);
  assert.ok(server.code_challenge_methods_supported.includes('S256'));
});

test('giriş, araç çağrısı ve Drive yazımı baştan sona çalışır', async () => {
  const flow = await connect();
  assert.equal(flow.location.origin, 'https://accounts.google.com');
  assert.equal(flow.location.searchParams.get('redirect_uri'), redirect);
  assert.equal(flow.location.searchParams.get('scope'), 'openid email https://www.googleapis.com/auth/drive.appdata');
  assert.equal(flow.callback.status, 302);
  const returned = new URL(flow.callback.headers.get('Location'));
  assert.equal(returned.origin + returned.pathname, back);
  assert.equal(returned.searchParams.get('state'), 'durum');
  assert.ok(google.tokens.at(-1).code_verifier);
  const exchanged = await go('/oauth/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'authorization_code', code: returned.searchParams.get('code'), client_id: flow.client_id, redirect_uri: back, code_verifier: flow.verifier, resource: `${origin}/mcp` }).toString() });
  assert.equal(exchanged.status, 200);
  const { access_token: token } = await exchanged.json();
  const list = await (await call(token, 'tools/list')).json();
  assert.equal(list.result.tools.length, 9);
  const scored = await (await call(token, 'tools/call', { name: 'guncelle', arguments: { id: 'f1', degisiklikler: { puan: 85 } } })).json();
  assert.equal(scored.result.isError, undefined, scored.result.content[0].text);
  assert.equal(google.archive.notes[0].score, 85);
  assert.equal(google.archive.writtenBy, 'claude');
  // Google izni geri alınınca anlaşılır bir hata döner.
  google.revoked = true;
  const revoked = await (await call(token, 'tools/call', { name: 'ozet', arguments: {} })).json();
  google.revoked = false;
  assert.match(revoked.result.content[0].text, /yeniden bağlan/);
  // Listeden çıkarılan hesabın eski anahtarı çalışmaz.
  await server.setOptions(options({ ...ready, ALLOWED_EMAILS: 'baska@example.com' }));
  assert.equal((await call(token, 'tools/list')).status, 403);
  await server.setOptions(options(ready));
  assert.equal((await call(token, 'tools/list')).status, 200);
  // Depoda Google anahtarı ve e-posta açık yazmaz.
  const store = await server.getKVNamespace('OAUTH_KV');
  for (const { name } of (await store.list()).keys) {
    assert.doesNotMatch(`${name} ${await store.get(name)}`, /yenileme|izinli@example\.com/);
  }
});

test('izinsiz, doğrulanmamış ya da Drive izni vermeyen hesap bağlanamaz', async () => {
  for (const [change, status] of [[{ email: 'baska@example.com' }, 403], [{ verified: false }, 403], [{ scope: 'openid email' }, 400]]) {
    const saved = { ...google };
    Object.assign(google, change);
    const { callback } = await connect();
    Object.assign(google, { email: saved.email, verified: saved.verified, scope: saved.scope });
    assert.equal(callback.status, status);
    assert.equal(callback.headers.get('Location'), null);
  }
});

test('başka tarayıcıdan gelen ya da tekrarlanan dönüş kabul edilmez', async () => {
  const flow = await begin();
  const path = `/callback?${new URLSearchParams({ code: 'google-kodu', state: flow.location.searchParams.get('state') })}`;
  assert.equal((await go(path)).status, 400);
  assert.equal((await go('/callback?code=x&state=uydurma', { headers: { Cookie: flow.jar } })).status, 400);
  const done = await connect();
  assert.equal(done.callback.status, 302);
  assert.equal((await go(done.path, { headers: { Cookie: done.jar } })).status, 400);
});

test('Claude dışındaki bir adrese erişim verilmez', async () => {
  for (const address of ['https://kotu.example/cb', 'https://claude.ai.kotu.example/cb', 'http://localhost:9999/cb']) {
    const { client_id } = await (await register(address)).json();
    const query = new URLSearchParams({ response_type: 'code', client_id, redirect_uri: address, scope: 'notita', state: 's', resource: `${origin}/mcp`,
      code_challenge: createHash('sha256').update('x'.repeat(43)).digest('base64url'), code_challenge_method: 'S256' });
    const response = await go(`/authorize?${query}`);
    assert.equal(response.status, 403);
    assert.doesNotMatch(await response.text(), /<form/);
  }
});

test('reddetmek Google\'a gitmeden uygulamaya döner', async () => {
  const { location } = await begin('deny');
  assert.equal(location.origin, 'https://claude.ai');
  assert.equal(location.searchParams.get('error'), 'access_denied');
});

test('kurulum eksikse giriş başlamaz', async () => {
  const unfinished = start({ GOOGLE_CLIENT_ID: 'istemci', GOOGLE_CLIENT_SECRET: 'deneme' });
  assert.equal((await go('/authorize', {}, unfinished)).status, 503);
  assert.equal((await go('/', {}, unfinished)).status, 200);
  await unfinished.dispose();
});

const site = 'https://huseyintanriver409-lab.github.io';
const web = (method, path, { key, body, from = site } = {}, target) => go(path, { method, headers: { Origin: from, ...(key && { Authorization: `Bearer ${key}` }) },
  ...(body && { body: JSON.stringify(body) }) }, target);
const verifier = 'v'.repeat(64);

test('site girişi: bir kez girilir, izin yenilenir, kapatınca silinir', async () => {
  const signed = await web('POST', '/site/giris', { body: { code: 'google-kodu', verifier } });
  assert.equal(signed.status, 200);
  assert.equal(signed.headers.get('Access-Control-Allow-Origin'), site);
  assert.equal(signed.headers.get('Cache-Control'), 'no-store');
  const { key, token, email, ...rest } = await signed.json();
  assert.match(key, /^[\w-]{43}$/);
  assert.deepEqual([token, email, rest], ['erisim', 'izinli@example.com', { expiresIn: 3600 }]);
  assert.deepEqual([google.tokens.at(-1).code_verifier, google.tokens.at(-1).redirect_uri], [verifier, redirect]);
  const renewed = await (await web('POST', '/site/oturum', { key })).json();
  assert.equal(renewed.token, 'erisim');
  assert.equal(google.tokens.at(-1).grant_type, 'refresh_token');
  // Depoda anahtar, e-posta ya da oturum anahtarı açık yazmaz.
  const kv = await server.getKVNamespace('OAUTH_KV');
  const rows = (await kv.list({ prefix: 'notita-site:' })).keys;
  assert.equal(rows.length, 1);
  assert.ok(rows[0].expiration);
  assert.ok(!`${rows[0].name} ${await kv.get(rows[0].name)}`.includes(key));
  assert.doesNotMatch(await kv.get(rows[0].name), /yenileme|izinli/);
  // Yabancı köken ve uydurma anahtar
  assert.equal((await web('POST', '/site/oturum', { key, from: 'https://kotu.example' })).status, 403);
  assert.equal((await go('/site/oturum', { method: 'POST', headers: { Authorization: `Bearer ${key}` } })).status, 403);
  assert.equal((await web('POST', '/site/oturum', { key: 'x'.repeat(43) })).status, 401);
  assert.equal((await web('POST', '/site/oturum')).status, 401);
  assert.equal((await web('OPTIONS', '/site/oturum')).status, 204);
  // Listeden çıkarılan hesap
  await server.setOptions(options({ ...ready, ALLOWED_EMAILS: 'baska@example.com' }));
  assert.equal((await web('POST', '/site/oturum', { key })).status, 401);
  await server.setOptions(options(ready));
  assert.equal((await web('DELETE', '/site/oturum', { key })).status, 200);
  assert.equal((await web('POST', '/site/oturum', { key })).status, 401);
});

test('site girişi: listede olmayan hesaptan bir şey saklanmaz, geri alınan izin oturumu bitirir', async () => {
  const kv = await server.getKVNamespace('OAUTH_KV');
  const count = async () => (await kv.list({ prefix: 'notita-site:' })).keys.length;
  google.email = 'baska@example.com';
  const guest = await (await web('POST', '/site/giris', { body: { code: 'k', verifier } })).json();
  google.email = 'izinli@example.com';
  assert.deepEqual([guest.key, guest.token, await count()], [null, 'erisim', 0]);
  for (const body of [{ code: 'k' }, { code: 'k', verifier: 'kısa' }, { verifier }]) assert.equal((await web('POST', '/site/giris', { body })).status, 400);
  const { scope } = google;
  google.scope = 'openid email';
  assert.equal((await web('POST', '/site/giris', { body: { code: 'k', verifier } })).status, 403);
  google.scope = scope;
  const { key } = await (await web('POST', '/site/giris', { body: { code: 'k', verifier } })).json();
  google.revoked = true;
  const gone = await web('POST', '/site/oturum', { key });
  google.revoked = false;
  assert.deepEqual([gone.status, await count()], [401, 0]);
});

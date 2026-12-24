// Notita sitesinin Drive izni: bir kez girilir, sonra kısa ömürlü erişim anahtarını bu sunucu yeniler.
// Google yenileme anahtarı KV'de, yalnız tarayıcıdaki oturum anahtarıyla açılabilen şifreyle durur; sunucu tek başına okuyamaz.
import { accessToken, allowedEmail, DRIVE_SCOPE, exchangeCode, GoogleRevoked } from './google.js';

const day = 86400;
const idle = 90 * day;
const text = new TextEncoder();
const encode = bytes => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const decode = value => Uint8Array.from(atob(value.replace(/-/g, '+').replace(/_/g, '/')), char => char.charCodeAt(0));
const digest = value => crypto.subtle.digest('SHA-256', text.encode(value));
const place = async key => 'notita-site:' + encode(await digest('yer:' + key));
const cipher = async key => crypto.subtle.importKey('raw', await digest('sifre:' + key), 'AES-GCM', false, ['encrypt', 'decrypt']);

async function store(env, key, session) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await cipher(key), text.encode(JSON.stringify(session)));
  await env.OAUTH_KV.put(await place(key), `${encode(iv)}.${encode(data)}`, { expirationTtl: idle });
}
async function open(env, key) {
  const saved = await env.OAUTH_KV.get(await place(key));
  if (!saved) return null;
  const [iv, data] = saved.split('.').map(decode);
  return JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, await cipher(key), data)));
}

const fail = (status, error) => Response.json({ error }, { status });

async function signIn(request, env) {
  const raw = await request.text();
  if (raw.length > 4096) return fail(400, 'gecersiz');
  let body;
  try { body = JSON.parse(raw); } catch { return fail(400, 'gecersiz'); }
  const { code, verifier } = body ?? {};
  if (typeof code !== 'string' || !code || typeof verifier !== 'string' || !/^[\w.~-]{43,128}$/.test(verifier)) return fail(400, 'gecersiz');
  const google = await exchangeCode(env, code, verifier);
  if (!google.scopes.includes(DRIVE_SCOPE)) return fail(403, 'izin');
  const answer = { token: google.access, expiresIn: google.expiresIn, email: google.email };
  // Listede olmayan hesap yalnız bu bir saatlik izni alır; ondan hiçbir şey saklanmaz.
  if (!allowedEmail(env, google.email) || !google.refresh) return Response.json({ ...answer, key: null });
  const key = encode(crypto.getRandomValues(new Uint8Array(32)));
  await store(env, key, { email: google.email, refresh: google.refresh, at: Date.now() });
  return Response.json({ ...answer, key });
}

async function renew(key, env) {
  const session = await open(env, key);
  if (!session || !allowedEmail(env, session.email)) return fail(401, 'oturum');
  try {
    const token = await accessToken(env, session.refresh, true);
    // Kullanıldıkça süre uzar; günde en çok bir yazma.
    if (Date.now() - session.at > day * 1000) await store(env, key, { ...session, at: Date.now() });
    return Response.json({ token: token.token, expiresIn: Math.max(1, Math.floor((token.expires - Date.now()) / 1000)) });
  } catch (error) {
    if (!(error instanceof GoogleRevoked)) throw error;
    await env.OAUTH_KV.delete(await place(key));
    return fail(401, 'oturum');
  }
}

async function route(request, env, path) {
  if (!env.GOOGLE_CLIENT_SECRET) return fail(503, 'kurulum');
  if (request.method === 'POST' && path === '/site/giris') return signIn(request, env);
  if (path !== '/site/oturum') return fail(404, 'yok');
  const key = /^Bearer ([\w-]{43})$/.exec(request.headers.get('Authorization') ?? '')?.[1];
  if (!key) return fail(401, 'oturum');
  if (request.method === 'POST') return renew(key, env);
  if (request.method !== 'DELETE') return fail(404, 'yok');
  await env.OAUTH_KV.delete(await place(key));
  return Response.json({ ok: true });
}

export async function siteFetch(request, env) {
  const allowed = new URL(env.GOOGLE_REDIRECT_URI).origin;
  // Yalnız Notita sitesinin kökeni kullanabilir.
  if (request.headers.get('Origin') !== allowed) return fail(403, 'koken');
  let response;
  try { response = request.method === 'OPTIONS' ? new Response(null, { status: 204 }) : await route(request, env, new URL(request.url).pathname); }
  catch (error) {
    console.error('site girişi', error?.name, error?.message);
    response = error instanceof GoogleRevoked ? fail(400, 'kod') : fail(502, 'google');
  }
  const headers = response.headers;
  headers.set('Access-Control-Allow-Origin', allowed);
  headers.set('Access-Control-Allow-Headers', 'Authorization, Content-Type');
  headers.set('Access-Control-Allow-Methods', 'POST, DELETE');
  headers.set('Access-Control-Max-Age', '86400');
  headers.set('Vary', 'Origin');
  headers.set('Cache-Control', 'no-store');
  return response;
}

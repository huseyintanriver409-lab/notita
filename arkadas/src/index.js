import { check, current, found, object, ok } from './common.js';
import { hash, issue, redeem } from './codes.js';
import { clearDevices, erase, requestAction, state, unfriend } from './account.js';
import { readLibrary, updateLibrary } from './library.js';
import { createList, listAction } from './lists.js';

async function readBody(request, limit) {
  if (!request.body) return {};
  const reader = request.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let size = 0, text = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > limit) {
        void reader.cancel().catch(() => {});
        check(false, 413, 'buyuk');
      }
      text += decoder.decode(value, { stream: true });
    }
    if (!size) return {};
    const body = JSON.parse(text + decoder.decode());
    check(object(body));
    return body;
  } catch (error) {
    if (error instanceof Response) throw error;
    check(false);
  }
}

async function route(request, env) {
  const { method, headers } = request;
  const path = new URL(request.url).pathname;
  const key = method + ' ' + path;
  if (method === 'OPTIONS') return new Response(null, { status: 204 });
  const db = env.DB;
  let auth = null, session;
  if (key !== 'POST /join') {
    const token = /^Bearer ([\w-]{43})$/i.exec(headers.get('Authorization') || '')?.[1];
    check(token, 401, 'kimlik');
    auth = await hash(token);
    session = await db.prepare('SELECT trusted FROM sessions WHERE hash=?').bind(auth).first();
    check(session, 401, 'kimlik');
  }
  const body = await readBody(request, path === '/library' ? 1048576 : 16384);
  const sql = (query, ...args) => db.prepare(query).bind(auth, ...args);
  const ctx = { db, sql, auth, method, body, secret: env.SETUP_CODE || '', ip: headers.get('CF-Connecting-IP') || '' };
  switch (key) {
    case 'POST /join': return redeem(ctx, true);
    case 'POST /request': return redeem(ctx, false);
    case 'GET /state': return state(ctx);
    case 'DELETE /me': return erase(ctx);
    case 'POST /signout':
      // Son anahtar silinirse kimse bu hesabı kapatamaz.
      check(await sql(`DELETE FROM devices WHERE hash=?1
        AND (SELECT count(*) FROM devices WHERE person=${current})>1 RETURNING hash`).first(), 409, 'son');
      return ok;
    case 'POST /devices/clear': return clearDevices(ctx);
    case 'POST /code':
      check(session.trusted || body.kind === 'device', 403, 'onay');
      return issue(ctx);
  }
  check(session.trusted, 403, 'onay');
  switch (key) {
    case 'PUT /library': return updateLibrary(ctx, true);
    case 'POST /settings': return updateLibrary(ctx, false);
    case 'POST /lists': return createList(ctx);
  }
  const [, resource, id, section, target, ...extra] = path.split('/');
  found(id && !extra.length);
  if (resource === 'lists' && ['POST', 'DELETE'].includes(method)) {
    found(section === undefined || (['items', 'members'].includes(section)
      && (method === 'POST' ? target === undefined || (section === 'items' && target) : target)));
    return listAction(ctx, id, section, target);
  }
  found(section === undefined);
  if (resource === 'library' && method === 'GET') return readLibrary(ctx, id);
  if (resource === 'friends' && method === 'DELETE') return unfriend(ctx, id);
  if (resource === 'requests' && ['POST', 'DELETE'].includes(method)) return requestAction(ctx, id);
  found(false);
}

export default {
  async fetch(request, env) {
    let response;
    try {
      const result = await route(request, env);
      response = result instanceof Response ? result : Response.json(result);
    } catch (error) {
      response = error instanceof Response ? error : Response.json({ error: 'hata' }, { status: 500 });
    }
    const headers = response.headers;
    headers.set('Cache-Control', 'no-store');
    headers.set('X-Content-Type-Options', 'nosniff');
    headers.set('Vary', 'Origin');
    const origin = request.headers.get('Origin');
    if (origin && (env.ORIGINS || '').split(',').map(s => s.trim()).includes(origin)) {
      headers.set('Access-Control-Allow-Origin', origin);
      headers.set('Access-Control-Allow-Headers', 'Authorization, Content-Type');
      headers.set('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE');
    }
    return response;
  },
};
import assert from 'node:assert/strict';
import test from 'node:test';
import { driveStore } from '../js/drive.js?v=22';
import { createNote } from '../js/model.js?v=22';

const stamp = '2026-12-14T10:00:00.000Z';
const file = { id: 'abc', version: '2', modifiedTime: stamp };
const payload = {
  app: 'notita', schema: 5, kinds: [], groups: [], notes: [{ ...createNote('Başlık', 'all', 'n'), custom: 'koru' }],
  routines: [{ id: 'r', name: 'Yürü', days: [1], createdAt: stamp, updatedAt: stamp }],
  checks: [{ routineId: 'r', date: '2026-12-14', checkedAt: stamp }],
  deleted: [{ store: 'groups', id: 'g', deletedAt: stamp }], rev: 1, writtenBy: 'cihaz',
};

test('Drive takvim alanlarını yazıp okur ve hatalı tekrar alt alanlarını reddeder', async () => {
  const note = { ...payload.notes[0], date: '2026-12-16', endDate: '2026-12-17', location: 'Salon',
    color: '#1F4FE0', remindBefore: -540, event: { start: '20:00', end: '01:00' }, icsUid: 'örnek',
    repeat: { freq: 'week', interval: 2, days: [3], until: null, count: 2, except: [] } };
  let data;
  const store = driveStore('t', async (url, options) => {
    if (options.method === 'PATCH') data = JSON.parse(options.body);
    return Response.json(options.method === 'PATCH' ? file : data);
  });
  const valid = { ...payload, notes: [note] };
  await store.write(file, valid);
  assert.deepEqual(await store.read(file), valid);
  for (const fields of [{ endDate: note.date }, { color: {} }, { location: 'x'.repeat(201) }, { remindBefore: 40321 },
    { icsUid: 1 }, ...[{ interval: 0 }, { days: [8] }, { until: note.date }, { except: ['bad'] }]
      .map(change => ({ repeat: { ...note.repeat, ...change } }))]) {
    data = { ...valid, notes: [{ ...note, ...fields }] };
    await assert.rejects(store.read(file), /geçersiz/u);
  }
});

test('Drive sorgusu uygulama alanıyla sınırlıdır, okuma tik zamanını ve ek alanları korur', async () => {
  const calls = [];
  const store = driveStore('token', async (url, options) => {
    calls.push(new URL(url));
    assert.equal(options.headers.Authorization, 'Bearer token');
    if (calls.length === 1) return Response.json({ files: [] });
    if (calls.length === 2) return Response.json({ files: [file] });
    return Response.json(payload, { headers: { ETag: '"v2"' } });
  });
  assert.equal(await store.find(), null);
  const meta = await store.find();
  assert.deepEqual(meta, file);
  assert.deepEqual(await store.read(meta), payload);
  assert.equal(meta.etag, '"v2"');
  assert.equal(calls[0].searchParams.get('spaces'), 'appDataFolder');
  assert.match(calls[0].searchParams.get('q'), /name = 'notita\.json'/);
  assert.equal(calls[2].searchParams.get('alt'), 'media');
});

test('oluşturma metadata ve JSON taşır, güncelleme aynı dosyaya koşullu PATCH gönderir', async () => {
  const calls = [];
  const store = driveStore('t', async (url, options) => {
    calls.push({ url: new URL(url), ...options });
    return Response.json(file);
  });
  assert.deepEqual(await store.write(null, payload), file);
  const [post] = calls;
  assert.equal(post.method, 'POST');
  assert.equal(post.url.searchParams.get('uploadType'), 'multipart');
  const boundary = post.headers['Content-Type'].split('boundary=')[1];
  const parts = post.body.split('--' + boundary);
  assert.equal(parts[3], '--\r\n');
  const jsonPart = part => JSON.parse(part.split('\r\n\r\n')[1]);
  assert.deepEqual(jsonPart(parts[1]), { name: 'notita.json', mimeType: 'application/json', parents: ['appDataFolder'] });
  assert.deepEqual(jsonPart(parts[2]), payload);
  await store.write({ ...file, etag: '"v2"' }, payload);
  const patch = calls[1];
  assert.equal(patch.method, 'PATCH');
  assert.equal(patch.headers['If-Match'], '"v2"');
  assert.equal(patch.url.pathname, '/upload/drive/v3/files/abc');
  assert.equal(patch.url.searchParams.get('uploadType'), 'media');
  assert.deepEqual(JSON.parse(patch.body), payload);
});

test('eksik veya hasarlı arşiv, kimliksiz dosya ve bozuk JSON hata verir', async () => {
  for (const change of [
    { schema: 3 }, { rev: null }, { deleted: undefined }, { checks: null }, { writtenBy: '' },
    { notes: [null] }, { notes: [...payload.notes, ...payload.notes] },
    ...[{ text: {} }, { title: null }, { url: 'bozuk' }, { status: 'başka' }, { inbox: 'true' },
      { event: { start: ['09:00'], end: ['12:00'] }, date: '2026-12-14' }].map(fields =>
      ({ notes: [{ ...payload.notes[0], ...fields }] })),
    { deleted: [{ store: 'notes', id: 'n', deletedAt: '2026-02-31T10:00:00Z' }] },
    { checks: [{ ...payload.checks[0], checkedAt: 'yarın' }] },
  ]) {
    const store = driveStore('t', async () => Response.json({ ...payload, ...change }));
    await assert.rejects(store.read(file), Error);
  }
  await assert.rejects(driveStore('t', async () => Response.json({ files: [{ version: '1' }] })).find());
  await assert.rejects(driveStore('t', async () => new Response('{')).read(file), SyntaxError);
});

test('Drive yetki, kota, çakışma ve ağ hatalarını ayırır', async () => {
  for (const [status, reason, code] of [
    [401, 'authError', 'auth'], [403, 'insufficientPermissions', 'auth'],
    [403, 'rateLimitExceeded', 'quota'], [429, '', 'quota'], [412, '', 'conflict'], [500, '', 'error'],
  ]) {
    const store = driveStore('t', async () => Response.json({ error: { errors: [{ reason }] } }, { status }));
    await assert.rejects(store.find(), { code });
  }
  const offline = driveStore('t', async () => { throw new TypeError('Failed to fetch'); });
  await assert.rejects(offline.find(), { code: 'offline' });
  for (const error of [{ status: 'RESOURCE_EXHAUSTED' }, { errors: [{ domain: 'usageLimits' }] }]) {
    await assert.rejects(driveStore('t', async () => Response.json({ error }, { status: 403 })).find(), { code: 'quota' });
  }
});

test('eşitleme durumlarının her biri ayrı, okunabilir bir metin üretir', async () => {
  const { statusText } = await import('../js/sync.js?v=22');
  const codes = ['synced', 'offline', 'auth', 'setup', 'error', 'syncing'];
  const messages = codes.map(code => statusText(code, stamp));
  assert.equal(new Set(messages).size, codes.length);
  for (const [i, message] of messages.entries()) {
    assert.equal(typeof message, 'string');
    assert.ok(message.trim());
    assert.notEqual(message, codes[i]);
  }
});

test('birden fazla notita.json varsa en eskisi asıl dosya olur, ötekiler ek olarak döner', async () => {
  const older = { id: 'b', version: '1', modifiedTime: stamp, createdTime: '2026-12-14T09:00:00.000Z' };
  const newer = { id: 'a', version: '1', modifiedTime: stamp, createdTime: '2026-12-14T09:00:01.000Z' };
  const calls = [];
  const store = driveStore('t', async (url, options = {}) => {
    calls.push({ url: new URL(url), method: options.method });
    return options.method === 'DELETE' ? new Response(null, { status: 204 }) : Response.json({ files: [newer, older] });
  });
  const meta = await store.find();
  assert.equal(meta.id, 'b');
  assert.deepEqual(meta.extras.map(item => item.id), ['a']);
  await store.remove(meta.extras[0]);
  assert.equal(calls.at(-1).method, 'DELETE');
  assert.match(calls.at(-1).url.pathname, /\/files\/a$/);
});

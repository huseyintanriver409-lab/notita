import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { driveStore } from '../js/drive.js?v=46';
import { createNote, mergeArchives } from '../js/model.js?v=46';
import { allowedEmail } from '../mcp/src/google.js';
import { callTool, mcpFetch } from '../mcp/src/mcp.js';
import { clock, tools } from '../mcp/src/tools.js';

const old = '2026-12-01T10:00:00.000Z';
const note = (id, text, extra = {}) => ({ ...createNote(text, 'all', id), createdAt: old, updatedAt: old, ...extra });
const seed = () => ({
  app: 'notita', schema: 5, rev: 3, writtenBy: 'telefon', exportedAt: old, kinds: [], deleted: [],
  groups: [{ id: 'g1', name: 'Dersler', color: '#1F4FE0', createdAt: old, updatedAt: old }],
  notes: [
    note('n1', 'Markete uğra', { inbox: true, ozel: 'koru' }),
    note('f1', 'Solaris', { kind: 'film', status: 'todo', cover: 'data:image/webp;base64,AAAA' }),
    note('f2', 'Stalker', { kind: 'film', status: 'done', score: 90, doneAt: old }),
  ],
  routines: [{ id: 'r1', name: 'Yürüyüş', days: [0, 1, 2, 3, 4, 5, 6], createdAt: old, updatedAt: old }],
  checks: [],
});

// Sahte Drive, gerçek driveStore'un altında: her okuma ve yazma uygulamanın sıkı doğrulamasından geçer.
// beforeFind ve beforeWrite, araya giren telefonu taklit eder.
function drive(archive = seed()) {
  const state = { archive, extra: null, version: 1, writes: 0, beforeFind: null, beforeWrite: null };
  const meta = () => ({ id: 'dosya', version: String(state.version), modifiedTime: old, createdTime: old });
  const etag = () => `"v${state.version}"`;
  let finds = 0;
  state.store = driveStore('anahtar', async (address, options) => {
    if (options.method === 'PATCH') {
      state.beforeWrite?.();
      if (options.headers['If-Match'] !== etag()) return Response.json({}, { status: 412 });
      state.archive = JSON.parse(options.body);
      state.version += 1;
      state.writes += 1;
      return Response.json(meta());
    }
    if (address.includes('/ikinci?')) return Response.json(state.extra);
    if (address.includes('alt=media')) return Response.json(state.archive, { headers: { ETag: etag() } });
    finds += 1;
    state.beforeFind?.(finds);
    const files = state.archive ? [meta()] : [];
    if (state.extra) files.push({ id: 'ikinci', version: '1', modifiedTime: old, createdTime: '2026-12-02T10:00:00.000Z' });
    return Response.json({ files });
  });
  state.call = (name, input) => callTool(name, input, { store: state.store, zone: 'Europe/Istanbul' });
  state.find = id => state.archive.notes.find(row => row.id === id);
  return state;
}

test('bugün kullanıcının saat dilimine göre hesaplanır', () => {
  assert.deepEqual(clock('Europe/Istanbul', new Date('2026-12-16T21:30:00Z')), { today: '2026-12-17', now: '2026-12-17T00:30' });
});

test('izinli e-posta listesi boşken kimse giremez', () => {
  assert.equal(allowedEmail({}, 'a@example.com'), false);
  assert.equal(allowedEmail({ ALLOWED_EMAILS: ' , ' }, ''), false);
  assert.equal(allowedEmail({ ALLOWED_EMAILS: 'A@example.com, b@example.com' }, 'a@Example.com'), true);
  assert.equal(allowedEmail({ ALLOWED_EMAILS: 'a@example.com' }, 'x@example.com'), false);
});

test('özet ve arama yalnız okur, gömülü görseli Claude\'a göndermez', async () => {
  const d = drive();
  const summary = await d.call('ozet');
  assert.equal(summary.toplam_kayit, 3);
  assert.deepEqual(summary.bekleyen_eserler, { Film: 1 });
  assert.equal(summary.gelen_kutusu[0].id, 'n1');
  assert.equal(summary.bugunun_rutinleri[0].yapildi, false);
  assert.equal(summary.gruplar[0].renk, 'Mavi');
  assert.equal(summary.gruplar[0].tur, undefined);
  assert.ok(summary.turler.every(row => ['not', 'kutuphane'].includes(row.alan)));
  assert.equal(summary.turler.find(row => row.ad === 'Film').alan, 'kutuphane');
  assert.equal(summary.turler.find(row => row.ad === 'Tarif').alan, 'not');
  const found = await d.call('ara', { metin: 'SOLARIS', tur: 'film', durum: 'yapilacak' });
  assert.deepEqual(found.kayitlar.map(row => row.id), ['f1']);
  assert.equal((await d.call('ara', { en_az_puan: 80 })).toplam, 1);
  const full = await d.call('getir', { id: 'f1' });
  assert.equal(full.kayit.kapak, 'kullanıcının kendi görseli');
  assert.doesNotMatch(JSON.stringify([summary, found, full]), /data:image/);
  assert.equal(d.writes, 0);
});

test('puan vermek eseri bitirir, öteki alanlara dokunmaz ve telefondaki kopyayı yener', async () => {
  const d = drive();
  const phone = seed();
  const { kayit } = await d.call('guncelle', { id: 'f1', degisiklikler: { puan: 85 } });
  assert.equal(kayit.puan, 85);
  assert.equal(kayit.durum, 'İzlendi');
  const saved = d.find('f1');
  assert.equal(saved.status, 'done');
  assert.ok(saved.doneAt);
  assert.equal(saved.cover, 'data:image/webp;base64,AAAA');
  assert.equal(d.archive.rev, 4);
  assert.equal(d.archive.writtenBy, 'claude');
  assert.equal(mergeArchives(phone, d.archive).notes.find(row => row.id === 'f1').score, 85);
  await assert.rejects(d.call('guncelle', { id: 'n1', degisiklikler: { grup: 'dersler' } }), /tarihli/);
  await d.call('guncelle', { id: 'n1', degisiklikler: { grup: 'dersler', tarih: '2026-06-01' } });
  assert.equal(d.find('n1').inbox, false);
  assert.equal(d.find('n1').ozel, 'koru');
});

test('etkinlik, tarif ve hazır tür eklenir; aynısı ikinci kez eklenmez', async () => {
  const d = drive();
  const { eklenen } = await d.call('ekle', { kayitlar: [
    { baslik: 'Fizik dersi', tarih: '2026-12-19', baslangic: '14:00', bitis: '15:30', grup: 'Dersler', hatirlatma: '2026-12-19T13:30' },
    { tur: 'tarif', baslik: 'Mercimek', metin: '1 bardak mercimek' },
    { tur: 'Tiyatro', baslik: 'Hamlet', puan: 70 },
    { link: 'https://youtu.be/abc' },
  ] });
  assert.equal(eklenen.length, 4);
  assert.equal(eklenen[0].saat, '14:00–15:30');
  const [lesson, recipe, play, link] = eklenen.map(row => d.find(row.id));
  assert.deepEqual([lesson.kind, lesson.groupId, lesson.status], ['not', 'g1', null]);
  assert.equal(recipe.kind, 'tarif');
  assert.deepEqual([play.kind, play.status, play.score], ['tiyatro', 'done', 70]);
  assert.deepEqual(d.archive.kinds.map(row => row.name), ['Tiyatro']);
  assert.deepEqual([link.kind, link.source, link.title], ['link', 'youtube', 'youtu.be']);
  const again = await d.call('ekle', { kayitlar: [{ tur: 'film', baslik: 'solaris' }] });
  assert.equal(again.zaten_var[0].id, 'f1');
  assert.equal(d.writes, 1);
});

test('silinen kayıt ve kaldırılan tik telefondan geri gelmez', async () => {
  const d = drive();
  const phone = seed();
  await d.call('sil', { id: 'n1' });
  assert.equal(mergeArchives(phone, d.archive).notes.some(row => row.id === 'n1'), false);
  const today = clock('Europe/Istanbul').today;
  assert.equal((await d.call('rutin_tikle', { rutin: 'yuruyus' })).seri, 1);
  const ticked = structuredClone(d.archive);
  assert.equal(ticked.checks[0].date, today);
  assert.equal((await d.call('rutin_tikle', { rutin: 'r1', yapildi: false })).seri, 0);
  assert.equal(mergeArchives(ticked, d.archive).checks.length, 0);
  const unticked = structuredClone(d.archive);
  await d.call('rutin_tikle', { rutin: 'r1' });
  assert.equal(mergeArchives(unticked, d.archive).checks.length, 1);
  const writes = d.writes;
  await d.call('rutin_tikle', { rutin: 'r1' });
  assert.equal(d.writes, writes);
});

test('grup eklenir, adı ve rengi değişir, aynı ad ikinci kez alınmaz', async () => {
  const d = drive();
  const { eklenen } = await d.call('grup_kaydet', { ad: 'Yemek planı', renk: 'çam' });
  assert.equal(eklenen.renk, 'Çam');
  assert.equal(eklenen.tur, undefined);
  await d.call('grup_kaydet', { grup: 'yemek plani', ad: 'Yemekler' });
  assert.equal(d.archive.groups.find(row => row.id === eklenen.id).name, 'Yemekler');
  await assert.rejects(d.call('grup_kaydet', { ad: 'DERSLER' }), /zaten var/);
  const { eklenen: dersler } = await d.call('grup_kaydet', { ad: 'Sınavlar' });
  assert.equal(dersler.tur, undefined);
  assert.equal(d.archive.groups.find(row => row.id === dersler.id).scope, undefined);
  const changed = await d.call('grup_kaydet', { grup: dersler.id, ad: 'Projeler' });
  assert.equal(changed.grup.ad, 'Projeler');
  await assert.rejects(d.call('grup_kaydet', { grup: dersler.id }), /ad ya da renk/);
});

test('geçersiz girdide hiçbir şey yazılmaz ve neden söylenir', async () => {
  const d = drive();
  const bad = [
    ['ekle', { kayitlar: [{ baslik: 'İyi' }, { baslik: 'Kötü', tarih: '2026-02-30' }] }, /2\. kayıt: Tarih/],
    ['ekle', { kayitlar: [{}] }, /boş olamaz/],
    ['ekle', { kayitlar: [{ baslik: 'x', link: 'javascript:alert(1)' }] }, /Link http/],
    ['ekle', { kayitlar: [{ baslik: 'x', baslangic: '10:00', bitis: '11:00' }] }, /tarih de gerekli/],
    ['guncelle', { id: 'n1', degisiklikler: { puan: 80 } }, /yalnız eserlere/],
    ['guncelle', { id: 'f1', degisiklikler: { puan: 101 } }, /1–100/],
    ['guncelle', { id: 'f1', degisiklikler: { id: 'baska' } }, /Bilinmeyen alan/],
    ['guncelle', { id: 'yok', degisiklikler: { baslik: 'x' } }, /kimlikli kayıt yok/],
    ['rutin_tikle', { rutin: 'r1', tarih: '2999-01-01' }, /Gelecek/],
    ['olmayan', {}, /Bilinmeyen araç/],
  ];
  for (const [name, input, message] of bad) await assert.rejects(d.call(name, input), message);
  assert.equal(d.writes, 0);
  await assert.rejects(drive(null).call('ozet'), /Drive'da Notita verisi yok/);
});

test('telefon araya girerse değişiklik güncel dosyada baştan uygulanır', async () => {
  const d = drive();
  d.beforeFind = count => {
    if (count !== 2) return;
    d.archive.notes.push(note('tel', 'Telefondan'));
    d.version += 1;
  };
  await d.call('ekle', { kayitlar: [{ baslik: 'Claude\'dan' }] });
  assert.equal(d.writes, 1);
  assert.deepEqual(d.archive.notes.slice(-2).map(row => row.title), ['Telefondan', 'Claude\'dan']);
  d.beforeFind = () => { d.version += 1; };
  await assert.rejects(d.call('sil', { id: 'tel' }), /başka bir cihazdan/);
  assert.ok(d.find('tel'));
});

test('yazma anında Drive çakışma bildirirse yeniden denenir', async () => {
  const d = drive();
  d.beforeWrite = () => {
    d.beforeWrite = null;
    d.archive.notes.push(note('tel', 'Telefondan'));
    d.version += 1;
  };
  await d.call('sil', { id: 'n1' });
  assert.deepEqual([d.writes, Boolean(d.find('tel')), Boolean(d.find('n1'))], [1, true, false]);
});

test('ikinci notita.json birleştirilir, silinen kayıt oradan geri gelmez', async () => {
  const d = drive();
  d.extra = { ...seed(), notes: [...seed().notes, note('iki', 'İkinci dosyadan')] };
  await d.call('sil', { id: 'n1' });
  assert.ok(d.find('iki'));
  assert.equal((await d.call('ara', { metin: 'markete' })).toplam, 0);
});

test('tür değişimi, hatırlatma ve silinmiş hazır türün geri gelmesi geçerli kayıt üretir', async () => {
  const d = drive();
  await d.call('guncelle', { id: 'f2', degisiklikler: { tur: 'Not' } });
  const plain = d.find('f2');
  assert.deepEqual([plain.kind, plain.status, plain.score, plain.doneAt, plain.cover], ['not', null, null, null, null]);
  await d.call('guncelle', { id: 'n1', degisiklikler: { hatirlatma: '2026-12-20T09:00' } });
  await d.call('guncelle', { id: 'n1', degisiklikler: { hatirlatma_tamam: true } });
  assert.equal(d.find('n1').remindDone, true);
  await d.call('guncelle', { id: 'n1', degisiklikler: { hatirlatma: '2026-12-21' } });
  assert.equal(d.find('n1').remindDone, false);
  d.archive.deleted.push({ store: 'kinds', id: 'manga', deletedAt: new Date().toISOString() });
  const phone = structuredClone(d.archive);
  await d.call('guncelle', { id: 'n1', degisiklikler: { tur: 'manga', durum: 'bitti' } });
  assert.deepEqual(mergeArchives(phone, d.archive).kinds.map(row => row.id), ['manga']);
  assert.equal((await d.call('getir', { id: 'n1' })).kayit.durum, 'Okundu');
});

test('sunucu uygulamayla aynı modül sürümünü kullanır', async () => {
  const read = path => readFile(new URL(path, import.meta.url), 'utf8');
  const [, version] = (await read('../index.html')).match(/js\/app\.js\?v=(\d+)/);
  for (const file of ['mcp', 'tools']) {
    for (const [, used] of (await read(`../mcp/src/${file}.js`)).matchAll(/\?v=(\d+)/g)) assert.equal(used, version, file);
  }
});

test('MCP protokolü: tanışma, araç listesi, hata ve bildirim', async () => {
  const d = drive();
  const post = async body => mcpFetch(new Request('https://x/mcp', { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body) }),
    { store: d.store, zone: 'Europe/Istanbul' });
  const rpc = (method, params, id = 1) => ({ jsonrpc: '2.0', id, method, params });
  const hello = await (await post(rpc('initialize', { protocolVersion: '2025-06-18' }))).json();
  assert.equal(hello.result.protocolVersion, '2025-06-18');
  const list = (await (await post(rpc('tools/list'))).json()).result.tools;
  assert.deepEqual(list.map(tool => tool.name), tools.map(tool => tool.name));
  assert.ok(list.every(tool => !('run' in tool) && tool.inputSchema.type === 'object'));
  const failed = await (await post(rpc('tools/call', { name: 'getir', arguments: { id: 'yok' } }))).json();
  assert.equal(failed.result.isError, true);
  assert.equal((await post({ jsonrpc: '2.0', method: 'notifications/initialized' })).status, 202);
  assert.equal((await post('{')).status, 400);
  assert.equal((await mcpFetch(new Request('https://x/mcp'), {})).status, 405);
  // Aynı istekteki iki yazma da kalır.
  await post([rpc('tools/call', { name: 'ekle', arguments: { kayitlar: [{ baslik: 'A' }] } }, 1), rpc('tools/call', { name: 'ekle', arguments: { kayitlar: [{ baslik: 'B' }] } }, 2)]);
  assert.deepEqual(d.archive.notes.slice(-2).map(row => row.title), ['A', 'B']);
});

test('ilerleme yazılır, okunur, temizlenir ve eser türüne göre doğrulanır', async () => {
  const d = drive();
  const change = degisiklikler => d.call('guncelle', { id: 'f1', degisiklikler });
  await assert.rejects(change({ ilerleme: 4 }), /İlerleme/);
  assert.equal((await change({ tur: 'anime', ilerleme: 9 })).kayit.ilerleme, 9);
  assert.equal((await d.call('getir', { id: 'f1' })).kayit.ilerleme, 9);
  await assert.rejects(change({ ilerleme: 10000 }), /İlerleme/);
  const cleared = await change({ ilerleme: null });
  assert.equal(Object.hasOwn(cleared.kayit, 'ilerleme'), false);
  assert.equal(d.archive.notes.find(n => n.id === 'f1').progress, null);
});

test('araçlar var olan satırları yerinde değiştirmez', () => {
  const freeze = value => { if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); } return value; };
  const base = seed();
  Object.assign(base.notes[0], { date: '2026-12-14', event: { start: '10:00', end: '11:00' }, remindBefore: 10,
    repeat: { freq: 'week', interval: 1, days: [1], until: null, count: null, except: [] } });
  base.checks.push({ routineId: 'r1', date: '2026-12-15', checkedAt: old });
  base.alarms = [{ id: 'a1', name: 'Kreatin', times: ['23:00'], days: [1, 2, 3, 4, 5, 6, 0], on: true, removed: false, createdAt: old, updatedAt: old }];
  const inputs = [['ozet', {}], ['ara', { metin: 'solaris' }], ['ara', { baslangic: '2026-12-01', bitis: '2026-12-31' }], ['getir', { id: 'n1' }],
    ['ekle', { kayitlar: [{ baslik: 'Yeni', tur: 'Opera' }] }], ['guncelle', { id: 'f1', degisiklikler: { puan: 80, elestiri: 'iyi' } }],
    ...['bu', 'sonrakiler', 'hepsi'].flatMap(kapsam => [
      ['guncelle', { id: 'n1', olusum: '2026-12-21', kapsam, degisiklikler: { konum: 'Yer', baslangic: '09:00' } }], ['sil', { id: 'n1', olusum: '2026-12-21', kapsam }]]),
    ['sil', { id: 'f2' }], ['grup_kaydet', { ad: 'Yeni takvim' }], ['grup_kaydet', { grup: 'g1', renk: 'Mor' }],
    ['rutin_tikle', { rutin: 'r1', tarih: '2026-12-16' }], ['rutin_tikle', { rutin: 'r1', tarih: '2026-12-15', yapildi: false }],
    ['hatirlatici_kaydet', { ad: 'İlaç', saatler: ['09:00'] }], ['hatirlatici_kaydet', { hatirlatici: 'a1', saatler: ['22:00'] }], ['hatirlatici_kaydet', { hatirlatici: 'a1', sil: true }]];
  assert.deepEqual([...new Set(inputs.map(([name]) => name))].sort(), tools.map(tool => tool.name).sort());
  for (const [name, input] of inputs) {
    const draft = Object.fromEntries(Object.entries(freeze(structuredClone(base))).map(([key, value]) => [key, Array.isArray(value) ? [...value] : value]));
    assert.ok(tools.find(tool => tool.name === name).run(draft, input, { time: { today: '2026-12-16', now: '2026-12-16T12:00' }, stamp: '2026-12-16T09:00:00.000Z', uid: () => 'yeni' }), name);
  }
});

test('hatırlatıcı kurulur, değişir, kapanır, silinir; öteki araçlar onu düşürmez', async () => {
  const d = drive();
  await d.call('hatirlatici_kaydet', { ad: 'Kreatin', saatler: ['23:00'] });
  await assert.rejects(d.call('hatirlatici_kaydet', { ad: 'kreatin', saatler: ['22:00'] }), /zaten var/);
  await assert.rejects(d.call('hatirlatici_kaydet', { ad: 'X', saatler: ['9'] }), /SS:DD/);
  await assert.rejects(d.call('hatirlatici_kaydet', { ad: 'X' }), /ad ve saatler/);
  await d.call('ekle', { kayitlar: [{ metin: 'başka' }] });
  const [row] = (await d.call('ozet')).hatirlaticilar;
  assert.deepEqual([row.ad, row.saatler, row.gunler, row.acik], ['Kreatin', ['23:00'], 'her gün', true]);
  await d.call('hatirlatici_kaydet', { hatirlatici: 'Kreatin', gunler: ['pazartesi'], acik: false });
  const [changed] = (await d.call('ozet')).hatirlaticilar;
  assert.deepEqual([changed.id, changed.saatler, changed.gunler, changed.acik], [row.id, ['23:00'], ['pazartesi'], false]);
  await d.call('hatirlatici_kaydet', { hatirlatici: row.id, sil: true });
  assert.deepEqual((await d.call('ozet')).hatirlaticilar, []);
});

test('okuma satırları tek tek denetlemez, yazma bozuk dosyayı reddeder', async () => {
  const d = drive();
  d.archive.notes[0].remindDone = 'evet';
  assert.equal((await d.call('ara', { metin: 'SOLARİS' })).toplam, 1);
  await assert.rejects(d.call('ekle', { kayitlar: [{ baslik: 'Yeni' }] }), /biçimi geçersiz/);
  assert.equal(d.writes, 0);
  d.archive = { app: 'notita', schema: 5, notes: 'bozuk' };
  await assert.rejects(d.call('ozet'), /biçimi geçersiz/);
});

test('aynı değerle güncelleme ve aynı tik Drive\'a yazmaz', async () => {
  const d = drive();
  await d.call('rutin_tikle', { rutin: 'r1' });
  assert.equal(d.writes, 1);
  assert.match((await d.call('rutin_tikle', { rutin: 'r1' })).kayit_durumu, /gerekmedi/);
  assert.equal(d.writes, 1);
});

test('listede başlığı ve linki yineleyen metin gösterilmez, getir tamamını verir', async () => {
  const d = drive();
  const link = 'https://example.com/a';
  const { eklenen: [row, other] } = await d.call('ekle', { kayitlar: [
    { baslik: 'Paylaşılan', metin: `Paylaşılan\n${link}`, link }, { baslik: 'Paylaşılan', metin: `Paylaşılan\nnotum\n${link}`, link }] });
  assert.equal(Object.hasOwn(row, 'metin'), false);
  assert.match(other.metin, /notum/);
  assert.equal((await d.call('getir', { id: row.id })).kayit.metin, `Paylaşılan\n${link}`);
});

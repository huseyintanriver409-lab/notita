import assert from 'node:assert/strict';
import test from 'node:test';
import { validateImport } from '../js/backup.js?v=43';
import { createNote } from '../js/model.js?v=43';
import { tools } from '../mcp/src/tools.js';

const old = '2026-12-01T10:00:00.000Z';
const rule = (freq, more) => ({ freq, interval: 1, days: [], until: null, count: null, except: [], ...more });
const row = (id, title, more) => ({ ...createNote(title, 'all', id), createdAt: old, updatedAt: old, ...more });

// Araçlar saf işlev: "şimdi" sabitlenir (16 Aralık 2026 Çarşamba 12:00, kullanıcı saati).
function kit(...notes) {
  const archive = { notes, groups: [], routines: [], checks: [], kinds: [], deleted: [] };
  let id = 0;
  const env = { time: { today: '2026-12-16', now: '2026-12-16T12:00' }, stamp: '2026-12-16T09:00:00.000Z', uid: () => `yeni${++id}` };
  return { archive, call: (name, input = {}) => tools.find(tool => tool.name === name).run(archive, input, env) };
}
const lesson = () => row('ders', 'Ders', { date: '2026-12-01', event: { start: '10:00', end: '11:30' }, repeat: rule('week', { days: [2, 4] }), remindBefore: 30, remindAt: '2026-12-17T09:30' });
const days = (call, from, to) => call('ara', { metin: 'Ders', baslangic: from, bitis: to }).kayitlar.map(item => `${item.tarih} ${item.saat}`);

test('yeni takvim alanları eklenir, okunur ve yedek doğrulamasından aynen geçer', () => {
  const { archive, call } = kit();
  const { eklenen: [added] } = call('ekle', { kayitlar: [{
    baslik: 'Gece nöbeti', tarih: '2026-12-18', bitis_gunu: '2026-12-19', baslangic: '22:00', bitis: '08:00',
    tekrar: { siklik: 'hafta', aralik: 2, gunler: ['Cuma'], kez: 5 }, konum: 'Merkez', renk: 'Çelik', once_hatirlat: 60,
  }] });
  assert.deepEqual([added.tarih, added.bitis_gunu, added.saat, added.konum, added.renk], ['2026-12-18', '2026-12-19', '22:00–08:00', 'Merkez', 'Çelik']);
  assert.equal(added.tekrar, 'Her 2 hafta Cum · 5 kez');
  assert.equal(added.hatirlatma, '2026-12-18T21:00');
  assert.deepEqual(call('getir', { id: added.id }).kayit.tekrar, { siklik: 'hafta', aralik: 2, gunler: ['cuma'], kez: 5 });
  const [note] = archive.notes;
  const { notes: [checked] } = validateImport({ app: 'notita', schema: 5, exportedAt: old, ...archive });
  for (const key of ['endDate', 'repeat', 'event', 'location', 'color', 'remindBefore', 'remindAt']) assert.deepEqual(checked[key], note[key], key);
});

test('özet ve tarih aralıklı arama tekrarları günü gününe verir', () => {
  const { call } = kit(lesson(), row('gezi', 'Gezi', { date: '2026-12-15', endDate: '2026-12-17' }));
  const overview = call('ozet');
  assert.deepEqual(overview.bugun.map(item => [item.baslik, item.tarih, item.bitis_gunu]), [['Gezi', '2026-12-15', '2026-12-17']]);
  assert.deepEqual(overview.bu_hafta.map(item => item.tarih), ['2026-12-17', '2026-12-22']);
  assert.deepEqual(days(call, '2026-12-14', '2026-12-24'), ['2026-12-15 10:00–11:30', '2026-12-17 10:00–11:30', '2026-12-22 10:00–11:30', '2026-12-24 10:00–11:30']);
  assert.equal(call('ara', { metin: 'Ders', baslangic: '2026-12-16' }).kayitlar[0].tarih, '2026-12-17');
  assert.equal(call('ara', { metin: 'Ders', bitis: '2026-11-30' }).toplam, 0);
});

test('tek gün, sonrakiler ve bütün seri ayrı değişir', () => {
  const { archive, call } = kit(lesson());
  const { kayit } = call('guncelle', { id: 'ders', olusum: '2026-12-17', kapsam: 'bu', degisiklikler: { tarih: '2026-12-18', baslangic: '14:00', bitis: '15:00' } });
  assert.deepEqual([kayit.tarih, kayit.saat, kayit.tekrar, kayit.hatirlatma], ['2026-12-18', '14:00–15:00', undefined, '2026-12-18T13:30']);
  assert.deepEqual(days(call, '2026-12-14', '2026-12-24'), ['2026-12-15 10:00–11:30', '2026-12-18 14:00–15:00', '2026-12-22 10:00–11:30', '2026-12-24 10:00–11:30']);
  assert.equal(archive.notes.find(note => note.id === 'ders').remindAt, '2026-12-22T09:30');
  call('guncelle', { id: 'ders', olusum: '2026-12-24', kapsam: 'sonrakiler', degisiklikler: { konum: 'Oda 4' } });
  const places = call('ara', { metin: 'Ders', baslangic: '2026-12-22', bitis: '2026-12-29' }).kayitlar.map(item => [item.tarih, item.konum]);
  assert.deepEqual(places, [['2026-12-22', undefined], ['2026-12-24', 'Oda 4'], ['2026-12-29', 'Oda 4']]);
  call('guncelle', { id: 'ders', kapsam: 'hepsi', degisiklikler: { baslik: 'Ders A' } });
  assert.equal(archive.notes.find(note => note.id === 'ders').title, 'Ders A');
  assert.equal(new Set(archive.notes.map(note => note.id)).size, 3);
});

test('seriden tek gün ya da tamamı silinir', () => {
  const { archive, call } = kit(lesson());
  assert.equal(call('sil', { id: 'ders', olusum: '2026-12-17', kapsam: 'bu' }).silinen.tarih, '2026-12-17');
  assert.deepEqual(days(call, '2026-12-14', '2026-12-22'), ['2026-12-15 10:00–11:30', '2026-12-22 10:00–11:30']);
  assert.equal(archive.deleted.length, 0);
  call('sil', { id: 'ders', olusum: '2026-12-22', kapsam: 'sonrakiler' });
  assert.deepEqual(days(call, '2026-12-14', '2027-01-30'), ['2026-12-15 10:00–11:30']);
  call('sil', { id: 'ders', kapsam: 'hepsi' });
  assert.deepEqual([archive.notes.length, archive.deleted[0].id], [0, 'ders']);
});

test('tarih taşınınca bitiş günü ve önceden hatırlatma birlikte kayar, tamamlanan hatırlatma sonraki tekrara geçer', () => {
  const { archive, call } = kit(row('gezi', 'Gezi', { date: '2026-12-20', endDate: '2026-12-22' }), lesson());
  call('guncelle', { id: 'gezi', degisiklikler: { tarih: '2026-12-25', once_hatirlat: -540 } });
  const trip = () => archive.notes.find(note => note.id === 'gezi');
  assert.deepEqual([trip().endDate, trip().remindAt], ['2026-12-27', '2026-12-25T09:00']);
  call('guncelle', { id: 'gezi', degisiklikler: { tarih: null } });
  assert.deepEqual([trip().endDate, trip().remindBefore, trip().remindAt], [null, null, null]);
  call('guncelle', { id: 'ders', degisiklikler: { hatirlatma_tamam: true } });
  assert.equal(archive.notes.find(note => note.id === 'ders').remindAt, '2026-12-22T09:30');
});

test('eksik kapsam ve geçersiz takvim alanı neden söylenerek reddedilir', () => {
  const { archive, call } = kit(lesson(), row('tek', 'Tek', { date: '2026-12-20', event: { start: '10:00', end: '11:00' } }));
  const before = structuredClone(archive);
  const edit = (degisiklikler, more) => () => call('guncelle', { id: 'tek', degisiklikler, ...more });
  assert.throws(() => call('guncelle', { id: 'ders', degisiklikler: { baslik: 'x' } }), /kapsam ver/);
  assert.throws(() => call('sil', { id: 'ders' }), /kapsam ver/);
  assert.throws(() => call('sil', { id: 'ders', kapsam: 'bu' }), /olusum ver/);
  assert.throws(() => call('sil', { id: 'ders', kapsam: 'bu', olusum: '2026-12-16' }), /tekrarlanmıyor/);
  assert.throws(edit({ bitis: '09:00' }), /Ertesi güne/);
  assert.throws(edit({ bitis_gunu: '2026-12-19' }), /bitis_gunu/);
  assert.throws(edit({ renk: 'gökkuşağı' }), /Renkler/);
  assert.throws(edit({ tekrar: { siklik: 'saat' } }), /siklik/);
  assert.throws(edit({ tekrar: { siklik: 'hafta', gunler: ['salı', 'yarın'] } }), /Günler/);
  assert.throws(edit({ tekrar: { siklik: 'gun', kez: 2, bitis_tarihi: '2026-12-30' } }), /ikisi birden/);
  assert.throws(edit({ once_hatirlat: 99999 }), /dakika/);
  assert.deepEqual(archive, before);
});

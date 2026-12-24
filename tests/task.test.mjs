import assert from 'node:assert/strict';
import test from 'node:test';
import { planAlerts } from '../js/alerts.js?v=51';
import { makeExport, validateImport } from '../js/backup.js?v=51';
import { driveStore } from '../js/drive.js?v=51';
import { archivesEqual, createNote, mergeArchives, overdueTasks } from '../js/model.js?v=51';
import { splitOccurrence, tickFields } from '../js/recurrence.js?v=51';
import { isTask, isTaskDone, normalizeTask } from '../js/task.js?v=51';
import { tools } from '../mcp/src/tools.js';

const old = '2026-12-01T10:00:00.000Z';
const now = new Date('2026-12-16T12:00');
const daily = (more = {}) => ({ freq: 'day', interval: 1, days: [], until: null, count: null, except: [], ...more });
const row = (id, title, more) => ({ ...createNote(title, 'all', id), createdAt: old, updatedAt: old, ...more });
const series = (more = {}) => row('s', 'İlaç', { date: '2026-12-14', repeat: daily(), task: ['2026-12-15', '2026-12-17'], ...more });
const file = (...notes) => ({ app: 'notita', schema: 5, rev: 1, writtenBy: 'sınama', exportedAt: old, kinds: [], deleted: [],
  groups: [], notes, routines: [], checks: [] });

test('görev alanı ayıklanır; alanı olmayan eski kayıt görev olmaz', () => {
  assert.equal(normalizeTask(undefined, '2026-12-16', null), null);
  assert.equal(normalizeTask([], null, null), null);
  assert.deepEqual(normalizeTask(['2026-12-18', 'x', '2026-12-17', '2026-12-18'], '2026-12-16', daily()), ['2026-12-17', '2026-12-18']);
  const { task, ...legacy } = row('a', 'Eski', { date: '2026-12-16' });
  const [note] = validateImport(file(legacy)).notes;
  assert.equal(note.task, null);
  assert.equal(isTask(note), false);
  assert.equal(archivesEqual({ notes: [legacy] }, { notes: [{ ...legacy, task: null }] }), true);
  assert.equal(archivesEqual({ notes: [legacy] }, { notes: [{ ...legacy, task: [] }] }), false);
});

test('yedek gidiş dönüşünde ve birleştirmede tikler korunur', () => {
  const notes = [series(), row('t', 'Fatura', { date: '2026-12-16', task: [] })];
  const exported = makeExport(notes, []);
  assert.equal(exported.schema, 5);
  assert.deepEqual(validateImport(JSON.parse(JSON.stringify(exported))).notes.map(note => note.task), [['2026-12-15', '2026-12-17'], []]);
  const ticked = { ...notes[1], task: ['2026-12-16'], updatedAt: '2026-12-02T10:00:00.000Z' };
  assert.deepEqual(mergeArchives(file(...notes), file(ticked)).notes.find(note => note.id === 't').task, ['2026-12-16']);
});

test('Drive doğrulaması dağınık tiki kabul eder, dizi olmayanı reddeder', async () => {
  const read = note => driveStore('anahtar', async () => Response.json(file(note))).read({ id: 'd' });
  for (const more of [{ date: '2026-12-16', task: ['2026-12-01'] }, { date: null, task: ['2026-12-01'] },
    { date: '2026-12-16', task: ['bozuk', 3, 'bozuk'] }]) {
    assert.deepEqual((await read(row('a', 'Not', more))).notes[0].task, more.task);
  }
  await assert.rejects(read(row('a', 'Not', { date: '2026-12-16', task: true })), /biçimi geçersiz/);
});

test('seri bölünürken tikler günleriyle taşınır', () => {
  const split = (scope, changes, date = '2026-12-17') => splitOccurrence(series(), date, scope, changes, now);
  const one = split('this', { date: '2026-12-20' });
  assert.deepEqual([one.update.task, one.create.task], [['2026-12-15'], ['2026-12-20']]);
  const next = split('following', { date: '2026-12-18' });
  assert.deepEqual([next.update.task, next.create.task], [['2026-12-15'], ['2026-12-18']]);
  assert.deepEqual(split('all', { date: '2026-12-18' }).update.task, ['2026-12-16', '2026-12-18']);
  assert.deepEqual(split('all', { repeat: null }, '2026-12-15').update.task, []);
  assert.deepEqual(split('all', { repeat: null }, '2026-12-14').update.task, []);
  assert.deepEqual(split('this', null).update.task, ['2026-12-15']);
  const single = row('t', 'Fatura', { date: '2026-12-16', task: ['2026-12-16'] });
  assert.deepEqual(splitOccurrence(single, '2026-12-16', 'all', { repeat: daily() }, now).update.task, ['2026-12-16']);
});

test('tik hatırlatmaya uyar ve geri alınır', () => {
  const note = series({ task: [], remindBefore: -540, remindAt: '2026-12-17T09:00' });
  const done = tickFields(note, '2026-12-17', true, now);
  assert.deepEqual(done, { task: ['2026-12-17'], remindAt: '2026-12-18T09:00', remindDone: false });
  assert.deepEqual(tickFields({ ...note, ...done }, '2026-12-17', false, now), { task: [], remindAt: '2026-12-17T09:00', remindDone: false });
  const once = row('t', 'Fatura', { date: '2026-12-18', task: [], remindAt: '2026-12-18T09:00' });
  assert.deepEqual(tickFields(once, '2026-12-18', true, now), { task: ['2026-12-18'], remindDone: true });
  assert.deepEqual(tickFields({ ...once, task: ['2026-12-18'], remindDone: true }, '2026-12-18', false, now), { task: [], remindDone: false });
});

test('geciken görevler: tek, tekrarlı, çok günlü; bugün ve tiklenen sayılmaz', () => {
  const task = (id, date, more) => row(id, id, { date, task: [], ...more });
  const found = overdueTasks([task('tek', '2026-12-10'), task('bugun', '2026-12-16'), task('bitti', '2026-12-10', { task: ['2026-12-10'] }),
    task('seri', '2026-12-01', { repeat: daily() }), task('tikli', '2026-12-01', { repeat: daily(), task: ['2026-12-15'] }),
    task('uzun', '2026-12-12', { endDate: '2026-12-14' }), task('suren', '2026-12-12', { endDate: '2026-12-16' }),
    row('duz', 'Not', { date: '2026-12-10' })], '2026-12-16');
  assert.deepEqual(found.map(({ note, date, days }) => [note.id, date, days]),
    [['tek', '2026-12-10', 6], ['uzun', '2026-12-12', 2], ['seri', '2026-12-15', 1]]);
});

test('bildirim planı tiklenen günü atlar, serinin kalanı kurulur', () => {
  const at = plan => plan.map(item => item.at.getDate());
  // Hatırlatma eskiden hesaplanmış, o gün sonradan tiklenmiş.
  const note = series({ repeat: daily({ until: '2026-12-20' }), task: ['2026-12-17', '2026-12-19'], remindBefore: -540, remindAt: '2026-12-17T09:00' });
  assert.deepEqual(at(planAlerts([note], now)), [18, 20]);
  const early = { ...note, remindBefore: 1440, remindAt: '2026-12-16T00:00', task: ['2026-12-17'] };
  assert.deepEqual(at(planAlerts([early], new Date('2026-12-15T12:00'))), [17, 18, 19]);
  const once = row('t', 'Fatura', { date: '2026-12-18', task: ['2026-12-18'], remindAt: '2026-12-18T09:00' });
  assert.deepEqual(planAlerts([once], now), []);
  assert.equal(planAlerts([{ ...once, task: [] }], now).length, 1);
});

// Araçlar: "şimdi" 16 Aralık 2026 12:00; arşiv satırları donmuş, yerinde değişiklik patlar.
function kit(...notes) {
  const freeze = value => { if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); } return value; };
  const archive = file(...notes.map(freeze));
  let id = 0;
  const env = { time: { today: '2026-12-16', now: '2026-12-16T12:00' }, stamp: '2026-12-16T09:00:00.000Z', uid: () => `yeni${++id}` };
  return { archive, call: (name, input = {}) => tools.find(tool => tool.name === name).run(archive, input, env),
    find: key => archive.notes.find(note => note.id === key) };
}

test('görev eklenir, tiklenir, düz kayda döner; kurallar söylenir', () => {
  const { archive, call, find } = kit(row('f', 'Solaris', { kind: 'film', status: 'todo' }), row('d', 'Menü', { date: '2026-12-16' }));
  const { eklenen: [added] } = call('ekle', { kayitlar: [{ baslik: 'Menü', tarih: '2026-12-16', gorev: true }] });
  assert.deepEqual([added.gorev, added.yapildi], [true, false]);
  assert.equal(archive.notes.length, 3);
  assert.equal(Object.hasOwn(call('getir', { id: 'd' }).kayit, 'gorev'), false);
  const change = (degisiklikler, id = added.id) => call('guncelle', { id, degisiklikler }).kayit;
  assert.equal(change({ yapildi: true }).yapildi, true);
  assert.equal(change({ gorev: true }).yapildi, true);
  assert.deepEqual(find(added.id).task, ['2026-12-16']);
  assert.equal(change({ tarih: '2026-12-20' }).yapildi, true);
  assert.deepEqual(find(added.id).task, ['2026-12-20']);
  assert.equal(change({ yapildi: false }).yapildi, false);
  assert.equal(Object.hasOwn(change({ gorev: false }), 'gorev'), false);
  assert.equal(find(added.id).task, null);
  assert.throws(() => change({ yapildi: true }), /yalnız görevde/);
  assert.throws(() => change({ gorev: true }, 'f'), /görev olamaz/);
  assert.throws(() => call('ekle', { kayitlar: [{ baslik: 'x', gorev: true }] }), /tarih de gerekli/);
  assert.throws(() => change({ gorev: 'evet' }), /true ya da false/);
});

test('MCP tiki hatırlatmayı kullanıcının saatine göre kurar', () => {
  const { call, find } = kit(row('t', 'Fatura', { date: '2026-12-16', task: [], remindAt: '2026-12-16T11:00', remindDone: true }),
    series({ task: [], remindBefore: -780, remindAt: '2026-12-16T13:00' }));
  call('guncelle', { id: 't', degisiklikler: { yapildi: true } });
  call('guncelle', { id: 't', degisiklikler: { yapildi: false } });
  assert.equal(find('t').remindDone, true);
  call('guncelle', { id: 's', olusum: '2026-12-16', degisiklikler: { yapildi: true } });
  assert.equal(find('s').remindAt, '2026-12-17T13:00');
});

test('seride tek başına tik bölmez ve olusum ister', () => {
  const { archive, call, find } = kit(series({ task: [] }));
  assert.throws(() => call('guncelle', { id: 's', degisiklikler: { yapildi: true } }), /olusum ver/);
  assert.throws(() => call('guncelle', { id: 's', olusum: '2026-12-13', degisiklikler: { yapildi: true } }), /tekrarlanmıyor/);
  const { kayit } = call('guncelle', { id: 's', olusum: '2026-12-16', degisiklikler: { yapildi: true } });
  assert.deepEqual([kayit.tarih, kayit.yapildi, kayit.yapilan_gunler], ['2026-12-16', true, ['2026-12-16']]);
  assert.equal(archive.notes.length, 1);
  assert.deepEqual(find('s').task, ['2026-12-16']);
  const stamp = find('s').updatedAt;
  call('guncelle', { id: 's', olusum: '2026-12-16', degisiklikler: { yapildi: true } });
  assert.equal(find('s').updatedAt, stamp);
});

test('seride tik öteki değişikliklerle birlikte yalnız o güne işlenir', () => {
  for (const [kapsam, rows] of [['bu', [[], ['2026-12-18']]], ['sonrakiler', [[], ['2026-12-18']]], ['hepsi', [['2026-12-18']]]]) {
    const { archive, call } = kit(series({ task: [] }));
    const { kayit } = call('guncelle', { id: 's', olusum: '2026-12-17', kapsam, degisiklikler: { tarih: '2026-12-18', yapildi: true } });
    assert.equal(kayit.yapildi, true, kapsam);
    assert.deepEqual(archive.notes.map(note => note.task), rows, kapsam);
  }
  const { call } = kit(series({ task: [] }));
  assert.throws(() => call('guncelle', { id: 's', olusum: '2026-12-17', degisiklikler: { konum: 'Ev', yapildi: true } }), /kapsam ver/);
});

test('seride görev açılıp kapanır, tekrar kalkınca tik o günle kalır', () => {
  const plain = kit(series({ task: null }));
  plain.call('guncelle', { id: 's', olusum: '2026-12-17', kapsam: 'sonrakiler', degisiklikler: { gorev: true } });
  assert.deepEqual(plain.archive.notes.map(note => note.task), [null, []]);
  const task = kit(series());
  task.call('guncelle', { id: 's', olusum: '2026-12-17', kapsam: 'hepsi', degisiklikler: { gorev: false } });
  assert.equal(task.find('s').task, null);
  const single = kit(series());
  single.call('guncelle', { id: 's', olusum: '2026-12-14', kapsam: 'hepsi', degisiklikler: { tekrar: null } });
  assert.deepEqual(single.find('s').task, []);
  const kept = kit(series());
  kept.call('guncelle', { id: 's', olusum: '2026-12-15', kapsam: 'hepsi', degisiklikler: { gorev: true, konum: 'Ev' } });
  assert.deepEqual(kept.find('s').task, ['2026-12-15', '2026-12-17']);
});

test('özet geciken görevleri, arama görev süzgecini verir', () => {
  const { call } = kit(series(), row('t', 'Fatura', { date: '2026-12-10', task: [] }), row('d', 'Menü', { date: '2026-12-16' }));
  assert.deepEqual(call('ozet').geciken_gorevler.map(note => [note.id, note.tarih, note.yapildi]), [['t', '2026-12-10', false]]);
  const found = gorev => call('ara', { gorev, baslangic: '2026-12-15', bitis: '2026-12-17' }).kayitlar.map(note => `${note.id} ${note.tarih}`);
  assert.deepEqual(found('yapildi'), ['s 2026-12-15', 's 2026-12-17']);
  assert.deepEqual(found('acik'), ['s 2026-12-16']);
  assert.equal(found('hepsi').length, 3);
  assert.deepEqual(call('ara', { gorev: 'acik' }).kayitlar.map(note => note.id).sort(), ['s', 't']);
  assert.throws(() => call('ara', { gorev: 'x' }), /acik, yapildi/);
});

test('eski istemcinin seriden ayırdığı güne kopyalanan tikler o günü tamamlanmış yapmaz', () => {
  assert.deepEqual(normalizeTask(['2026-12-15'], '2026-12-20', null), []);
  assert.deepEqual(normalizeTask(['2026-12-15', '2026-12-20'], '2026-12-20', null), ['2026-12-20']);
});

test('aylık seri kaydırılınca tik oluşuma oturur', () => {
  const repeat = { freq: 'month', interval: 1, days: [], until: null, count: null, except: [] };
  const note = { id: 'a', date: '2026-10-28', endDate: null, event: null, repeat, task: ['2027-02-28'], updatedAt: '2026-10-01T00:00:00.000Z' };
  const { update } = splitOccurrence(note, '2026-10-28', 'all', { date: '2026-11-01' });
  assert.deepEqual(update.task, ['2027-03-01']);
});

test('bir günün tiki başka günün bekleyen hatırlatmasını silmez', () => {
  const repeat = { freq: 'day', interval: 1, days: [], until: null, count: null, except: [] };
  const note = { id: 'a', date: '2026-12-10', event: null, repeat, task: [], remindBefore: -540, remindAt: '2026-12-15T09:00', remindDone: false };
  const now = new Date('2026-12-16T12:00');
  assert.deepEqual(tickFields(note, '2026-12-16', true, now), { task: ['2026-12-16'] });
  assert.equal(tickFields(note, '2026-12-15', true, now).remindAt, '2026-12-17T09:00');
});

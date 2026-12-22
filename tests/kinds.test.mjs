import test from 'node:test';
import assert from 'node:assert/strict';
import { makeKind, normalizeKind, catalog, setKinds, customKinds, libraryKinds, noteKinds, kindLabel, kindIcon, statusLabels, isMedia } from '../js/kinds.js?v=41';
import { icon, symbolNames } from '../js/icons.js?v=41';
import { makeExport, validateImport } from '../js/backup.js';
import { createNote, mergeArchives, archivesEqual } from '../js/model.js';
import { driveStore } from '../js/drive.js';

test('katalog, özel türler, Türkçe ad ve sembol seçimi', () => {
  const manga = makeKind({ name: ' MANGA ' });
  const custom = makeKind({ name: 'Şiir', verb: 'dinle', icon: 'heart' });
  setKinds([manga, custom]);
  try {
    assert.equal(manga.id, 'manga');
    assert.match(custom.id, /^k-[a-f0-9-]{36}$/);
    assert.deepEqual(libraryKinds().slice(0,4), ['film','dizi','anime','kitap']);
    assert.equal(customKinds().length, 2);
    assert.deepEqual(statusLabels('manga'), ['Okunacak','Okundu']);
    assert.equal(kindLabel(custom.id), 'Şiir');
    assert.equal(kindIcon(custom.id), 'heart');
    assert.equal(statusLabels(custom.id)[1], 'Dinlendi');
    for (const name of ['ŞİİR','KİTAP','Manga',' ', 'a'.repeat(25)]) assert.throws(() => makeKind({name}));
    assert.equal(isMedia('all'), false);
    assert.ok(symbolNames.length >= 30);
    for (const row of catalog) assert.notEqual(icon(row.icon),icon('tag'));
    assert.equal(icon('constructor'),icon('tag'));
  } finally { setKinds([]); }
});

test('şema 5 tanımsız türü ve kayıt alanlarını taşır, şema 4 eski türleri kabul eder', () => {
  const note = { ...createNote('Ses','ses','ses'), score: 82, status:'done', review:'Güzel', inbox:true };
  const row = makeKind({name:'Albüm'});
  const archive = makeExport([note],[],[],[],[row]);
  const read = value => validateImport(JSON.parse(JSON.stringify(value)));
  assert.deepEqual(read(archive).notes,[note]);
  assert.deepEqual(read(archive).kinds,[row]);
  assert.equal(kindLabel('ses'),'Diğer');
  assert.equal(kindLabel('tiyatro'),'Tiyatro');
  assert.equal(kindIcon('ses'),'tag');
  assert.equal(read({...archive,schema:4}).skipped,1);
  const legacy = read({...archive,schema:4,notes:[{...note,kind:'kitap'}]});
  assert.equal(legacy.notes[0].inbox,true);
  assert.equal(read({...archive,notes:[{...note,kind:'x/y'}]}).skipped,1);
  const result = read({...archive,kinds:[null,{...row,verb:'x',icon:'constructor'}]});
  assert.equal(result.skipped,1);
  assert.deepEqual(result.kinds,[row]);
});

test('kalan not türün en yeni tanımını korur, boş türün izi uygulanır', () => {
  const kind = makeKind({name:'Tiyatro'});
  const newer = {...kind,name:'Sahne',updatedAt:new Date(Date.parse(kind.updatedAt)+1).toISOString()};
  const deletedAt = new Date(Date.parse(kind.updatedAt)+2);
  const left = {kinds:[kind], deleted:[{store:'kinds',id:kind.id,deletedAt:deletedAt.toISOString()}]};
  const right = {notes:[createNote('Oyun',kind.id,'n')],kinds:[newer]};
  for (const args of [[left,right],[right,left]]) {
    const merged = mergeArchives(...args,deletedAt);
    assert.deepEqual(merged.kinds,[newer]);
    assert.deepEqual(merged.deleted,[]);
  }
  assert.deepEqual(mergeArchives(left,{kinds:[newer]},deletedAt).kinds,[]);
  assert.equal(archivesEqual(left,{...left,kinds:[newer]}),false);
});

test('Drive eski dosyayı ve özel türleri okur, hatalı tanımı reddeder', async () => {
  const row = makeKind({name:'Opera'});
  const payload = {...makeExport([],[],[],[],[row]),rev:1,writtenBy:'A',deleted:[]};
  const read = archive => driveStore('test',async () => Response.json(archive)).read({id:'x'});
  assert.deepEqual((await read(payload)).kinds,[row]);
  assert.deepEqual((await read({...payload,schema:4,kinds:undefined})).kinds,[]);
  await assert.rejects(read({...payload,kinds:[{...row,name:''}]}));
});

test('not alanı grupları: alan normalize edilir, eser sayılmaz, Kütüphane ve Notlar ayrı listelenir', () => {
  const group = makeKind({ name: 'Okul', area: 'notes', icon: 'heart' });
  const shelf = makeKind({ name: 'Şiir' });
  assert.equal(group.area, 'notes');
  assert.equal(shelf.area, 'library');
  assert.equal(normalizeKind({ ...shelf, area: 'bozuk' }).area, 'library');
  assert.equal(normalizeKind({ id: shelf.id, name: 'Şiir' }).area, 'library');
  setKinds([group, shelf]);
  try {
    assert.equal(isMedia(group.id), false);
    assert.equal(isMedia(shelf.id), true);
    assert.deepEqual(noteKinds(), ['not', 'link', 'tarif', group.id]);
    assert.ok(libraryKinds().includes(shelf.id) && !libraryKinds().includes(group.id));
    assert.throws(() => makeKind({ name: 'okul', area: 'library' }), /zaten var/);
    assert.throws(() => makeKind({ name: 'ŞİİR', area: 'notes' }), /Bu grup zaten var/);
    // Not alanında katalog önayarı uygulanmaz: Tiyatro rastgele kimlikli bir gruptur.
    assert.match(makeKind({ name: 'Tiyatro', area: 'notes' }).id, /^k-/);
    const read = value => validateImport(JSON.parse(JSON.stringify(value)));
    const note = { ...createNote('Defter', 'not', 'd1'), kind: group.id, score: 50, status: 'done' };
    const result = read(makeExport([note], [], [], [], [group]));
    assert.deepEqual(result.kinds, [group]);
    assert.equal(result.notes[0].score, null);
    assert.equal(result.notes[0].status, null);
  } finally { setKinds([]); }
});

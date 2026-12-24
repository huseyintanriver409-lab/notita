import assert from 'node:assert/strict';
import test from 'node:test';
import { archivesEqual, createNote, noteProgress } from '../js/model.js?v=45';
import { makeExport, validateImport } from '../js/backup.js?v=45';
import { saveDraft, readDraft, forgetDraft } from '../js/drafts.js?v=45';

test('ilerleme yalnız bölüm ve sayfa için geçerli, eski yedek değişmiş sayılmaz', () => {
  for (const kind of ['anime', 'dizi', 'manga', 'kitap']) {
    for (const progress of [1, 9999]) {
      const note = { ...createNote('Başlık', kind), progress };
      assert.equal(noteProgress(note), progress);
      const file = makeExport([note], []);
      assert.equal(file.schema, 5);
      assert.equal(validateImport(file).notes[0].progress, progress);
    }
  }
  for (const progress of [0, 10000, 1.5, '3', null]) assert.equal(noteProgress({ kind: 'anime', progress }), null);
  assert.equal(noteProgress({ kind: 'film', progress: 2 }), null);
  const { progress, ...old } = createNote('Eski', 'kitap');
  const file = makeExport([old], []);
  delete file.notes[0].progress;
  assert.equal(validateImport(file).notes[0].progress, null);
  assert.equal(archivesEqual({ notes: [old] }, { notes: [{ ...old, progress }] }), true);
  assert.equal(archivesEqual({ notes: [old] }, { notes: [{ ...old, progress: 1 }] }), false);
});

function storage(t) {
  let value = null;
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: () => value, setItem: (_, data) => { value = data; }, removeItem: () => { value = null; },
  } });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'localStorage', previous);
    else delete globalThis.localStorage;
  });
  return () => value;
}

test('değişmeyen form ve kapak saklanmaz, tekrar günleri bağımsızdır', t => {
  const raw = storage(t);
  const note = createNote('Başlık', 'not');
  const initial = { text: 'Önceki', status: null };
  saveDraft(note, '2026-10-10', initial, { ...initial, cover: 'görsel' });
  assert.equal(raw(), null);
  for (const day of ['2026-10-10', '2026-10-11']) {
    saveDraft(note, day, initial, { text: day, status: 'todo', cover: 'görsel' });
  }
  assert.ok(!raw().includes('görsel'));
  assert.deepEqual(readDraft(note, '2026-10-10'), { text: '2026-10-10', status: 'todo' });
  forgetDraft(note.id, '2026-10-10');
  assert.equal(readDraft(note, '2026-10-10'), null);
  assert.deepEqual(readDraft({ ...note, updatedAt: 'değişti' }, '2026-10-11'), { text: '2026-10-11' });
  forgetDraft(note.id);
  assert.equal(raw(), null);
});

test('son yirmi taslak saklanır, eski hâle dönünce silinir', t => {
  storage(t);
  for (let i = 0; i <= 20; i++) saveDraft({ id: String(i) }, null, {}, { text: String(i) });
  assert.equal(readDraft({ id: '0' }, null), null);
  assert.equal(readDraft({ id: '1' }, null).text, '1');
  saveDraft({ id: '1' }, null, { text: '' }, { text: '' });
  assert.equal(readDraft({ id: '1' }, null), null);
});

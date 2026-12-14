import assert from 'node:assert/strict';
import test from 'node:test';
import { makeExport, validateImport } from '../js/backup.js';
import { createNote, inboxNotes, suggestGroup } from '../js/model.js';

const groups = new Map([
  ['g-tarif', { id: 'g-tarif', name: 'Tarifler' }],
  ['g-muzik', { id: 'g-muzik', name: 'Müzik' }],
  ['g-spor', { id: 'g-spor', name: 'Spor' }],
]);
const at = (n) => new Date(Date.UTC(2026, 0, 1, 0, n)).toISOString();
const saved = (text, groupId, n, extra = {}) => ({ ...createNote(text, 'all', 'n' + n), groupId, createdAt: at(n), updatedAt: at(n), ...extra });

test('Gelen kutusu yalnız paylaşılanları eskiden yeniye verir', () => {
  const notes = [saved('b', null, 3, { inbox: true }), saved('a', null, 1, { inbox: true }), saved('c', 'g-spor', 2)];
  assert.deepEqual(inboxNotes(notes).map((note) => note.id), ['n1', 'n3']);
  assert.equal(createNote('x', 'all').inbox, false);
});

test('Grup adı metinde geçiyorsa o grup önerilir (Türkçe harf ve büyük-küçük farkı yok)', () => {
  const note = saved('MÜZIK listesi https://youtu.be/abc', null, 9, { inbox: true });
  assert.equal(suggestGroup(note, [], groups), 'g-muzik');
  assert.equal(suggestGroup(saved('sporcu ayakkabısı', null, 9), [], groups), null);
});

test('Ad geçmiyorsa aynı siteden en çok kullanılan grup önerilir', () => {
  const notes = [
    saved('a https://www.instagram.com/p/1', 'g-tarif', 1),
    saved('b https://instagram.com/p/2', 'g-tarif', 2),
    saved('c https://instagram.com/p/3', 'g-spor', 3),
    saved('d https://instagram.com/p/4', null, 4, { inbox: true }),
    saved('e https://instagram.com/p/5', 'silinmis', 5),
  ];
  const note = saved('https://instagram.com/reel/9', null, 9, { inbox: true });
  assert.equal(suggestGroup(note, notes, groups), 'g-tarif');
  assert.equal(suggestGroup(saved('https://ornek.com/x', null, 9), notes, groups), null);
  assert.equal(suggestGroup(saved('düz not', null, 9), notes, groups), null);
});

test('Eşitlikte en son kullanılan grup kazanır', () => {
  const notes = [saved('https://x.com/1', 'g-tarif', 1), saved('https://x.com/2', 'g-spor', 2)];
  assert.equal(suggestGroup(saved('https://x.com/9', null, 9), notes, groups), 'g-spor');
});

test('Yedek Gelen işaretini korur, gruplu kayıtta işaret düşer', () => {
  const group = { id: 'g-spor', name: 'Spor', color: 'sage', createdAt: at(0), updatedAt: at(0) };
  const notes = [saved('https://a.com', null, 1, { inbox: true }), saved('https://b.com', 'g-spor', 2, { inbox: true })];
  const { notes: back } = validateImport(JSON.parse(JSON.stringify(makeExport(notes, [group]))));
  const byId = new Map(back.map((note) => [note.id, note]));
  assert.equal(byId.get('n1').inbox, true);
  assert.equal(byId.get('n2').inbox, false);
});

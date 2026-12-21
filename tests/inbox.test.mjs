import assert from 'node:assert/strict';
import test from 'node:test';
import { makeExport, validateImport } from '../js/backup.js';
import { createNote, inboxNotes, suggestKind } from '../js/model.js';

const allowed = ['not', 'link', 'tarif', 'k-spor', 'k-muzik'];
const at = (n) => new Date(Date.UTC(2026, 0, 1, 0, n)).toISOString();
const saved = (text, groupId, n, extra = {}) => ({ ...createNote(text, 'all', 'n' + n), groupId: groupId === 'all' ? null : groupId, createdAt: at(n), updatedAt: at(n), ...extra });

test('Gelen kutusu yalnız paylaşılanları eskiden yeniye verir', () => {
  const notes = [saved('b', null, 3, { inbox: true }), saved('a', null, 1, { inbox: true }), saved('c', 'g-spor', 2)];
  assert.deepEqual(inboxNotes(notes).map((note) => note.id), ['n1', 'n3']);
  assert.equal(createNote('x', 'all').inbox, false);
});

test('Aynı siteden en çok kullanılan tür önerilir', () => {
  const notes = [
    saved('a https://www.instagram.com/p/1', 'all', 1, { kind: 'tarif' }),
    saved('b https://instagram.com/p/2', 'all', 2, { kind: 'tarif' }),
    saved('c https://instagram.com/p/3', 'all', 3, { kind: 'k-spor' }),
    saved('d https://instagram.com/p/4', 'all', 4, { inbox: true, kind: 'k-muzik' }),
    saved('e https://instagram.com/p/5', 'all', 5, { kind: 'k-silinmis' }),
    saved('f https://instagram.com/p/6', 'all', 6, { kind: 'k-muzik', date: '2026-01-02' }),
  ];
  const note = saved('https://instagram.com/reel/9', 'all', 9, { inbox: true });
  assert.equal(suggestKind(note, notes, allowed), 'tarif');
  assert.equal(suggestKind(saved('https://ornek.com/x', 'all', 9), notes, allowed), null);
  assert.equal(suggestKind(saved('düz not', 'all', 9), notes, allowed), null);
});

test('Eşitlikte en son kullanılan tür kazanır; Not ve Link varsayılan sayılır', () => {
  const notes = [saved('https://x.com/1', 'all', 1, { kind: 'tarif' }), saved('https://x.com/2', 'all', 2, { kind: 'k-spor' }),
    saved('https://x.com/3', 'all', 3, { kind: 'link' }), saved('https://x.com/4', 'all', 4, { kind: 'link' })];
  assert.equal(suggestKind(saved('https://x.com/9', 'all', 9), notes, allowed), 'k-spor');
});

test('Yedek Gelen işaretini korur, gruplu kayıtta işaret düşer', () => {
  const group = { id: 'g-spor', name: 'Spor', color: 'sage', createdAt: at(0), updatedAt: at(0) };
  const notes = [saved('https://a.com', null, 1, { inbox: true }), saved('https://b.com', 'g-spor', 2, { inbox: true })];
  const { notes: back } = validateImport(JSON.parse(JSON.stringify(makeExport(notes, [group]))));
  const byId = new Map(back.map((note) => [note.id, note]));
  assert.equal(byId.get('n1').inbox, true);
  assert.equal(byId.get('n2').inbox, false);
});

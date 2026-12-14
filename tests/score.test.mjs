import assert from 'node:assert/strict';
import test from 'node:test';
import { makeExport, validateImport } from '../js/backup.js';
import { createNote, noteScore, parseScore } from '../js/model.js';

const stamp = '2024-02-20T12:00:00.000Z';
const film = { id: 'f', kind: 'film', title: 'Film', createdAt: stamp, updatedAt: stamp };

test('parseScore accepts whole numbers 1–100 only', () => {
  assert.equal(parseScore(87), 87);
  assert.equal(parseScore('100'), 100);
  assert.equal(parseScore(' 5 '), 5);
  for (const bad of [0, 101, 4.5, '', '12a', null, undefined, -3]) assert.equal(parseScore(bad), null, String(bad));
});

test('noteScore prefers score and converts legacy 5-star rating ×20', () => {
  assert.equal(noteScore({ score: 73, rating: 2 }), 73);
  assert.equal(noteScore({ rating: 4 }), 80);
  assert.equal(noteScore({ rating: '5' }), 100);
  assert.equal(noteScore({ rating: 7 }), null);
  assert.equal(noteScore({}), null);
  assert.equal(createNote('Dune', 'film').score, null);
});

test('import converts old ratings, keeps scores; export writes score without rating', () => {
  const result = validateImport({ app: 'notita', schema: 4, groups: [], routines: [], checks: [], notes: [
    { ...film, id: 'old', rating: 4, status: 'done' },
    { ...film, id: 'new', score: 87, status: 'done' },
    { ...film, id: 'none' },
    { ...film, id: 'note', kind: 'not', score: 50 },
  ] });
  const byId = Object.fromEntries(result.notes.map(n => [n.id, n]));
  assert.equal(byId.old.score, 80);
  assert.equal(byId.new.score, 87);
  assert.equal(byId.none.score, null);
  assert.equal(byId.none.status, 'todo');
  assert.equal(byId.note.score, null);
  assert.ok(!('rating' in byId.old));
  const exported = makeExport([{ ...film, rating: 3, status: 'done' }], []);
  assert.equal(exported.notes[0].score, 60);
  assert.ok(!('rating' in exported.notes[0]));
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { archivesEqual, checkKey, mergeArchives } from '../js/model.js';

const now = new Date('2026-12-14T12:00:00Z');
const day = n => new Date(+now - n * 86_400_000).toISOString();
const row = (id, age = 3) => ({ id, createdAt: day(age) });
const mark = (store, id, age = 1) => ({ store, id, deletedAt: day(age) });
const merge = (a, b) => mergeArchives(a, b, now);
const check = { routineId: 'read', date: '2026-12-13' };
const key = checkKey(check.routineId, check.date);

test('missing archive arrays are empty, including archive metadata alone', () => {
  const empty = { notes: [], groups: [], routines: [], checks: [], kinds: [], alarms: [], deleted: [] };
  assert.deepEqual(merge(undefined, { schema: 4 }), empty);
  assert.ok(archivesEqual({}, empty));
});

for (const store of ['notes', 'groups', 'routines']) {
  test(store + ' include both sides, sort by creation then id and keep the latest edit', () => {
    const left = row('left', 5);
    const right = row('right');
    const old = row('edit');
    const edit = { ...old, updatedAt: day(2) };
    const a = { [store]: [left, old] };
    const b = { [store]: [right, edit] };
    assert.deepEqual(merge(a, b)[store], [left, edit, right]);
    assert.deepEqual(merge(b, a), merge(a, b));
    const tie = { ...edit, title: 'local' };
    assert.deepEqual(merge({ [store]: [tie] }, b)[store][0], tie);
  });
}

test('latest deletion wins across devices, newer or equally recent records clear it', () => {
  const deletion = mark('notes', 'n');
  const a = { notes: [row('n')], deleted: [mark('notes', 'n', 2)] };
  const b = { groups: [row('n')], deleted: [deletion] };
  const result = merge(a, b);
  assert.deepEqual(result.notes, []);
  assert.deepEqual(result.groups, b.groups);
  assert.deepEqual(result.deleted, [deletion]);
  for (const age of [0, 1]) {
    const edited = { ...row('n'), updatedAt: day(age) };
    const revived = merge(result, { notes: [edited] });
    assert.deepEqual(revived.notes, [edited]);
    assert.deepEqual(revived.deleted, []);
  }
});

test('retain exactly 90 days, remove older or malformed tombstones, order by store and id', () => {
  const boundary = mark('notes', 'z', 90);
  const earlier = { ...boundary, id: 'old', deletedAt: new Date(Date.parse(day(90)) - 1).toISOString() };
  const keep = [mark('groups', 'z'), mark('notes', 'a'), boundary];
  const invalid = [null, {}, mark('other', 'x'), mark('notes', ' '), mark('groups', null),
    { ...boundary, deletedAt: 'broken' }, { ...boundary, deletedAt: '2026-11-31T00:00:00Z' }];
  assert.deepEqual(merge({ deleted: [boundary, earlier, ...invalid] }, { deleted: keep.slice(0, 2).reverse() }).deleted, keep);
});

test('checks form an ordered union and rechecking must be strictly newer than deletion', () => {
  assert.equal(key, 'read|2026-12-13');
  const deletion = mark('checks', key);
  const second = { ...check, date: '2026-12-14' };
  const local = { routines: [row('read')], checks: [second, check] };
  assert.deepEqual(merge(local, { checks: [check] }).checks, [check, second]);
  for (const value of [check, { ...check, checkedAt: day(1) }, { ...check, checkedAt: day(2) }]) {
    const result = merge(local, { deleted: [deletion], checks: [value] });
    assert.deepEqual(result.checks, [second]);
    assert.deepEqual(result.deleted, [deletion]);
  }
  const recent = { ...check, checkedAt: day(0) };
  const result = merge(local, { deleted: [deletion], checks: [recent] });
  assert.deepEqual(result.checks, [recent, second]);
  assert.deepEqual(result.deleted, []);
});

test('deleted parents detach notes and remove orphan checks without mutating either archive', () => {
  const note = { ...row('n'), groupId: 'g', inbox: true };
  const a = { groups: [row('g')], notes: [note], routines: [row('read')], checks: [check] };
  const b = { deleted: [mark('groups', 'g'), mark('routines', 'read')] };
  const original = structuredClone([a, b]);
  const result = merge(a, b);
  assert.deepEqual(result.notes, [{ ...note, groupId: null }]);
  assert.deepEqual(result.checks, []);
  assert.deepEqual(merge(b, a), result);
  assert.deepEqual(merge(result, b), result);
  assert.deepEqual(merge(result, a), result);
  assert.deepEqual([a, b], original);
});

test('archive equality ignores metadata, record order and object key order but compares all fields', () => {
  const nested = { ...row('b'), event: { title: 'x', days: [1, 2] } };
  const a = { notes: [nested, row('a')], deleted: [mark('notes', 'x')] };
  const b = { ...a, exportedAt: day(0), notes: [row('a'), { event: { days: [1, 2], title: 'x' }, ...row('b') }] };
  assert.ok(archivesEqual(a, b));
  assert.ok(archivesEqual(a, { ...b, notes: b.notes.map(note => ({ ...note, endDate: null, repeat: null,
    location: '', color: null, remindBefore: null, icsUid: null })) }));
  assert.ok(!archivesEqual(a, { ...b, deleted: [] }));
  assert.ok(!archivesEqual(a, { ...b, notes: [nested, nested] }));
  b.notes[1].event.days.reverse();
  assert.ok(!archivesEqual(a, b));
  assert.ok(!archivesEqual({ checks: [check] }, { checks: [{ ...check, checkedAt: day(0) }] }));
});

test('saati ileri cihazın gelecek tarihli izi şimdiye çekilir, sonraki düzenleme kazanır', () => {
  const future = { store: 'notes', id: 'n', deletedAt: '2030-01-01T00:00:00.000Z' };
  const first = merge({ deleted: [future] }, {});
  assert.deepEqual(first.deleted, [{ ...future, deletedAt: now.toISOString() }]);
  const edited = { id: 'n', createdAt: day(5), updatedAt: new Date(+now + 60_000).toISOString() };
  const result = merge({ notes: [edited] }, { deleted: [future] });
  assert.deepEqual(result.notes, [edited]);
  assert.deepEqual(result.deleted, []);
});

test('import mergeArchive için: içe aktarma ile gelen kayıt eski izin önüne geçer', () => {
  const note = { id: 'n', createdAt: day(10), updatedAt: new Date(+now + 1000).toISOString() };
  const result = merge({ notes: [note] }, { deleted: [mark('notes', 'n', 2)] });
  assert.deepEqual(result.notes, [note]);
});

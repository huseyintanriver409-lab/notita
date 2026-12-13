import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import {
  groupChecks, noteMatches, addDays, createNote, normalizeGroupColor, createRoutine, isValidDateKey, makeExport, recentNotes,
  routinesForDay, routineStreak, suggestions, todayKey, nextUpdatedAt, upcomingNotes, validateImport,
} from '../js/model.js';

const stamp = '2024-02-20T12:00:00.000Z';
const note = {
  id: 'book', kind: 'kitap', title: 'Kitap', createdAt: stamp, updatedAt: stamp,
};
const group = { id: 'culture', name: 'Kültür', color: '#E2553F', createdAt: stamp };
const archive = (schema, fields = {}) => ({ app: 'notita', schema, notes: [], groups: [], ...fields });
const localStamp = (day, hour = 12) => new Date(2024, 0, day, hour).toISOString();

test('todayKey uses local calendar dates and addDays crosses month and year boundaries', () => {
  assert.equal(todayKey(new Date(2024, 1, 29, 0, 15)), '2024-02-29');
  assert.equal(todayKey(new Date(2024, 11, 31, 23, 45)), '2024-12-31');
  assert.equal(addDays('2024-02-28', 1), '2024-02-29');
  assert.equal(addDays('2023-02-28', 1), '2023-03-01');
  assert.equal(addDays('2024-03-01', -1), '2024-02-29');
  assert.equal(addDays('2024-04-30', 1), '2024-05-01');
  assert.equal(addDays('2024-12-31', 1), '2025-01-01');
  assert.equal(addDays('2025-01-01', -1), '2024-12-31');
  assert.equal(addDays('2024-03-09', 2), '2024-03-11');
  assert.equal(addDays('0099-12-31', 1), '0100-01-01');
  assert.equal(addDays('2024-04-31', 1), null);
});

test('date keys require exact syntax and a real calendar day', () => {
  for (const key of ['2024-02-29', '2000-02-29', '2024-01-01']) {
    assert.equal(isValidDateKey(key), true);
  }
  for (const key of [null, '1900-02-29', '2023-02-29', '2024-04-31', '2024-00-01', '2024-13-01',
    '2024-01-00', '2024-1-01', '2024-01-01\n', '2024-01-01T00:00:00Z']) {
    assert.equal(isValidDateKey(key), false);
  }
  assert.equal(createNote('Tarih ekle', 'all', 'note').date, null);
});

test('createRoutine trims names and normalizes schedules', () => {
  const routine = createRoutine('  Oku  ', [5, 1, 0, 1, -1, 7, '2', 2.5], 'read');
  assert.deepEqual(routine, {
    id: 'read', name: 'Oku', days: [0, 1, 5], createdAt: routine.createdAt, updatedAt: routine.createdAt,
  });
  assert.equal(new Date(routine.createdAt).toISOString(), routine.createdAt);
  assert.deepEqual(createRoutine('Oku', [], 'read').days, [0, 1, 2, 3, 4, 5, 6]);
  assert.deepEqual(createRoutine('Oku', [7, '2'], 'read').days, [0, 1, 2, 3, 4, 5, 6]);
  assert.equal(createRoutine(' \n ', [0], 'blank'), null);
  assert.equal(createRoutine(null, [0], 'invalid'), null);
  assert.deepEqual(routinesForDay([routine], '2024-01-07'), [routine]);
  assert.deepEqual(routinesForDay([routine], '2024-01-09'), []);
  assert.deepEqual(routinesForDay([routine], '2024-02-30'), []);
});

test('routineStreak skips off days and gives an unchecked today a grace period', () => {
  const routine = { id: 'read', days: [1, 3, 5], createdAt: localStamp(1) };
  const check = (day, routineId = 'read') => ({ routineId, date: `2024-01-${day}` });
  const checks = [check('01'), check('03'), check('05'), check('08', 'other')];
  assert.equal(routineStreak(routine, checks, '2024-01-08'), 3);
  assert.equal(routineStreak(routine, [...checks, check('08'), check('08')], '2024-01-08'), 4);
  assert.equal(routineStreak(routine, [...checks, check('06')], '2024-01-07'), 3);
  assert.equal(routineStreak(routine, checks, '2024-01-09'), 0);
  assert.equal(routineStreak(routine, [check('01'), check('05')], '2024-01-08'), 1);
  assert.equal(routineStreak(routine, [], '2024-01-01'), 0);
});

test('routineStreak includes the creation day and never counts earlier checks', () => {
  const routine = { id: 'read', days: [1, 3, 5], createdAt: localStamp(3, 23) };
  const checks = ['01', '03', '05'].map((day) => ({ routineId: 'read', date: `2024-01-${day}` }));
  assert.equal(routineStreak(routine, checks, '2024-01-05'), 2);
  assert.equal(routineStreak(routine, checks, '2024-01-03'), 1);
  assert.equal(routineStreak(routine, checks, '2024-01-01'), 0);
});

test('upcomingNotes includes today and the sixth following day, and sorts by date and title', () => {
  const notes = [
    { title: 'Hariç', date: '2024-03-06' }, { title: 'Son', date: '2024-03-05' },
    { title: 'Zeytin', date: '2024-02-28' }, { title: 'Ada', date: '2024-02-28' },
    { title: 'Artık gün', date: '2024-02-29' }, { title: 'Dün', date: '2024-02-27' },
    { title: 'Geçersiz', date: '2024-02-30' }, { title: 'Tarihsiz', date: null }, { title: 'Eski' },
  ];
  const titles = (matches) => matches.map(({ title }) => title);
  assert.deepEqual(titles(upcomingNotes(notes, '2024-02-28')), ['Ada', 'Zeytin', 'Artık gün', 'Son']);
  assert.deepEqual(titles(upcomingNotes(notes, '2024-02-28', 1)), ['Ada', 'Zeytin']);
  assert.deepEqual(upcomingNotes(notes, '2024-02-28', 0), []);
  assert.equal(notes[0].title, 'Hariç');
});

test('suggestions orders todo notes by creation time and recentNotes uses update time', () => {
  const entry = (id, status, created, updated = created) => ({
    id, status, createdAt: localStamp(created), updatedAt: localStamp(updated),
  });
  const notes = [entry('done', 'done', 5), entry('b', 'todo', 3), entry('null', null, 5),
    entry('old', 'todo', 1, 6), entry('a', 'todo', 3), entry('latest', 'todo', 4)];
  const ids = (matches) => matches.map(({ id }) => id);
  assert.deepEqual(ids(suggestions(notes)), ['latest', 'a', 'b']);
  assert.deepEqual(ids(suggestions([...notes].reverse(), 4)), ['latest', 'a', 'b', 'old']);
  const tied = [entry('é', 'todo', 3), entry('e\u0301', 'todo', 3)];
  assert.deepEqual(ids(suggestions(tied)), ['e\u0301', 'é']);
  assert.deepEqual(suggestions(notes, 0), []);
  assert.deepEqual(ids(recentNotes(notes)), ['old', 'done']);
  assert.deepEqual(ids(recentNotes(notes, 1)), ['old']);
  assert.equal(notes[0].id, 'done');
});

test('validateImport keeps schema 1 and 2 compatibility and leaves dates empty', () => {
  const legacy = validateImport({ app: 'notita', schema: 1, notes: [
    { ...note, rating: 4, status: 'todo', groupId: group.id, date: '2024-02-29' },
    { ...note, id: 'unrated' },
  ] });
  assert.deepEqual(legacy.groups, []);
  assert.deepEqual(legacy.routines, []);
  assert.deepEqual(legacy.checks, []);
  assert.deepEqual(legacy.notes.map(({ status, date, groupId }) => [status, date, groupId]), [
    ['done', null, null], ['todo', null, null],
  ]);

  const v2 = validateImport(archive(2, {
    groups: [group], notes: [{ ...note, groupId: group.id, status: 'done', date: '2024-02-29' }],
    routines: [{ id: 'ignored' }], checks: [{ routineId: 'ignored', date: '2024-02-29' }],
  }));
  assert.equal(v2.notes[0].status, 'done');
  assert.equal(v2.notes[0].date, null);
  assert.equal(v2.notes[0].groupId, group.id);
  assert.equal(v2.groups[0].updatedAt, stamp);
  assert.deepEqual(v2.routines, []);
  assert.deepEqual(v2.checks, []);
  assert.equal(v2.skipped, 0);
});

test('validateImport filters invalid schema 3 records and orphan checks', () => {
  const routine = { id: ' read ', name: ' Oku ', days: [3, 0, 3], createdAt: stamp, updatedAt: stamp };
  const result = validateImport(archive(3, {
    notes: [{ ...note, date: '2024-02-29' }, { ...note, id: 'bad-date', date: '2024-02-30' },
      { ...note, id: 'undated' }, { ...note, id: '' }],
    routines: [routine, { ...routine, id: 'daily', days: [] }, { ...routine, id: 'bad', days: [7] },
      { ...routine, id: 'blank', name: ' ' }, { ...routine, id: 'old', updatedAt: '2024-02-19T12:00:00Z' }],
    checks: [{ routineId: ' read ', date: '2024-02-29' }, { routineId: 'read', date: '2024-02-30' },
      { routineId: 'missing', date: '2024-02-29' }, { routineId: 'bad', date: '2024-02-29' }, null],
  }));
  assert.deepEqual(result.notes.map(({ date }) => date), ['2024-02-29', null, null]);
  assert.deepEqual(result.routines, [
    { ...routine, id: 'read', name: 'Oku', days: [0, 3] },
    { ...routine, id: 'daily', name: 'Oku', days: [0, 1, 2, 3, 4, 5, 6] },
  ]);
  assert.deepEqual(result.checks, [{ routineId: 'read', date: '2024-02-29' }]);
  assert.equal(result.skipped, 8);
  assert.throws(() => validateImport(archive(3)), /Geçersiz Notita yedeği/u);
  assert.throws(() => validateImport(archive(4)), /Geçersiz Notita yedeği/u);
});

test('schema 2 media notes with null status derive it from rating', () => {
  const result = validateImport(archive(2, {
    notes: [
      { ...note, id: 'rated', status: null, rating: 4 },
      { ...note, id: 'unrated', status: null },
      { ...note, id: 'bogus', status: 'bogus', rating: null },
      { ...note, id: 'memo', kind: 'not', status: null },
    ],
  }));
  assert.deepEqual(result.notes.map(({ id, status }) => [id, status]), [
    ['rated', 'done'], ['unrated', 'todo'], ['bogus', 'todo'], ['memo', null],
  ]);
});

test('nextUpdatedAt falls back to the current time for an invalid timestamp', () => {
  const before = Date.now();
  const result = nextUpdatedAt('bozuk');
  assert.equal(new Date(result).toISOString(), result);
  assert.ok(Date.parse(result) >= before);
});

test('the real culture list imports without dropping any records', async () => {
  const raw = await readFile(new URL('../aktarim/kultur-listesi.json', import.meta.url), 'utf8');
  const input = JSON.parse(raw);
  const result = validateImport(input);
  assert.equal(input.schema, 2);
  assert.equal(result.skipped, 0);
  assert.equal(result.groups.length, input.groups.length);
  assert.equal(result.notes.length, input.notes.length);
  assert.ok(result.notes.every(({ date }) => date === null));
});

test('schema 3 export survives JSON round trip and accepts the existing two-argument call', () => {
  const notes = [{ ...createNote('Kitap', 'kitap', 'book'), groupId: group.id, date: '2024-02-29' }];
  const groups = [{ ...group, updatedAt: group.createdAt }];
  const routines = [createRoutine('Oku', [0, 2], 'read')];
  const checks = [{ routineId: 'read', date: '2024-02-29' }];
  const exported = makeExport(notes, groups, routines, checks);
  assert.equal(exported.app, 'notita');
  assert.equal(exported.schema, 3);
  assert.equal(new Date(exported.exportedAt).toISOString(), exported.exportedAt);
  assert.deepEqual(validateImport(JSON.parse(JSON.stringify(exported))), {
    notes, groups, routines, checks, skipped: 0,
  });

  const twoArgs = makeExport([note], []);
  assert.deepEqual(twoArgs.routines, []);
  assert.deepEqual(twoArgs.checks, []);
  assert.equal(validateImport(twoArgs).notes[0].date, null);
});

test('eski grup rengi ayni siradaki Margin rengine gecer', () => {
  assert.equal(normalizeGroupColor('#A78BFA'), '#E2553F');
  assert.equal(normalizeGroupColor('#3E8E5E'), '#3E8E5E');
  assert.equal(normalizeGroupColor('yok'), '#1F4FE0');
});

test('grouped check dates preserve streaks across routines and duplicate checks', () => {
  const routine = { id: 'a', days: [1, 2, 3, 4, 5], createdAt: localStamp(1) };
  const checks = ['05', '05', '08'].map((d) => ({ routineId: 'a', date: '2024-01-' + d }));
  checks.push({ routineId: 'b', date: '2024-01-09' });
  const grouped = groupChecks(checks);
  assert.equal(routineStreak(routine, grouped, '2024-01-09'), 2);
  assert.equal(routineStreak(routine, checks, '2024-01-09'), 2);
  assert.equal(routineStreak({ ...routine, id: 'missing' }, grouped, '2024-01-09'), 0);
});

test('cached search preserves both case mappings and field boundaries after edits', () => {
  const original = { title: 'IRMAK', text: 'İzmir', review: 'Eski' };
  for (const record of [original, { ...original, review: 'Yeni' }]) {
    for (const query of ['ırmak', 'irmak', 'İzmir', 'i̇z', 'eski', 'yeni', 'k i']) {
      const tr = query.toLocaleLowerCase('tr');
      const plain = query.toLowerCase();
      const expected = Object.values(record).some((s) =>
        s.toLocaleLowerCase('tr').includes(tr) || s.toLowerCase().includes(plain));
      assert.equal(noteMatches(record, tr, plain), expected);
    }
  }
});

test('bounded selections match full stable sorts including ties', () => {
  const notes = Array.from({ length: 80 }, (_, i) => ({
    id: String(i), updatedAt: String(i % 4), createdAt: String(i % 7), status: 'todo',
  }));
  assert.deepEqual(recentNotes(notes), [...notes].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 2));
  assert.deepEqual(suggestions(notes), suggestions(notes, notes.length).slice(0, 3));
});

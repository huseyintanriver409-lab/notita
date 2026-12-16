import assert from 'node:assert/strict';
import { makeExport, validateImport } from '../js/backup.js';
import { monthGrid } from '../js/calendar.js';
import { longestStreak } from '../js/routines.js';
import {
  readFile } from 'node:fs/promises';
import test from 'node:test';
import { upgradeSteps } from '../js/db.js';
import {
  groupChecks, noteMatches, addDays, createNote, normalizeGroupColor, groupColors, groupColorNames, groupColorOrder, createRoutine, isValidDateKey, recentNotes, routinesForDay, routineStreak, suggestions, todayKey, nextUpdatedAt, upcomingNotes, localDayKey, noteDay, calendarDay, onThisDay, reminderDue, pendingReminders, snoozeTomorrow, statusFields,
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

test('schema 5 export survives JSON round trip and accepts the existing two-argument call', () => {
  const notes = [{ ...createNote('Kitap', 'kitap', 'book'), groupId: group.id, date: '2024-02-29' }];
  const groups = [{ ...group, updatedAt: group.createdAt }];
  const routines = [createRoutine('Oku', [0, 2], 'read')];
  const checks = [{ routineId: 'read', date: '2024-02-29' }];
  const exported = makeExport(notes, groups, routines, checks);
  assert.equal(exported.app, 'notita');
  assert.equal(exported.schema, 5);
  assert.equal(new Date(exported.exportedAt).toISOString(), exported.exportedAt);
  assert.deepEqual(validateImport(JSON.parse(JSON.stringify(exported))), {
    notes, groups, routines, checks, kinds: [], skipped: 0,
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
  assert.equal(normalizeGroupColor('#8E2A3B'), '#8E2A3B');
  assert.equal(groupColors.length, groupColorNames.length);
  assert.deepEqual([...groupColorOrder].sort((a, b) => a - b), groupColors.map((_, i) => i));
  assert.deepEqual(groupColors.slice(0, 7), ['#1F4FE0', '#E2553F', '#3E8E5E', '#405140', '#D7A850', '#D9682B', '#2A2A2A']);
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

test('note and calendar days use local instants and explicit dates', () => {
  const createdAt = localStamp(1, 0);
  const doneAt = localStamp(3, 23);
  const entry = { createdAt, updatedAt: localStamp(20), status: 'done' };
  assert.equal(localDayKey(createdAt), '2024-01-01');
  assert.equal(noteDay(entry), '2024-01-01');
  assert.equal(calendarDay(entry), '2024-01-01');
  const dated = { ...entry, date: '2024-01-02' };
  assert.equal(noteDay(dated), dated.date);
  assert.equal(calendarDay(dated), dated.date);
  assert.equal(calendarDay({ ...dated, doneAt }), '2024-01-03');
  assert.equal(calendarDay({ ...dated, doneAt, status: 'todo' }), dated.date);
});

test('onThisDay uses the Istanbul date across a non-leap February boundary', t => {
  const previous = process.env.TZ;
  process.env.TZ = 'Europe/Istanbul';
  t.after(() => {
    if (previous === undefined) delete process.env.TZ;
    else process.env.TZ = previous;
  });
  const note = { createdAt: '2025-02-28T22:30:00Z' };
  assert.deepEqual(onThisDay([note], '2026-03-01'), [{ note, yearsAgo: 1 }]);
  assert.deepEqual(onThisDay([note], '2026-02-28'), []);
});

test('onThisDay orders previous anniversaries and observes leap days', () => {
  const notes = [2022, 2025, 2021, 2023].map(year => ({ date: year + '-02-28' }));
  const leap = { status: 'done', doneAt: new Date(2024, 1, 29, 12).toISOString() };
  assert.deepEqual(onThisDay([...notes, leap], '2025-02-28'), [
    { note: leap, yearsAgo: 1 }, { note: notes[3], yearsAgo: 2 }, { note: notes[0], yearsAgo: 3 },
  ]);
  assert.deepEqual(onThisDay([leap], '2028-02-28'), []);
  assert.deepEqual(onThisDay([leap], '2028-02-29'), [{ note: leap, yearsAgo: 4 }]);
});

test('longest and current streak count consecutive scheduled dates', () => {
  const routine = { id: 'r', createdAt: localStamp(3), days: [1, 3, 5] };
  const dates = ['01', '03', '05', '06', '08', '12', '12'].map(d => '2024-01-' + d);
  assert.equal(longestStreak(routine, new Set(dates)), 3);
  assert.equal(longestStreak(routine, []), 0);
  assert.equal(routineStreak(routine, new Map([['r', new Set(dates)]]), '2024-01-15'), 1);
});

test('reminders use local midnight and minute, and skip completed entries', () => {
  const now = new Date(2024, 1, 29, 0, 15);
  const entries = ['2024-02-29', '2024-02-29T00:15', '2024-02-28T23:59',
    '2024-02-29T00:16', '2024-03-01'].map(remindAt => ({ remindAt }));
  entries.push({ ...entries[0], remindDone: true }, {});
  assert.deepEqual(entries.map(entry => reminderDue(entry, now)), [true, true, true, false, false, false, false]);
  assert.deepEqual(pendingReminders(entries, now), [entries[2], entries[0], entries[1]]);
  for (const time of ['', 'T23:10']) {
    const entry = { remindAt: '2024-01-01' + time, remindDone: true };
    assert.deepEqual(snoozeTomorrow(entry, now), { remindAt: '2024-03-01' + time, remindDone: false });
    assert.equal(entry.remindDone, true);
  }
});

test('month grids start Monday and distinguish February spillover', () => {
  for (const [year, days] of [[2024, 29], [2025, 28]]) {
    const grid = monthGrid(year, 2);
    assert.equal(grid.length, 6);
    assert.ok(grid.every(week => week.length === 7));
    const cells = grid.flat();
    assert.equal(cells[0].key, year === 2024 ? '2024-01-29' : '2025-01-27');
    assert.equal(cells.filter(cell => cell.inMonth).length, days);
    cells.slice(1).forEach((cell, i) => assert.equal(cell.key, addDays(cells[i].key, 1)));
  }
});

test('completion time follows saved status transitions including legacy done notes', () => {
  const completed = statusFields({ status: 'todo' }, 'done');
  assert.equal(new Date(completed.doneAt).toISOString(), completed.doneAt);
  assert.deepEqual(statusFields(completed, 'done'), completed);
  assert.equal(statusFields({ status: 'done' }, 'done').doneAt, null);
  for (const status of ['todo', null]) assert.deepEqual(statusFields(completed, status), { status, doneAt: null });
});

test('calendar fields round trip in schema 4 and default in older archives', () => {
  const fields = { doneAt: stamp, remindAt: '2024-02-29T23:59', remindDone: true };
  const record = { ...note, status: 'done', ...fields };
  const backup = makeExport([record], []);
  assert.equal('gcal' in backup, false);
  for (const schema of [1, 2, 3, 4]) {
    const [saved] = validateImport({ ...backup, schema }).notes;
    for (const [key, val] of Object.entries(fields)) {
      assert.equal(saved[key], schema === 4 ? val : (key === 'remindDone' ? false : null));
    }
  }
  const valid = ['2024-02-29', '2024-02-29T00:00'];
  const invalid = ['2023-02-29', '2024-02-29T24:00', '2024-02-29T12:60', '2024-02-29T12:00Z'];
  for (const value of [...valid, ...invalid]) {
    const result = validateImport({ ...backup, notes: [{ ...record, remindAt: value, doneAt: 'invalid' }] });
    assert.equal(result.notes[0].remindAt, valid.includes(value) ? value : null);
    assert.equal(result.notes[0].doneAt, null);
  }
});

test('each upgrade only creates missing stores and adds indexes to existing notes', () => {
  const stores = [
    ['notes', 'groups', 'routines', 'checks', 'gcal'], ['groups', 'routines', 'checks', 'gcal'],
    ['routines', 'checks', 'gcal'], ['gcal'],
  ];
  stores.forEach((expected, oldVersion) => {
    const steps = upgradeSteps(oldVersion);
    assert.deepEqual(steps.filter(s => s.keyPath).map(s => s.name), [...expected, 'deleted', 'kinds', 'covers']);
    assert.deepEqual(steps.filter(s => !s.keyPath), [{ name: 'notes', indexes: ['doneAt', 'remindAt'] }]);
    assert.equal(steps.find(s => s.name === 'gcal').keyPath, 'key');
  });
  const covers = { name: 'covers', keyPath: 'id' };
  assert.deepEqual(upgradeSteps(4), [{ name: 'deleted', keyPath: ['store', 'id'] }, { name: 'kinds', keyPath: 'id' }, covers]);
  assert.deepEqual(upgradeSteps(5), [{ name: 'kinds', keyPath: 'id' }, covers]);
  assert.deepEqual(upgradeSteps(6), [covers]);
});

test('longest streak excludes unscheduled and pre-creation checks', () => {
  const routine = { createdAt: localStamp(8), days: [1] };
  assert.equal(longestStreak(routine, ['2024-01-01', '2024-01-09']), 0);
  assert.equal(longestStreak(routine, ['2024-01-01', '2024-01-08', '2024-01-09', '2024-01-15']), 2);
});

test('month grid handles week boundaries, new year and invalid months', () => {
  assert.equal(monthGrid(2024, 1)[0][0].key, '2024-01-01');
  assert.deepEqual(monthGrid(2024, 12)[0][0], { key: '2024-11-25', inMonth: false });
  assert.deepEqual(monthGrid(2024, 12)[5][2], { key: '2025-01-01', inMonth: false });
  for (const month of [0, 13, 1.5]) assert.deepEqual(monthGrid(2024, month), []);
});

test('snoozing an invalid reminder preserves the note', () => {
  for (const remindAt of [null, '', 5, '2024-02-30']) {
    const entry = { remindAt, remindDone: true };
    assert.deepEqual(snoozeTomorrow(entry), entry);
  }
});

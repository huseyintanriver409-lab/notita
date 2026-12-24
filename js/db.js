import { archivesEqual, calendarFields, checkKey, isMedia, nextUpdatedAt, normalizeCover, noteProgress, noteScore } from './model.js?v=49';
import { completeReminder, reminderAt } from './recurrence.js?v=49';

let connection;

const migrations = [
  [{ name: 'notes', keyPath: 'id', indexes: ['createdAt'] }],
  [{ name: 'groups', keyPath: 'id' }],
  [{ name: 'routines', keyPath: 'id' },
    { name: 'checks', keyPath: ['routineId', 'date'], indexes: ['routineId', 'date'] }],
  [{ name: 'notes', indexes: ['doneAt', 'remindAt'] }, { name: 'gcal', keyPath: 'key' }],
  [{ name: 'deleted', keyPath: ['store', 'id'] }],
  [{ name: 'kinds', keyPath: 'id' }],
  [{ name: 'covers', keyPath: 'id' }],
  [{ name: 'alarms', keyPath: 'id' }],
];

export function upgradeSteps(oldVersion) {
  return migrations.slice(oldVersion).flat();
}

function openDatabase() {
  if (!connection) {
    connection = new Promise((resolve, reject) => {
      const request = indexedDB.open('notita', 8);
      request.onupgradeneeded = ({ oldVersion }) => {
        for (const { name, keyPath, indexes = [] } of upgradeSteps(oldVersion)) {
          const store = request.result.objectStoreNames.contains(name)
            ? request.transaction.objectStore(name) : request.result.createObjectStore(name, { keyPath });
          for (const index of indexes) {
            if (!store.indexNames.contains(index)) store.createIndex(index, index);
          }
        }
      };
      let blocked = false;
      request.onblocked = () => {
        blocked = true;
        connection = undefined;
        const error = new Error('Notita başka bir sekmede açık; o sekmeyi kapatıp yenileyin.');
        error.code = 'blocked';
        reject(error);
      };
      request.onsuccess = () => {
        const db = request.result;
        if (blocked) {
          db.close();
          return;
        }
        db.onversionchange = () => {
          db.close();
          connection = undefined;
        };
        resolve(db);
        scheduleCoverPrune();
      };
      request.onerror = () => {
        connection = undefined;
        reject(request.error);
      };
    });
  }
  return connection;
}

async function transaction(stores, mode, work) {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(stores, mode);
    let result;
    tx.oncomplete = () => resolve(result);
    tx.onabort = () => reject(tx.error ?? new Error('Veritabanı işlemi durdu.'));
    try {
      work(tx, (value) => { result = value; });
    } catch (error) {
      tx.abort();
      reject(error);
    }
  });
}

function withNotes(mode, work) {
  const stores = mode === 'readwrite' ? ['notes', 'groups', 'deleted'] : 'notes';
  return transaction(stores, mode, (tx, finish) => work(tx.objectStore('notes'), finish, tx));
}

export function getCover(id) {
  return transaction('covers', 'readonly', (tx, finish) => {
    const read = tx.objectStore('covers').get(id);
    read.onsuccess = () => finish(read.result);
  });
}

export function putCoverIfCurrent(row, keyForNote) {
  return transaction(['covers', 'notes'], 'readwrite', (tx, finish) => {
    const read = tx.objectStore('notes').get(row.id);
    read.onsuccess = () => {
      const current = read.result && keyForNote(read.result) === row.key;
      if (current) tx.objectStore('covers').put(row);
      finish(!!current);
    };
  });
}

let pruneTimer;
function scheduleCoverPrune() {
  clearTimeout(pruneTimer);
  // Geri al çubuğu kapandıktan sonra, blobları belleğe yüklemeden tara.
  pruneTimer = setTimeout(() => {
    const prune = () => transaction(['covers', 'notes'], 'readwrite', tx => {
      const covers = tx.objectStore('covers');
      const cursor = covers.openKeyCursor();
      cursor.onsuccess = () => {
        const entry = cursor.result;
        if (!entry) return;
        const read = tx.objectStore('notes').getKey(entry.key);
        read.onsuccess = () => {
          if (read.result === undefined) covers.delete(entry.key);
          entry.continue();
        };
      };
    }).catch(() => {});
    if (globalThis.requestIdleCallback) requestIdleCallback(prune, { timeout: 10000 });
    else prune();
  }, 15000);
}

function markDeleted(tx, store, id, deletedAt = new Date().toISOString()) {
  tx.objectStore('deleted').put({ store, id, deletedAt });
}

function writeNote(tx, note, method = 'put') {
  if (note.progress != null) note = { ...note, progress: noteProgress(note) };
  tx.objectStore('deleted').delete(['notes', note.id]);
  const store = tx.objectStore('notes');
  if (note.groupId == null) {
    store[method](note);
    return;
  }
  const request = tx.objectStore('groups').getKey(note.groupId);
  request.onsuccess = () => {
    store[method](request.result === undefined ? { ...note, groupId: null } : note);
  };
}

function normalizeNote(note) {
  const media = isMedia(note.kind);
  const score = media ? noteScore(note) : null;
  const { rating, ...rest } = note;
  return {
    ...rest,
    cover: normalizeCover(note.cover),
    score,
    progress: noteProgress(note),
    groupId: note.groupId ?? null,
    date: note.date ?? null,
    doneAt: note.doneAt ?? null,
    remindAt: note.remindAt ?? null,
    remindDone: note.remindDone === true,
    ...calendarFields(note),
    inbox: note.inbox === true,
    // Sürüm 1'den kalan medya notunda durum yok: puanlıysa izlendi, değilse izlenecek.
    status: media
      ? (note.status !== 'todo' && note.status !== 'done' ? (score ? 'done' : 'todo') : note.status)
      : null,
  };
}

export function getNote(id) {
  return withNotes('readonly', (store, finish) => {
    const request = store.get(id);
    request.onsuccess = () => finish(request.result && normalizeNote(request.result));
  });
}

// Arşiv tüm notları zaten bellekte tutar. Ay açıldığında calendarDay ile
// bu liste süzülebilir; açılışta ikinci bir sorgu veya tarama gerekmez.
export function listNotes() {
  return withNotes('readonly', (store, finish) => {
    const request = store.index('createdAt').getAll();
    request.onsuccess = () => finish(request.result.map(normalizeNote));
  });
}

export function addIfMissing(note) {
  return withNotes('readwrite', (store, finish, tx) => {
    const request = store.get(note.id);
    request.onsuccess = () => {
      if (!request.result) {
        const row = { ...note, ...calendarFields(note) };
        if (row.remindBefore !== null && !row.remindAt && !row.remindDone) row.remindAt = reminderAt(row);
        writeNote(tx, row, 'add');
      }
      finish(!request.result);
    };
  });
}

export function updateNote(previous, note) {
  return withNotes('readwrite', (store, finish, tx) => {
    const request = store.get(note.id);
    request.onsuccess = () => {
      const current = request.result;
      if (!current || current.updatedAt !== previous.updatedAt) {
        finish(false);
        return;
      }
      let row = { ...note, ...calendarFields(note) };
      if (row.remindBefore !== null && row.remindAt === current.remindAt && row.remindDone && !current.remindDone) {
        row = completeReminder(row);
      } else if (row.remindBefore !== null && (row.remindBefore !== current.remindBefore || row.date !== current.date
          || row.event?.start !== current.event?.start || JSON.stringify(row.repeat) !== JSON.stringify(calendarFields(current).repeat))) {
        row.remindAt = reminderAt(row);
        row.remindDone = false;
      } else if ((row.remindAt ?? null) !== (current.remindAt ?? null) && !(row.remindDone && row.remindBefore !== null && !row.remindAt)) {
        row.remindDone = false;
      }
      writeNote(tx, row);
      finish(true);
    };
  });
}

// Serinin bölünmesi, taşınması ve silinmesi tek işlemde yazılır (splitOccurrence sonucu).
export function applyChange(previous, { update, create, remove }) {
  return withNotes('readwrite', (store, finish, tx) => {
    const request = store.get(previous.id);
    request.onsuccess = () => {
      if (request.result?.updatedAt !== previous.updatedAt) return finish(false);
      for (const note of [update, create]) if (note) writeNote(tx, { ...note, ...calendarFields(note) });
      if (remove) {
        store.delete(remove);
        markDeleted(tx, 'notes', remove);
        scheduleCoverPrune();
      }
      finish(true);
    };
  });
}

// before yoksa yalnız açılan kopya silinir. Kayıt bu arada yeniden değiştiyse (written) üstüne yazılmaz.
export function undoChange(before, created, written = null) {
  return withNotes('readwrite', (store, finish, tx) => {
    const request = store.get(before?.id ?? created);
    request.onsuccess = () => {
      if (before && written && request.result?.updatedAt !== written) return finish(false);
      if (before) writeNote(tx, { ...before, updatedAt: nextUpdatedAt(request.result?.updatedAt ?? before.updatedAt) });
      if (created) {
        store.delete(created);
        markDeleted(tx, 'notes', created);
      }
      finish(true);
    };
  });
}

export function deleteNote(id) {
  return withNotes('readwrite', (store, finish, tx) => {
    const request = store.get(id);
    request.onsuccess = () => {
      if (request.result) {
        store.delete(id);
        markDeleted(tx, 'notes', id);
        scheduleCoverPrune();
      }
      finish(request.result);
    };
  });
}

function mergeLatest(store, records, timestamp, write, fresh = (record) => record) {
  // Records saved before updatedAt existed (old groups) fall back to createdAt.
  const stamp = (record) => record[timestamp] ?? record.createdAt;
  const latest = new Map();
  for (const record of records) {
    const previous = latest.get(record.id);
    if (!previous || stamp(record) > stamp(previous)) latest.set(record.id, record);
  }
  for (const record of latest.values()) {
    const request = store.get(record.id);
    request.onsuccess = () => {
      const previous = request.result;
      if (!previous) write(fresh(record));
      else if (stamp(record) > stamp(previous)) write(record);
    };
  }
}

export function mergeNotes(notes, tx) {
  const merge = (active) => mergeLatest(
    active.objectStore('notes'), notes, 'updatedAt', (note) => writeNote(active, note),
  );
  if (tx) return merge(tx);
  return transaction(['notes', 'groups', 'deleted'], 'readwrite', merge);
}

// Eski Google Takvim önbelleği; depo şema sürümü değişmesin diye duruyor.
export function clearGoogleEvents() {
  return transaction('gcal', 'readwrite', (tx) => tx.objectStore('gcal').clear());
}

function readGroups() {
  return transaction('groups', 'readonly', (tx, finish) => {
    const request = tx.objectStore('groups').getAll();
    request.onsuccess = () => finish(request.result.sort((a, b) => a.createdAt.localeCompare(b.createdAt)));
  });
}

export function listGroups() { return readGroups(); }

export function putGroup(group) {
  return transaction('groups', 'readwrite', (tx) => tx.objectStore('groups').put(group));
}

export function deleteGroup(id) {
  return withNotes('readwrite', (store, finish, tx) => {
    const detached = [];
    finish(detached);
    tx.objectStore('groups').delete(id);
    markDeleted(tx, 'groups', id);
    const request = store.openCursor();
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) return;
      const note = cursor.value;
      if (note.groupId === id) {
        const changed = { ...note, groupId: null, updatedAt: nextUpdatedAt(note.updatedAt) };
        cursor.update(changed);
        detached.push(normalizeNote(changed));
      }
      cursor.continue();
    };
  });
}

export function mergeGroups(groups, tx) {
  const merge = (active) => {
    const store = active.objectStore('groups');
    mergeLatest(store, groups, 'updatedAt', (group) => {
      store.put(group);
      active.objectStore('deleted').delete(['groups', group.id]);
    });
  };
  if (tx) return merge(tx);
  return transaction(['groups', 'deleted'], 'readwrite', merge);
}

export function listRoutines() {
  return transaction('routines', 'readonly', (tx, finish) => {
    const request = tx.objectStore('routines').getAll();
    request.onsuccess = () => finish(request.result);
  });
}

export function putRoutine(routine) {
  return transaction('routines', 'readwrite', (tx) => tx.objectStore('routines').put(routine));
}

export function deleteRoutine(id) {
  return transaction(['routines', 'checks', 'deleted'], 'readwrite', (tx, finish) => {
    const routines = tx.objectStore('routines');
    const checks = tx.objectStore('checks');
    const routine = routines.get(id);
    routines.delete(id);
    const deletedAt = new Date().toISOString();
    markDeleted(tx, 'routines', id, deletedAt);
    const request = checks.index('routineId').getAll(id);
    request.onsuccess = () => {
      for (const check of request.result) {
        checks.delete([id, check.date]);
        markDeleted(tx, 'checks', checkKey(id, check.date), deletedAt);
      }
      finish({ routine: routine.result, checks: request.result });
    };
  });
}

export function restoreRoutine({ routine, checks }) {
  if (!routine) return Promise.resolve();
  return transaction(['routines', 'checks', 'deleted'], 'readwrite', (tx) => {
    const store = tx.objectStore('routines');
    mergeLatest(store, [routine], 'updatedAt', (record) => store.put(record));
    const checkStore = tx.objectStore('checks');
    tx.objectStore('deleted').delete(['routines', routine.id]);
    for (const check of checks) {
      checkStore.put(check);
      tx.objectStore('deleted').delete(['checks', checkKey(check.routineId, check.date)]);
    }
  });
}

export function listChecks(routineId) {
  return transaction('checks', 'readonly', (tx, finish) => {
    const store = tx.objectStore('checks');
    const request = routineId === undefined ? store.getAll() : store.index('routineId').getAll(routineId);
    request.onsuccess = () => finish(request.result);
  });
}

const recordStores = ['groups', 'routines', 'notes', 'checks', 'kinds', 'alarms'];
const archiveStores = [...recordStores, 'deleted'];

export function listAlarms() {
  return transaction('alarms', 'readonly', (tx, finish) => {
    const rows = tx.objectStore('alarms').getAll();
    rows.onsuccess = () => finish(rows.result);
  });
}

export function putAlarm(alarm) {
  return transaction('alarms', 'readwrite', tx => tx.objectStore('alarms').put(alarm));
}

export function listKinds() {
  return transaction('kinds','readonly',(tx,finish) => {
    const rows = tx.objectStore('kinds').getAll();
    rows.onsuccess = () => finish(rows.result);
  });
}

function writeKind(tx, row) {
  const deleted = tx.objectStore('deleted');
  const mark = deleted.get(['kinds',row.id]);
  mark.onsuccess = () => {
    const updatedAt = row.updatedAt <= mark.result?.deletedAt ? nextUpdatedAt(mark.result.deletedAt) : row.updatedAt;
    tx.objectStore('kinds').put({ ...row, updatedAt });
    deleted.delete(['kinds',row.id]);
  };
}

export async function putKind(row) {
  const conflict = await transaction(['kinds','deleted'], 'readwrite', (tx, finish) => {
    const request = tx.objectStore('kinds').getAll();
    request.onsuccess = () => {
      const fold = name => name.normalize('NFC').toLocaleLowerCase('tr');
      if (request.result.some(other => other.id !== row.id && fold(other.name) === fold(row.name))) {
        finish(true);
        return;
      }
      const previous = request.result.find(other => other.id === row.id);
      const updatedAt = previous && previous.updatedAt >= row.updatedAt ? nextUpdatedAt(previous.updatedAt) : row.updatedAt;
      writeKind(tx, { ...row, updatedAt });
    };
  });
  if (conflict) throw new Error('Bu tür zaten var.');
}

// Türün bütün kayıtlarını başka türe geçirir; kaç kayıt taşındığını döner.
export function moveKind(from, to) {
  return transaction('notes','readwrite',(tx,finish) => {
    const store = tx.objectStore('notes');
    const rows = store.getAll();
    rows.onsuccess = () => {
      const used = rows.result.filter(note => note.kind === from);
      const now = new Date().toISOString();
      for (const note of used) {
        store.put({ ...note, kind: to, progress: noteProgress({ kind: to, progress: note.progress }), updatedAt: nextUpdatedAt(note.updatedAt ?? now) });
      }
      finish(used.length);
    };
  });
}

export function deleteKind(id) {
  return transaction(['notes','kinds','deleted'],'readwrite',(tx,finish) => {
    const rows = tx.objectStore('notes').getAll();
    rows.onsuccess = () => {
      const used = rows.result.filter(note => note.kind === id);
      const store = tx.objectStore('kinds');
      const current = store.get(id);
      current.onsuccess = () => {
        // Not grubu silinince kayıtları düz nota döner; kitaplık türü kayıt taşıyorsa silinmez.
        const notesArea = current.result?.area === 'notes';
        finish(notesArea ? 0 : used.length);
        if (!current.result || (used.length && !notesArea)) return;
        const now = new Date().toISOString();
        for (const note of used) tx.objectStore('notes').put({ ...note, kind: 'not', updatedAt: nextUpdatedAt(note.updatedAt ?? now) });
        markDeleted(tx,'kinds',id,nextUpdatedAt(current.result.updatedAt));
        store.delete(id);
      };
    };
  });
}

export function listDeleted() {
  return transaction('deleted', 'readonly', (tx, finish) => {
    const request = tx.objectStore('deleted').getAll();
    request.onsuccess = () => finish(request.result);
  });
}

function readStores(tx, ready) {
  const archive = {};
  let pending = archiveStores.length;
  for (const name of archiveStores) {
    const request = tx.objectStore(name).getAll();
    request.onsuccess = () => {
      archive[name] = name === 'notes' ? request.result.map(normalizeNote) : request.result;
      if (--pending === 0) ready(archive);
    };
  }
}

export function readArchive() {
  return transaction(archiveStores, 'readonly', readStores);
}

function recordMap(archive, store) {
  return new Map((archive?.[store] ?? []).map(row => [
    store === 'checks' ? checkKey(row.routineId, row.date) : row.id, row,
  ]));
}

function markMap(archive, store) {
  return new Map((archive?.deleted ?? []).filter(mark => mark.store === store).map(mark => [mark.id, mark]));
}

function sameRow(store, a, b) {
  return a === b || (!!a && !!b && archivesEqual({ [store]: [a] }, { [store]: [b] }));
}

// Önce ebeveynleri uygula. Arşiv okunduktan sonra yapılmış yerel silme ve
// geri almaları eski bir eşitleme sonucuyla tersine çevirmemek için base kullanılır.
export function replaceArchive(merged, base) {
  return transaction(archiveStores, 'readwrite', (tx, finish) => readStores(tx, current => {
    const surviving = {};
    let changed = false;
    for (const name of recordStores) {
      const store = tx.objectStore(name);
      const before = recordMap(base, name);
      const local = recordMap(current, name);
      const incoming = recordMap(merged, name);
      const oldMarks = markMap(base, name);
      const localMarks = markMap(current, name);
      const incomingMarks = markMap(merged, name);
      const checks = name === 'checks';
      const usedKinds = name === 'kinds' ? new Set([...surviving.notes.values()].map(note => note.kind)) : null;
      const stamp = row => {
        const time = Date.parse(checks ? row?.checkedAt : row?.updatedAt ?? row?.createdAt);
        return Number.isFinite(time) ? time : -Infinity;
      };
      for (const id of new Set([...incoming.keys(), ...incomingMarks.keys(), ...localMarks.keys()])) {
        const present = local.get(id);
        const candidate = incoming.get(id);
        const localMark = localMarks.get(id);
        const oldMark = oldMarks.get(id);
        let mark = incomingMarks.get(id);
        if (mark && oldMark && !localMark && present
            && Date.parse(mark.deletedAt) <= Date.parse(oldMark.deletedAt)) mark = undefined;
        if (localMark && (mark || !sameRow('deleted', localMark, oldMark))
            && (!mark || Date.parse(localMark.deletedAt) > Date.parse(mark.deletedAt))) mark = localMark;

        let row = present;
        const previous = before.get(id);
        const deletedSinceRead = previous && !present && stamp(candidate) <= stamp(previous);
        if (candidate && !deletedSinceRead
            && (stamp(candidate) > stamp(present)
              || (stamp(candidate) === stamp(present) && sameRow(name, present, before.get(id))))) {
          row = candidate;
        }
        if (mark && usedKinds?.has(id)) mark = undefined;
        if (row && mark) {
          const time = Date.parse(mark.deletedAt);
          if (time > stamp(row) || (checks && time === stamp(row))) row = undefined;
          else mark = undefined;
        }
        if (row && name === 'notes' && row.groupId != null && !surviving.groups.has(row.groupId)) {
          row = { ...row, groupId: null };
        }
        if (row && checks && !surviving.routines.has(row.routineId)) row = undefined;
        if (!sameRow(name, row, present)) {
          if (row) store.put(row);
          else {
            store.delete(checks ? [present.routineId, present.date] : id);
            if (name === 'notes') scheduleCoverPrune();
          }
          changed = true;
        }
        if (row) local.set(id, row);
        else local.delete(id);
        if (!sameRow('deleted', mark, localMark)) {
          if (mark) tx.objectStore('deleted').put(mark);
          else tx.objectStore('deleted').delete([name, id]);
          changed = true;
        }
      }
      surviving[name] = local;
    }
    finish(changed);
  }));
}

export function toggleCheck(routineId, date) {
  return transaction(['routines', 'checks', 'deleted'], 'readwrite', (tx, finish) => {
    const routine = tx.objectStore('routines').getKey(routineId);
    const checks = tx.objectStore('checks');
    const key = [routineId, date];
    const request = checks.getKey(key);
    request.onsuccess = () => {
      if (request.result !== undefined) {
        checks.delete(key);
        markDeleted(tx, 'checks', checkKey(routineId, date));
        finish(false);
      } else if (routine.result !== undefined) {
        checks.add({ routineId, date, checkedAt: new Date().toISOString() });
        tx.objectStore('deleted').delete(['checks', checkKey(routineId, date)]);
        finish(true);
      } else {
        finish(false);
      }
    };
  });
}

export function mergeArchive({ notes, groups, routines = [], checks = [], kinds = [], alarms = [] }, at = new Date().toISOString()) {
  // İçe aktarmayla yerelde olmayan bir kayıt gelirse damgası içe aktarma anına çekilir;
  // yoksa Drive'daki daha yeni silme izi onu bir sonraki eşitlemede yeniden siler.
  const fresh = (record) => ((record.updatedAt ?? record.createdAt) < at ? { ...record, updatedAt: at } : record);
  return transaction(archiveStores, 'readwrite', (tx) => {
    mergeLatest(tx.objectStore('kinds'), kinds, 'updatedAt', row => writeKind(tx, row), fresh);
    const groupStore = tx.objectStore('groups');
    mergeLatest(groupStore, groups, 'updatedAt', (group) => {
      groupStore.put(group);
      tx.objectStore('deleted').delete(['groups', group.id]);
    }, fresh);
    mergeLatest(tx.objectStore('notes'), notes, 'updatedAt', (note) => writeNote(tx, note), fresh);
    const store = tx.objectStore('routines');
    mergeLatest(store, routines, 'updatedAt', (routine) => {
      store.put(routine);
      tx.objectStore('deleted').delete(['routines', routine.id]);
    }, fresh);
    const alarmStore = tx.objectStore('alarms');
    mergeLatest(alarmStore, alarms, 'updatedAt', alarm => alarmStore.put(alarm), fresh);
    for (const alarm of alarms.filter(row => !row.removed)) {
      // Yedekten geri gelen, burada silinmiş hatırlatıcıyı yeniden açar.
      const request = alarmStore.get(alarm.id);
      request.onsuccess = () => {
        if (request.result?.removed) alarmStore.put({ ...alarm, updatedAt: request.result.updatedAt < at ? at : nextUpdatedAt(request.result.updatedAt) });
      };
    }
    const checkStore = tx.objectStore('checks');
    for (const check of checks) {
      // Eski yedekte checkedAt yoksa var olan tikin damgasını koru; yeni gelen tik içe aktarma anını alır.
      const request = checkStore.get([check.routineId, check.date]);
      request.onsuccess = () => {
        if (!request.result) checkStore.put((check.checkedAt ?? '') < at ? { ...check, checkedAt: at } : check);
        else if ((check.checkedAt ?? '') > (request.result.checkedAt ?? '')) checkStore.put(check);
        tx.objectStore('deleted').delete(['checks', checkKey(check.routineId, check.date)]);
      };
    }
  });
}

import { mediaKinds, nextUpdatedAt } from './model.js?v=15';

let connection;

const migrations = [
  [{ name: 'notes', keyPath: 'id', indexes: ['createdAt'] }],
  [{ name: 'groups', keyPath: 'id' }],
  [{ name: 'routines', keyPath: 'id' },
    { name: 'checks', keyPath: ['routineId', 'date'], indexes: ['routineId', 'date'] }],
  [{ name: 'notes', indexes: ['doneAt', 'remindAt'] }, { name: 'gcal', keyPath: 'key' }],
];

export function upgradeSteps(oldVersion) {
  return migrations.slice(oldVersion).flat();
}

function openDatabase() {
  if (!connection) {
    connection = new Promise((resolve, reject) => {
      const request = indexedDB.open('notita', 4);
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
  const stores = mode === 'readwrite' ? ['notes', 'groups'] : 'notes';
  return transaction(stores, mode, (tx, finish) => work(tx.objectStore('notes'), finish, tx));
}

function writeNote(tx, note, method = 'put') {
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
  return {
    ...note,
    groupId: note.groupId ?? null,
    date: note.date ?? null,
    doneAt: note.doneAt ?? null,
    remindAt: note.remindAt ?? null,
    remindDone: note.remindDone === true,
    inbox: note.inbox === true,
    // Sürüm 1'den kalan medya notunda durum yok: puanlıysa izlendi, değilse izlenecek.
    status: mediaKinds.includes(note.kind)
      ? (note.status !== 'todo' && note.status !== 'done' ? (note.rating ? 'done' : 'todo') : note.status)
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
      if (!request.result) writeNote(tx, note, 'add');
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
      const reminderChanged = (current.remindAt ?? null) !== (note.remindAt ?? null);
      writeNote(tx, reminderChanged ? { ...note, remindDone: false } : note);
      finish(true);
    };
  });
}

export function deleteNote(id) {
  return withNotes('readwrite', (store, finish) => {
    const request = store.get(id);
    request.onsuccess = () => {
      if (request.result) store.delete(id);
      finish(request.result);
    };
  });
}

function mergeLatest(store, records, timestamp, write) {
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
      if (!previous || stamp(record) > stamp(previous)) write(record);
    };
  }
}

export function mergeNotes(notes, tx) {
  const merge = (active) => mergeLatest(
    active.objectStore('notes'), notes, 'updatedAt', (note) => writeNote(active, note),
  );
  if (tx) return merge(tx);
  return transaction(['notes', 'groups'], 'readwrite', merge);
}

export function getGcal(key) {
  return transaction('gcal', 'readonly', (tx, finish) => {
    const request = tx.objectStore('gcal').get(key);
    request.onsuccess = () => finish(request.result);
  });
}

export function putGcal(record) {
  return transaction('gcal', 'readwrite', (tx) => tx.objectStore('gcal').put(record));
}

export function clearGcal() {
  return transaction('gcal', 'readwrite', (tx) => tx.objectStore('gcal').clear());
}

export function listGroups() {
  return transaction('groups', 'readonly', (tx, finish) => {
    const request = tx.objectStore('groups').getAll();
    request.onsuccess = () => finish(request.result.sort((a, b) => a.createdAt.localeCompare(b.createdAt)));
  });
}

export function putGroup(group) {
  return transaction('groups', 'readwrite', (tx) => tx.objectStore('groups').put(group));
}

export function deleteGroup(id) {
  return withNotes('readwrite', (store, finish, tx) => {
    const detached = [];
    finish(detached);
    tx.objectStore('groups').delete(id);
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
    mergeLatest(store, groups, 'updatedAt', (group) => store.put(group));
  };
  if (tx) return merge(tx);
  return transaction('groups', 'readwrite', merge);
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
  return transaction(['routines', 'checks'], 'readwrite', (tx, finish) => {
    const routines = tx.objectStore('routines');
    const checks = tx.objectStore('checks');
    const routine = routines.get(id);
    routines.delete(id);
    const request = checks.index('routineId').getAll(id);
    request.onsuccess = () => {
      for (const check of request.result) checks.delete([id, check.date]);
      finish({ routine: routine.result, checks: request.result });
    };
  });
}

export function restoreRoutine({ routine, checks }) {
  if (!routine) return Promise.resolve();
  return transaction(['routines', 'checks'], 'readwrite', (tx) => {
    const store = tx.objectStore('routines');
    mergeLatest(store, [routine], 'updatedAt', (record) => store.put(record));
    const checkStore = tx.objectStore('checks');
    for (const check of checks) checkStore.put(check);
  });
}

export function listChecks(routineId) {
  return transaction('checks', 'readonly', (tx, finish) => {
    const store = tx.objectStore('checks');
    const request = routineId === undefined ? store.getAll() : store.index('routineId').getAll(routineId);
    request.onsuccess = () => finish(request.result);
  });
}

export function toggleCheck(routineId, date) {
  return transaction(['routines', 'checks'], 'readwrite', (tx, finish) => {
    const routine = tx.objectStore('routines').getKey(routineId);
    const checks = tx.objectStore('checks');
    const key = [routineId, date];
    const request = checks.getKey(key);
    request.onsuccess = () => {
      if (request.result !== undefined) {
        checks.delete(key);
        finish(false);
      } else if (routine.result !== undefined) {
        checks.add({ routineId, date });
        finish(true);
      } else {
        finish(false);
      }
    };
  });
}

export function mergeArchive({ notes, groups, routines = [], checks = [] }) {
  return transaction(['notes', 'groups', 'routines', 'checks'], 'readwrite', (tx) => {
    mergeGroups(groups, tx);
    mergeNotes(notes, tx);
    const store = tx.objectStore('routines');
    mergeLatest(store, routines, 'updatedAt', (routine) => store.put(routine));
    const checkStore = tx.objectStore('checks');
    for (const check of checks) checkStore.put(check);
  });
}

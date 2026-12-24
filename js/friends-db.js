// Arkadaşlardan gelen son hâl ve afişleri. Ayrı veritabanıdır: kayıtlara, yedeğe ve Drive'a karışmaz.
let connection;

function open() {
  connection ??= new Promise((resolve, reject) => {
    const request = indexedDB.open('notita-friends', 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore('state');
      request.result.createObjectStore('covers', { keyPath: 'id' });
    };
    request.onsuccess = () => {
      request.result.onversionchange = () => { request.result.close(); connection = undefined; };
      resolve(request.result);
    };
    request.onerror = () => { connection = undefined; reject(request.error); };
  });
  return connection;
}

async function run(store, mode, work) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, mode);
    const request = work(tx.objectStore(store));
    tx.oncomplete = () => resolve(request?.result);
    tx.onabort = () => reject(tx.error ?? new Error('Veritabanı işlemi durdu.'));
  });
}

export const getState = () => run('state', 'readonly', store => store.get('state'));
export const putState = value => run('state', 'readwrite', store => store.put(value, 'state'));
export const getCover = id => run('covers', 'readonly', store => store.get(id));
// Hesap kapanırken süren bir indirme temizlenen depoya geri yazmasın.
export const putCover = async row => localStorage.getItem('notita.friends') && run('covers', 'readwrite', store => store.put(row));
export async function pruneCovers(keep) {
  await run('covers', 'readwrite', store => {
    const cursor = store.openKeyCursor();
    cursor.onsuccess = () => {
      if (!cursor.result) return;
      if (!keep.has(cursor.result.key)) store.delete(cursor.result.key);
      cursor.result.continue();
    };
  });
}
export async function clear() {
  await run('state', 'readwrite', store => store.clear());
  await run('covers', 'readwrite', store => store.clear());
}

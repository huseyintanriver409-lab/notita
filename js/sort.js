// Kütüphane ve ortak liste sıralaması. Seçim bu cihazda hatırlanır.
const storeKey = 'notita-library-sort';
const collator = new Intl.Collator('tr', { numeric: true, sensitivity: 'base' });

// down: ilk seçildiğinde büyükten küçüğe mi. ways: [azalan, artan] yönlerin adı.
export const sorts = {
  added: { name: 'Eklenme tarihi', down: true, ways: ['Yeniden eskiye', 'Eskiden yeniye'] },
  finished: { name: 'Bitirme tarihi', down: true, ways: ['Son bitirilen önce', 'İlk bitirilen önce'] },
  score: { name: 'Puan', down: true, ways: ['Yüksekten düşüğe', 'Düşükten yükseğe'] },
  title: { name: 'Ad', down: false, ways: ['Z’den A’ya', 'A’dan Z’ye'] },
};

export function readSort(saved) {
  const [by, way] = typeof saved === 'string' ? saved.split(':') : [];
  return Object.hasOwn(sorts, by) ? { by, down: way === 'down' } : { by: 'added', down: true };
}

let current;
export function currentSort() {
  try { current ??= readSort(localStorage.getItem(storeKey)); } catch { current ??= readSort(); }
  return current;
}
function choose(by) {
  const { by: old, down } = currentSort();
  settle();
  current = { by, down: by === old ? !down : sorts[by].down };
  try { localStorage.setItem(storeKey, `${by}:${current.down ? 'down' : 'up'}`); } catch { /* Depolama yoksa yalnız bu açılışta geçerlidir. */ }
}

// Az önce eklenenler sıralama ne olursa olsun başta durur; sıralama ya da sekme değişince yerine geçer.
const fresh = new Map();
let turn = 0;
export const showFirst = id => fresh.set(id, ++turn);
export const settle = () => fresh.clear();

const compare = (by, a, b) => by === 'title' ? collator.compare(a, b) : a < b ? -1 : a > b ? 1 : 0;

// read(satır): { title, score, added, finished }. Değeri olmayan (puansız, bitmemiş) iki yönde de sonda kalır.
export function sortWorks(rows, { by, down }, read) {
  return rows.map(row => ({ row, value: read(row) })).sort((a, b) => {
    const latest = (fresh.get(b.row.id) ?? 0) - (fresh.get(a.row.id) ?? 0);
    if (latest) return latest;
    const [x, y] = [a.value[by] ?? null, b.value[by] ?? null];
    if ((x === null) !== (y === null)) return x === null ? 1 : -1;
    const order = x === null ? 0 : compare(by, x, y);
    return (down ? -order : order) || compare('added', b.value.added, a.value.added);
  }).map(({ row }) => row);
}

export function openSort(changed) {
  let dialog = document.getElementById('sort-dialog');
  if (!dialog) {
    dialog = document.createElement('dialog');
    dialog.id = 'sort-dialog';
    dialog.setAttribute('aria-labelledby', 'sort-heading');
    dialog.addEventListener('click', event => { if (event.target === dialog) dialog.close(); });
    document.body.append(dialog);
  }
  const box = document.createElement('div');
  box.className = 'dialog-content';
  const heading = document.createElement('h2');
  heading.id = 'sort-heading';
  heading.textContent = 'Sırala';
  const now = currentSort();
  box.append(heading, ...Object.entries(sorts).map(([by, { name, ways, down }]) => {
    const on = by === now.by;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'sort-option';
    button.dataset.sort = by;
    button.setAttribute('aria-pressed', String(on));
    const way = document.createElement('small');
    way.textContent = ways[(on ? now.down : down) ? 0 : 1];
    button.append(name, way);
    button.onclick = () => { choose(by); dialog.close(); changed(); };
    return button;
  }));
  const hint = document.createElement('p');
  hint.className = 'message';
  hint.textContent = 'Seçili olana yeniden dokununca yönü döner.';
  box.append(hint);
  dialog.replaceChildren(box);
  dialog.showModal();
}

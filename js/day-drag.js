import { addDays } from './model.js?v=41';
import { daysBetween } from './calendar-data.js?v=41';

const HOLD = 350;

// Gün hücreleri üzerinde sürükleme: ay ızgarasında ve tüm gün şeridinde.
// Boş günden sürüklemek çok günlü kayıt açar, kayıt başka güne taşınır, çubuğun ucu süresini değiştirir.
// api: name (hücrenin gün taşıyan dataset adı), itemOf(hedef), change(item, alanlar, kopya), create(ilk, son), settled()
export function attachDayDrag(root, api) {
  let drag = null;
  const cells = () => [...root.querySelectorAll(api.cells)];
  const cellAt = (x, y) => cells().find(cell => {
    const box = cell.getBoundingClientRect();
    return x >= box.left && x < box.right && y >= box.top && y < box.bottom;
  });

  function paint() {
    const { first, last } = drag;
    for (const cell of cells()) {
      const day = cell.dataset[api.name];
      cell.classList.toggle('drop', drag.started && first !== null && day >= first && day <= last);
    }
  }

  function clear() {
    if (!drag) return;
    clearTimeout(drag.timer);
    drag.node?.classList.remove('lifted');
    for (const cell of cells()) cell.classList.remove('drop');
    root.classList.remove('dragging');
    document.removeEventListener('pointermove', move);
    document.removeEventListener('pointerup', up);
    document.removeEventListener('pointercancel', clear);
    document.removeEventListener('keydown', key, true);
    const { started } = drag;
    drag = null;
    if (started) api.settled();
  }

  function muteClick() {
    const stop = event => { event.preventDefault(); event.stopPropagation(); };
    root.addEventListener('click', stop, { capture: true, once: true });
    document.addEventListener('pointerdown', () => root.removeEventListener('click', stop, true), { capture: true, once: true });
    return () => setTimeout(() => root.removeEventListener('click', stop, true), 60);
  }

  function key(event) {
    if (event.key !== 'Escape' || !drag?.started) return;
    event.preventDefault();
    event.stopPropagation();
    // Düğme hâlâ basılı: bırakılınca gelecek tıklama yutulur, sonrakiler yutulmaz.
    document.addEventListener('pointerup', muteClick(), { capture: true, once: true });
    clear();
  }

  function start() {
    if (!drag || drag.started) return;
    drag.started = true;
    root.classList.add('dragging');
    drag.node?.classList.add('lifted');
    if (drag.touch) navigator.vibrate?.(12);
    update();
  }

  function update() {
    const { item, from, mode } = drag;
    const to = cellAt(drag.x, drag.y)?.dataset[api.name];
    if (to) drag.to = to;
    if (mode === 'create') [drag.first, drag.last] = [from, drag.to].sort();
    else if (mode === 'resize') {
      // Bitiş saati başlangıçtan önceyse kayıt en az ertesi güne uzanır.
      const least = item.note.event && item.note.event.end <= item.note.event.start ? addDays(item.date, 1) : item.date;
      drag.first = item.date;
      drag.last = drag.to > least ? drag.to : least;
    } else {
      const shift = daysBetween(from, drag.to);
      drag.first = addDays(item.date, shift);
      drag.last = addDays(item.endDate ?? item.date, shift);
    }
    paint();
  }

  function move(event) {
    if (event.pointerId !== drag.id) return;
    drag.x = event.clientX;
    drag.y = event.clientY;
    const distance = Math.hypot(drag.x - drag.x0, drag.y - drag.y0);
    if (drag.started) update();
    else if (!drag.touch) { if (distance > 4) start(); }
    else if (distance > 8) clear();
  }

  function up(event) {
    if (event.pointerId !== drag.id) return;
    const { started, item, mode, first, last } = drag;
    const copy = mode === 'move' && (event.ctrlKey || event.altKey);
    // Aynı günde bırakılan boş sürükleme sıradan dokunuştur.
    if (started && !(mode === 'create' && first === last)) muteClick()();
    clear();
    if (!started || !first || !last) return;
    if (mode === 'create') { if (first !== last) api.create(first, last); }
    else {
      const endDate = last > first ? last : null;
      if (copy || first !== item.date || endDate !== (item.endDate ?? null)) api.change(item, { date: first, endDate }, copy);
    }
  }

  root.addEventListener('pointerdown', event => {
    if (event.button || !event.isPrimary || drag) return;
    const item = api.itemOf(event.target);
    if (item === undefined || (event.ctrlKey && !item)) return;
    const cell = cellAt(event.clientX, event.clientY);
    if (!cell || item?.fixed) return;
    const grip = item && event.target.closest('.day-grip');
    const from = cell.dataset[api.name];
    drag = {
      id: event.pointerId, touch: event.pointerType !== 'mouse', item, node: item && event.target.closest('.tg-bar, .cell-name'),
      mode: !item ? 'create' : grip ? 'resize' : 'move', from, to: from, first: null, last: null,
      x: event.clientX, y: event.clientY, x0: event.clientX, y0: event.clientY,
    };
    if (drag.touch) drag.timer = setTimeout(start, HOLD);
    document.addEventListener('pointermove', move);
    document.addEventListener('pointerup', up);
    document.addEventListener('pointercancel', clear);
    document.addEventListener('keydown', key, true);
  });
  root.addEventListener('touchmove', event => { if (drag?.started && event.cancelable) event.preventDefault(); }, { passive: false });
  root.addEventListener('contextmenu', event => { if (drag?.touch) event.preventDefault(); });
  return { active: () => Boolean(drag?.started), cancel: clear, cellAt };
}

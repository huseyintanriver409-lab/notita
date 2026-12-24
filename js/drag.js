import { addDays } from './model.js?v=50';
import { clock, daysBetween, spanFields } from './calendar-data.js?v=50';
import { HOUR, reminderFields, segmentOf } from './week.js?v=50';
import { element } from './ui.js?v=50';

const STEP = 15;
const HOLD = 350;                       // dokunmada taşımayı başlatan basılı tutma
const EDGE = 44;
const snap = (value) => Math.round(value / STEP) * STEP;
const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

// root içindeki gün sütunlarında oluşturma, taşıma ve süre değiştirme.
// api: change(item, alanlar), create(gün, başlangıç, bitiş), scroller()
export function attachDrag(root, api) {
  let drag = null;

  const columnAt = (x) => {
    const columns = [...root.querySelectorAll('.tg-col')];
    return columns.find(node => x < node.getBoundingClientRect().right) ?? columns.at(-1);
  };
  const minuteAt = (column, y) => Number(column.dataset.first) * 60 + (y - column.getBoundingClientRect().top) / HOUR * 60;

  function clear() {
    if (!drag) return;
    clearTimeout(drag.timer);
    cancelAnimationFrame(drag.frame);
    drag.ghost?.remove();
    drag.cell?.classList.remove('drop');
    drag.block?.classList.remove('lifted');
    root.classList.remove('dragging');
    document.removeEventListener('pointermove', move);
    document.removeEventListener('pointerup', up);
    document.removeEventListener('pointercancel', clear);
    document.removeEventListener('keydown', key, true);
    const idle = drag.started && !drag.up;
    drag = null;
    // Sürükleme sırasında ertelenen çizim, bırakılmadan bitince yapılır.
    if (idle) api.settled?.();
  }

  function key(event) {
    if (event.key !== 'Escape' || !drag?.started) return;
    event.preventDefault();
    event.stopPropagation();
    muteClick();
    clear();
  }

  // Sürüklemenin ardından gelen tıklama kaydı açmasın.
  function muteClick() {
    const stop = (event) => { event.preventDefault(); event.stopPropagation(); };
    root.addEventListener('click', stop, { capture: true, once: true });
    document.addEventListener('pointerdown', () => root.removeEventListener('click', stop, true), { capture: true, once: true });
    const release = () => setTimeout(() => root.removeEventListener('click', stop, true), 60);
    if (drag?.up) release();
    else document.addEventListener('pointerup', release, { capture: true, once: true });
  }

  function start() {
    if (!drag || drag.started) return;
    drag.started = true;
    root.classList.add('dragging');
    drag.block?.classList.add('lifted');
    drag.ghost = element('div', 'timeline-block drag-ghost');
    if (drag.block?.dataset.color) drag.ghost.dataset.color = drag.block.dataset.color;
    drag.ghost.append(element('span', 'timeline-title', drag.segment ? drag.segment.item.note.title || 'Başlıksız' : 'Yeni'), element('span', 'timeline-time'));
    if (drag.type !== 'mouse') navigator.vibrate?.(12);
    update();
    scroll();
  }

  function scroll() {
    const pane = api.scroller();
    const box = pane.getBoundingClientRect();
    const top = box.top + (pane.querySelector('.tg-head')?.offsetHeight ?? 0);
    const speed = drag.y > box.bottom - EDGE ? 1 : drag.y < top + EDGE && drag.y > top ? -1 : 0;
    if (speed) {
      const before = pane.scrollTop;
      pane.scrollTop += speed * 9;
      if (pane.scrollTop !== before) update();
    }
    drag.frame = requestAnimationFrame(scroll);
  }

  function update() {
    const { segment, mode, ghost } = drag;
    const item = segment?.item;
    const column = mode === 'move' ? columnAt(drag.x) : drag.column;
    const day = column.dataset.day;
    const strip = root.querySelector('.tg-allday');
    const low = Number(column.dataset.first) * 60;
    const at = minuteAt(column, drag.y);
    drag.cell?.classList.remove('drop');
    drag.cell = null;
    let from;
    let to;
    if (mode === 'create') {
      const a = clamp(snap(Math.min(drag.from, at)), low, 1425);
      from = a;
      to = clamp(snap(Math.max(drag.from, at)), a + STEP, 1440);
      drag.result = { day, start: from, end: to };
    } else if (mode === 'resize') {
      from = segment.start;
      to = clamp(snap(at + drag.rest), from + STEP, 1440);
      drag.result = spanFields(item.date, item.start, daysBetween(item.date, segment.day) * 1440 + to);
    } else if (strip && drag.y < strip.getBoundingClientRect().bottom) {
      const shift = daysBetween(drag.day, day);
      const date = addDays(item.date, segment.kind === 'event' ? daysBetween(segment.day, day) : shift);
      drag.result = item.reminder ? reminderFields(item, day, null)
        : segment.kind === 'bar' ? { date, endDate: item.endDate && addDays(item.endDate, shift) }
          : { date, endDate: null, event: null };
      drag.cell = strip.querySelector(`[data-new-day="${item.reminder || segment.kind === 'event' ? day : date}"]`);
      drag.cell?.classList.add('drop');
      ghost.remove();
      return;
    } else {
      const timed = segment.kind === 'event' || segment.kind === 'reminder';
      const length = timed ? segment.end - segment.start : item.reminder ? 30 : 60;
      from = clamp(snap(at - (timed ? drag.grab : 30)), low, 1440 - STEP);
      to = Math.min(1440, from + length);
      if (item.reminder) drag.result = reminderFields(item, day, from);
      else if (timed) {
        const delta = daysBetween(segment.day, day) * 1440 + from - segment.start;
        drag.result = spanFields(item.date, item.start + delta, item.end + delta);
      } else drag.result = spanFields(day, from, from + length);
    }
    ghost.style.top = `${(from - low) / 60 * HOUR}px`;
    ghost.style.height = `${(to - from) / 60 * HOUR}px`;
    ghost.lastElementChild.textContent = item?.reminder ? clock(from) : `${clock(from)}–${clock(to % 1440)}`;
    if (ghost.parentElement !== column) column.append(ghost);
  }

  function move(event) {
    if (event.pointerId !== drag.id) return;
    drag.x = event.clientX;
    drag.y = event.clientY;
    const distance = Math.hypot(drag.x - drag.x0, drag.y - drag.y0);
    if (drag.started) update();
    else if (drag.type === 'mouse') { if (distance > 4) start(); }
    else if (distance > 8) clear();
  }

  function up(event) {
    if (event.pointerId !== drag.id) return;
    if (!drag.started) return clear();
    drag.up = true;
    muteClick();
    const { result, segment, mode } = drag;
    const copy = mode === 'move' && !segment.item.reminder && (event.ctrlKey || event.altKey);
    clear();
    api.settled?.();
    if (!result) return;
    if (mode === 'create') api.create(result.day, result.start, result.end);
    else if (copy) api.change(segment.item, result, true);
    else if (Object.keys(result).some(name => JSON.stringify(result[name]) !== JSON.stringify(currentValue(segment.item, name)))) api.change(segment.item, result);
  }

  root.addEventListener('pointerdown', event => {
    if (event.button || !event.isPrimary || drag || event.target.closest('.day-grip, .task-tick')) return;
    const block = event.target.closest('.timeline-block, .tg-bar');
    if (event.ctrlKey && !block) return;
    const segment = block && segmentOf(block);
    if (block ? !segment || segment.item.fixed : !event.target.closest('.tg-col, .timeline-slot')) return;
    const column = columnAt(event.clientX);
    if (!column) return;
    const box = block?.getBoundingClientRect();
    const at = minuteAt(column, event.clientY);
    // Dokunuşta alt kenar daha geniş sayılır; kısa blokta yine taşıma yapılır.
    const edge = event.pointerType === 'mouse' ? 8 : 16;
    const resize = segment?.kind === 'event' && segment.last && box.height > edge * 2 && event.clientY > box.bottom - edge;
    drag = {
      id: event.pointerId, type: event.pointerType, block, segment, column, day: column.dataset.day,
      mode: !block ? 'create' : resize ? 'resize' : 'move', grab: segment ? at - segment.start : 0, rest: segment ? segment.end - at : 0, from: Math.floor(at / STEP) * STEP,
      x: event.clientX, y: event.clientY, x0: event.clientX, y0: event.clientY,
    };
    if (drag.type !== 'mouse') drag.timer = setTimeout(start, HOLD);
    document.addEventListener('pointermove', move);
    document.addEventListener('pointerup', up);
    document.addEventListener('pointercancel', clear);
    document.addEventListener('keydown', key, true);
  });
  root.addEventListener('touchmove', event => { if (drag?.started && event.cancelable) event.preventDefault(); }, { passive: false });
  root.addEventListener('contextmenu', event => { if (drag && drag.type !== 'mouse') event.preventDefault(); });
  root.addEventListener('dragstart', event => event.preventDefault());
  return { active: () => Boolean(drag?.started), cancel: clear };
}

function currentValue(item, name) {
  return name === 'date' ? item.date : name === 'endDate' ? item.endDate ?? null : item.note[name] ?? null;
}

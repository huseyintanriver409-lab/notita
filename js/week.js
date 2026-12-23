import { addDays, isTaskDone } from './model.js?v=43';
import { repeatText } from './recurrence.js?v=43';
import { clock, layoutBars, minutes, spanFields, weekday, weekNumber } from './calendar-data.js?v=43';
import { addTick, cloneIcon, dayDate, element, groupColor, showsTask, taskTick } from './ui.js?v=43';

export const HOUR = 56;                 // bir saatin piksel yüksekliği
const LANES = 3;                        // kapalıyken görünen tüm gün satırı
const longDay = new Intl.DateTimeFormat('tr-TR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
const shortWeekday = new Intl.DateTimeFormat('tr-TR', { weekday: 'short', timeZone: 'UTC' });

let host;
let scroller;
let body;
let keys = [];
let expanded = false;
let scrollTop = null;
let nowTimer;
const shown = new WeakMap();           // düğme → parça (sürükleme ve klavye için)

export const segmentOf = (button) => shown.get(button);
export const scrollerOf = () => scroller;

// Çakışan blokları yan yana sütunlara dağıtır: her öğeye { column, columns } ekler.
export function layoutColumns(items) {
  const placed = [];
  let cluster = [];
  let clusterEnd = -1;
  const finish = () => {
    const columns = Math.max(1, ...cluster.map(item => item.column + 1));
    for (const item of cluster) item.columns = columns;
    cluster = [];
  };
  for (const item of [...items].sort((a, b) => a.start - b.start || b.end - a.end)) {
    if (cluster.length && item.start >= clusterEnd) finish();
    const used = new Set(cluster.filter(other => other.end > item.start).map(other => other.column));
    let column = 0;
    while (used.has(column)) column += 1;
    const entry = { ...item, column };
    cluster.push(entry);
    placed.push(entry);
    clusterEnd = Math.max(clusterEnd, item.end);
  }
  if (cluster.length) finish();
  return placed;
}

function describe(note, range, reminder, date) {
  return [range, note.title || 'Başlıksız', !reminder && showsTask(note) && (isTaskDone(note, date) ? 'görev, tamamlandı' : 'görev'), reminder && 'hatırlatıcı', repeatText(note).toLocaleLowerCase('tr'), note.location]
    .filter(Boolean).join(', ');
}

function cardButton(className, item) {
  const button = element('button', 'card ' + className);
  button.type = 'button';
  button.dataset.id = item.note.id;
  if (item.note.repeat && !item.reminder) button.dataset.occurrence = item.date;
  if (item.color) groupColor(button, item.color);
  return button;
}

// Günlük şerit ve saatlik ızgara aynı bloğu kullanır.
export function timeBlock(block, first) {
  const { item } = block;
  const row = element('li', 'timeline-item');
  const button = cardButton(`timeline-block timeline-${block.kind}`, item);
  const { note } = item;
  const range = block.kind === 'event' ? `${note.event.start}–${note.event.end}` : note.remindAt.slice(11);
  button.append(element('span', 'timeline-title', note.title || 'Başlıksız'), element('span', 'timeline-time', range));
  button.setAttribute('aria-label', describe(note, range, block.kind === 'reminder', item.date));
  row.style.top = `${(block.start - first * 60) / 60 * HOUR}px`;
  row.style.height = `${Math.max(block.end - block.start, 24) / 60 * HOUR}px`;
  row.style.left = `${block.column / block.columns * 100}%`;
  row.style.width = `${100 / block.columns}%`;
  row.classList.toggle('short', block.end - block.start < 45);
  row.classList.toggle('split', block.columns > 1);
  row.classList.toggle('narrow', block.columns > 1 && block.end - block.start < 45);
  if (block.kind === 'event' && block.last) button.append(element('i', 'timeline-grip'));
  shown.set(button, block);
  row.append(button);
  if (!item.reminder) addTick(row, button, note, item.date, item.color);
  return row;
}

function dayHead(key, today, entry) {
  const head = element('button', 'tg-day');
  head.type = 'button';
  head.dataset.openDay = key;
  if (key === today) head.setAttribute('aria-current', 'date');
  const date = dayDate(key);
  head.classList.toggle('holiday', entry.holidays.some(day => !day.half));
  head.append(element('span', 'eyebrow', shortWeekday.format(date)), element('span', 'cell-number', String(date.getUTCDate())));
  head.setAttribute('aria-label', [longDay.format(date), ...entry.holidays.map(day => day.name)].join(', '));
  return head;
}

function barButton({ item, row, column, span, before, after }) {
  const button = cardButton('tg-bar', item);
  const { note } = item;
  if (item.reminder) button.append(cloneIcon('bell'));
  const range = item.start === undefined ? '' : `${note.event.start}–${note.event.end}`;
  const last = item.endDate && longDay.format(dayDate(item.endDate));
  button.append(element('span', '', (item.start === undefined ? '' : note.event.start + ' ') + (note.title || 'Başlıksız')));
  button.setAttribute('aria-label', describe(note, [longDay.format(dayDate(item.date)), last && last + ' gününe kadar', range || 'tüm gün'].filter(Boolean).join(', '), item.reminder, item.date));
  button.classList.toggle('before', before);
  button.classList.toggle('after', after);
  button.style.gridArea = `${row + 1} / ${column + 1} / auto / span ${span}`;
  if (!item.reminder && !item.fixed && !after) button.append(element('i', 'day-grip'));
  shown.set(button, { item, day: item.date, kind: item.reminder ? 'reminder-day' : 'bar', first: true, last: true });
  return button;
}

function allDay(range) {
  const area = element('div', 'tg-allday');
  const holidays = keys.flatMap(key => range.days.get(key).holidays.map(day => ({ date: key, endDate: null, holiday: day })));
  const placed = layoutBars([...holidays, ...range.bars], keys);
  const total = Math.max(0, ...placed.map(bar => bar.row + 1));
  const folded = total > LANES + 1 && !expanded;
  const limit = folded ? LANES : total;
  for (const key of keys) {
    const cell = element('button', 'tg-cell');
    cell.type = 'button';
    cell.tabIndex = -1;
    cell.dataset.newDay = key;
    cell.setAttribute('aria-label', longDay.format(dayDate(key)) + ', tüm gün kayıt ekle');
    cell.style.gridArea = `1 / ${keys.indexOf(key) + 1} / -1 / span 1`;
    area.append(cell);
  }
  for (const bar of placed) {
    if (bar.row >= limit) continue;
    if (bar.item.holiday) {
      const { name, half } = bar.item.holiday;
      const label = element('span', 'tg-holiday', name);
      label.title = name + (half ? ' (öğleden sonra)' : '');
      label.style.gridArea = `${bar.row + 1} / ${bar.column + 1}`;
      area.append(label);
    } else {
      const button = barButton(bar);
      area.append(button);
      if (!bar.item.reminder && showsTask(bar.item.note)) {
        const tick = taskTick(bar.item.note, bar.item.date, bar.item.color);
        tick.style.gridArea = button.style.gridArea;
        button.classList.add('with-task');
        button.classList.toggle('task-done', isTaskDone(bar.item.note, bar.item.date));
        area.append(tick);
      }
    }
  }
  let rows = limit;
  if (folded || (expanded && total > LANES + 1)) {
    keys.forEach((key, column) => {
      const count = folded ? placed.filter(bar => bar.row >= limit && bar.column <= column && bar.column + bar.span > column).length : 0;
      if (folded ? !count : column) return;
      const more = element('button', 'tg-more', folded ? '+' + count : 'Daralt');
      more.type = 'button';
      more.dataset.expand = '';
      more.setAttribute('aria-expanded', String(expanded));
      more.setAttribute('aria-label', folded ? `${longDay.format(dayDate(key))}, ${count} kayıt daha` : 'Tüm gün kayıtlarını daralt');
      more.style.gridArea = `${rows + 1} / ${column + 1}`;
      area.append(more);
    });
    rows += 1;
  }
  if (keys.some(key => range.days.get(key).checks.length)) {
    keys.forEach((key, column) => {
      const { checks } = range.days.get(key);
      if (!checks.length) return;
      const names = checks.map(routine => routine.name).join(', ');
      const tick = element('span', 'tg-check');
      tick.append(cloneIcon('check'), keys.length > 1 ? String(checks.length) : names);
      tick.setAttribute('role', 'img');
      tick.setAttribute('aria-label', 'Rutinler: ' + names);
      tick.title = names;
      tick.style.gridArea = `${rows + 1} / ${column + 1}`;
      area.append(tick);
    });
    rows += 1;
  }
  area.style.setProperty('--rows', Math.max(1, rows));
  return area;
}

export function nowLine(today) {
  clearTimeout(nowTimer);
  for (const line of host?.querySelectorAll('.timeline-now') ?? []) line.remove();
  const column = body?.querySelector(`.tg-col[data-day="${today}"]`);
  if (!column || host.hidden) return;
  const now = new Date();
  const line = element('div', 'timeline-now');
  line.setAttribute('aria-hidden', 'true');
  line.style.top = `${(now.getHours() * 60 + now.getMinutes()) / 60 * HOUR}px`;
  column.append(line);
  nowTimer = setTimeout(() => nowLine(today), (60 - now.getSeconds()) * 1000);
}

export function pauseNow() { clearTimeout(nowTimer); }

// Klavye ve ekran okuyucu yolu: her günde bir düğme; yukarı/aşağı saati seçer, Enter etkinlik açar.
let slotTime = 9 * 60;
let redrawing = false;
function slotButton(key) {
  const button = element('button', 'tg-slot');
  button.type = 'button';
  const set = value => {
    slotTime = Math.min(1410, Math.max(0, value));
    button.value = slotTime;
    button.textContent = clock(slotTime);
    button.style.top = `${slotTime / 60 * HOUR}px`;
    button.setAttribute('aria-label', `${longDay.format(dayDate(key))} ${clock(slotTime)}, yeni etkinlik. Saati değiştirmek için yukarı ve aşağı ok.`);
  };
  set(slotTime);
  button.addEventListener('focus', () => { set(slotTime); if (!redrawing) button.scrollIntoView({ block: 'nearest' }); });
  button.addEventListener('keydown', event => {
    const step = event.altKey || event.ctrlKey || event.metaKey ? 0 : { ArrowUp: -30, ArrowDown: 30 }[event.key];
    if (!step) return;
    event.preventDefault();
    set(slotTime + step);
    button.scrollIntoView({ block: 'nearest' });
  });
  return button;
}

export function renderWeek(range, visible, today, { weekNumbers }) {
  keys = visible;
  const focused = host.contains(document.activeElement) ? document.activeElement : null;
  const focusSlot = focused?.matches('.tg-slot') ? [...host.querySelectorAll('.tg-slot')].indexOf(focused) : -1;
  const focusKey = focused?.dataset.id && [focused.dataset.id, focused.dataset.occurrence];
  const now = new Date();
  const past = (end, day) => day < today || (day === today && end <= now.getHours() * 60 + now.getMinutes());
  const first = keys[0];
  host.style.setProperty('--cols', keys.length);
  host.style.setProperty('--hour', HOUR + 'px');
  host.dataset.days = keys.length;

  // Hafta başka günle başlasa da numarayı haftanın Perşembesi belirler.
  const number = weekNumber(keys.find(key => weekday(key) === 4) ?? first);
  const head = element('div', 'tg-head');
  const corner = element('span', 'tg-corner', weekNumbers ? String(number) : '');
  if (weekNumbers) corner.setAttribute('aria-label', number + '. hafta');
  const names = element('div', 'tg-days');
  names.append(...keys.map(key => dayHead(key, today, range.days.get(key))));
  head.append(corner, names, element('span', 'tg-corner tg-caption', 'tüm gün'), allDay(range));

  body = element('div', 'tg-body');
  const hours = element('div', 'tg-hours');
  hours.setAttribute('aria-hidden', 'true');
  hours.append(...Array.from({ length: 23 }, (_, i) => {
    const label = element('span', '', clock((i + 1) * 60));
    label.style.top = `${(i + 1) * HOUR}px`;
    return label;
  }));
  const columns = element('ol', 'tg-cols');
  columns.append(...keys.map(key => {
    const column = element('li', 'tg-col');
    column.dataset.day = key;
    column.dataset.first = '0';
    column.classList.toggle('is-today', key === today);
    const list = element('ul', 'timeline-events');
    list.setAttribute('aria-label', longDay.format(dayDate(key)));
    for (const block of layoutColumns(range.days.get(key).segments)) {
      const row = timeBlock(block, 0);
      row.classList.toggle('past', past(block.end, key));
      list.append(row);
    }
    column.append(slotButton(key), list);
    return column;
  }));
  body.append(hours, columns);

  const keep = scroller ? scroller.scrollTop : 0;
  if (!scroller) {
    scroller = element('div', 'tg-scroll');
    scroller.addEventListener('scroll', () => { if (scroller.offsetHeight) scrollTop = scroller.scrollTop; }, { passive: true });
    host.replaceChildren(scroller);
  }
  scroller.replaceChildren(head, body);
  scroller.scrollTop = keep;
  nowLine(today);
  redrawing = true;
  if (focusSlot >= 0) [...body.querySelectorAll('.tg-slot')].at(Math.min(focusSlot, keys.length - 1)).focus({ preventScroll: true });
  redrawing = false;
  if (focusKey) {
    const same = [...scroller.querySelectorAll('[data-id]')].filter(button => button.dataset.id === focusKey[0]);
    (same.find(button => button.dataset.occurrence === focusKey[1]) ?? same[0])?.focus({ preventScroll: true });
  }
}

// Açılışta şu ana, bugün görünmüyorsa ilk etkinliğe ya da sabaha kaydırır.
export function scrollToNow(range, today) {
  const now = new Date();
  const starts = keys.flatMap(key => range.days.get(key).segments.map(block => block.start));
  const at = keys.includes(today) ? now.getHours() * 60 + now.getMinutes() - 75 : Math.min(8 * 60, ...starts) - 15;
  scroller.scrollTop = Math.max(0, at / 60 * HOUR);
  scrollTop = scroller.scrollTop;
}

export function restoreWeek(today) {
  if (scroller && scrollTop !== null) scroller.scrollTop = scrollTop;
  nowLine(today);
}

// Yazılmakta olan yeni etkinliğin yerini gösterir.
export function showDraft(day, range) {
  host?.querySelector('.tg-draft')?.remove();
  const column = range && body?.querySelector(`.tg-col[data-day="${day}"]`);
  if (!column || host.hidden) return;
  const draft = element('div', 'tg-draft', range.start);
  const start = minutes(range.start);
  draft.style.top = `${start / 60 * HOUR}px`;
  draft.style.height = `${(minutes(range.end) - start) / 60 * HOUR}px`;
  column.append(draft);
  draft.scrollIntoView({ block: 'nearest' });
}

export function toggleAllDay() { expanded = !expanded; }

// Klavye: Alt+oklar taşır, Alt+Shift+yukarı/aşağı süreyi değiştirir. Dönen: değişen alanlar ya da null.
export function keyChange(segment, key, shift) {
  const { item } = segment;
  const days = { ArrowLeft: -1, ArrowRight: 1 }[key] ?? 0;
  const step = { ArrowUp: -15, ArrowDown: 15 }[key] ?? 0;
  if (item.fixed || (!days && !step)) return null;
  if (item.reminder) return shift ? null : reminderFields(item, addDays(item.date, days), item.note.remindAt.length === 16 ? segment.start + step : null);
  if (item.start === undefined) return shift || step ? null : { date: addDays(item.date, days), endDate: item.endDate && addDays(item.endDate, days) };
  if (shift) return step && item.end + step - item.start >= 15 ? spanFields(item.date, item.start, item.end + step) : null;
  return spanFields(item.date, item.start + days * 1440 + step, item.end + days * 1440 + step);
}

export function reminderFields(item, day, start) {
  return { remindAt: day + (start === null ? '' : 'T' + clock(Math.min(1425, Math.max(0, start)))), remindDone: false };
}

export function attachWeek(node) { host = node; }

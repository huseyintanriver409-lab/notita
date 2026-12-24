import { greet, profile } from './profile.js?v=51';
import { addDays, dayEvents, isMedia, isTaskDone, overdueTasks, progressUnit, recentNotes } from './model.js?v=51';
import { kindLabel, statusLabels } from './kinds.js?v=51';
import { addTick, dayDate, dot, element, groupColor, renderCards, showsTask } from './ui.js?v=51';
import { clock, dayLine, freeEvening, mealLine, pastPlans, pickWork, plan, planState, upcoming, weekDays, workEvent, workReason } from './now.js?v=51';

const byId = id => document.getElementById(id);
const weekday = new Intl.DateTimeFormat('tr-TR', { weekday: 'short', timeZone: 'UTC' });
const name = n => n.title || 'Başlıksız';
const minute = () => {
  const now = new Date();
  return now.getHours() * 60 + now.getMinutes();
};

function text(node, value) {
  if (node && node.textContent !== value) node.textContent = value;
}

function fill(id, children) {
  const list = byId(id);
  if (!list) return;
  const focused = list.contains(document.activeElement) ? document.activeElement : null;
  list.replaceChildren(...children);
  list.closest('section').hidden = !children.length;
  if (focused) {
    const { id: noteId, occurrence, day, taskId, date } = focused.dataset;
    const same = [...list.querySelectorAll('button, input')].find(el => taskId ? el.dataset.taskId === taskId && el.dataset.date === date : noteId || day
      ? el.dataset.id === noteId && el.dataset.occurrence === occurrence && el.dataset.day === day
      : el.tagName === focused.tagName && (el.tagName === 'INPUT' || el.textContent === focused.textContent));
    (same || list.querySelector('.card') || byId('today')).focus({ preventScroll: true });
  }
}

function item(button) {
  const row = element('li');
  row.append(button);
  return row;
}

function card(note, occurrence = note.occurrence || note.date) {
  const button = element('button', 'card day-card');
  button.type = 'button';
  button.dataset.id = note.id;
  if (note.repeat) button.dataset.occurrence = occurrence;
  return button;
}

function planRow({ note, state }, groups) {
  const button = card(note);
  const color = note.color || groups.get(note.groupId)?.color;
  const time = element('span', 'plan-time');
  if (state) time.append(note.event.start, element('small', '', note.event.end));
  else time.append(dot(color));
  const body = element('span', 'day-body');
  body.append(element('span', 'day-name', name(note)), element('small', 'plan-detail'), element('small', 'remaining'));
  button.append(time, body);
  const row = item(button);
  groupColor(row, color);
  addTick(row, button, note, note.occurrence || note.date, color);
  return row;
}

function overdueRow({ note, date, days }, groups) {
  const button = card(note, date);
  const body = element('span', 'day-body');
  body.append(element('span', 'day-name', name(note)), element('small', '', days === 1 ? 'dün' : `${days} gün gecikti`));
  button.append(body);
  const row = item(button);
  addTick(row, button, note, date, note.color || groups.get(note.groupId)?.color);
  return row;
}

function weekRow({ date, items, more }, openDay) {
  const button = element('button', 'week-row');
  const when = dayDate(date);
  const time = element('time', 'week-date');
  time.dateTime = date;
  time.append(element('span', 'week-number', String(when.getUTCDate())), element('span', 'eyebrow', weekday.format(when)));
  const body = element('span', 'day-body');
  for (const note of items) {
    const line = element('span', 'week-item');
    if (note.event) line.append(element('small', '', note.event.start + ' '));
    line.append(element('span', 'card-title', name(note)));
    body.append(line);
  }
  if (more) body.append(element('small', '', '+' + more));
  button.dataset.day = date;
  button.append(time, body);
  button.onclick = () => openDay(date);
  return item(button);
}

function action(label, run) {
  const button = element('button', '', label);
  button.type = 'button';
  button.onclick = run;
  return button;
}

const cleared = { date: null, endDate: null, groupId: null, event: null, remindBefore: null, repeat: null };

async function save(ctx, note, date, fields, label) {
  try {
    const { change } = await import('./change.js?v=51');
    const result = await change(ctx, note, date, fields, { label });
    if (result === false) ctx.showMessage('Kayıt değişti. Tekrar deneyin.');
  } catch { ctx.showMessage('Kayıt güncellenemedi.'); }
}

function advance(actions, ctx, note, date) {
  if (progressUnit(note.kind) !== 'bölüm' || note.progress >= 9999) return;
  actions.append(action('+1 bölüm', () => save(ctx, note, date,
    { ...cleared, progress: (note.progress || 0) + 1, ...clearReminder(note) }, 'Bölüm eklendi')));
}

function clearReminder(note) {
  return note.remindBefore == null ? {} : { remindAt: null, remindDone: false };
}

// Kaydırılmış ama henüz yazılmamış puan; bölüm yeniden çizilince (eşitleme) kaybolmaz.
let rated;

function pastView(ctx, past) {
  const { note, label, date, end } = past;
  const button = card(note, date);
  button.append(label);
  const rating = element('div', 'score-row');
  const score = element('input');
  const value = element('span');
  Object.assign(score, { type: 'range', min: 0, max: 100, value: (rated?.id === note.id ? rated.score : note.score) || 0 });
  score.setAttribute('aria-label', 'Puan');
  const show = () => {
    value.textContent = +score.value ? score.value + '/100' : 'Puansız';
    score.setAttribute('aria-valuetext', value.textContent);
  };
  score.oninput = () => {
    rated = { id: note.id, score: +score.value };
    show();
  };
  show();
  rating.append(score, value);
  const actions = element('div', 'day-actions');
  const verb = { İzlendi: 'İzledim', Okundu: 'Okudum', Dinlendi: 'Dinledim', Oynandı: 'Oynadım', Gezildi: 'Gezdim' }[statusLabels(note.kind)[1]];
  actions.append(action(verb, () => save(ctx, note, date, {
    status: 'done', doneAt: new Date(end).toISOString(), score: +score.value || null,
  }, verb)));
  advance(actions, ctx, note, date);
  actions.append(action('Olmadı', () => save(ctx, note, date, { ...cleared, ...clearReminder(note) }, 'Plan kaldırıldı')));
  return [button, rating, actions];
}

let offset = 0;
let shownDay;
let timer;
let update;

function eveningView(ctx, note, slot, day) {
  const button = card(note);
  const cover = element('span', 'evening-cover', name(note));
  cover.setAttribute('aria-hidden', 'true');
  const body = element('span', 'day-body');
  body.append(element('span', 'day-name', name(note)), element('small', '', kindLabel(note.kind) + ' · ' + workReason(note, day)),
    element('small', 'free-time'));
  button.append(cover, body);
  import('./covers.js?v=51').then(({ observeCover }) => observeCover(button, note, image => cover.replaceChildren(image))).catch(() => {});
  const actions = element('div', 'day-actions');
  if (slot) actions.append(action('Akşama koy', () => {
    const now = minute();
    const current = freeEvening(plan(ctx.notes(), day, now), now);
    if (current && (note.kind !== 'film' || current.end - current.start >= 150)) {
      save(ctx, note, day, { ...cleared, date: day, event: workEvent(note, current) }, 'Akşama eklendi');
    } else update();
  }));
  actions.append(action('Başka', () => {
    offset++;
    update();
  }));
  actions.lastChild.className = 'another';
  advance(actions, ctx, note, day);
  return [button, actions];
}

// Sekmeden veya düzenleyiciden dönüşte saati hemen yakala.
export function syncTodayClock(ctx) {
  clearTimeout(timer);
  if (!update || !ctx.todayVisible() || document.hidden) return;
  update();
  timer = setTimeout(() => syncTodayClock(ctx), 60020 - Date.now() % 60000);
}

export function drawToday(ctx) {
  const day = ctx.day();
  if (shownDay !== day) offset = 0;
  shownDay = day;
  const notes = ctx.notes();
  const groups = ctx.groups();
  const dated = notes.filter(n => n.date);
  const rows = plan(dated, day, minute());
  const tomorrow = dayEvents(dated.filter(n => n.event), addDays(day, 1))
    .find(n => !isTaskDone(n, n.occurrence || n.date));
  const planned = rows.some(r => isMedia(r.note.kind));
  fill('overdue', overdueTasks(notes, day).filter(row => showsTask(row.note)).map(row => overdueRow(row, groups)));
  fill('today-events', rows.map(row => planRow(row, groups)));
  fill('week-notes', weekDays(dated, day).map(row => weekRow(row, ctx.openDay)));
  fill('upcoming', upcoming(dated, day).map(({ note, label }) => {
    const button = card(note);
    button.append(element('span', 'week-item', name(note)), element('small', '', label));
    return item(button);
  }));
  const recent = byId('recent-notes');
  if (recent) {
    const latest = recentNotes(notes.filter(n => !n.date && !n.inbox && !isMedia(n.kind)));
    renderCards(recent, latest, groups, null, 'compact');
    recent.parentElement.hidden = !latest.length;
  }
  let previousPast, previousWork, hadSlot, previousMinute, previousOffset;
  update = () => {
    const now = minute();
    if (now === previousMinute && offset === previousOffset) return;
    previousMinute = now;
    previousOffset = offset;
    rows.forEach((row, i) => {
      const { note, start, end } = row;
      if (row.state) row.state = planState(start, end, now);
      const node = byId('today-events')?.children[i];
      if (!node) return;
      for (const state of ['past', 'now', 'next']) node.classList.toggle(state, row.state === state);
      text(node.querySelector('.remaining'), row.state === 'now' && !row.done ? `${end - now} dk kaldı` : '');
      const first = note.text?.trim().split('\n')[0].trim();
      text(node.querySelector('.plan-detail'), (!row.state && mealLine(note.text, now)) || note.location || (first !== note.title && first) || '');
    });
    text(byId('day-line'), greet(dayLine(rows, now, tomorrow), profile().name));
    const past = pastPlans(dated, day, now);
    if (past?.note !== previousPast?.note || past?.end !== previousPast?.end || previousPast === undefined) {
      fill('past-plan', past ? pastView(ctx, past) : []);
      previousPast = past;
    }
    const slot = freeEvening(rows, now);
    const work = planned ? null : pickWork(notes, day, slot, offset);
    if (work !== previousWork || hadSlot !== !!slot) {
      text(byId('evening-title'), slot ? 'Bu akşam' : 'Kaldığın yer');
      fill('evening', work ? eveningView(ctx, work, slot, day) : []);
      previousWork = work;
      hadSlot = !!slot;
    }
    if (work && slot) text(byId('evening')?.querySelector('.free-time'), `Boş vaktin ${clock(slot.start)}–${clock(slot.end)}`);
  };
  syncTodayClock(ctx);
}

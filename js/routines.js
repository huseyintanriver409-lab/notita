import * as db from './db.js?v=33';
import {
  addDays, createRoutine, isValidDateKey, localDayKey, nextUpdatedAt, routineStreak,
} from './model.js?v=33';
import { cloneIcon, dayDate, element, setupIcons, showMessage } from './ui.js?v=33';

const routineDays = ['Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt', 'Paz'];
const weekday = new Intl.DateTimeFormat('tr-TR', { weekday: 'long', timeZone: 'UTC' });
const routineDateLabel = new Intl.DateTimeFormat('tr-TR', { dateStyle: 'full', timeZone: 'UTC' });

const markup = `
<header class="header detail-header">
  <button id="routine-back" type="button" class="icon-button" data-icon="back" aria-label="Geri"></button>
  <button id="routine-detail-edit" type="button" class="icon-button" data-icon="edit" aria-label="Rutini düzenle"></button>
</header>
<div class="routine-detail-body">
  <h1 id="routine-detail-title"></h1>
  <div class="routine-stats">
    <div><span data-icon="flame">Güncel seri</span><strong id="routine-current-streak"></strong></div>
    <div><span data-icon="star">En uzun seri</span><strong id="routine-longest-streak"></strong></div>
  </div>
  <div id="routine-week" role="group" aria-label="Son 7 gün"></div>
  <div id="routine-heatmap" role="group" aria-label="Son 26 hafta"></div>
  <p id="routine-detail-message" class="message" role="status" hidden></p>
</div>`;

const byId = (id) => document.getElementById(id);
let ctx;
let detailScreen;
let dialog;
let deleteDialog;
let list;
let form;
let nameInput;
let message;
let deleteButton;
let newButton;
let editing;
let busy = false;

// Açık rutin ayrıntısı: { routine, dates }.
export let session;

export function longestStreak(routine, checkDates) {
  const start = localDayKey(routine.createdAt);
  if (!start || !routine.days.length) return 0;
  let longest = 0;
  let streak = 0;
  let next = null;
  for (const key of [...new Set(checkDates)].sort()) {
    if (key < start || !isValidDateKey(key) || !routine.days.includes(dayDate(key).getUTCDay())) continue;
    streak = key === next ? streak + 1 : 1;
    longest = Math.max(longest, streak);
    next = key;
    do {
      next = addDays(next, 1);
    } while (next && !routine.days.includes(dayDate(next).getUTCDay()));
  }
  return longest;
}

function renderRoutineDetail(routine, dates, today) {
  byId('routine-current-streak').textContent = routineStreak(routine, new Map([[routine.id, dates]]), today);
  byId('routine-longest-streak').textContent = longestStreak(routine, dates);
  const week = document.createDocumentFragment();
  const grid = document.createDocumentFragment();
  const lastMonday = addDays(today, -((dayDate(today).getUTCDay() + 6) % 7));
  const start = addDays(lastMonday, -25 * 7);
  const created = localDayKey(routine.createdAt);
  const lastSeven = addDays(today, -6);
  for (let i = 0; i < 182; i++) {
    const key = addDays(start, i);
    const date = dayDate(key);
    const checked = dates.has(key);
    const planned = key >= created && routine.days.includes(date.getUTCDay());
    const state = key > today ? 'future' : checked ? 'checked' : planned ? 'planned' : 'off';
    const label = { future: 'Gelecek', checked: 'Tikli', planned: 'Planlı, tiklenmedi', off: 'Plansız' }[state];
    const cell = element('button', 'heat-cell');
    cell.type = 'button';
    cell.dataset.date = key;
    cell.dataset.state = state;
    cell.disabled = state === 'future';
    cell.setAttribute('aria-label', routineDateLabel.format(date) + ' · ' + label);
    cell.setAttribute('aria-pressed', String(checked));
    grid.append(cell);
    if (key >= lastSeven && key <= today) {
      const button = cell.cloneNode(false);
      button.className = 'routine-week-day';
      button.append(weekday.format(date)[0].toLocaleUpperCase('tr'), element('span', 'routine-mark'));
      button.lastElementChild.append(cloneIcon('check'));
      week.append(button);
    }
  }
  byId('routine-week').replaceChildren(week);
  byId('routine-heatmap').replaceChildren(grid);
}

function renderRoutineList(routines) {
  list.replaceChildren(...routines.map((routine) => {
    const row = element('li');
    const button = element('button', 'routine-row');
    button.type = 'button';
    button.dataset.editRoutine = routine.id;
    button.append(cloneIcon('edit'));
    const days = routineDays.filter((_, index) => routine.days.includes((index + 1) % 7));
    button.append(element('span', 'routine-label', routine.name), element('span', 'routine-days', days.join(' ')));
    row.append(button);
    return row;
  }));
  list.hidden = !routines.length;
}

export function draw() {
  if (!session) return;
  const { routine, dates } = session;
  byId('routine-detail-title').textContent = routine.name;
  if (dates) renderRoutineDetail(routine, dates, ctx.day());
}

export async function open(routine) {
  if (session?.routine.id === routine.id) return;
  const view = { routine };
  session = view;
  ctx.hideHome();
  detailScreen.hidden = false;
  detailScreen.querySelector('.routine-detail-body').scrollTop = 0;
  for (const id of ['routine-week', 'routine-heatmap', 'routine-current-streak', 'routine-longest-streak']) {
    byId(id).replaceChildren();
  }
  showMessage(byId('routine-detail-message'), '');
  draw();
  byId('routine-back').focus({ preventScroll: true });
  try {
    const records = await db.listChecks(routine.id);
    if (session !== view) return;
    view.dates = new Set(records.map(check => check.date));
    draw();
  } catch {
    if (session === view) showMessage(byId('routine-detail-message'), 'Tikler okunamadı.');
  }
}

// Ayrıntı açıksa kapatır; kapanan rutinin kimliğini döndürür.
export function close() {
  if (!session) return undefined;
  const id = session.routine.id;
  session = undefined;
  detailScreen.hidden = true;
  if (deleteDialog.open) deleteDialog.close('cancel');
  if (dialog.open) dialog.close();
  return id;
}

// Rutinler ya da tikler yeniden okununca.
export function changed() {
  if (session) {
    const routine = ctx.routines().find(item => item.id === session.routine.id);
    if (routine) {
      session.routine = routine;
      draw();
    } else {
      history.back();
    }
  }
  if (dialog.open) drawManager();
}

function drawManager() {
  const ordered = [...ctx.routines()].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  renderRoutineList(ordered);
}

function editRoutine(routine) {
  editing = routine;
  form.hidden = false;
  deleteButton.hidden = !routine;
  nameInput.value = routine?.name ?? '';
  nameInput.setCustomValidity('');
  for (const input of form.elements.days) {
    input.checked = !routine || routine.days.includes(Number(input.value));
  }
  showMessage(message, '');
  nameInput.focus();
}

function closeForm() {
  const id = editing?.id;
  editing = undefined;
  form.hidden = true;
  showMessage(message, '');
  const row = Array.from(list.querySelectorAll('[data-edit-routine]'))
    .find((button) => button.dataset.editRoutine === id);
  (row ?? newButton).focus();
}

export function openManager(routine) {
  if (!ctx.ready() || busy) return;
  ctx.closeMenu();
  form.hidden = true;
  editing = undefined;
  showMessage(message, '');
  drawManager();
  dialog.showModal();
  if (routine) editRoutine(routine);
}

async function change(action, errorMessage, finish) {
  if (busy) return;
  busy = true;
  const controls = [...dialog.querySelectorAll('button, input')];
  for (const control of controls) control.disabled = true;
  showMessage(message, '');
  try {
    await action();
    ctx.scheduleSync();
    await ctx.refreshRoutines();
    for (const control of controls) control.disabled = false;
    finish();
  } catch {
    showMessage(message, errorMessage);
  } finally {
    for (const control of controls) control.disabled = false;
    busy = false;
  }
}

function submit(event) {
  event.preventDefault();
  if (busy) return;
  const days = new FormData(form).getAll('days').map(Number);
  if (!days.length) {
    showMessage(message, 'Bir gün seçin.');
    form.elements.days[0].focus();
    return;
  }
  const routine = createRoutine(nameInput.value, days, editing?.id);
  if (!routine) {
    nameInput.setCustomValidity('Rutin adı yazın.');
    nameInput.reportValidity();
    return;
  }
  if (editing) {
    routine.createdAt = editing.createdAt;
    routine.updatedAt = nextUpdatedAt(editing.updatedAt);
  }
  change(() => db.putRoutine(routine), 'Rutin kaydedilemedi.', () => {
    editing = routine;
    closeForm();
    if (session?.routine.id === routine.id) dialog.close();
  });
}

function confirmDelete() {
  if (deleteDialog.returnValue !== 'delete' || !editing) return;
  const id = editing.id;
  change(async () => {
    const removed = await db.deleteRoutine(id);
    if (removed.routine) ctx.offerUndo({ routine: removed });
  }, 'Rutin silinemedi.', () => {
    dialog.close();
    byId('undo').focus();
  });
}

export function init(context) {
  ctx = context;
  detailScreen = byId('routine-detail');
  detailScreen.innerHTML = markup;
  setupIcons(detailScreen);
  dialog = byId('routine-dialog');
  deleteDialog = byId('routine-delete-dialog');
  list = byId('routine-list');
  form = byId('routine-form');
  nameInput = byId('routine-name');
  message = byId('routine-message');
  deleteButton = byId('routine-delete');
  newButton = byId('new-routine');
  byId('routine-days').replaceChildren(...routineDays.map((day, index) => {
    const label = element('label', 'chip day-chip');
    const input = element('input', 'sr-only');
    input.type = 'checkbox';
    input.name = 'days';
    input.value = (index + 1) % 7;
    label.append(input, day);
    return label;
  }));
  byId('routine-close').addEventListener('click', () => dialog.close());
  byId('routine-cancel').addEventListener('click', closeForm);
  newButton.addEventListener('click', () => editRoutine());
  list.addEventListener('click', (event) => {
    const button = event.target.closest('[data-edit-routine]');
    const routine = button && ctx.routines().find((item) => item.id === button.dataset.editRoutine);
    if (routine && !busy) editRoutine(routine);
  });
  form.addEventListener('submit', submit);
  nameInput.addEventListener('input', () => nameInput.setCustomValidity(''));
  dialog.addEventListener('cancel', (event) => {
    if (busy) event.preventDefault();
  });
  deleteButton.addEventListener('click', () => {
    deleteDialog.returnValue = 'cancel';
    deleteDialog.showModal();
  });
  deleteDialog.addEventListener('close', confirmDelete);
  byId('routine-back').addEventListener('click', ctx.closeDetail);
  byId('routine-detail-edit').addEventListener('click', () => {
    if (session && !busy) openManager(session.routine);
  });
  detailScreen.addEventListener('click', (event) => {
    const button = event.target.closest('button[data-date]');
    if (button && !button.disabled) ctx.checkRoutine(button);
  });
}

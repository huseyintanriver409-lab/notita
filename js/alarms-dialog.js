// Hatırlatıcılar penceresi: liste, aç/kapat ve ekleme formu.
import * as db from './db.js?v=51';
import { createAlarm, daysLabel, listAlarms, maxName, maxTimes } from './alarms.js?v=51';
import { nextUpdatedAt } from './model.js?v=51';
import { cloneIcon, element, setupIcons, showMessage } from './ui.js?v=51';

const dayNames = ['Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt', 'Paz'];
const markup = `
<div class="dialog-content">
  <div class="dialog-heading">
    <h2 id="alarm-dialog-title">Hatırlatıcılar</h2>
    <button id="alarm-close" type="button" class="icon-button" data-icon="close" aria-label="Kapat"></button>
  </div>
  <p id="alarm-hint" class="alarm-hint"></p>
  <ul id="alarm-list" class="routine-list"></ul>
  <button id="new-alarm" type="button" data-icon="plus">Hatırlatıcı ekle</button>
  <form id="alarm-form" hidden>
    <div class="field">
      <label for="alarm-name">Ne hatırlatılsın?</label>
      <input id="alarm-name" type="text" autocomplete="off" maxlength="${maxName}" placeholder="Kreatin" required>
    </div>
    <div class="field">
      <span id="alarm-times-title" class="field-title">Saat</span>
      <div id="alarm-times" class="alarm-times" role="group" aria-labelledby="alarm-times-title"></div>
    </div>
    <div id="alarm-days" class="day-chips" role="group" aria-label="Günler"></div>
    <div class="dialog-actions">
      <button id="alarm-delete" type="button" class="icon-button danger" data-icon="trash" aria-label="Hatırlatıcıyı sil"></button>
      <button id="alarm-cancel" type="button">İptal</button>
      <button type="submit" class="accent">Kaydet</button>
    </div>
  </form>
  <p id="alarm-message" class="message" role="status" hidden></p>
</div>`;

const byId = id => document.getElementById(id);
let ctx;
let dialog;
let editing;
let busy = false;

function drawList() {
  const alarms = listAlarms(ctx.alarms());
  byId('alarm-list').replaceChildren(...alarms.map(alarm => {
    const row = element('li', 'alarm-row');
    row.dataset.on = String(alarm.on);
    const open = element('button', 'alarm-open');
    open.type = 'button';
    open.dataset.edit = alarm.id;
    open.append(element('strong', '', alarm.times.join(' · ')), element('span', 'alarm-name', alarm.name),
      element('small', '', daysLabel(alarm.days)));
    const toggle = element('button', 'alarm-switch');
    toggle.type = 'button';
    toggle.dataset.toggle = alarm.id;
    toggle.setAttribute('role', 'switch');
    toggle.setAttribute('aria-checked', String(alarm.on));
    toggle.setAttribute('aria-label', alarm.name);
    row.append(open, toggle);
    return row;
  }));
}

function addTime(value = '') {
  const box = byId('alarm-times');
  const chip = element('span', 'alarm-time');
  const input = element('input');
  input.type = 'time';
  input.required = true;
  input.value = value;
  input.setAttribute('aria-label', 'Saat');
  const remove = element('button', 'icon-button');
  remove.type = 'button';
  remove.setAttribute('aria-label', 'Saati kaldır');
  remove.append(cloneIcon('close'));
  remove.onclick = () => { chip.remove(); syncTimes(); };
  chip.append(input, remove);
  box.insertBefore(chip, byId('alarm-add-time'));
  syncTimes();
  return input;
}

function syncTimes() {
  const chips = byId('alarm-times').querySelectorAll('.alarm-time');
  for (const chip of chips) chip.lastElementChild.hidden = chips.length === 1;
  byId('alarm-add-time').hidden = chips.length >= maxTimes;
}

function showForm(alarm) {
  editing = alarm;
  byId('alarm-form').hidden = false;
  byId('new-alarm').hidden = true;
  byId('alarm-list').hidden = true;
  byId('alarm-delete').hidden = !alarm;
  byId('alarm-name').value = alarm?.name ?? '';
  byId('alarm-times').querySelectorAll('.alarm-time').forEach(chip => chip.remove());
  for (const time of alarm?.times ?? ['']) addTime(time);
  for (const input of byId('alarm-form').elements.days) input.checked = !alarm || alarm.days.includes(Number(input.value));
  showMessage(byId('alarm-message'), '');
  byId('alarm-name').focus();
}

function closeForm() {
  editing = undefined;
  byId('alarm-form').hidden = true;
  byId('new-alarm').hidden = false;
  byId('alarm-list').hidden = false;
  showMessage(byId('alarm-message'), '');
}

async function save(alarm, failed) {
  if (busy) return false;
  busy = true;
  try {
    await db.putAlarm(alarm);
    ctx.scheduleSync();
    await ctx.refreshAlarms();
    return true;
  } catch {
    showMessage(byId('alarm-message'), failed);
    return false;
  } finally {
    busy = false;
  }
}

async function submit(event) {
  event.preventDefault();
  const days = new FormData(byId('alarm-form')).getAll('days').map(Number);
  const times = [...byId('alarm-times').querySelectorAll('input')].map(input => input.value);
  if (!days.length) return showMessage(byId('alarm-message'), 'Bir gün seç.');
  const made = createAlarm(byId('alarm-name').value, times, days, editing?.id);
  if (!made) return showMessage(byId('alarm-message'), 'Ad ve saat yaz.');
  const alarm = editing ? { ...made, createdAt: editing.createdAt, updatedAt: nextUpdatedAt(editing.updatedAt) } : made;
  if (await save(alarm, 'Hatırlatıcı kaydedilemedi.')) {
    closeForm();
    byId('new-alarm').focus();
    void checkPermission();
  }
}

async function remove() {
  const alarm = editing;
  if (!alarm || !await save({ ...alarm, removed: true, updatedAt: nextUpdatedAt(alarm.updatedAt) }, 'Hatırlatıcı silinemedi.')) return;
  dialog.close();
  ctx.offerUndo({ alarm });
  byId('undo').focus();
}

// İzin kapalıysa hatırlatıcı sessizce çalmaz; kullanıcı bunu burada görür.
async function checkPermission() {
  const state = await ctx.alertState();
  byId('alarm-hint').textContent = { browser: 'Bildirim telefondaki Notita uygulamasında çalar; burada yalnız kurulur.',
    denied: 'Telefon ayarlarında Notita bildirimleri kapalı. Açmadan hatırlatıcı çalmaz.' }[state]
    ?? 'Saati gelince telefonuna bildirim gelir.';
  byId('alarm-hint').classList.toggle('alarm-warning', state === 'denied');
}

export function changed() {
  if (dialog?.open) drawList();
}

export function open() {
  if (dialog.open) return;
  closeForm();
  drawList();
  void checkPermission();
  dialog.showModal();
}

export function init(context) {
  ctx = context;
  dialog = element('dialog');
  dialog.id = 'alarm-dialog';
  dialog.setAttribute('aria-labelledby', 'alarm-dialog-title');
  dialog.innerHTML = markup;
  document.body.append(dialog);
  const add = element('button', 'chip');
  add.id = 'alarm-add-time';
  add.type = 'button';
  add.append(cloneIcon('plus'), 'Saat');
  add.onclick = () => addTime().focus();
  byId('alarm-times').append(add);
  byId('alarm-days').append(...dayNames.map((day, index) => {
    const label = element('label', 'chip day-chip');
    const input = element('input', 'sr-only');
    input.type = 'checkbox';
    input.name = 'days';
    input.value = (index + 1) % 7;
    label.append(input, day);
    return label;
  }));
  setupIcons(dialog);
  byId('alarm-close').onclick = () => dialog.close();
  byId('alarm-cancel').onclick = closeForm;
  byId('new-alarm').onclick = () => showForm();
  byId('alarm-delete').onclick = remove;
  byId('alarm-form').addEventListener('submit', submit);
  byId('alarm-list').addEventListener('click', event => {
    const button = event.target.closest('button');
    const alarm = button && ctx.alarms().find(item => item.id === (button.dataset.edit ?? button.dataset.toggle));
    if (!alarm || busy) return;
    if (button.dataset.edit) showForm(alarm);
    else save({ ...alarm, on: !alarm.on, updatedAt: nextUpdatedAt(alarm.updatedAt) }, 'Değiştirilemedi.')
      .then(() => byId('alarm-list').querySelector(`[data-toggle="${CSS.escape(alarm.id)}"]`)?.focus());
  });
}

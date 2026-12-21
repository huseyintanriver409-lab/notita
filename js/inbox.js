import { kindIcon } from './kinds.js?v=35';
// Gelen kutusu: paylaşım menüsünden gelen kayıtları toplu olarak gruplara ayırır.
import * as db from './db.js?v=35';
import { inboxNotes, nextUpdatedAt, suggestGroup } from './model.js?v=35';
import { cloneIcon, element, showMessage } from './ui.js?v=35';

const byId = (id) => document.getElementById(id);
const KEEP = '';
const NONE = 'none';
const NEW = 'new';

let ctx;
let dialog;
let form;
let rows;
let all;
let message;
let busy = false;
let items = [];
let waiting; // Yeni grup isteyen seçim kutusu ve o anki grup kimlikleri.

function options(select, value, withKeep) {
  const list = [];
  if (withKeep) list.push(new Option('Gelen', KEEP));
  list.push(new Option('Grupsuz', NONE));
  for (const group of ctx.groups().values()) list.push(new Option(group.name, group.id));
  list.push(new Option('+ Yeni grup', NEW));
  select.replaceChildren(...list);
  select.value = value;
  select.dataset.value = value;
}

function draw() {
  const groups = ctx.groups();
  const notes = ctx.notes();
  const previous = new Map(Array.from(rows.querySelectorAll('select'), (select) => [select.dataset.id, select.value]));
  rows.replaceChildren(...items.map((note) => {
    const row = element('li', 'inbox-row');
    const label = element('span', 'inbox-label');
    label.append(cloneIcon(note.kind === 'link' ? note.source ?? 'link' : kindIcon(note.kind)), element('span', '', note.title || 'Başlıksız'));
    const select = element('select', 'inbox-select');
    select.dataset.id = note.id;
    select.setAttribute('aria-label', (note.title || 'Başlıksız') + ' için grup');
    const kept = previous.get(note.id);
    const suggested = suggestGroup(note, notes, groups);
    options(select, kept !== undefined && kept !== NEW && (kept === KEEP || kept === NONE || groups.has(kept)) ? kept : suggested ?? KEEP, true);
    row.append(label, select);
    return row;
  }));
  options(all, KEEP, true);
  all.options[0].text = 'Hepsi';
}

export function open() {
  if (!ctx.ready() || dialog.open) return;
  items = inboxNotes(ctx.notes());
  if (!items.length) return;
  rows.replaceChildren();
  draw();
  showMessage(message, '');
  dialog.showModal();
  rows.querySelector('select')?.focus();
}

function askGroup(select) {
  select.value = select.dataset.value;
  waiting = { select, known: new Set(ctx.groups().keys()) };
  ctx.openGroup();
  if (!ctx.groupDialog.open) waiting = undefined;
}

function groupClosed() {
  if (!waiting || !dialog.open) return;
  const { select, known } = waiting;
  waiting = undefined;
  const created = [...ctx.groups().keys()].find((id) => !known.has(id));
  draw();
  if (created) {
    if (select === all) setAll(created);
    else {
      const fresh = rows.querySelector(`select[data-id="${CSS.escape(select.dataset.id)}"]`);
      if (fresh) { fresh.value = created; fresh.dataset.value = created; }
    }
  }
  (select === all ? all : rows.querySelector(`select[data-id="${CSS.escape(select.dataset.id)}"]`))?.focus();
}

function setAll(value) {
  for (const select of rows.querySelectorAll('select')) {
    select.value = value;
    select.dataset.value = value;
  }
  all.value = KEEP;
}

async function save(event) {
  event.preventDefault();
  if (busy) return;
  const byNote = new Map(ctx.notes().map((note) => [note.id, note]));
  const changes = [];
  for (const select of rows.querySelectorAll('select')) {
    if (select.value === KEEP || select.value === NEW) continue;
    const note = byNote.get(select.dataset.id);
    if (!note || note.inbox !== true) continue;
    const groupId = select.value === NONE ? null : select.value;
    changes.push([note, { ...note, groupId, inbox: false, updatedAt: nextUpdatedAt(note.updatedAt) }]);
  }
  if (!changes.length) {
    dialog.close();
    return;
  }
  busy = true;
  const controls = [...form.querySelectorAll('button, select')];
  for (const control of controls) control.disabled = true;
  showMessage(message, '');
  let failed = 0;
  try {
    for (const [previous, note] of changes) {
      if (!(await db.updateNote(previous, note).catch(() => false))) failed++;
    }
    if (changes.length > failed) ctx.scheduleSync();
    await ctx.reloadNotes().catch(() => { failed ||= changes.length; });
  } finally {
    busy = false;
    for (const control of controls) control.disabled = false;
  }
  if (failed) {
    items = inboxNotes(ctx.notes());
    draw();
    showMessage(message, failed === changes.length ? 'Kaydedilemedi.' : failed + ' kayıt kaydedilemedi.');
    return;
  }
  ctx.announce(changes.length + ' kayıt gruplandı.');
  dialog.close();
}

export function init(context) {
  ctx = context;
  dialog = byId('inbox-dialog');
  form = byId('inbox-form');
  rows = byId('inbox-rows');
  all = byId('inbox-all');
  message = byId('inbox-message');
  rows.addEventListener('change', (event) => {
    const select = event.target.closest('select');
    if (!select) return;
    if (select.value === NEW) askGroup(select);
    else select.dataset.value = select.value;
  });
  all.addEventListener('change', () => {
    if (all.value === NEW) askGroup(all);
    else if (all.value !== KEEP) setAll(all.value);
  });
  form.addEventListener('submit', save);
  byId('inbox-cancel').addEventListener('click', () => dialog.close());
  dialog.addEventListener('cancel', (event) => {
    if (busy) event.preventDefault();
  });
  dialog.addEventListener('close', () => {
    waiting = undefined;
    const button = byId('sort-inbox');
    if (button.closest('section').hidden) byId('today').focus({ preventScroll: true });
    else button.focus({ preventScroll: true });
  });
  ctx.groupDialog.addEventListener('close', groupClosed);
}

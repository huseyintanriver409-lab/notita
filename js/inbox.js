import { kindIcon, kindLabel, noteKinds } from './kinds.js?v=48';
// Gelen kutusu: paylaşım menüsünden gelen kayıtları toplu olarak gruplara ayırır.
import * as db from './db.js?v=48';
import { inboxNotes, nextUpdatedAt, suggestKind } from './model.js?v=48';
import { cloneIcon, element, showMessage } from './ui.js?v=48';

const byId = (id) => document.getElementById(id);
const KEEP = '';

let ctx;
let dialog;
let form;
let rows;
let all;
let message;
let busy = false;
let items = [];

function options(select, value, withKeep) {
  const list = [];
  if (withKeep) list.push(new Option('Gelen', KEEP));
  for (const kind of noteKinds()) list.push(new Option(kindLabel(kind), kind));
  select.replaceChildren(...list);
  select.value = value;
  select.dataset.value = value;
}

function draw() {
  const notes = ctx.notes();
  const known = noteKinds();
  const previous = new Map(Array.from(rows.querySelectorAll('select'), (select) => [select.dataset.id, select.value]));
  rows.replaceChildren(...items.map((note) => {
    const row = element('li', 'inbox-row');
    const label = element('span', 'inbox-label');
    label.append(cloneIcon(note.kind === 'link' ? note.source ?? 'link' : kindIcon(note.kind)), element('span', '', note.title || 'Başlıksız'));
    const select = element('select', 'inbox-select');
    select.dataset.id = note.id;
    select.setAttribute('aria-label', (note.title || 'Başlıksız') + ' için grup');
    const kept = previous.get(note.id);
    const suggested = suggestKind(note, notes, known);
    options(select, kept === KEEP || known.includes(kept) ? kept : suggested ?? KEEP, true);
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
    if (select.value === KEEP) continue;
    const note = byNote.get(select.dataset.id);
    if (!note || note.inbox !== true) continue;
    changes.push([note, { ...note, kind: select.value, inbox: false, updatedAt: nextUpdatedAt(note.updatedAt) }]);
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
    if (select) select.dataset.value = select.value;
  });
  all.addEventListener('change', () => {
    if (all.value !== KEEP) setAll(all.value);
  });
  form.addEventListener('submit', save);
  byId('inbox-cancel').addEventListener('click', () => dialog.close());
  dialog.addEventListener('cancel', (event) => {
    if (busy) event.preventDefault();
  });
  dialog.addEventListener('close', () => {
    const button = byId('sort-inbox');
    if (button.closest('section').hidden) byId('today').focus({ preventScroll: true });
    else button.focus({ preventScroll: true });
  });
}

import { builtins, libraryKinds } from './kinds.js?v=27';
import { kindManagerButton } from './ui.js?v=27';
import * as db from './db.js?v=27';
import { icon } from './icons.js?v=27';
import {
  detectNote, isValidDateKey, isMedia, normalizeEvent, nextStatus, nextUpdatedAt, normalizeUrl, parseScore, sourceFor, statusFields, urlDomain,
} from './model.js?v=27';
import {
  dot, element, renderChips, selectChip, showMessage, updateStatusButton,
} from './ui.js?v=27';

const byId = (id) => document.getElementById(id);
let ctx;
let kinds;
let groupSummary;
let noteGroups;
let scoreInput;
let scoreRange;
let detailMessage;
let save;
let deleteButton;
let deleteDialog;
let reminderDate;
let reminderTime;
let clearReminder;
let eventStart;
let eventEnd;
let clearEvent;

// Açık kayıt oturumu; ayrıntı kapalıyken tanımsız.
export let session;

function renderGroupOptions(container, groups) {
  container.replaceChildren(...[{ id: '', name: 'Grupsuz' }, ...groups].map((group) => {
    const label = element('label', 'group-option');
    const input = element('input');
    input.type = 'radio';
    input.name = 'note-group';
    input.value = group.id;
    label.append(input, dot(group.color), element('span', '', group.name));
    return label;
  }));
}

function selectGroup(group) {
  groupSummary.replaceChildren(dot(group?.color), element('span', 'group-label', group?.name ?? 'Grupsuz'));
  groupSummary.setAttribute('aria-label', `Kayıt grubu: ${group?.name ?? 'Grupsuz'}`);
  groupSummary.insertAdjacentHTML('beforeend', icon('chevron'));
  for (const input of noteGroups.querySelectorAll('input')) input.checked = input.value === (group?.id ?? '');
}

// Puan alanı: sayı kutusu ve kaydırıcı birlikte; kaydırıcıda 0 puansız demektir.
function updateRating() {
  if (!scoreInput || !scoreRange) return;
  if (document.activeElement !== scoreInput) scoreInput.value = session.score ?? '';
  scoreRange.value = String(session.score ?? 0);
  scoreRange.setAttribute('aria-valuetext', session.score ? `${session.score}/100` : 'Puansız');
}

function setScore(value) {
  session.score = parseScore(value);
  if (session.score !== null) session.status = 'done';
  drawEditor();
}

function drawEditor() {
  selectChip(kinds, session.kind);
  const media = isMedia(session.kind);
  byId('media').hidden = !media;
  byId('note-status').hidden = !media;
  if (media) updateStatusButton(byId('note-status'), session.kind, session.status);
  updateRating();
  const href = normalizeUrl(byId('url').value);
  const openUrl = byId('open-url');
  openUrl.hidden = !href;
  if (href) openUrl.href = href;
  else openUrl.removeAttribute('href');
}

function updateReminderFields() {
  reminderTime.disabled = !reminderDate.value;
  if (reminderTime.disabled) reminderTime.value = '';
  clearReminder.hidden = !reminderDate.value && !reminderDate.validity.badInput;
}

// Güncelleme anında önbellekteki eski HTML'de Saat alanı olmayabilir.
function updateEventFields() {
  if (!eventStart) return;
  const noDate = !byId('note-date').value;
  eventStart.disabled = noDate;
  eventEnd.disabled = noDate;
  if (noDate) {
    eventStart.value = '';
    eventEnd.value = '';
  }
  clearEvent.hidden = !eventStart.value && !eventEnd.value;
}

// Başlangıç girilince boş bitişi bir saat sonrası yapar (gece yarısını aşmaz).
function suggestEnd() {
  if (!eventStart) return;
  if (!eventStart.value || eventEnd.value) return updateEventFields();
  const [hour, minute] = eventStart.value.split(':').map(Number);
  const end = Math.min(hour * 60 + minute + 60, 23 * 60 + 59);
  eventEnd.value = `${String(Math.floor(end / 60)).padStart(2, '0')}:${String(end % 60).padStart(2, '0')}`;
  updateEventFields();
}

export function refreshKinds() {
  const options = [...builtins.slice(0,3), ...libraryKinds()];
  if (session && !options.includes(session.kind)) options.push(session.kind);
  renderChips(kinds, false, options);
  kinds.append(kindManagerButton(true));
  if (session) drawEditor();
}

function drawCover() {
  const button = byId('change-cover');
  button.textContent = session.cover === (session.original.cover ?? null) ? 'Kapağı değiştir' : 'Kapak seçildi, kaydedince görünür';
}

export function open(note) {
  ctx.saveScroll();
  session = {
    original: note, kind: note.kind, score: note.score ?? null,
    groupId: note.groupId, status: note.status, cover: note.cover ?? null, busy: false,
  };
  byId('title').value = note.title;
  drawCover();
  byId('text').value = note.text;
  byId('url').value = note.url ?? '';
  byId('note-date').value = note.date ?? '';
  byId('clear-date').hidden = !note.date;
  if (eventStart) {
    eventStart.value = note.event?.start ?? '';
    eventEnd.value = note.event?.end ?? '';
  }
  updateEventFields();
  reminderDate.value = note.remindAt?.slice(0, 10) ?? '';
  reminderTime.value = note.remindAt?.slice(11) ?? '';
  updateReminderFields();
  byId('review').value = note.review;
  byId('group-picker').open = false;
  const groups = ctx.groups();
  renderGroupOptions(noteGroups, [...groups.values()]);
  selectGroup(groups.get(session.groupId));
  save.disabled = false;
  deleteButton.disabled = false;
  showMessage(detailMessage, '');
  refreshKinds();
  ctx.toggleMenu(false);
  byId('home').hidden = true;
  byId('detail').hidden = false;
  kinds.querySelector('[aria-pressed="true"]').scrollIntoView({ block: 'nearest', inline: 'nearest' });
  byId('editor').querySelector('.editor-body').scrollTop = 0;
  byId('back').focus({ preventScroll: true });
}

// Ayrıntıyı kapatırken oturumu bırakır; oturum açıksa true döner.
export function reset() {
  const was = Boolean(session);
  session = undefined;
  if (byId('covers-dialog')?.open) byId('covers-dialog').close();
  if (deleteDialog.open) deleteDialog.close('cancel');
  return was;
}

async function submit(event) {
  event.preventDefault();
  if (!session || session.busy) return;
  const draft = session;
  const original = draft.original;
  const url = byId('url');
  const noteDate = byId('note-date');
  const text = byId('text');
  const rawUrl = url.value.trim();
  let href = normalizeUrl(rawUrl);
  if (!href && rawUrl && !/[:\s]/u.test(rawUrl) && rawUrl.includes('.')) {
    href = normalizeUrl(`https://${rawUrl}`);
  }
  if (!href && rawUrl) {
    showMessage(detailMessage, 'Geçersiz bağlantı');
    url.focus();
    return;
  }
  if (noteDate.validity.badInput || (noteDate.value && !isValidDateKey(noteDate.value))) {
    showMessage(detailMessage, 'Geçersiz tarih');
    noteDate.focus();
    return;
  }
  if (reminderDate.validity.badInput || (reminderDate.value && !isValidDateKey(reminderDate.value))) {
    showMessage(detailMessage, 'Geçersiz hatırlatma tarihi');
    reminderDate.focus();
    return;
  }
  if (!reminderTime.validity.valid) {
    reminderTime.reportValidity();
    return;
  }
  let timeRange = eventStart ? null : original.event ?? null;
  if (eventStart && (eventStart.value || eventEnd.value)) {
    timeRange = normalizeEvent({ start: eventStart.value, end: eventEnd.value });
    if (!timeRange) {
      showMessage(detailMessage, 'Bitiş saati başlangıçtan sonra olmalı');
      (eventStart.value ? eventEnd : eventStart).focus();
      return;
    }
  }
  const remindAt = reminderDate.value ? reminderDate.value + (reminderTime.value ? 'T' + reminderTime.value : '') : null;
  const note = {
    ...original,
    remindAt,
    remindDone: original.remindAt === remindAt && original.remindDone,
    kind: draft.kind,
    cover: isMedia(draft.kind) ? draft.cover : null,
    title: byId('title').value.trim() || detectNote(text.value).title || urlDomain(href),
    text: text.value,
    url: href,
    source: sourceFor(href),
    score: isMedia(draft.kind) ? draft.score : null,
    ...statusFields(original, draft.status),
    groupId: draft.groupId,
    // Gruba konan paylaşım Gelen kutusundan çıkar.
    inbox: original.inbox === true && !draft.groupId,
    date: noteDate.value || null,
    event: noteDate.value ? timeRange : null,
    review: byId('review').value,
    updatedAt: nextUpdatedAt(original.updatedAt),
  };
  draft.busy = true;
  save.disabled = true;
  deleteButton.disabled = true;
  showMessage(detailMessage, '');
  try {
    const updated = await db.updateNote(original, note);
    if (updated) ctx.scheduleSync();
    await ctx.refreshNote(draft.original.id);
    if (session !== draft) return;
    if (updated) {
      ctx.announce('Kaydedildi.');
      ctx.closeDetail();
    } else {
      showMessage(detailMessage, 'Kayıt değişti. Ayrıntıyı yeniden açın.');
    }
  } catch {
    if (session === draft) showMessage(detailMessage, 'Kayıt tamamlanamadı.');
  } finally {
    if (session === draft) {
      draft.busy = false;
      save.disabled = false;
      deleteButton.disabled = false;
    }
  }
}

async function confirmDelete() {
  if (deleteDialog.returnValue !== 'delete' || !session || session.busy) return;
  const draft = session;
  draft.busy = true;
  save.disabled = true;
  deleteButton.disabled = true;
  try {
    const removed = await db.deleteNote(draft.original.id);
    if (removed) ctx.scheduleSync();
    if (removed) ctx.offerUndo({ note: removed });
    await ctx.refreshNote(draft.original.id);
    if (session === draft) ctx.closeDetail();
  } catch {
    if (session === draft) showMessage(detailMessage, 'Kayıt silinemedi.');
  } finally {
    if (session === draft) {
      draft.busy = false;
      save.disabled = false;
      deleteButton.disabled = false;
    }
  }
}

export function init(context) {
  ctx = context;
  kinds = byId('kinds');
  groupSummary = byId('note-group-value');
  noteGroups = byId('note-groups');
  scoreInput = byId('score');
  scoreRange = byId('score-range');
  detailMessage = byId('detail-message');
  save = byId('save');
  deleteButton = byId('delete');
  deleteDialog = byId('delete-dialog');
  reminderDate = byId('reminder-date');
  reminderTime = byId('reminder-time');
  clearReminder = byId('clear-reminder');
  eventStart = byId('event-start');
  eventEnd = byId('event-end');
  clearEvent = byId('clear-event');
  const noteDate = byId('note-date');
  const clearDate = byId('clear-date');
  const noteStatus = byId('note-status');
  const groupPicker = byId('group-picker');
  refreshKinds();
  byId('back').addEventListener('click', ctx.closeDetail);
  byId('change-cover')?.addEventListener('click', async ({ currentTarget }) => {
    const draft = session;
    if (!draft || draft.busy) return;
    try {
      const dialog = await import('./covers-dialog.js?v=27');
      if (session === draft && !draft.busy) {
        dialog.open(currentTarget, byId('title').value, draft.kind, draft.cover, cover => {
          draft.cover = cover;
          drawCover();
        });
      }
    } catch { showMessage(detailMessage, 'Kapak seçimi açılamadı.'); }
  });
  byId('editor').addEventListener('submit', submit);
  kinds.addEventListener('click', (event) => {
    const manager = event.target.closest('[data-manage-kinds]');
    if (manager && !session.busy) return ctx.openKinds(manager, id => {
      session.kind = id;
      session.status ??= 'todo';
      refreshKinds();
    });
    const chip = event.target.closest('[data-kind]');
    if (!chip || session.busy || session.kind === chip.dataset.kind) return;
    session.kind = chip.dataset.kind;
    session.status = isMedia(session.kind) ? session.status ?? 'todo' : null;
    drawEditor();
  });
  noteGroups.addEventListener('change', (event) => {
    if (!session.busy) session.groupId = event.target.value || null;
    selectGroup(ctx.groups().get(session.groupId));
  });
  noteGroups.addEventListener('click', (event) => {
    if (event.target.matches('input')) {
      groupPicker.open = false;
      groupSummary.focus();
    }
  });
  noteStatus.addEventListener('click', () => {
    if (session.busy) return;
    session.status = nextStatus(session.status);
    updateStatusButton(noteStatus, session.kind, session.status);
  });
  byId('url').addEventListener('input', drawEditor);
  noteDate.addEventListener('input', () => {
    clearDate.hidden = !noteDate.value && !noteDate.validity.badInput;
    updateEventFields();
  });
  clearDate.addEventListener('click', () => {
    noteDate.value = '';
    clearDate.hidden = true;
    updateEventFields();
    noteDate.focus();
  });
  eventStart?.addEventListener('change', suggestEnd);
  eventEnd?.addEventListener('input', updateEventFields);
  clearEvent?.addEventListener('click', () => {
    eventStart.value = '';
    eventEnd.value = '';
    updateEventFields();
    eventStart.focus();
  });
  reminderDate.addEventListener('input', updateReminderFields);
  clearReminder.addEventListener('click', () => {
    reminderDate.value = '';
    updateReminderFields();
    reminderDate.focus();
  });
  scoreInput?.addEventListener('input', () => {
    if (session.busy) return;
    // Boş kutu puanı temizler; sayı 1–100 aralığına yuvarlanıp sıkıştırılır; yarım yazım puanı silmez.
    if (scoreInput.value === '' && !scoreInput.validity.badInput) return setScore(null);
    const value = scoreInput.valueAsNumber;
    if (Number.isFinite(value)) setScore(Math.min(100, Math.max(1, Math.round(value))));
  });
  scoreInput?.addEventListener('change', () => { scoreInput.value = session.score ?? ''; });
  scoreRange?.addEventListener('input', () => {
    if (session.busy) return;
    setScore(Number(scoreRange.value));
  });
  deleteButton.addEventListener('click', () => {
    deleteDialog.returnValue = 'cancel';
    deleteDialog.showModal();
  });
  deleteDialog.addEventListener('close', confirmDelete);
}

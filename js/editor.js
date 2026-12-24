import { forgetDraft, draftIsStale, readDraft, saveDraft } from './drafts.js?v=47';
import { builtins, kindIcon, libraryKinds, noteKinds } from './kinds.js?v=47';
import { kindManagerButton } from './ui.js?v=47';
import * as db from './db.js?v=47';
import { icon } from './icons.js?v=47';
import * as schedule from './event-fields.js?v=47';
import { change } from './change.js?v=47';
import { addDays } from './dates.js?v=47';
import { nextOccurrence } from './recurrence.js?v=47';
import { daysBetween } from './calendar-data.js?v=47';
import {
  detectNote, finishedAt, isTask, isTaskDone, localDayKey, todayKey, isValidDateKey, isMedia, normalizeEvent, nextStatus, nextUpdatedAt, normalizeUrl, noteProgress, progressUnit, parseScore, sourceFor, statusFields, urlDomain,
} from './model.js?v=47';
import {
  cloneIcon, dot, element, groupColor, renderChips, selectChip, showMessage, updateStatusButton,
} from './ui.js?v=47';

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

// Tarihli kayıt bir takvime bağlanır (şerit); tarihsiz kayıt grup (tür) satırını gösterir.
// Yazarken tarih bir an boş kalsa da seçim session'da durduğu için kaybolmaz.
const dated = () => Boolean(byId('note-date').value);

function renderGroupOptions() {
  const options = [...ctx.groups().values()];
  options.unshift({ id: '', name: 'Diğer' });
  noteGroups.replaceChildren(...options.map((group) => {
    const label = element('label', 'group-option');
    const input = element('input');
    input.type = 'radio';
    input.name = 'note-group';
    input.value = group.id;
    label.append(input, dot(group.color), element('span', '', group.name));
    return label;
  }), Object.assign(element('button', 'group-option group-new-option', '+ Yeni takvim'), { type: 'button' }));
  selectGroup(ctx.groups().get(session.groupId));
  const isDated = dated();
  groupPickerNode().hidden = !isDated;
  byId('kind-row').hidden = isDated;
  updateTask();
}

const groupPickerNode = () => byId('group-picker');

// Görev yalnız tarihli ve eser olmayan kayıtta. Güncelleme anında eski HTML'de kutu olmayabilir.
function updateTask() {
  const field = byId('task-field');
  if (field) field.hidden = !dated() || isMedia(session.kind);
}

// Düzenleyiciden yeni takvim: pencere kapanınca yeni takvim bu kayda seçilir.
function newGroup(picker) {
  picker.open = false;
  const draft = session;
  ctx.openGroup();
  if (!ctx.groupDialog.open) return;
  ctx.groupDialog.addEventListener('close', () => {
    if (session !== draft || draft.busy) return;
    const created = ctx.groups().get(ctx.groupDialog.returnValue);
    if (created) { draft.groupId = created.id; queueDraft(); }
    renderGroupOptions();
    groupSummary.focus();
  }, { once: true });
}

function selectGroup(group) {
  const name = group?.name ?? 'Diğer';
  groupSummary.replaceChildren(dot(group?.color), element('span', 'group-label', 'Takvim: ' + name),
    element('span', 'band-change', 'değiştir'));
  groupSummary.setAttribute('aria-label', 'Takvim: ' + name + ', değiştir');
  groupSummary.insertAdjacentHTML('beforeend', icon('chevron'));
  delete groupPickerNode().dataset.color;
  groupColor(groupPickerNode(), group?.color);
  for (const input of noteGroups.querySelectorAll('input')) input.checked = input.value === (group?.id ?? '');
}

// Puan alanı: sayı kutusu ve kaydırıcı birlikte; kaydırıcıda 0 puansız demektir.
function updateRating() {
  if (!scoreInput || !scoreRange) return;
  if (document.activeElement !== scoreInput) scoreInput.value = session.score ?? '';
  scoreRange.value = String(session.score ?? 0);
  scoreRange.setAttribute('aria-valuetext', session.score ? `${session.score}/100` : 'Puansız');
}

// Yeni biten esere bugün yazılır; bitmiş bir eserin boş tarihi kendiliğinden dolmaz.
function setStatus(status) {
  const input = byId('done-date');
  if (input && status === 'done' && session.status !== 'done' && !input.value) input.value = todayKey();
  session.status = status;
  drawDone();
}

function drawDone() {
  const input = byId('done-date');
  if (!input) return;
  byId('done-field').hidden = session.status !== 'done';
  byId('clear-done').hidden = !input.value && !input.validity.badInput;
}

function setScore(value) {
  session.score = parseScore(value);
  if (session.score !== null) setStatus('done');
  drawEditor();
}

function drawEditor() {
  selectChip(kinds, session.kind);
  updateTask();
  const media = isMedia(session.kind);
  byId('media').hidden = !media;
  for (const id of ['work-cover', 'change-cover']) if (byId(id)) byId(id).hidden = !media;
  const progress = byId('progress');
  if (progress) {
    const unit = progressUnit(session.kind);
    byId('progress-field').hidden = progress.disabled = !unit;
    if (unit) progress.labels[0].textContent = 'Kaldığın ' + unit;
  }
  byId('note-status').hidden = !media;
  drawDone();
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
  schedule.refresh();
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
  // Kütüphane kaydı Kütüphane türlerini, diğer kayıtlar Notlar'daki grupları gösterir.
  const library = !session || isMedia(session.original.kind);
  const options = library ? [...noteKinds().filter(id => builtins.includes(id)), ...libraryKinds()] : noteKinds();
  if (session && !options.includes(session.kind)) options.push(session.kind);
  renderChips(kinds, false, options);
  if (library) kinds.append(kindManagerButton(true));
  if (session) drawEditor();
}

// Eserin kapağı sayfanın başında durur; bulunamayan kapağın yerinde türünün simgesi kalır.
let coverUrl;

async function drawCover() {
  const box = byId('work-cover');
  if (!box) return;
  const draft = session;
  const { original, cover } = draft;
  if (coverUrl) URL.revokeObjectURL(coverUrl);
  coverUrl = undefined;
  // Karttaki kapak hazırsa beklemeden kullanılır.
  const card = cover === (original.cover ?? null)
    && document.querySelector(`.poster-card[data-id="${CSS.escape(original.id)}"] .poster img`);
  box.replaceChildren(card ? card.cloneNode() : cloneIcon(kindIcon(original.kind)));
  if (!isMedia(original.kind)) return;
  try {
    const { previewCover } = await import('./covers.js?v=47');
    const blob = await previewCover(original, cover);
    if (!blob || session !== draft || draft.cover !== cover) return;
    const image = document.createElement('img');
    image.alt = '';
    image.src = coverUrl = URL.createObjectURL(blob);
    await image.decode();
    if (session === draft && draft.cover === cover) box.replaceChildren(image);
  } catch {
    // Çevrimdışıyken simge durur; kapak sonraki açılışta gelir.
  }
}

const inputs = ['title', 'text', 'url', 'review', 'progress', 'done-date', 'note-date', 'event-start', 'event-end',
  'reminder-date', 'reminder-time', 'end-date', 'location', 'repeat-kind', 'repeat-freq',
  'repeat-interval', 'repeat-stop', 'repeat-until', 'repeat-count', 'remind-before'];
let draftTimer;

function snapshot() {
  const { kind, status, score, groupId } = session;
  const form = { kind, status, score, groupId };
  for (const id of inputs) if (byId(id)) form[id] = byId(id).value;
  if (byId('note-task')) form.task = byId('note-task').checked ? '1' : '';
  form.color = document.querySelector('#event-colors :checked')?.value || '';
  form.days = [...document.querySelectorAll('#repeat-days [aria-pressed="true"]')].map(b => b.dataset.day).join(',');
  return form;
}

function flushDraft() {
  clearTimeout(draftTimer);
  if (!session?.initial || session.finished) return;
  const form = snapshot();
  if (JSON.stringify(form) === session.lastForm) return;
  if (saveDraft(session.original, session.occurrence, session.initial, form)) session.lastForm = JSON.stringify(form);
  else showMessage(detailMessage, 'Taslak saklanamadı. Kaydetmeyi deneyin.');
}

function queueDraft() {
  clearTimeout(draftTimer);
  draftTimer = setTimeout(flushDraft, 350);
}

function finishDraft(draft, deleted = false) {
  draft.finished = true;
  forgetDraft(draft.original.id, deleted ? undefined : draft.occurrence);
}

function restoreDraft() {
  session.initial = snapshot();
  session.lastForm = JSON.stringify(session.initial);
  const fields = readDraft(session.original, session.occurrence);
  const message = byId('draft-message');
  if (message) {
    message.hidden = !fields;
    message.firstChild.textContent = draftIsStale(session.original, session.occurrence)
      ? 'Kayıt bu arada başka yerde değişti. Kaydedilmemiş yazın geri geldi. ' : 'Kaydedilmemiş yazın geri geldi. ';
  }
  if (!fields) return;
  const form = { ...session.initial, ...fields };
  for (const field of ['kind', 'status', 'score', 'groupId']) session[field] = form[field];
  for (const id of inputs) {
    if (!byId(id)) continue;
    if (id === 'repeat-kind') schedule.refresh();
    byId(id).value = form[id];
  }
  if (byId('note-task')) byId('note-task').checked = form.task === '1';
  for (const radio of document.querySelectorAll('#event-colors input')) radio.checked = radio.value === form.color;
  for (const button of document.querySelectorAll('#repeat-days button')) {
    button.setAttribute('aria-pressed', String(form.days.split(',').includes(button.dataset.day)));
  }
  byId('clear-date').hidden = !dated();
  updateEventFields();
  updateReminderFields();
  renderGroupOptions();
  refreshKinds();
  flushDraft();
}

// Serinin bir tekrarı açıldıysa alanlar o günü gösterir; kaydederken kapsam sorulur.
export function open(note, occurrence) {
  flushDraft();
  ctx.saveScroll();
  const series = Boolean(note.repeat && note.date);
  // Listeden açılan seri ilk gününü gösterir; o gün seriden çıkarılmış olabilir.
  if (series && !isValidDateKey(occurrence)) occurrence = nextOccurrence(note, note.date)?.date;
  const shown = series && isValidDateKey(occurrence) && occurrence !== note.date
    ? { ...note, date: occurrence, endDate: note.endDate && addDays(occurrence, daysBetween(note.date, note.endDate)) } : note;
  session = {
    original: note, series, shown, occurrence: series ? shown.date : null, kind: note.kind, score: note.score ?? null,
    groupId: note.groupId, status: note.status, cover: note.cover ?? null, busy: false,
  };
  if (byId('progress')) byId('progress').value = note.progress ?? '';
  if (byId('done-date')) byId('done-date').value = (note.status === 'done' && localDayKey(note.doneAt)) || '';
  byId('title').value = note.title;
  drawCover();
  if (byId('note-task')) byId('note-task').checked = isTask(note);
  byId('text').value = note.text;
  byId('url').value = note.url ?? '';
  byId('note-date').value = shown.date ?? '';
  byId('clear-date').hidden = !note.date;
  if (eventStart) {
    eventStart.value = note.event?.start ?? '';
    eventEnd.value = note.event?.end ?? '';
  }
  updateEventFields();
  reminderDate.value = note.remindAt?.slice(0, 10) ?? '';
  reminderTime.value = note.remindAt?.slice(11) ?? '';
  updateReminderFields();
  schedule.fill({ ...shown, repeat: note.repeat });
  byId('review').value = note.review;
  byId('group-picker').open = false;
  renderGroupOptions();
  save.disabled = false;
  deleteButton.disabled = false;
  showMessage(detailMessage, '');
  refreshKinds();
  restoreDraft();
  ctx.toggleMenu(false);
  byId('home').hidden = true;
  byId('detail').hidden = false;
  kinds.querySelector('[aria-pressed="true"]').scrollIntoView({ block: 'nearest', inline: 'nearest' });
  byId('editor').querySelector('.editor-body').scrollTop = 0;
  byId('back').focus({ preventScroll: true });
}

// Ayrıntıyı kapatırken oturumu bırakır; oturum açıksa true döner.
export function reset() {
  flushDraft();
  const was = Boolean(session);
  session = undefined;
  if (byId('covers-dialog')?.open) byId('covers-dialog').close();
  if (deleteDialog.open) deleteDialog.close('cancel');
  return was;
}

// Formu okur; hata varsa iletiyi gösterip undefined döner.
function readForm() {
  const draft = session;
  const { original } = draft;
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
  const progress = byId('progress');
  if (progress && !progress.disabled && (progress.value || progress.validity.badInput)
      && noteProgress({ kind: draft.kind, progress: progress.valueAsNumber }) === null) {
    showMessage(detailMessage, `Kaldığın ${progressUnit(draft.kind)} 1–9999 arasında tam sayı olmalı`);
    progress.focus();
    return;
  }
  const doneDate = byId('done-date');
  if (doneDate && isMedia(draft.kind) && draft.status === 'done'
      && (doneDate.validity.badInput || (doneDate.value && (!isValidDateKey(doneDate.value) || doneDate.value > todayKey())))) {
    showMessage(detailMessage, doneDate.value > todayKey() ? 'Bitirdiğin tarih ileride olamaz' : 'Geçersiz bitirme tarihi');
    doneDate.focus();
    return;
  }
  let timeRange = eventStart ? null : original.event ?? null;
  if (eventStart && (eventStart.value || eventEnd.value)) {
    timeRange = normalizeEvent({ start: eventStart.value, end: eventEnd.value }, byId('end-date')?.value > noteDate.value ? byId('end-date').value : null);
    if (!timeRange) {
      showMessage(detailMessage, 'Bitiş saati başlangıçtan sonra olmalı; ertesi güne sarkıyorsa bitiş günü seçin');
      if (byId('event-more')) byId('event-more').open = true;
      (eventStart.value ? eventEnd : eventStart).focus();
      return;
    }
  }
  const { fields, ruleChanged, noReminder, error, focus } = schedule.read(original);
  if (error) {
    showMessage(detailMessage, error);
    byId(focus).closest('details')?.setAttribute('open', '');
    byId(focus).focus();
    return;
  }
  const remindAt = noReminder ? null : fields.remindBefore != null ? original.remindBefore != null ? original.remindAt : null
    : reminderDate.value ? reminderDate.value + (reminderTime.value ? 'T' + reminderTime.value : '') : null;
  // Kutuya dokunulmadıysa var olan tikler aynen kalır.
  const wanted = Boolean(noteDate.value) && !isMedia(draft.kind) && (byId('note-task')?.checked ?? isTask(original));
  // Tikli tek görevin günü değişirse tiki de onunla gider.
  const moves = !original.repeat && isTaskDone(original, original.date);
  const task = wanted !== isTask(original) ? (wanted ? [] : null) : wanted && moves ? [noteDate.value] : original.task ?? null;
  const note = {
    ...original,
    task,
    remindAt,
    remindDone: original.remindAt === remindAt && original.remindDone,
    kind: draft.kind,
    cover: isMedia(draft.kind) ? draft.cover : null,
    title: byId('title').value.trim() || detectNote(text.value).title || urlDomain(href),
    text: text.value,
    url: href,
    source: sourceFor(href),
    progress: noteProgress({ kind: draft.kind, progress: byId('progress')?.valueAsNumber ?? original.progress }),
    score: isMedia(draft.kind) ? draft.score : null,
    ...statusFields(original, draft.status),
    ...(doneDate && isMedia(draft.kind) && { doneAt: finishedAt(original, draft.status, doneDate.value) }),
    // Tarihsiz kayıt takvime bağlanmaz; tarih silinip kaydedilince groupId düşer.
    groupId: noteDate.value ? ctx.groups().get(draft.groupId)?.id ?? null : null,
    // Takvime konan paylaşım Gelen kutusundan çıkar.
    inbox: original.inbox === true && !(noteDate.value && ctx.groups().has(draft.groupId)) && draft.kind === original.kind,
    date: noteDate.value || null,
    event: noteDate.value ? timeRange : null,
    ...fields,
    review: byId('review').value,
    updatedAt: nextUpdatedAt(original.updatedAt),
  };
  return { note, ruleChanged };
}

// Seride değişen alanları seçilen kapsama yazar. Dönen: true, false (çakışma), null (vazgeçildi).
async function saveSeries(draft, note, ruleChanged) {
  const { id, createdAt, updatedAt, icsUid, ...changes } = note;
  if (!ruleChanged) delete changes.repeat;
  // Değişmeyen görev alanını bölme kendi taşır.
  if (JSON.stringify(changes.task) === JSON.stringify(draft.original.task ?? null)) delete changes.task;
  const before = { ...draft.original, ...draft.shown };
  if (Object.keys(changes).every(name => JSON.stringify(changes[name] ?? null) === JSON.stringify(before[name] ?? null))) return true;
  const result = await change(ctx, draft.original, draft.shown.date, changes, { title: 'Hangileri değişsin?', label: 'Kaydedildi.', single: !ruleChanged, undo: false });
  return result && true;
}

async function submit(event) {
  event.preventDefault();
  if (!session || session.busy) return;
  const draft = session;
  const { original } = draft;
  const form = readForm();
  if (!form) return;
  const { note, ruleChanged } = form;
  draft.busy = true;
  save.disabled = true;
  deleteButton.disabled = true;
  showMessage(detailMessage, '');
  try {
    const updated = draft.series && note.date ? await saveSeries(draft, note, ruleChanged) : await db.updateNote(original, note);
    if (updated === null) return;
    if (updated) { finishDraft(draft); ctx.scheduleSync(); }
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

// Formdaki haliyle yeni kayıt açar; özgün kayda dokunmaz.
async function duplicate() {
  if (!session || session.busy) return;
  const form = readForm();
  if (!form) return;
  const now = new Date().toISOString();
  const copy = { ...form.note, id: crypto.randomUUID(), createdAt: now, updatedAt: now, icsUid: null, remindDone: false };
  if (copy.remindBefore != null) copy.remindAt = null;
  copy.task = isTask(copy) ? [] : null;
  try {
    await db.addIfMissing(copy);
    ctx.scheduleSync();
    await ctx.refreshNote(copy.id);
    ctx.openNote(copy.id);
    showMessage(detailMessage, 'Kopyası açıldı.');
  } catch { showMessage(detailMessage, 'Çoğaltılamadı.'); }
}

async function deleteSeries() {
  const draft = session;
  if (!draft || draft.busy) return;
  draft.busy = true;
  try {
    const result = await change(ctx, draft.original, draft.shown.date, null, { title: 'Hangileri silinsin?', label: 'Silindi' });
    if (result) finishDraft(draft, !!result.remove);
    if (result && session === draft) ctx.closeDetail();
    if (result === false) showMessage(detailMessage, 'Kayıt değişti. Ayrıntıyı yeniden açın.');
  } catch { showMessage(detailMessage, 'Kayıt silinemedi.'); }
  finally { draft.busy = false; }
}

async function confirmDelete() {
  if (deleteDialog.returnValue !== 'delete' || !session || session.busy) return;
  const draft = session;
  draft.busy = true;
  save.disabled = true;
  deleteButton.disabled = true;
  try {
    const removed = await db.deleteNote(draft.original.id);
    if (removed) { finishDraft(draft, true); ctx.scheduleSync(); }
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
  schedule.init(duplicate);
  for (const type of ['input', 'change', 'click']) byId('editor').addEventListener(type, queueDraft);
  window.addEventListener('pagehide', flushDraft);
  document.addEventListener('visibilitychange', () => { if (document.hidden) flushDraft(); });
  byId('discard-draft')?.addEventListener('click', () => {
    if (!session || session.busy) return;
    finishDraft(session);
    open(ctx.notes().find(n => n.id === session.original.id) || session.original, session.occurrence);
  });
  refreshKinds();
  byId('back').addEventListener('click', ctx.closeDetail);
  const changeCover = async ({ currentTarget }) => {
    const draft = session;
    if (!draft || draft.busy) return;
    try {
      const dialog = await import('./covers-dialog.js?v=47');
      if (session === draft && !draft.busy) {
        dialog.open(currentTarget, byId('title').value, draft.kind, draft.cover, cover => {
          draft.cover = cover;
          drawCover();
        });
      }
    } catch { showMessage(detailMessage, 'Kapak seçimi açılamadı.'); }
  };
  for (const id of ['work-cover', 'change-cover']) byId(id)?.addEventListener('click', changeCover);
  byId('editor').addEventListener('submit', submit);
  kinds.addEventListener('click', (event) => {
    const manager = event.target.closest('[data-manage-kinds]');
    if (manager && !session.busy) return ctx.openKinds(manager, id => {
      session.kind = id;
      queueDraft();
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
    if (event.target.closest('.group-new-option')) return newGroup(groupPicker);
    if (event.target.matches('input')) {
      groupPicker.open = false;
      groupSummary.focus();
    }
  });
  noteStatus.addEventListener('click', () => {
    if (session.busy) return;
    setStatus(nextStatus(session.status));
    updateStatusButton(noteStatus, session.kind, session.status);
  });
  byId('url').addEventListener('input', drawEditor);
  noteDate.addEventListener('input', () => {
    clearDate.hidden = !noteDate.value && !noteDate.validity.badInput;
    updateEventFields();
    renderGroupOptions();
  });
  byId('done-date')?.addEventListener('input', drawDone);
  byId('clear-done')?.addEventListener('click', () => {
    if (session.busy) return;
    byId('done-date').value = '';
    drawDone();
    byId('done-date').focus();
  });
  clearDate.addEventListener('click', () => {
    noteDate.value = '';
    clearDate.hidden = true;
    updateEventFields();
    renderGroupOptions();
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
    if (session.series) return deleteSeries();
    deleteDialog.returnValue = 'cancel';
    deleteDialog.showModal();
  });
  deleteDialog.addEventListener('close', confirmDelete);
}

import { forgetDraft, draftIsStale, readDraft, saveDraft } from './drafts.js?v=50';
import { builtins, kindIcon, libraryKinds, noteKinds, statusLabels } from './kinds.js?v=50';
import { kindManagerButton } from './ui.js?v=50';
import * as db from './db.js?v=50';
import { icon } from './icons.js?v=50';
import * as schedule from './event-fields.js?v=50';
import { change } from './change.js?v=50';
import { addDays } from './dates.js?v=50';
import { nextOccurrence } from './recurrence.js?v=50';
import { daysBetween } from './calendar-data.js?v=50';
import {
  detectNote, finishedAt, isTask, isTaskDone, localDayKey, todayKey, isValidDateKey, isMedia, normalizeEvent, nextUpdatedAt, normalizeUrl, noteProgress, progressUnit, parseScore, sourceFor, statusFields, urlDomain,
} from './model.js?v=50';
import {
  cloneIcon, dot, element, groupColor, renderChips, selectChip, showMessage,
} from './ui.js?v=50';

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

// + düğmesi her sekmede bu sayfayı o sekmenin alanlarıyla boş açar. session.fresh: { area, targets }.
// area: work (eser), note (not), plan (takvim kaydı). targets: 'me' kütüphanem, ötekiler ortak liste kimliği.
const areas = {
  work: { heading: 'Yeni eser', title: 'Eserin adı', text: 'Not', empty: 'Eserin adını yaz.' },
  note: { heading: 'Yeni not', title: 'Başlık', text: 'Metin', empty: 'Bir başlık ya da metin yaz.' },
  plan: { heading: 'Yeni plan', title: 'Ne yapacaksın?', text: 'Ayrıntı', empty: 'Ne yapacağını yaz.' },
};
const area = () => session?.fresh?.area ?? null;
const toLibrary = () => area() !== 'work' || session.fresh.targets.has('me');
const sameName = (a, b) => a.trim().toLocaleLowerCase('tr') === b.trim().toLocaleLowerCase('tr');

function chip(label, on, symbol) {
  const button = element('button', 'chip');
  button.type = 'button';
  button.setAttribute('aria-pressed', String(on));
  if (symbol) button.append(cloneIcon(symbol));
  button.append(element('span', '', label));
  return button;
}

// Durum her eser sayfasında aynı iki düğmedir; kartlarda simge olarak durur.
function drawStatus() {
  const box = byId('new-status');
  box.hidden = !isMedia(session.kind) || !toLibrary();
  if (box.hidden) return;
  const labels = session.item?.info.labels ?? statusLabels(session.kind);
  box.querySelector('.chips').replaceChildren(...['todo', 'done'].map((status, index) => {
    const button = chip(labels[index], (session.status ?? (session.item ? null : 'todo')) === status, status);
    button.dataset.status = status;
    return button;
  }));
}

function drawNew() {
  const work = area() === 'work';
  const mine = toLibrary();
  byId('new-target').hidden = !work || !ctx.sharedLists().length;
  byId('remark-field').hidden = !work || ![...session.fresh.targets].some(id => id !== 'me');
  if (!work) return;
  byId('media').hidden = byId('text-field').hidden = !mine;
  const targets = [{ id: 'me', name: 'Kütüphanem' }, ...ctx.sharedLists()].map(({ id, name }) => {
    const button = chip(name, session.fresh.targets.has(id), id === 'me' ? 'library' : 'people');
    button.dataset.target = id;
    return button;
  });
  byId('new-target').querySelector('.chips').replaceChildren(...targets);
  const title = byId('title').value;
  const known = mine && title.trim() && ctx.notes().some(note => note.kind === session.kind && sameName(note.title, title));
  showMessage(byId('new-hint'), known ? 'Bu eser kütüphanende zaten var.' : '');
}

// Yeni eserin kapağı ad yazıldıkça kendiliğinden aranır.
let coverTimer;
function suggestCover() {
  clearTimeout(coverTimer);
  if (area() !== 'work' || session.cover) return;
  coverTimer = setTimeout(() => { if (area() === 'work') drawCover(); }, 700);
}

// Plan adına yazılan gün ve saat ("yarın 15:00 dişçi") tek dokunuşla alanlara geçer.
let planned = null;
let parseQuick;
function suggestPlan() {
  const button = byId('new-quick');
  if (!button) return;
  if (area() === 'plan' && !parseQuick) {
    import('./quickdate.js?v=50').then(mod => { parseQuick = mod.parseQuick; suggestPlan(); }).catch(() => {});
    return;
  }
  planned = area() === 'plan' ? parseQuick(byId('title').value, todayKey(), new Date().toTimeString().slice(0, 5)) : null;
  button.hidden = !planned;
  if (!planned) return;
  const when = new Intl.DateTimeFormat('tr-TR', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(planned.date + 'T00:00:00Z'));
  button.replaceChildren(cloneIcon('calendar'), element('span', '', 'Şuna ayarla: '
    + [when, planned.event && `${planned.event.start}–${planned.event.end}`, planned.repeat && 'tekrarlı'].filter(Boolean).join(' · ')));
}

function applyPlan() {
  if (!planned || session.busy) return;
  const { date, event, repeat, title } = planned;
  const { fields = {} } = schedule.read(session.original);
  byId('title').value = title;
  byId('note-date').value = date;
  byId('clear-date').hidden = false;
  if (event) { eventStart.value = event.start; eventEnd.value = event.end; }
  schedule.fill({ ...fields, endDate: null, repeat: repeat ?? fields.repeat, date });
  updateEventFields();
  renderGroupOptions();
  suggestPlan();
  byId('title').focus();
}

const freshKey = name => 'notita-new-' + name;
// Yarım kalan yeni kayıt, aynı sekmede (planda aynı gün ve saatte) + düğmesine basınca geri gelir.
export function resume(name, note) {
  try {
    const old = JSON.parse(localStorage.getItem(freshKey(name)));
    const same = old && old.date === note.date && JSON.stringify(old.event) === JSON.stringify(note.event);
    if (same && !note.title && !ctx.notes().some(row => row.id === old.id) && readDraft(old, null)) return old;
    if (old) forgetDraft(old.id);
    localStorage.setItem(freshKey(name), JSON.stringify(note));
  } catch { /* Depolama yoksa taslak tutulmaz. */ }
  return note;
}

// Ortak listedeki eser: context friends.js itemContext'ten gelir.
export const openItem = context => open(context.base, undefined, null, context);

export const openNew = (note, { area: name, list }) => open(note, undefined, { area: name, targets: new Set([list ?? 'me']) });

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
  const isDated = dated() && !session.item;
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
  if (session.item?.fixed) byId('change-cover').hidden = true;
  const progress = byId('progress');
  if (progress) {
    const unit = progressUnit(session.kind);
    byId('progress-field').hidden = progress.disabled = !unit;
    if (unit) progress.labels[0].textContent = 'Kaldığın ' + unit;
  }
  drawDone();
  if (session.fresh) drawNew();
  if (session.item) {
    byId('item-box').hidden = false;
    byId('remark-field').hidden = Boolean(session.item.fixed);
  }
  drawStatus();
  const blank = byId('work-cover')?.querySelector('svg');
  if (blank) blank.replaceWith(cloneIcon(kindIcon(session.kind)));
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
  const options = session?.item ? session.item.fixed ? [session.kind] : libraryKinds() : session?.fresh ? (library ? libraryKinds() : noteKinds()) : library ? [...noteKinds().filter(id => builtins.includes(id)), ...libraryKinds()] : noteKinds();
  if (session && !options.includes(session.kind)) options.push(session.kind);
  renderChips(kinds, false, options);
  // Arkadaşın kendi türü bende tanımlı olmayabilir.
  const theirs = session?.item && kinds.querySelector(`[data-kind="${CSS.escape(session.item.item.kind)}"] span:last-child`);
  if (theirs) theirs.textContent = session.item.info.name;
  if (library && !session?.item?.fixed) kinds.append(kindManagerButton(true));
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
  const card = !draft.item && cover === (original.cover ?? null)
    && document.querySelector(`.poster-card[data-id="${CSS.escape(original.id)}"] .poster img`);
  const { kind, fresh } = draft;
  const title = byId('title').value.trim();
  box.replaceChildren(card ? card.cloneNode() : cloneIcon(kindIcon(fresh || draft.item ? kind : original.kind)));
  if (!isMedia(original.kind) || (fresh && !title && !cover)) return;
  const current = () => session === draft && draft.cover === cover && (!fresh || (draft.kind === kind && byId('title').value.trim() === title));
  try {
    const { coverBlob, previewCover } = await import('./covers.js?v=50');
    // Yeni eserin saklı kapağı yoktur; 'none' karşılaştırması aramayı zorlar.
    const blob = draft.item && cover === (draft.item.item.cover ?? null) ? await coverBlob(draft.item.coverNote) : await previewCover(fresh || draft.item ? { ...original, kind, title, cover: cover === 'none' ? null : 'none' } : original, cover);
    if (!blob || !current()) return;
    const image = document.createElement('img');
    image.alt = '';
    image.src = coverUrl = URL.createObjectURL(blob);
    await image.decode();
    if (current()) box.replaceChildren(image);
  } catch {
    // Çevrimdışıyken simge durur; kapak sonraki açılışta gelir.
  }
}

const inputs = ['title', 'text', 'new-remark', 'url', 'review', 'progress', 'done-date', 'note-date', 'event-start', 'event-end',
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
export function open(note, occurrence, fresh = null, item = null) {
  flushDraft();
  clearTimeout(coverTimer);
  ctx.saveScroll();
  const series = Boolean(note.repeat && note.date) && !item;
  // Listeden açılan seri ilk gününü gösterir; o gün seriden çıkarılmış olabilir.
  if (series && !isValidDateKey(occurrence)) occurrence = nextOccurrence(note, note.date)?.date;
  const shown = series && isValidDateKey(occurrence) && occurrence !== note.date
    ? { ...note, date: occurrence, endDate: note.endDate && addDays(occurrence, daysBetween(note.date, note.endDate)) } : note;
  session = {
    original: note, series, shown, occurrence: item ? 'liste|' + item.item.id : series ? shown.date : null, kind: item?.item.kind ?? note.kind, score: note.score ?? null,
    groupId: note.groupId, status: note.status, cover: (item ? item.item.cover : note.cover) ?? null, busy: false, fresh, item,
  };
  const words = areas[fresh?.area];
  const detail = byId('detail');
  if (words || item) detail.dataset.area = item ? 'item' : fresh.area; else delete detail.dataset.area;
  detail.setAttribute('aria-label', words?.heading ?? 'Kayıt ayrıntısı');
  if (byId('new-heading')) {
    byId('new-heading').hidden = !words;
    byId('new-heading').textContent = words?.heading ?? '';
    for (const id of ['new-target', 'new-status', 'remark-field', 'item-box', 'new-hint', 'new-quick']) byId(id).hidden = true;
    byId('new-pick').hidden = fresh?.area !== 'work' || fresh.targets.has('me');
    byId('text-field').hidden = false;
    byId('new-remark').value = item?.remark ?? '';
    byId('item-box').replaceChildren(...(item ? [item.draw(text => showMessage(detailMessage, text))] : []));
  }
  byId('title').placeholder = words?.title ?? 'Başlık';
  byId('title').setAttribute('aria-label', words?.title ?? 'Başlık');
  byId('text').labels[0].textContent = words?.text ?? (isMedia(item?.item.kind ?? note.kind) ? 'Not' : 'Metin');
  byId('title').readOnly = Boolean(item?.fixed);
  deleteButton.setAttribute('aria-label', item ? 'Listeden çıkar' : 'Sil');
  byId('kinds-title').textContent = isMedia(item?.item.kind ?? note.kind) ? 'Tür' : 'Grup';
  save.textContent = words ? 'Ekle' : 'Kaydet';
  deleteButton.hidden = Boolean(words || item?.fixed);
  if (byId('progress')) byId('progress').value = note.progress ?? '';
  if (byId('done-date')) byId('done-date').value = (note.status === 'done' && localDayKey(note.doneAt)) || '';
  byId('title').value = item?.item.title ?? note.title;
  if (!fresh) drawCover();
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
  if (fresh) { drawCover(); suggestPlan(); }
  ctx.toggleMenu(false);
  byId('home').hidden = true;
  byId('detail').hidden = false;
  kinds.querySelector('[aria-pressed="true"]').scrollIntoView({ block: 'nearest', inline: 'nearest' });
  byId('editor').querySelector('.editor-body').scrollTop = 0;
  (fresh ? byId('title') : byId('back')).focus({ preventScroll: true });
}

// Ayrıntıyı kapatırken oturumu bırakır; oturum açıksa true döner.
export function reset() {
  flushDraft();
  clearTimeout(coverTimer);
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

// Yalnız değişen alanlar yazılır. Kişisel alana dokunulmadıysa eser kütüphaneme eklenmez.
async function submitItem(draft, note) {
  const { item, own, remark } = draft.item;
  const form = snapshot();
  const touched = id => form[id] !== draft.initial[id];
  const title = byId('title').value.trim();
  if (!title) { showMessage(detailMessage, areas.work.empty); return byId('title').focus(); }
  const renamed = title !== item.title || draft.kind !== item.kind;
  const recovered = draft.cover !== (item.cover ?? null);
  const written = byId('new-remark').value.trim();
  const shared = { ...(renamed && { title, kind: draft.kind }), ...(recovered && { cover: draft.cover }), ...(written !== remark && { remark: written }) };
  const personal = ['text', 'review', 'score', 'status', 'done-date', 'progress'].some(touched);
  const { text, review, score, status, doneAt, progress } = note;
  const mine = {
    ...(personal && { text, review, score, status, doneAt, progress }),
    ...(own && title !== item.title && { title }), ...(own && draft.kind !== item.kind && { kind: draft.kind }),
    ...(own && recovered && { cover: draft.cover }),
  };
  draft.busy = save.disabled = deleteButton.disabled = true;
  showMessage(detailMessage, '');
  try {
    await draft.item.save(shared, Object.keys(mine).length ? mine : null);
    finishDraft(draft);
    ctx.announce('Kaydedildi.');
    if (session === draft) ctx.closeDetail();
  } catch (error) {
    if (session === draft) showMessage(detailMessage, error.shown ?? 'Kaydedilemedi. Yeniden dene.');
  } finally {
    draft.busy = false;
    if (session === draft) save.disabled = deleteButton.disabled = false;
  }
}

async function submitNew(draft, note) {
  const { area: name, targets } = draft.fresh;
  const fail = (message, focus) => { showMessage(detailMessage, message); focus?.focus(); };
  const title = byId('title');
  if (name === 'work' ? !title.value.trim() : !title.value.trim() && !note.text.trim() && !note.url) return fail(areas[name].empty, title);
  if (name === 'plan' && !note.date) return fail('Hangi gün olduğunu seç.', byId('note-date'));
  if (name === 'work' && !targets.size) return fail('Nereye ekleneceğini seç.', byId('new-target').querySelector('button'));
  // Başlığa ya da metne yapıştırılan bağlantı kendi alanına geçer.
  if (name === 'note' && !note.url) {
    const found = detectNote(title.value.trim() || note.text.trim(), note.kind);
    if (found.url) Object.assign(note, { url: found.url, source: found.source, title: found.title, kind: found.kind });
  }
  const now = new Date().toISOString();
  Object.assign(note, { createdAt: now, updatedAt: now });
  draft.busy = save.disabled = true;
  showMessage(detailMessage, '');
  try {
    // Önce listeler: sunucu aynı eseri ikinci kez eklemez, yarıda kalırsa yeniden denenebilir.
    const lists = name === 'work' ? ctx.sharedLists().filter(list => targets.has(list.id)) : [];
    for (const list of lists) {
      await ctx.addToList(list.id, { kind: note.kind, title: note.title, cover: note.cover, remark: byId('new-remark').value.trim() });
    }
    const mine = name !== 'work' || targets.has('me');
    if (mine) {
      if (await db.addIfMissing(note)) ctx.scheduleSync();
      ctx.added(note);
      await ctx.refreshNote(note.id, true);
    }
    finishDraft(draft);
    ctx.told('Eklendi: ' + (name === 'work' ? [mine && 'Kütüphanem', ...lists.map(list => list.name)].filter(Boolean).join(', ') : note.title));
    if (session === draft) ctx.closeDetail();
  } catch (error) {
    if (session === draft) showMessage(detailMessage, error.shown ?? 'Eklenemedi. Yeniden dene.');
  } finally {
    draft.busy = false;
    if (session === draft) save.disabled = false;
  }
}

async function submit(event) {
  event.preventDefault();
  if (!session || session.busy) return;
  const draft = session;
  const { original } = draft;
  const form = readForm();
  if (!form) return;
  const { note, ruleChanged } = form;
  if (draft.fresh) return submitNew(draft, note);
  if (draft.item) return submitItem(draft, note);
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
  const groupPicker = byId('group-picker');
  schedule.init(duplicate);
  for (const type of ['input', 'change', 'click']) byId('editor').addEventListener(type, queueDraft);
  window.addEventListener('pagehide', flushDraft);
  document.addEventListener('visibilitychange', () => { if (document.hidden) flushDraft(); });
  byId('discard-draft')?.addEventListener('click', () => {
    if (!session || session.busy) return;
    finishDraft(session);
    if (session.item) return openItem(session.item);
    open(ctx.notes().find(n => n.id === session.original.id) || session.original, session.occurrence, session.fresh);
  });
  refreshKinds();
  byId('back').addEventListener('click', ctx.closeDetail);
  const changeCover = async ({ currentTarget }) => {
    const draft = session;
    if (!draft || draft.busy || draft.item?.fixed) return;
    try {
      const dialog = await import('./covers-dialog.js?v=50');
      if (session === draft && !draft.busy) {
        dialog.open(currentTarget, byId('title').value, draft.kind, draft.cover, cover => {
          draft.cover = cover;
          drawCover();
        }, { upload: toLibrary() && !draft.item });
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
    suggestCover();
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
  byId('url').addEventListener('input', drawEditor);
  byId('title').addEventListener('input', () => {
    if (!session?.fresh) return;
    if (area() === 'work') drawNew();
    suggestCover();
    suggestPlan();
  });
  byId('new-quick')?.addEventListener('click', applyPlan);
  byId('new-pick')?.addEventListener('click', () => { if (!session.busy) ctx.pickFromLibrary(); });
  byId('new-target')?.addEventListener('click', event => {
    const id = event.target.closest('[data-target]')?.dataset.target;
    if (!id || session.busy) return;
    const { targets } = session.fresh;
    if (!targets.delete(id)) targets.add(id);
    drawEditor();
    byId('new-target').querySelector(`[data-target="${CSS.escape(id)}"]`).focus({ preventScroll: true });
  });
  byId('new-status')?.addEventListener('click', event => {
    const status = event.target.closest('[data-status]')?.dataset.status;
    if (!status || session.busy) return;
    setStatus(status);
    drawEditor();
    byId('new-status').querySelector(`[data-status="${status}"]`).focus({ preventScroll: true });
  });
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
    if (session.busy) return;
    if (session.item) return session.item.remove(text => showMessage(detailMessage, text));
    if (session.series) return deleteSeries();
    deleteDialog.returnValue = 'cancel';
    deleteDialog.showModal();
  });
  deleteDialog.addEventListener('close', confirmDelete);
}

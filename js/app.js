import { drawToday, syncTodayClock } from './today.js?v=50';
import { cleanName, photoFromFile, profile, saveProfile } from './profile.js?v=50';
import { currentSort, openSort, sorts, settle, showFirst } from './sort.js?v=50';
import { setKinds, setRemoved, libraryKinds, noteKinds } from './kinds.js?v=50';
import { kindManagerButton } from './ui.js?v=50';
import * as db from './db.js?v=50';
import {
  onThisDay, pendingReminders, snoozeTomorrow,
  combineShare, createNote, groupColors, inboxNotes, isMedia, normalizeGroupColor,
  nextStatus, nextUpdatedAt, statusFields, todayKey,
} from './model.js?v=50';
import {
  cloneIcon, dot, element, renderDue, renderAnniversaries, renderInbox,
  renderChips, renderDayHeader, renderGroupColors, renderNotes,
  renderTodayRoutines, selectChip,
  setupIcons, showMessage, updateStatusFilter,
} from './ui.js?v=50';

const byId = (id) => document.getElementById(id);
const home = byId('home');
const feed = byId('feed');
const todayFeed = byId('today');
const todayRoutines = byId('today-routines');
const todayTab = byId('today-tab');
const calendarFeed = byId('calendar');
const calendarTab = byId('calendar-tab');
const archiveTab = byId('archive-tab');
const libraryTab = byId('library-tab');
const themeToggle = byId('theme-toggle');
const list = byId('notes');
const empty = byId('empty');
const filters = byId('filters');
const statusChip = document.createElement('button');
const search = byId('search');
const searchToggle = byId('search-toggle');
const menu = byId('archive-menu');
const menuToggle = byId('menu-toggle');
const captureForm = byId('capture');
const captureToggle = byId('capture-toggle');
const capture = byId('capture-text');
const send = byId('send');
const captureCalendar = byId('capture-calendar');
const captureCalendars = byId('capture-calendars');
const homeMessage = byId('home-message');
const detail = byId('detail');
const deleteDialog = byId('delete-dialog');
const undoBar = byId('undo-bar');
const undoButton = byId('undo');
const importFile = byId('import-file');
const groupDialog = byId('group-dialog');
const groupForm = byId('group-form');
const groupName = byId('group-name');
const groupMessage = byId('group-message');
const groupDelete = byId('group-delete');
const groupDeleteDialog = byId('group-delete-dialog');
const routineDialog = byId('routine-dialog');
const routineDetail = byId('routine-detail');

let notes = [];
let noteVersion = 0;
let anniversariesRendered;
let groups = new Map();
let routines = [];
let checks = [];
let alarms = [];
let day;
let clockTimer;
let captureDay;
let captureEvent = null;
let captureDated = false;
let captureTask = false;
const ticking = new Set();
let captureGroup = null; // Hızlı yakalamada seçili takvim (grup kimliği); null: Diğer.
const captureGroupKey = 'notita-capture-calendar';
let quick = null;
let parseQuick;
let calReady = false;
const reminderNotes = new Map();
let due = [];
const checkingRoutines = new Set();
let filter = 'all';
let statusFilter = null;
// Notlar (iç adı archive) ve Kütüphane aynı listeyi kullanır; her biri kendi türlerini ve filtresini tutar.
const listViews = {
  archive: { title: 'Notlar', search: 'Notlarda ara', kinds: noteKinds(), filter: 'all', status: null },
  library: { title: 'Kütüphane', search: 'Kütüphanede ara', kinds: libraryKinds(), filter: 'all', status: null },
};
const isListTab = (tab) => tab in listViews;
let listTab = 'archive';
let editingGroup;
let groupBusy = false;
let ready = false;
let sending = false;
let previousCard;
const scrollPositions = { today: 0, calendar: 0, archive: 0, library: 0 };
let pendingUndo;
let undoTimer;

let archiveDirty = false;
let todayDirty = false;
let routinesDirty = false;
let resetArchive = false;
let searchTimer;

// Takvim, rutin ve yedek kodu ilk ihtiyaçta yüklenir; açılış yolunda yer almaz.
const loaders = {
  calendar: () => import('./calendar.js?v=50'),
  routines: () => import('./routines.js?v=50'),
  backup: () => import('./backup.js?v=50'),
  editor: () => import('./editor.js?v=50'),
  sync: () => import('./sync.js?v=50'),
  inbox: () => import('./inbox.js?v=50'),
  alarms: () => import('./alarms-dialog.js?v=50'),
  friends: () => import('./friends.js?v=50'),
};
const styleFiles = { calendar: './css/calendar.css?v=50', routines: './css/routines.css?v=50', inbox: './css/inbox.css?v=50', alarms: './css/alarms.css?v=50', friends: './css/friends.css?v=50' };
const mods = {};
const loading = new Map();
const styling = new Map();
const lazyContext = {
  scheduleSync,
  openKinds,
  // Ayarlar açıkken yedek ve eşitleme iletileri orada görünür.
  get homeMessage() { return settingsOpen() ? byId('settings-message') : homeMessage; },
  day: () => day,
  ready: () => ready,
  notes: () => notes,
  groups: () => groups,
  routines: () => routines,
  checks: () => checks,
  alarms: () => alarms,
  refreshAlarms: () => refreshAlarms(),
  alertState: async () => (isNative ? await native?.alertState() : 'browser'),
  captureDay: () => captureDay,
  step,
  homeHidden: () => home.hidden,
  todayVisible: () => !todayFeed.hidden && !home.hidden,
  toggleCapture: (...args) => toggleCapture(...args),
  closeMenu: () => toggleMenu(false, !menu.hidden),
  closeDetail: () => closeDetail(),
  checkRoutine: (button) => checkRoutine(button),
  refreshRoutines: () => refreshRoutines(),
  offerUndo: (item) => offerUndo(item),
  announce: (message) => announce(message),
  showMessage: (message) => showMessage(homeMessage, message),
  openSearch() {
    navigateTab('archive');
    toggleSearch(true);
  },
  openNote: (id, occurrence) => {
    history.replaceState({ ...history.state, notitaNoteId: id, notitaOccurrence: occurrence }, '');
    syncRoute();
  },
  reloadAll: async () => {
    await refreshKinds();
    await refreshGroups();
    await Promise.all([refresh(true), refreshRoutines(), refreshAlarms()]);
  },
  saveScroll() {
    if (!home.hidden && !sharedOpen) scrollPositions[home.dataset.tab] = activeFeed().scrollTop;
  },
  openNew: (area, over) => openNew(area, over),
  sharedLists: () => sharedLists,
  openItem(item) {
    history.pushState({ notitaTab: 'library', notitaItem: item }, '');
    syncRoute();
  },
  reloadItem: () => { if (history.state?.notitaItem) syncRoute(); },
  addToList: async (id, work) => (await loadView('friends')).addWork(id, work),
  // Yeni eser sayfasından çıkıp açık listenin kütüphaneden seçme penceresine geçer.
  pickFromLibrary() {
    window.addEventListener('popstate', () => setTimeout(() => mods.friends?.addToList()), { once: true });
    history.back();
  },
  told(message) {
    showMessage(homeMessage, message);
    setTimeout(() => { if (homeMessage.textContent === message) showMessage(homeMessage, ''); }, 5000);
  },
  // Eklenen kayıt süzgeçte, aramada ya da sıralamanın sonunda kaybolmasın.
  added(note) {
    if (!isListTab(home.dataset.tab)) return rememberCaptureGroup(note.groupId);
    if (listTab === 'library') showFirst(note.id);
    if (filter !== 'all' && filter !== note.kind) filter = 'all';
    if (statusFilter && statusFilter !== note.status) statusFilter = null;
    if (search.value) closeSearch();
    selectChip(filters, filter);
    syncStatusChip();
    keepList = true;
  },
  // Ortak liste Kütüphane'nin içinde, kendi kitaplığımın yerinde açılır.
  enterList(id) {
    if (!sharedOpen) {
      if (!home.hidden && !feed.hidden) scrollPositions.library = feed.scrollTop;
      closeSearch();
      toggleCapture(false);
    }
    sharedOpen = id;
    mods.editor?.reset();
    detail.hidden = true;
    home.hidden = false;
    home.dataset.shared = '';
    feed.hidden = true;
    byId('shared-feed').hidden = false;
    selectChip(filters, null);
    nameCapture();
    markSharedList();
    resizeCapture();
  },
  leaveList() {
    if (!sharedOpen) return;
    sharedOpen = null;
    closeSearch();
    delete home.dataset.shared;
    byId('shared-feed').hidden = true;
    feed.hidden = !isListTab(home.dataset.tab);
    selectChip(filters, filter);
    nameCapture();
    markSharedList();
    restoreScroll();
  },
  clearSearch: () => closeSearch(),
  hideHome() {
    lazyContext.saveScroll();
    mods.editor?.reset();
    detail.hidden = true;
    home.hidden = true;
    syncTodayClock(lazyContext);
  },
  refreshNote: (id, showNewest) => refreshNote(id, showNewest),
  refreshKinds: () => refreshKinds(),
  markRequests: (mod) => markRequests(mod),
  adoptName: (name) => changeProfile({ name: cleanName(name), pending: false }),
  applyProfile: (record) => changeProfile(record, false),
  driveSync: async () => { if (syncEnabled()) await (await loadModule('sync')).syncNow(); },
  openWork(id) {
    history.pushState({ notitaTab: 'library', notitaNoteId: id }, '');
    syncRoute();
  },
  reloadNotes: () => refresh(),
  openGroup,
  groupDialog,
  toggleMenu: (open) => toggleMenu(open),
};

function loadModule(name) {
  if (!loading.has(name)) {
    // Only a failed download is retried; init must never run twice on the same module.
    const imported = loaders[name]();
    imported.catch(() => loading.delete(name));
    const pending = imported.then(mod => {
      mod.init(lazyContext);
      mods[name] = mod;
      return mod;
    });
    loading.set(name, pending);
  }
  return loading.get(name);
}

function loadStyle(name) {
  const href = styleFiles[name];
  if (!href) return Promise.resolve();
  if (!styling.has(name)) {
    const pending = new Promise((resolve, reject) => {
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = href;
      link.onload = resolve;
      link.onerror = () => { link.remove(); styling.delete(name); reject(new Error(href)); };
      document.head.append(link);
    });
    styling.set(name, pending);
  }
  return styling.get(name);
}

// Modül ve stil birlikte hazır olunca çözülür; çevrimdışı ve önbellekte yoksa reddeder.
async function loadView(name) {
  const [mod] = await Promise.all([loadModule(name), loadStyle(name)]);
  return mod;
}

function whenIdle(work) {
  const run = () => void work();
  if ('requestIdleCallback' in window) requestIdleCallback(run, { timeout: 4000 });
  else setTimeout(run, 1500);
}

// Eski Google Takvim bağlantısından kalan yerel izleri temizler.
function forgetGoogle() {
  try {
    if (localStorage.getItem('notita.gcal') === null) return;
    localStorage.removeItem('notita.gcal');
  } catch {
    return;
  }
  db.clearGoogleEvents().catch(() => {});
}

function newestPosition() {
  return listTab === 'library' ? 0 : Number.MAX_SAFE_INTEGER;
}

// Android uygulamasında (Capacitor) bildirim, paylaşım ve geri tuşu; tarayıcıda yüklenmez.
const isNative = globalThis.Capacitor?.isNativePlatform?.() === true;
let native;

function closeOverlay() {
  if (!menu.hidden) toggleMenu(false, true);
  else if (!captureForm.hidden && !home.hidden) toggleCapture(false);
  else if (isListTab(home.dataset.tab) && !home.hidden && !byId('search-row').hidden) toggleSearch(false);
  else return false;
  return true;
}

function skipIntro() {
  document.dispatchEvent(new Event('notita-intro-skip'));
}

async function startNative() {
  const mod = await import('./native.js?v=50');
  native = mod;
  await mod.init({
    notes: () => notes,
    alarms: () => alarms,
    closeOverlay,
    showMessage: (message) => showMessage(homeMessage, message),
    async addShare(params) {
      skipIntro();
      const id = await addShared(params, crypto.randomUUID());
      if (id) await refreshNote(id, true);
    },
    showNote(id) {
      if (!notes.some((note) => note.id === id) || history.state?.notitaNoteId === id) return;
      skipIntro();
      document.querySelectorAll('dialog[open]').forEach((dialog) => dialog.close());
      writePlace();
      history.pushState({ notitaTab: home.dataset.tab, notitaNoteId: id }, '');
      syncRoute();
    },
  });
}

function drawNotes(showNewest = false) {
  if (searchTimer !== undefined) {
    // Bekleyen arama çizimi gibi yeni sonuçların başına dön.
    clearTimeout(searchTimer);
    searchTimer = undefined;
    showNewest = true;
  }
  resetArchive ||= showNewest;
  if (resetArchive) scrollPositions[listTab] = newestPosition();
  archiveDirty = feed.hidden || home.hidden;
  if (archiveDirty) return;
  renderNotes(list, empty, notes, search.value, filter, groups, null, statusChip.hidden ? null : statusFilter, resetArchive, listViews[listTab].kinds, listTab);
  if (resetArchive) {
    const tab = listTab;
    requestAnimationFrame(() => {
      if (home.dataset.tab === tab && !home.hidden) feed.scrollTop = newestPosition();
    });
  }
  resetArchive = false;
}

function drawTodayNotes() {
  todayDirty = todayFeed.hidden || home.hidden;
  if (todayDirty) return;
  if (anniversariesRendered?.version !== noteVersion || anniversariesRendered.day !== day) {
    renderAnniversaries(byId('anniversaries'), onThisDay(notes, day));
    anniversariesRendered = { day, version: noteVersion };
  }
  // Güncelleme anında önbellekteki eski HTML'de Gelen bölümü olmayabilir.
  const inboxList = byId('inbox-notes');
  if (inboxList) renderInbox(inboxList, inboxNotes(notes));
  drawToday(lazyContext);
}

function drawTodayRoutines() {
  routinesDirty = todayFeed.hidden || home.hidden;
  if (routinesDirty) return;
  renderTodayRoutines(todayRoutines, routines, checks, day);
}

function syncDay() {
  clearTimeout(clockTimer);
  const now = new Date();
  const key = todayKey(now);
  if (key !== day) {
    if (day && captureDay === day) captureDay = key;
    mods.calendar?.dayChanged(day, key);
    day = key;
    drawCaptureKind();
    renderDayHeader(byId('day-name'), byId('day-date'), key);
    if (ready) {
      drawTodayNotes();
      drawTodayRoutines();
      mods.routines?.draw();
      mods.calendar?.draw();
      drawNotes();
    }
  }
  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  let next = +tomorrow;
  const candidates = [...reminderNotes.values()];
  due = pendingReminders(candidates, now);
  for (const note of candidates) {
    if (note.remindAt.length !== 16) continue;
    const at = +new Date(note.remindAt);
    if (at > now && at < next) next = at;
  }
  if (!home.hidden && !todayFeed.hidden) renderDue(byId('due-reminders'), due);
  if (ready) updateBadge(due.length);
  native?.notesChanged();
  clockTimer = setTimeout(syncDay, Math.max(0, next - Date.now()) + 20);
}

async function updateBadge(count) {
  try {
    if (count) await navigator.setAppBadge?.(count);
    else await navigator.clearAppBadge?.();
  } catch {
    // Bazı tarayıcılarda rozet izni veya platform desteği bulunmayabilir.
  }
}

async function refreshGroups() {
  groups = new Map((await db.listGroups()).map((group) => [group.id, group]));
  if (captureGroup !== null && !groups.has(captureGroup)) rememberCaptureGroup(null);
  drawCaptureCalendar();
}

async function refresh(showNewest = false) {
  notes = await db.listNotes();
  if (hiddenKinds().join() !== removedNow) await refreshKinds();
  noteVersion++;
  reminderNotes.clear();
  for (const note of notes) {
    if (note.remindAt && !note.remindDone) reminderNotes.set(note.id, note);
  }
  mods.calendar?.invalidate();
  if (ready) syncDay();
  drawNotes(showNewest);
  drawTodayNotes();
  warmCovers();
  libraryChanged();
}

// Kütüphane afişleri boşta, arka planda cihaza iner (js/covers.js).
let warmTimer;
function warmCovers() {
  clearTimeout(warmTimer);
  warmTimer = setTimeout(() => whenIdle(() => import('./covers.js?v=50').then(mod => mod.warmCovers(notes)).catch(() => {})), 2500);
}

async function refreshNote(id, showNewest = false) {
  const note = await db.getNote(id);
  noteVersion++;
  const index = notes.findIndex((item) => item.id === id);
  const previous = notes[index];
  if (index >= 0) notes.splice(index, 1);
  if (note) {
    // Match the createdAt index, including its primary-key tie breaker.
    const next = notes.findIndex((item) => item.createdAt > note.createdAt
      || (item.createdAt === note.createdAt && item.id > id));
    notes.splice(next < 0 ? notes.length : next, 0, note);
  }
  if (note?.remindAt && !note.remindDone) reminderNotes.set(id, note);
  else reminderNotes.delete(id);
  if (hiddenKinds().join() !== removedNow) await refreshKinds();
  syncDay();
  mods.calendar?.invalidate();
  drawNotes(showNewest);
  drawTodayNotes();
  if (isMedia(note?.kind)) warmCovers();
  if (isMedia(note?.kind) || isMedia(previous?.kind)) libraryChanged();
}

// Arkadaşlar (isteğe bağlı): hesap yoksa modül yüklenmez, sunucuya istek gitmez.
let friendsSync;
function friendsJoined() {
  try { return Boolean(JSON.parse(localStorage.getItem('notita.friends'))?.token); }
  catch { return false; }
}

function loadFriendsSync() {
  friendsSync ??= import('./friends-sync.js?v=50').then(async mod => {
    mod.init(lazyContext);
    mod.subscribe(() => markRequests(mod));
    // Son görülen listeler çevrimdışıyken de Kütüphane'de durur.
    await mod.load();
    markRequests(mod);
    return mod;
  });
  friendsSync.catch(() => { friendsSync = undefined; });
  return friendsSync;
}

function libraryChanged(delay) {
  void mods.friends?.changed();
  if (!ready || !friendsJoined()) return;
  loadFriendsSync().then(mod => mod.schedulePublish(delay)).catch(() => {});
}

// Kütüphane'ye girince ortak listeler tazelenir; en sık iki dakikada bir.
let friendsAt = -Infinity;
function refreshFriends() {
  if (!ready || !friendsJoined() || performance.now() - friendsAt < 120000) return;
  friendsAt = performance.now();
  loadFriendsSync().then(mod => mod.refresh()).catch(() => {});
}

// Ortak listeler Kütüphane'de türlerin altında durur; dokununca listenin kendisi açılır.
let sharedLists = [];
function drawSharedLists() {
  const box = byId('shared-lists');
  if (!box) return;
  box.hidden = !sharedLists.length;
  box.replaceChildren(...sharedLists.map(({ id, name }) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.list = id;
    const label = document.createElement('span');
    label.textContent = name;
    button.append(cloneIcon('people'), label);
    return button;
  }));
  const add = document.createElement('button');
  add.type = 'button';
  add.title = 'Yeni ortak liste';
  add.setAttribute('aria-label', 'Yeni ortak liste');
  add.append(cloneIcon('plus'), Object.assign(document.createElement('span'), { textContent: 'Yeni liste' }));
  box.append(add);
  markSharedList();
}

function markSharedList() {
  for (const button of byId('shared-lists')?.querySelectorAll('[data-list]') ?? []) {
    if (button.dataset.list === sharedOpen) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  }
}

function markRequests(mod) {
  // Arkadaşlarda önceden yazılmış ad, boş profile geçer.
  const known = mod.current().state?.me.name;
  if (known && !profile().name) changeProfile({ name: cleanName(known) }, false);
  else if (known) void sendName(mod);
  const lists = (mod.current().state?.lists ?? []).map(({ id, name }) => ({ id, name }));
  if (JSON.stringify(lists) !== JSON.stringify(sharedLists)) {
    sharedLists = lists;
    drawSharedLists();
  }
  const waiting = mod.current().state?.requests.length ?? 0;
  const button = byId('friends-open');
  if (!button) return;
  button.classList.toggle('has-dot', waiting > 0);
  button.setAttribute('aria-label', waiting ? `Arkadaşlar, ${waiting} istek` : 'Arkadaşlar');
}

// Kendi kütüphanemden rastgele: bitmemiş eserler, seçili türden başlar.
async function openPick() {
  try {
    await loadStyle('friends');
    const [{ open }, { kindInfo }] = await Promise.all([import('./pick-dialog.js?v=50'), import('./friends-core.js?v=50')]);
    const kinds = new Set(libraryKinds());
    open({
      kind: filter, empty: 'Bitirmediğin eser yok.', onOpen: (row) => lazyContext.openWork(row.id),
      rows: notes.filter((note) => kinds.has(note.kind) && note.status === 'todo')
        .map((note) => ({ id: note.id, title: note.title || 'Başlıksız', info: kindInfo(note.kind), cover: note })),
    });
  } catch { showMessage(homeMessage, 'Açılamadı.'); }
}

async function refreshAlarms() {
  alarms = await db.listAlarms();
  mods.alarms?.changed();
  native?.notesChanged();
}

async function refreshRoutines() {
  [routines, checks] = await Promise.all([db.listRoutines(), db.listChecks()]);
  drawTodayRoutines();
  mods.routines?.changed();
  mods.calendar?.invalidate();
}

function rememberCaptureGroup(id) {
  captureGroup = id;
  try {
    if (id === null) localStorage.removeItem(captureGroupKey);
    else localStorage.setItem(captureGroupKey, id);
  } catch {
    // Seçim açık sayfada geçerli kalır.
  }
}

// Takvim düğmesi yalnız Bugün ve Takvim sekmelerinde, yakalama açıkken görünür.
function drawCaptureCalendar() {
  const group = groups.get(captureGroup);
  captureCalendar.hidden = captureForm.hidden || isListTab(home.dataset.tab);
  const name = group?.name ?? 'Diğer';
  captureCalendar.replaceChildren(dot(group?.color), element('span', 'capture-calendar-name', name), cloneIcon('chevron'));
  captureCalendar.setAttribute('aria-label', 'Takvim: ' + name);
  captureCalendar.title = 'Takvim: ' + name;
}

function toggleCaptureCalendars(open) {
  captureCalendar.setAttribute('aria-expanded', String(open));
  captureCalendars.hidden = !open;
  if (!open) return;
  const rows = [{ id: null, name: 'Diğer' }, ...groups.values()];
  captureCalendars.replaceChildren(...rows.map((group) => {
    const option = element('button', 'group-option');
    option.type = 'button';
    option.setAttribute('role', 'option');
    option.setAttribute('aria-selected', String(group.id === captureGroup));
    option.dataset.calendar = group.id ?? '';
    option.append(dot(group.color), element('span', 'capture-calendar-name', group.name));
    return option;
  }));
  (captureCalendars.querySelector('[aria-selected="true"]') ?? captureCalendars.firstElementChild)?.focus({ preventScroll: true });
}

function resizeCapture() {
  if (captureForm.hidden || home.hidden) return;
  capture.style.removeProperty('height');
  capture.style.height = `${capture.scrollHeight}px`;
  send.disabled = !ready || sending || !capture.value.trim();
}

// dated: gün bugün olsa da kayda tarih yazılır (tüm gün şeridinden ekleme); tarih verilirse kaydın son günüdür.
function toggleCapture(open, targetDay = null, timeRange = null, dated = false) {
  captureDated = open && dated;
  captureDay = open ? targetDay : null;
  captureEvent = open && targetDay && timeRange ? timeRange : null;
  capture.placeholder = captureEvent ? `${captureEvent.start} için başlık…` : typeof captureDated === 'string' ? `${quickDay.format(new Date(targetDay + 'T00:00:00Z'))} – ${quickDay.format(new Date(captureDated + 'T00:00:00Z'))} için başlık…` : captureDated ? 'Tüm gün için başlık…' : 'Yaz…';
  if (captureForm.hidden) captureTask = false; // her açılış gün notuyla başlar
  captureForm.hidden = !open;
  toggleCaptureCalendars(false);
  drawCaptureCalendar();
  if (open) {
    resizeCapture();
    capture.focus({ preventScroll: true });
  }
  suggestQuick();
  drawCaptureKind();
  mods.calendar?.draft(captureDay, captureEvent);
}

// Güncelleme anında önbellekteki eski HTML'de bu seçim olmayabilir.
const captureKind = byId('capture-kind');

// Yazılanın biçimi ve gideceği yer; yalnız Bugün ve Takvim'de.
function drawCaptureKind() {
  if (!captureKind) return;
  captureKind.hidden = captureForm.hidden || isListTab(home.dataset.tab);
  if (captureKind.hidden) return;
  const planned = quick?.on ? quick : null;
  const event = planned ? planned.event : captureEvent;
  const long = date => quickDay.format(new Date(date + 'T00:00:00Z'));
  const date = planned?.date ?? captureDay ?? day;
  let when = date === day ? 'Bugün' : long(date);
  if (!planned && typeof captureDated === 'string') when += ' – ' + long(captureDated);
  byId('capture-where').textContent = when + ' · ' + (event ? `${event.start}–${event.end}` : 'tüm gün');
  for (const button of captureKind.querySelectorAll('[data-task]')) {
    button.setAttribute('aria-pressed', String(Boolean(button.dataset.task) === captureTask));
    if (!button.dataset.task) button.textContent = event ? 'Etkinlik' : 'Gün notu';
  }
}

// + düğmesi: her sekmede o sekmenin kaydı için boş düzenleme sayfası.
let keepList = false;
const newArea = () => home.dataset.tab === 'library' ? 'work' : home.dataset.tab === 'archive' ? 'note' : 'plan';
const newNames = { work: 'Yeni eser', note: 'Yeni not', plan: 'Yeni plan' };
function nameCapture() {
  captureToggle.setAttribute('aria-label', sharedOpen ? 'Ortak listeye eser ekle' : newNames[newArea()]);
}

async function openNew(area = newArea(), over = {}) {
  if (!ready) return;
  const from = history.state;
  try {
    const editor = await loadModule('editor');
    if (history.state !== from || !detail.hidden) return;
    const kinds = area === 'work' ? libraryKinds() : noteKinds();
    const note = createNote('', area === 'plan' ? 'not' : !sharedOpen && kinds.includes(filter) ? filter : kinds[0] ?? (area === 'work' ? 'film' : 'not'));
    if (area === 'plan') Object.assign(note, { date: day, groupId: groups.has(captureGroup) ? captureGroup : null }, over);
    toggleCapture(false);
    showMessage(homeMessage, '');
    keepList = false;
    writePlace();
    history.pushState({ notitaTab: home.dataset.tab, notitaNew: { area, list: sharedOpen, note: editor.resume(area, note) } }, '');
    syncRoute();
  } catch { showMessage(homeMessage, 'Ekleme sayfası açılamadı.'); }
}

const quickButton = byId('quick-date');
const quickDay = new Intl.DateTimeFormat('tr-TR', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });

// Metindeki tarih ve saat bir öneridir; dokunulmadan uygulanmaz.
function suggestQuick() {
  if (!quickButton) return;
  if (!parseQuick) {
    if (!captureForm.hidden) import('./quickdate.js?v=50').then(mod => { parseQuick = mod.parseQuick; suggestQuick(); }).catch(() => {});
    return;
  }
  const now = new Date();
  const found = captureForm.hidden || captureEvent ? null : parseQuick(capture.value, day, now.toTimeString().slice(0, 5));
  const on = Boolean(found && quick?.on);
  quick = found && { ...found, on };
  quickButton.hidden = !found;
  drawCaptureKind();
  if (!found) return;
  const { date, event, repeat } = found;
  const text = [quickDay.format(new Date(date + 'T00:00:00Z')), event && `${event.start}–${event.end}`, repeat && 'tekrarlı'].filter(Boolean).join(' · ');
  quickButton.setAttribute('aria-pressed', String(on));
  quickButton.replaceChildren(cloneIcon(on ? 'check' : 'calendar'), Object.assign(document.createElement('span'), { textContent: on ? text : 'Takvime: ' + text }));
}

function attachViewport() {
  const viewport = window.visualViewport;
  if (!viewport) return;
  const sync = () => {
    if (viewport.scale === 1) {
      document.documentElement.style.setProperty('--visible-height', `${viewport.height}px`);
    } else {
      document.documentElement.style.removeProperty('--visible-height');
    }
  };
  viewport.addEventListener('resize', () => {
    const nearNewest = listTab === 'library' ? feed.scrollTop < 48
      : feed.scrollHeight - feed.scrollTop - feed.clientHeight < 48;
    sync();
    resizeCapture();
    if (nearNewest && !feed.hidden && !home.hidden) feed.scrollTop = newestPosition();
  });
  sync();
}

function toggleSearch(open) {
  byId('search-row').hidden = !open;
  searchToggle.setAttribute('aria-expanded', String(open));
  search.setAttribute('aria-label', sharedOpen ? 'Listede ara' : listViews[listTab].search);
  if (open) {
    search.focus();
  } else {
    search.value = '';
    if (sharedOpen) mods.friends.search('');
    drawNotes(true);
    searchToggle.focus();
  }
}

function syncEnabled() {
  try { return JSON.parse(localStorage.getItem('notita.sync'))?.enabled === true; }
  catch { return false; }
}

function scheduleSync() {
  if (syncEnabled()) loadModule('sync').then(mod => mod.schedule()).catch(() => {});
}

const syncConnect = byId('sync-connect');
const syncNow = byId('sync-now');
const syncOff = byId('sync-off');
const syncStatus = byId('sync-status');
let syncSubscribed = false;
let preparing = false;

function watchSync(mod) {
  if (syncSubscribed) return;
  syncSubscribed = true;
  mod.subscribe(renderSync);
}

function renderSync({ enabled, text, code }) {
  const reconnect = enabled && code === 'auth';
  // Eşitleme durduysa Ayarlar'a girmeden de görülür.
  menuToggle.classList.toggle('has-dot', reconnect);
  byId('settings-menu')?.classList.toggle('has-dot', reconnect);
  menuToggle.setAttribute('aria-label', reconnect ? 'Seçenekler, eşitleme durdu' : 'Seçenekler');
  syncConnect.hidden = enabled && !reconnect;
  syncConnect.disabled = preparing;
  syncConnect.querySelector('span').textContent = reconnect ? 'Yeniden bağlan' : 'Google Drive ile eşitle';
  syncNow.hidden = !enabled || reconnect;
  syncOff.hidden = !enabled;
  syncStatus.textContent = text;
}

async function prepareSyncMenu() {
  if (preparing) return;
  preparing = true;
  syncConnect.disabled = true;
  try {
    const mod = await loadModule('sync');
    watchSync(mod);
    await mod.prepare();
  } catch {
    syncStatus.textContent = 'Eşitleme yüklenemedi. Ayarları yeniden aç.';
  } finally {
    preparing = false;
    syncConnect.disabled = !mods.sync;
  }
}

// Profil: fotoğraf Ayarlar'da ve Bugün'ün köşesinde, ad Bugün cümlesinde ve arkadaşlarda görünür.
function drawProfile() {
  const { name, photo } = profile();
  for (const id of ['profile-photo', 'profile-open']) {
    const box = byId(id);
    if (!box) continue;
    const image = photo && Object.assign(document.createElement('img'), { src: photo, alt: '' });
    box.replaceChildren(image || (name ? name.slice(0, 1).toLocaleUpperCase('tr') : cloneIcon('people')));
  }
  if (!byId('profile-open')) return;
  byId('profile-open').hidden = !photo;
  byId('profile-clear').hidden = !photo;
  if (document.activeElement !== byId('profile-name')) byId('profile-name').value = name;
}

// stamp: kullanıcının kendi değişikliği; Drive eşitlemesiyle öteki cihazlara da gider.
function changeProfile(change, stamp = true) {
  try { saveProfile(change, stamp); }
  catch { showMessage(lazyContext.homeMessage, 'Profil kaydedilemedi.'); }
  drawProfile();
  drawTodayNotes();
  if (stamp) scheduleSync();
}

function renameProfile() {
  const name = cleanName(byId('profile-name').value);
  if (name === profile().name) return drawProfile();
  // Arkadaşların gördüğü ad da değişir; çevrimdışıysa sonraki bağlantıda gider.
  changeProfile({ name, pending: Boolean(name) && friendsJoined() });
  if (profile().pending) loadFriendsSync().then(sendName).catch(() => {});
}

let sendingName = false;
async function sendName(mod) {
  const { name, pending } = profile();
  if (!pending || !name || sendingName || !friendsJoined()) return;
  sendingName = true;
  try {
    await mod.settings({ name });
    if (profile().name === name) saveProfile({ pending: false });
  } catch (error) {
    // Bağlantı yoksa ad bekler.
    if (error.code !== 'offline') saveProfile({ pending: false });
  } finally { sendingName = false; }
}

const settings = byId('settings');
const settingsOpen = () => Boolean(settings) && !settings.hidden;

function toggleMenu(open, restoreFocus = false) {
  menu.hidden = !open;
  menuToggle.setAttribute('aria-expanded', String(open));
  if (open) menu.querySelector('button').focus();
  if (restoreFocus) menuToggle.focus();
}

function applyTheme(dark) {
  const theme = dark ? 'dark' : 'paper';
  document.documentElement.dataset.theme = theme;
  document.querySelector('meta[name="theme-color"]').content = dark ? '#111413' : '#EDE3D0';
  themeToggle.setAttribute('aria-pressed', String(dark));
  try {
    localStorage.setItem('notita-theme', theme);
  } catch {}
}

// Kütüphane'de açık duran ortak listenin kimliği.
let sharedOpen = null;
const openShared = (view) => {
  history.pushState({ notitaTab: 'library', notitaFriends: view }, '');
  syncRoute();
};

function closeSearch() {
  clearTimeout(searchTimer);
  searchTimer = undefined;
  if (search.value) resetArchive = archiveDirty = true;
  search.value = '';
  byId('search-row').hidden = true;
  searchToggle.setAttribute('aria-expanded', 'false');
}

function activeFeed() {
  if (sharedOpen) return byId('shared-feed');
  if (home.dataset.tab === 'calendar') return calendarFeed;
  return isListTab(home.dataset.tab) ? feed : todayFeed;
}

function syncStatusChip() {
  updateStatusFilter(statusChip, filter, statusFilter);
  if (listTab !== 'library') statusChip.hidden = true;
}

// Listeyi Notlar ya da Kütüphane kipine geçirir: başlık, tür düğmeleri, durum filtresi.
// Kaldırılan hazır türler bu cihazda saklanır. O türde kayıt varsa (ör. başka cihazdan geldiyse) tür yine görünür.
const removedKey = 'notita-removed-kinds';
let removedNow = '';
function savedRemoved() {
  try {
    const list = JSON.parse(localStorage.getItem(removedKey));
    return Array.isArray(list) ? list : [];
  } catch { return []; }
}
const hiddenKinds = () => savedRemoved().filter((id) => !notes.some((note) => note.kind === id));
function setKindRemoved(id, on) {
  const list = savedRemoved().filter((item) => item !== id);
  localStorage.setItem(removedKey, JSON.stringify(on ? [...list, id] : list));
}

async function refreshKinds() {
  setKinds(await db.listKinds());
  const hidden = hiddenKinds();
  removedNow = hidden.join();
  setRemoved(hidden);
  for (const [tab, kinds] of [['library', libraryKinds()], ['archive', noteKinds()]]) {
    const view = listViews[tab];
    view.kinds = kinds;
    const selected = listTab === tab ? filter : view.filter;
    view.filter = view.kinds.includes(selected) ? selected : 'all';
    if (listTab === tab) {
      view.status = statusFilter;
      applyListView(tab);
    }
  }
  mods.editor?.refreshKinds();
}

async function openKinds(button, onSelect, area = 'library') {
  try {
    const manager = await import('./kinds-dialog.js?v=50');
    manager.open(button, async id => {
      scheduleSync();
      await refreshKinds();
      await refresh();
      if (id) onSelect?.(id);
    }, area, setKindRemoved);
  } catch { showMessage(homeMessage, 'Türler açılamadı.'); }
}

function applyListView(tab) {
  const view = listViews[tab];
  listTab = tab;
  filter = view.filter;
  statusFilter = view.status;
  byId('app-title').textContent = view.title;
  search.setAttribute('aria-label', view.search);
  drawFilters();
}

function sortButton() {
  const { by } = currentSort();
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'chip sort-chip';
  button.title = `Sırala: ${sorts[by].name}`;
  button.setAttribute('aria-label', button.title);
  button.setAttribute('aria-haspopup', 'dialog');
  button.append(cloneIcon('sort'));
  return button;
}

function drawFilters() {
  const view = listViews[listTab];
  if (listTab === 'library') {
    renderChips(filters, false, ['all', ...view.kinds]);
    filters.append(statusChip, sortButton(), kindManagerButton());
  } else {
    renderChips(filters, true, view.kinds);
    filters.append(kindManagerButton(false, 'notes'));
  }
  selectChip(filters, sharedOpen ? null : filter);
  syncStatusChip();
}

function setTab(tab) {
  if (home.dataset.tab === tab) return;
  if (sharedOpen) mods.friends.close();
  settle();
  if (!home.hidden) scrollPositions[home.dataset.tab] = activeFeed().scrollTop;
  home.dataset.tab = tab;
  if (isListTab(tab) && tab !== listTab) {
    Object.assign(listViews[listTab], { filter, status: statusFilter });
    applyListView(tab);
    // Paylaşılan listeyi yeni sekmenin en yeni kayıtlarından başlat.
    search.value = '';
    byId('search-row').hidden = true;
    searchToggle.setAttribute('aria-expanded', 'false');
    resetArchive = true;
    scrollPositions[tab] = newestPosition();
    archiveDirty = true;
  }
  feed.hidden = !isListTab(tab);
  todayFeed.hidden = tab !== 'today';
  calendarFeed.hidden = tab !== 'calendar' || !calReady;
  for (const button of [todayTab, calendarTab, libraryTab, archiveTab]) button.removeAttribute('aria-current');
  byId(tab + '-tab').setAttribute('aria-current', 'page');
  toggleMenu(false);
  toggleCapture(false);
  nameCapture();
  restoreScroll();
  if (tab === 'library') refreshFriends();
  if (tab === 'calendar' && !calReady) {
    loadView('calendar').then(() => {
      calReady = true;
      if (home.dataset.tab !== 'calendar') return;
      calendarFeed.hidden = false;
      restoreScroll();
      // Yenilenen sayfada takvim baştan açılır; geçmişte kalan eski yer geçersizdir.
      if (history.state?.notitaPlace) history.replaceState({ ...history.state, notitaPlace: undefined }, '');
    }).catch(() => {
      if (home.dataset.tab !== 'calendar') return;
      setTab('today');
      showMessage(homeMessage, 'Takvim yüklenemedi.');
    });
  }
}

function restoreScroll() {
  if (home.hidden) return;
  if (!todayFeed.hidden) renderDue(byId('due-reminders'), due);
  if (!calendarFeed.hidden) mods.calendar?.restore();
  if (!feed.hidden && archiveDirty) drawNotes();
  if (!todayFeed.hidden && todayDirty) drawTodayNotes();
  if (!todayFeed.hidden && routinesDirty) drawTodayRoutines();
  syncTodayClock(lazyContext);
  const pane = activeFeed();
  const position = scrollPositions[home.dataset.tab];
  if (!sharedOpen) pane.scrollTop = position;
}

function navigateTab(tab) {
  if (home.dataset.tab === tab && !sharedOpen) return;
  writePlace();
  history.pushState({ notitaTab: tab }, '');
  if (sharedOpen) mods.friends.close();
  setTab(tab);
}

// Geri tuşu: sekme içindeki adımlar da (takvimde görünüm ve gün, listede grup) geçmişe yazılır.
// fresh olmayan art arda adımlar tek kayıtta toplanır; geri, gezmeye başlanan yere döner.
let placeTimer;
let pendingPlace = null;
function writePlace() {
  clearTimeout(placeTimer);
  if (pendingPlace) history.replaceState(pendingPlace, '');
  pendingPlace = null;
}

function step(name, from, to, fresh = false) {
  const current = history.state?.[name];
  if (JSON.stringify(from) === JSON.stringify(to)) return;
  if (current?.from && JSON.stringify(current.from) === JSON.stringify(to)) {
    pendingPlace = null;
    return void history.back();
  }
  if (current?.from && !fresh) {
    // Hızlı gezinmede her adımda geçmişe yazmak çizimi yavaşlatır; son yer durunca yazılır.
    clearTimeout(placeTimer);
    pendingPlace = { ...history.state, [name]: { ...to, from: current.from } };
    placeTimer = setTimeout(writePlace, 250);
    return;
  }
  writePlace();
  history.replaceState({ ...history.state, notitaTab: home.dataset.tab, [name]: { ...current, ...from } }, '');
  history.pushState({ ...history.state, [name]: { ...to, from } }, '');
}

// Geri dönülen kaydın takvim günü ya da liste grubu yerine konur.
function restorePlace(state) {
  if (home.dataset.tab === 'calendar' && state?.notitaPlace) mods.calendar?.showPlace(state.notitaPlace);
  const saved = isListTab(home.dataset.tab) && state?.notitaList;
  if (!saved) return;
  if (keepList) {
    keepList = false;
    history.replaceState({ ...state, notitaList: { ...saved, filter, status: statusFilter } }, '');
    return;
  }
  const wanted = saved.filter === 'all' || listViews[listTab].kinds.includes(saved.filter) ? saved.filter : 'all';
  if (wanted === filter && saved.status === statusFilter) return;
  filter = wanted;
  statusFilter = saved.status;
  selectChip(filters, filter);
  syncStatusChip();
  drawNotes(true);
}

function findCard(container, selector, id) {
  return id == null ? null : container.querySelector(selector + '[data-id="' + CSS.escape(String(id)) + '"]');
}

function closeDetail() {
  if (!mods.editor?.session && !mods.routines?.session) return;
  history.back();
}

function routeTab(state) {
  if (['today', 'calendar', 'archive', 'library'].includes(state?.notitaTab)) return state.notitaTab;
  if (!state?.notitaNoteId) return 'today';
  const kind = notes.find((item) => item.id === state.notitaNoteId)?.kind;
  return isMedia(kind) ? 'library' : 'archive';
}

// Kütüphane'de eser açılırken kapak karttan sayfadaki yerine süzülür, geri dönerken kartına iner.
function syncRouteWithMotion(id, opening) {
  if (!document.startViewTransition || !mods.editor || matchMedia('(prefers-reduced-motion: reduce)').matches) return syncRoute();
  const box = byId('work-cover');
  const poster = () => findCard(list, '.card', id)?.querySelector('.poster');
  const mark = (element) => {
    const area = element?.getBoundingClientRect();
    if (area?.width && area.bottom > 0 && area.top < innerHeight) element.style.viewTransitionName = 'work-cover';
  };
  const clear = () => { for (const element of [box, ...list.querySelectorAll('.poster')]) element?.style.removeProperty('view-transition-name'); };
  clear();
  mark(opening ? poster() : box);
  const root = document.documentElement;
  const direction = opening ? 'open' : 'close';
  root.dataset.motion = direction;
  const motion = document.startViewTransition(() => {
    clear();
    syncRoute();
    mark(opening ? box : poster());
  });
  motion.ready.catch(() => {});
  motion.finished.catch(() => {}).finally(() => {
    if (document.activeViewTransition && document.activeViewTransition !== motion) return;
    clear();
    delete root.dataset.motion;
  });
}

function syncRoute() {
  const state = history.state;
  const tab = routeTab(state);
  const previousTab = home.dataset.tab;
  setTab(tab);
  if (state?.notitaSettings && settings) {
    mods.routines?.close();
    mods.friends?.close();
    lazyContext.hideHome();
    if (settings.hidden) showMessage(byId('settings-message'), '');
    settings.hidden = false;
    byId('settings-back').focus({ preventScroll: true });
    void prepareSyncMenu();
    return;
  }
  const settingsClosed = settingsOpen();
  if (settingsClosed) settings.hidden = true;
  const routine = state?.notitaRoutineId && routines.find(item => item.id === state.notitaRoutineId);
  if (routine) {
    if (mods.routines) {
      void mods.routines.open(routine);
    } else {
      loadView('routines').then(() => {
        if (history.state?.notitaRoutineId === routine.id) syncRoute();
      }).catch(() => {});
    }
    return;
  }
  const oldRoutineId = mods.routines?.close();
  if (state?.notitaItem) return void showItem(state.notitaItem);
  const friends = state?.notitaFriends;
  if (friends) {
    if (mods.friends) {
      mods.editor?.reset();
      void mods.friends.open(friends);
    } else {
      Promise.all([loadView('friends'), loadStyle('alarms')]).then(() => {
        if (history.state?.notitaFriends) syncRoute();
      }).catch(() => {
        showMessage(homeMessage, 'Arkadaşlar açılamadı.');
        if (history.state?.notitaFriends) history.back();
      });
    }
    return;
  }
  const friendsClosed = mods.friends?.close();
  // Kaydedilmiş yeni kayda ileri tuşuyla dönülürse artık kendi sayfası açılır.
  const fresh = state?.notitaNew;
  const id = state?.notitaNoteId ?? fresh?.note.id;
  const note = notes.find((item) => item.id === id);
  if (note || fresh) {
    if (mods.editor) {
      if (note) mods.editor.open(note, state.notitaOccurrence);
      else mods.editor.openNew(fresh.note, fresh);
      syncTodayClock(lazyContext);
    } else {
      loadModule('editor').then(() => {
        if ((history.state?.notitaNoteId ?? history.state?.notitaNew?.note.id) === id) syncRoute();
      }).catch(() => {});
    }
    return;
  }
  restorePlace(state);
  const wasOpen = mods.editor?.reset();
  if (!wasOpen && !oldRoutineId && !friendsClosed && !settingsClosed) {
    if (previousTab !== tab) byId(tab + '-tab').focus({ preventScroll: true });
    return;
  }
  detail.hidden = true;
  home.hidden = false;
  restoreScroll();
  resizeCapture();
  const pane = activeFeed();
  if (oldRoutineId) {
    const name = todayRoutines.querySelector('[data-open-routine="' + CSS.escape(oldRoutineId) + '"]');
    (undoBar.hidden ? name ?? pane : undoButton).focus({ preventScroll: true });
    return;
  }
  if (settingsClosed) {
    menuToggle.focus({ preventScroll: true });
    return;
  }
  if (friendsClosed && !wasOpen) {
    (byId('friends-open') ?? pane).focus({ preventScroll: true });
    return;
  }
  const source = previousCard?.list && pane.contains(previousCard.list) ? previousCard.list : pane;
  const card = findCard(source, '.card', previousCard?.id);
  (undoBar.hidden ? card ?? pane : undoButton).focus({ preventScroll: true });
}

// Ortak listedeki eser Kütüphane'deki sayfada açılır; liste, sayfa hazır olana kadar ekranda kalır.
async function showItem(wanted) {
  const current = () => history.state?.notitaItem?.id === wanted.id;
  try {
    const [friends, editor] = await Promise.all([loadView('friends'), loadModule('editor')]);
    const context = await friends.itemContext(wanted);
    if (!current()) return;
    if (!context) {
      lazyContext.told('Bu eser artık yok.');
      return history.back();
    }
    friends.close();
    editor.openItem(context);
    syncTodayClock(lazyContext);
  } catch {
    showMessage(homeMessage, 'Eser açılamadı.');
    if (current()) history.back();
  }
}

async function addShared(params, id) {
  const incoming = combineShare(params);
  if (!incoming) return null;
  // Acelede paylaşılan bağlantı Gelen kutusuna düşer; gruplama sonra yapılır.
  if (await db.addIfMissing({ ...createNote(incoming, 'all', id), inbox: true })) scheduleSync();
  return id;
}

async function receiveShare() {
  const address = new URL(location.href);
  if (!['title', 'text', 'url'].some((field) => address.searchParams.has(field))) return;
  if (combineShare(address.searchParams)) {
    const id = history.state?.notitaShareId ?? crypto.randomUUID();
    // Keep the same ID if the page reloads between the database commit and URL cleanup.
    history.replaceState({ notitaShareId: id }, '');
    await addShared(address.searchParams, id);
  }
  address.search = '';
  history.replaceState(null, '', address);
}

function announce(message) {
  byId('announcement').textContent = message;
}

function clearUndo() {
  clearTimeout(undoTimer);
  pendingUndo = undefined;
  undoBar.hidden = true;
}

function offerUndo(item) {
  clearUndo();
  pendingUndo = { ...item, offeredAt: new Date().toISOString() };
  undoBar.firstElementChild.textContent = item.label ?? 'Silindi';
  undoBar.hidden = false;
  undoTimer = setTimeout(clearUndo, 5200);
}

async function submitCapture(event) {
  event.preventDefault();
  const draft = capture.value;
  if (!ready || sending || !draft.trim()) return;
  sending = true;
  capture.focus();
  resizeCapture();
  showMessage(homeMessage, '');
  try {
    if (day !== todayKey()) syncDay();
    const planned = quick?.on ? quick : null;
    const note = createNote(planned?.title || draft, 'all');
    const timeRange = captureEvent;
    if (captureDay && (timeRange || captureDated || captureDay !== todayKey())) note.date = captureDay;
    if (timeRange) note.event = timeRange;
    if (typeof captureDated === 'string' && note.date) note.endDate = captureDated;
    if (planned) Object.assign(note, { date: planned.date, endDate: null, event: planned.event, repeat: planned.repeat });
    // Bugün ve Takvim'de yazılan kayıt takvime gider: tarihsizse bugüne, seçili takvime ("Diğer" = takvimsiz).
    note.date ??= todayKey();
    if (captureTask) note.task = [];
    note.groupId = captureGroup !== null && groups.has(captureGroup) ? captureGroup : null;
    if (await db.addIfMissing(note)) scheduleSync();
    if (capture.value === draft) capture.value = '';
    if ((timeRange && captureEvent === timeRange) || captureDated) toggleCapture(false);
    quick = null;
    suggestQuick();
    await refreshNote(note.id, true);
    announce('Kaydedildi.');
  } catch {
    showMessage(homeMessage, 'Kayıt tamamlanamadı.');
  } finally {
    sending = false;
    resizeCapture();
  }
}

// Görev tiki: tek yerden. Yeniden çizimde odak aynı tikte kalır.
async function tickTask(button) {
  const { taskId, date } = button.dataset;
  const note = notes.find((item) => item.id === taskId);
  if (!note || ticking.has(taskId)) return;
  ticking.add(taskId);
  const focused = document.activeElement === button;
  const pane = activeFeed();
  const same = () => [...pane.querySelectorAll('.task-tick')].filter((item) => item.dataset.taskId === taskId && item.dataset.date === date);
  const index = same().indexOf(button);
  showMessage(homeMessage, '');
  try {
    const { toggleTask } = await import('./change.js?v=50');
    const saved = await toggleTask(lazyContext, note, date);
    if (focused && !home.hidden && (document.activeElement === document.body || pane.contains(document.activeElement))) {
      const ticks = same();
      (ticks[index] ?? ticks[0] ?? (undoBar.hidden ? pane : undoButton)).focus({ preventScroll: true });
    }
    if (!saved) showMessage(homeMessage, 'Kayıt değişti. Tekrar deneyin.');
  } catch {
    showMessage(homeMessage, 'Kayıt güncellenemedi.');
  } finally {
    ticking.delete(taskId);
  }
}

async function toggleCardStatus(button, note) {
  if (button.disabled) return;
  const restoreFocus = document.activeElement === button;
  button.disabled = true;
  showMessage(homeMessage, '');
  const changed = { ...note, ...statusFields(note, nextStatus(note.status)), updatedAt: nextUpdatedAt(note.updatedAt) };
  const source = button.closest('ul');
  try {
    const updated = await db.updateNote(note, changed);
    if (updated) scheduleSync();
    await refreshNote(note.id);
    if (restoreFocus && document.activeElement === document.body && !home.hidden && activeFeed().contains(source)) {
      const replacement = findCard(source, '.card-status', note.id);
      (replacement ?? activeFeed()).focus({ preventScroll: true });
    }
    if (!updated) showMessage(homeMessage, 'Kayıt değişti. Tekrar deneyin.');
  } catch {
    showMessage(homeMessage, 'Durum kaydedilemedi.');
  } finally {
    button.disabled = false;
  }
}

// Gruplar takvimdir: yalnız tarihli kayıtlar bir takvime bağlanır.
function openGroup(group) {
  if (!ready || groupBusy) return;
  editingGroup = group;
  groupName.value = group?.name ?? '';
  groupName.setCustomValidity('');
  groupForm.elements.color.value = group ? normalizeGroupColor(group.color) : groupColors[0];
  byId('group-dialog-title').textContent = group ? 'Takvimi düzenle' : 'Yeni takvim';
  groupForm.querySelector('label[for="group-name"]').textContent = 'Takvim adı';
  byId('group-colors').setAttribute('aria-label', 'Takvim rengi');
  byId('group-delete-title').textContent = 'Takvim silinsin mi?';
  groupDelete.title = 'Takvimi sil';
  groupDelete.setAttribute('aria-label', groupDelete.title);
  groupDelete.hidden = !group;
  showMessage(groupMessage, '');
  groupDialog.returnValue = '';
  groupDialog.showModal();
}

async function changeGroup(action, focusId, errorMessage) {
  if (groupBusy) return;
  groupBusy = true;
  const controls = [...groupForm.querySelectorAll('button, input')];
  for (const input of controls) input.disabled = true;
  showMessage(groupMessage, '');
  try {
    await action();
    scheduleSync();
    await refreshGroups();
    mods.calendar?.invalidate();
    drawNotes(true);
    drawTodayNotes();
    groupDialog.close(focusId ?? '');
  } catch {
    showMessage(groupMessage, errorMessage);
  } finally {
    groupBusy = false;
    for (const input of controls) input.disabled = false;
  }
}

function submitGroup(event) {
  event.preventDefault();
  if (groupBusy) return;
  const name = groupName.value.trim();
  if (!name) {
    groupName.setCustomValidity('Takvim adı yazın.');
    groupName.reportValidity();
    return;
  }
  const now = new Date().toISOString();
  const group = {
    id: editingGroup?.id ?? crypto.randomUUID(),
    name,
    color: groupForm.elements.color.value,
    createdAt: editingGroup?.createdAt ?? now,
    updatedAt: now,
  };
  changeGroup(() => db.putGroup(group), group.id, 'Takvim kaydedilemedi.');
}

async function removeGroup(group) {
  const detached = await db.deleteGroup(group.id);
  const changed = new Map(detached.map((note) => [note.id, note]));
  notes = notes.map((note) => changed.get(note.id) ?? note);
  noteVersion++;
  offerUndo({ group, detached });
}

async function checkRoutine(button) {
  const date = button.dataset.date;
  const view = routineDetail.contains(button) ? mods.routines?.session : null;
  const id = view?.routine.id ?? button.dataset.checkRoutine;
  syncDay();
  if (!id || (view ? date > day : date !== day) || checkingRoutines.has(id)) return;
  checkingRoutines.add(id);
  const restoreFocus = document.activeElement === button;
  const section = button.parentElement;
  const message = view ? byId('routine-detail-message') : homeMessage;
  showMessage(message, '');
  try {
    const checked = await db.toggleCheck(id, date);
    scheduleSync();
    checks = checks.filter(check => check.routineId !== id || check.date !== date);
    if (checked) checks.push({ routineId: id, date });
    const open = mods.routines?.session;
    if (open?.routine.id === id && open.dates) {
      if (checked) open.dates.add(date);
      else open.dates.delete(date);
      mods.routines.draw();
      if (restoreFocus && open === view && document.activeElement === document.body) {
        section.querySelector('[data-date="' + date + '"]')?.focus({ preventScroll: true });
      }
    }
    mods.calendar?.invalidate();
    drawTodayRoutines();
    if (restoreFocus && document.activeElement === document.body && !todayFeed.hidden && !home.hidden) {
      const row = Array.from(todayRoutines.querySelectorAll('[data-check-routine]'))
        .find((item) => item.dataset.checkRoutine === id);
      (row ?? todayFeed).focus({ preventScroll: true });
    }
  } catch {
    showMessage(message, 'Rutin işaretlenemedi.');
  } finally {
    checkingRoutines.delete(id);
  }
}

async function restoreDeleted() {
  if (!pendingUndo || undoButton.disabled) return;
  const item = pendingUndo;
  const restoredAt = stamp => nextUpdatedAt(stamp > item.offeredAt ? stamp : item.offeredAt);
  undoButton.disabled = true;
  clearTimeout(undoTimer);
  try {
    if (item.routine) {
      const { routine, checks } = item.routine;
      await db.restoreRoutine({
        routine: { ...routine, updatedAt: restoredAt(routine.updatedAt) },
        checks: checks.map(check => ({ ...check, checkedAt: restoredAt(check.checkedAt) })),
      });
      scheduleSync();
      await refreshRoutines();
      announce('Rutin geri yüklendi.');
    } else if (item.alarm) {
      await db.putAlarm({ ...item.alarm, updatedAt: restoredAt(item.alarm.updatedAt) });
      scheduleSync();
      await refreshAlarms();
      announce('Hatırlatıcı geri yüklendi.');
    } else if (item.change) {
      const { before, created, written } = item.change;
      const undone = await db.undoChange(before, created, written);
      scheduleSync();
      for (const id of [before?.id, created]) if (id) await refreshNote(id);
      announce(undone ? 'Geri alındı.' : 'Kayıt yeniden değişti, geri alınmadı.');
    } else if (item.group) {
      await db.mergeGroups([{ ...item.group, updatedAt: restoredAt(item.group.updatedAt) }]);
      scheduleSync();
      await Promise.all(item.detached.map((note) => db.updateNote(note, {
        ...note, groupId: item.group.id, updatedAt: nextUpdatedAt(note.updatedAt),
      })));
      scheduleSync();
      await refreshGroups();
      await refresh();
      announce('Takvim geri yüklendi.');
    } else {
      const restored = await db.addIfMissing({ ...item.note, updatedAt: restoredAt(item.note.updatedAt) });
      if (restored) scheduleSync();
      await refreshNote(item.note.id);
      announce(restored ? 'Kayıt geri yüklendi.' : 'Kayıt zaten arşivde.');
    }
    if (pendingUndo === item) {
      const pane = activeFeed();
      let replacement;
      if (item.note) {
        replacement = findCard(pane, '.card', item.note.id);
        if (home.dataset.tab === 'library') replacement?.scrollIntoView({ block: 'nearest' });
      }
      if (item.group && pane === feed) {
        replacement = Array.from(filters.querySelectorAll('[data-group]'))
          .find((button) => button.dataset.group === item.group.id);
      }
      if (item.routine) {
        replacement = Array.from(pane.querySelectorAll('[data-check-routine]'))
          .find((button) => button.dataset.checkRoutine === item.routine.routine.id);
      }
      clearUndo();
      (replacement ?? pane).focus({ preventScroll: true });
    }
  } catch {
    showMessage(homeMessage, 'Kayıt geri yüklenemedi.');
    if (pendingUndo === item) undoTimer = setTimeout(clearUndo, 5200);
  } finally {
    undoButton.disabled = false;
  }
}

function exportNotes() {
  loadModule('backup').then(mod => mod.exportNotes())
    .catch(() => showMessage(lazyContext.homeMessage, 'Yedek dışa aktarılamadı.'));
}

function importNotes() {
  const file = importFile.files[0];
  if (!file) return;
  importFile.value = '';
  loadModule('backup').then(mod => mod.importNotes(file))
    .catch(() => showMessage(lazyContext.homeMessage, 'Yedek içe aktarılamadı.'));
}

async function changeReminder(button) {
  const note = notes.find(item => item.id === button.dataset.id);
  if (!note || button.getAttribute('aria-disabled') === 'true') return;
  const controls = button.parentElement.querySelectorAll('button');
  controls.forEach(control => {
    control.setAttribute('aria-disabled', 'true');
    control.disabled = control !== document.activeElement;
  });
  try {
    const changed = button.matches('.reminder-done') ? { ...note, remindDone: true } : snoozeTomorrow(note);
    const saved = await db.updateNote(note, { ...changed, updatedAt: nextUpdatedAt(note.updatedAt) });
    if (saved) scheduleSync();
    await refreshNote(note.id);
    if (!saved) showMessage(homeMessage, 'Kayıt değişti. Tekrar deneyin.');
  } catch {
    showMessage(homeMessage, 'Hatırlatma kaydedilemedi.');
  } finally {
    controls.forEach(control => {
      control.removeAttribute('aria-disabled');
      control.disabled = false;
    });
  }
}

function attachEvents() {
  calendarTab.addEventListener('click', () => openCalendar());
  async function openCalendar(date) {
    const from = home.dataset.tab;
    try {
      await loadView('calendar');
      calReady = true;
    } catch {
      showMessage(homeMessage, 'Takvim yüklenemedi.');
      return;
    }
    // The user moved elsewhere while the module was loading.
    if (home.dataset.tab !== from && home.dataset.tab !== 'calendar') return;
    if (home.dataset.tab !== 'calendar') navigateTab('calendar');
    if (date) mods.calendar.showPlace({ view: 'day', day: date });
  }
  lazyContext.openDay = openCalendar;
  byId('due-reminders').addEventListener('click', event => {
    const button = event.target.closest('.reminder-done, .reminder-snooze');
    if (button) changeReminder(button);
  });
  todayTab.addEventListener('click', () => navigateTab('today'));
  archiveTab.addEventListener('click', () => navigateTab('archive'));
  libraryTab.addEventListener('click', () => navigateTab('library'));
  captureCalendar.addEventListener('click', () => toggleCaptureCalendars(captureCalendars.hidden));
  captureCalendars.addEventListener('click', (event) => {
    const option = event.target.closest('[data-calendar]');
    if (!option) return;
    rememberCaptureGroup(option.dataset.calendar || null);
    drawCaptureCalendar();
    toggleCaptureCalendars(false);
    capture.focus({ preventScroll: true });
  });
  captureKind?.addEventListener('click', (event) => {
    const button = event.target.closest('[data-task]');
    if (!button) return;
    captureTask = Boolean(button.dataset.task);
    drawCaptureKind();
    capture.focus({ preventScroll: true });
  });
  // Takvimde boş saate dokununca açılan hızlı satır durur; + onu kapatır.
  captureToggle.addEventListener('click', () => {
    if (!captureForm.hidden) return toggleCapture(false);
    void openNew(undefined, calendarFeed.hidden ? {} : { date: mods.calendar?.currentDay() ?? day });
  });
  byId('capture-more')?.addEventListener('click', () => {
    const planned = quick?.on ? quick : null;
    const over = { date: captureDay ?? day, event: captureEvent, endDate: typeof captureDated === 'string' ? captureDated : null,
      title: capture.value.trim(), task: captureTask ? [] : null, ...(planned && { title: planned.title, date: planned.date, event: planned.event, repeat: planned.repeat, endDate: null }) };
    capture.value = '';
    void openNew('plan', over);
  });
  captureForm.addEventListener('submit', submitCapture);
  capture.addEventListener('input', () => { resizeCapture(); suggestQuick(); });
  quickButton?.addEventListener('click', () => {
    quick.on = !quick.on;
    suggestQuick();
    capture.focus({ preventScroll: true });
  });
  capture.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || event.shiftKey || event.isComposing || event.keyCode === 229) return;
    event.preventDefault();
    if (!send.disabled) captureForm.requestSubmit();
  });
  searchToggle.addEventListener('click', () => toggleSearch(byId('search-row').hidden));
  search.addEventListener('input', () => {
    clearTimeout(searchTimer);
    if (sharedOpen) return mods.friends.search(search.value);
    if (!search.value) drawNotes(true);
    else searchTimer = setTimeout(() => { searchTimer = undefined; drawNotes(true); }, 135);
  });
  search.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.isComposing && !sharedOpen) drawNotes(true);
  });
  groupForm.addEventListener('submit', submitGroup);
  groupName.addEventListener('input', () => groupName.setCustomValidity(''));
  byId('group-cancel').addEventListener('click', () => groupDialog.close());
  groupDialog.addEventListener('cancel', (event) => {
    if (groupBusy) event.preventDefault();
  });
  groupDialog.addEventListener('close', () => {
    if (pendingUndo?.group && pendingUndo.group.id === editingGroup?.id) undoButton.focus();
    editingGroup = undefined;
  });
  groupDelete.addEventListener('click', () => {
    groupDeleteDialog.returnValue = 'cancel';
    groupDeleteDialog.showModal();
  });
  groupDeleteDialog.addEventListener('close', () => {
    if (editingGroup && groupDeleteDialog.returnValue === 'delete') {
      const group = editingGroup;
      changeGroup(() => removeGroup(group), undefined, 'Takvim silinemedi.');
    }
  });
  statusChip.addEventListener('click', () => {
    const from = { filter, status: statusFilter };
    statusFilter = statusFilter === 'done' ? null : nextStatus(statusFilter);
    syncStatusChip();
    drawNotes(true);
    step('notitaList', from, { filter, status: statusFilter });
  });
  byId('shared-lists')?.addEventListener('click', (event) => {
    const shared = event.target.closest('button');
    if (!shared || !ready || shared.dataset.list === sharedOpen) return;
    showMessage(homeMessage, '');
    writePlace();
    if (shared.dataset.list) openShared({ view: 'list', id: shared.dataset.list });
    else loadView('friends').then((mod) => mod.newList()).catch(() => showMessage(homeMessage, 'Açılamadı.'));
  });
  filters.addEventListener('click', (event) => {
    if (event.target.closest('.sort-chip')) {
      return openSort(() => {
        drawFilters();
        drawNotes(true);
        if (sharedOpen) mods.friends.search(search.value);
        filters.querySelector('.sort-chip')?.focus({ preventScroll: true });
      });
    }
    const manager = event.target.closest('[data-manage-kinds]');
    if (manager) return openKinds(manager, undefined, listTab === 'archive' ? 'notes' : 'library');
    const button = event.target.closest('button');
    if (!button?.dataset.kind || !ready) return;
    if (sharedOpen) {
      // Türe dokunmak listeden kendi kitaplığıma döndürür.
      history.replaceState({ notitaTab: 'library' }, '');
      mods.friends.close();
    }
    const from = { filter, status: statusFilter };
    filter = button.dataset.kind;
    selectChip(filters, filter);
    syncStatusChip();
    drawNotes(true);
    step('notitaList', from, { filter, status: statusFilter });
  });
  menuToggle.addEventListener('click', () => toggleMenu(menu.hidden));
  themeToggle.addEventListener('click', () => {
    applyTheme(document.documentElement.dataset.theme !== 'dark');
  });
  byId('settings-menu')?.addEventListener('click', () => {
    if (!ready) return;
    toggleMenu(false);
    showMessage(homeMessage, '');
    writePlace();
    history.pushState({ ...history.state, notitaTab: home.dataset.tab, notitaSettings: true }, '');
    syncRoute();
  });
  byId('profile-open')?.addEventListener('click', () => byId('settings-menu').click());
  byId('profile-name')?.addEventListener('change', renameProfile);
  byId('profile-name')?.addEventListener('keydown', (event) => { if (event.key === 'Enter' && !event.isComposing) event.currentTarget.blur(); });
  byId('profile-photo')?.addEventListener('click', () => byId('profile-file').click());
  byId('profile-clear')?.addEventListener('click', () => {
    changeProfile({ photo: null });
    byId('profile-photo').focus();
  });
  byId('profile-file')?.addEventListener('change', async ({ currentTarget }) => {
    const [file] = currentTarget.files;
    currentTarget.value = '';
    if (!file) return;
    showMessage(byId('settings-message'), '');
    try { changeProfile({ photo: await photoFromFile(file) }); }
    catch { showMessage(byId('settings-message'), 'Bu fotoğraf açılamadı. JPG ya da PNG dene.'); }
  });
  byId('settings-back')?.addEventListener('click', () => history.back());
  const openRoutines = () => {
    if (!ready) return;
    loadView('routines').then(mod => mod.openManager()).catch(() => {});
  };
  byId('alarms-menu').addEventListener('click', () => {
    if (!ready) return;
    toggleMenu(false, true);
    loadView('alarms').then(mod => mod.open()).catch(() => showMessage(homeMessage, 'Hatırlatıcılar açılamadı.'));
  });
  byId('friends-open')?.addEventListener('click', () => {
    if (!ready) return;
    showMessage(homeMessage, '');
    writePlace();
    history.pushState({ notitaTab: 'library', notitaFriends: { view: 'home' } }, '');
    syncRoute();
  });
  byId('pick-open')?.addEventListener('click', () => { if (sharedOpen) mods.friends.pickFromList(); else if (ready) void openPick(); });
  byId('routines-menu').addEventListener('click', openRoutines);
  byId('manage-routines').addEventListener('click', openRoutines);
  byId('sort-inbox')?.addEventListener('click', () => {
    if (!ready) return;
    loadView('inbox').then(mod => mod.open()).catch(() => showMessage(homeMessage, 'Açılamadı.'));
  });
  todayRoutines.addEventListener('click', (event) => {
    const button = event.target.closest('[data-check-routine]');
    if (button) checkRoutine(button);
    const name = event.target.closest('[data-open-routine]');
    if (name && ready) {
      history.pushState({ notitaTab: 'today', notitaRoutineId: name.dataset.openRoutine }, '');
      syncRoute();
    }
  });
  document.addEventListener('click', (event) => {
    if (!menu.hidden && !event.target.closest('.menu-anchor')) toggleMenu(false);
  });
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || document.querySelector('dialog[open]')) return;
    if (!menu.hidden) toggleMenu(false, true);
    else if (settingsOpen() || (byId('friends') && !byId('friends').hidden)) history.back();
    else if (!detail.hidden || !routineDetail.hidden) closeDetail();
    else if (!captureForm.hidden) {
      toggleCapture(false);
      captureToggle.focus();
    } else if (!feed.hidden && !byId('search-row').hidden) toggleSearch(false);
  });
  byId('export').addEventListener('click', exportNotes);
  byId('import').addEventListener('click', () => importFile.click());
  syncConnect.addEventListener('click', () => mods.sync?.connect());
  syncNow.addEventListener('click', () => mods.sync?.syncNow());
  syncOff.addEventListener('click', () => mods.sync?.disconnect());
  importFile.addEventListener('change', importNotes);
  home.addEventListener('click', (event) => {
    const tick = event.target.closest('button.task-tick');
    if (tick) return void tickTask(tick);
    const statusButton = event.target.closest('.card-status');
    if (statusButton) {
      const note = notes.find((item) => item.id === statusButton.dataset.id);
      if (note) toggleCardStatus(statusButton, note);
      return;
    }
    const card = event.target.closest('.card');
    const note = card && notes.find((item) => item.id === card.dataset.id);
    if (!note) return;
    previousCard = { id: note.id, list: card.closest('ul') };
    writePlace();
    history.pushState({ notitaTab: home.dataset.tab, notitaNoteId: note.id, notitaOccurrence: card.dataset.occurrence }, '');
    if (card.classList.contains('poster-card')) syncRouteWithMotion(note.id, true);
    else syncRoute();
  });
  window.addEventListener('popstate', () => {
    clearTimeout(placeTimer);
    pendingPlace = null;
    const work = !detail.hidden && home.dataset.tab === 'library' && mods.editor?.session?.original;
    if (work && !history.state?.notitaFriends && !mods.editor.session.item && isMedia(work.kind) && routeTab(history.state) === 'library' && !history.state?.notitaNoteId) syncRouteWithMotion(work.id, false);
    else syncRoute();
  });
  window.addEventListener('online', () => { if (ready) warmCovers(); });
  document.addEventListener('visibilitychange', () => {
    syncTodayClock(lazyContext);
    if (!document.hidden && ready) warmCovers();
    const previousDay = day;
    syncDay();
    if (!document.hidden && previousDay === day && !calendarFeed.hidden) mods.calendar?.restore();
  });
  undoButton.addEventListener('click', restoreDeleted);
}

async function init() {
  setupIcons();
  drawProfile();
  themeToggle.setAttribute('aria-pressed', String(document.documentElement.dataset.theme === 'dark'));
  statusChip.type = 'button';
  statusChip.className = 'chip status-chip';
  applyListView(listTab);
  renderGroupColors(byId('group-colors'));
  attachEvents();
  attachViewport();
  const route = history.state;
  setTab(routeTab(route));
  syncDay();
  try {
    // v45'in Notlar grup süzgeci kalktı; eski seçim anahtarları temizlenir.
    localStorage.removeItem('notita-note-group');
    captureGroup = localStorage.getItem(captureGroupKey);
    localStorage.removeItem('notita-group-filter');
  } catch {
    // Depolama yoksa silinecek bir seçim de yoktur.
  }
  try {
    await refreshKinds();
    await refreshGroups();
    try {
      await receiveShare();
    } catch {
      showMessage(homeMessage, 'Paylaşılan kayıt eklenemedi.');
    }
    await Promise.all([refresh(true), refreshRoutines(), refreshAlarms()]);
    ready = true;
    syncDay();
    mods.calendar?.draw();
    syncRoute();
    forgetGoogle();
    if (isNative) startNative().catch((error) => console.warn('Uygulama özellikleri açılamadı.', error));
    if (friendsJoined()) whenIdle(() => { libraryChanged(0); refreshFriends(); });
    if (syncEnabled()) whenIdle(() => loadModule('sync').then(mod => { watchSync(mod); return mod.syncNow(); }).then(() => libraryChanged(0)).catch(() => {}));
    // Düzenleyici sık açılır: yükleme tamamlandıktan sonra boşta önceden getirilir.
    const warm = () => setTimeout(() => whenIdle(() => loadModule('editor').catch(() => {})), 1500);
    if (document.readyState === 'complete') warm();
    else addEventListener('load', warm, { once: true });
    if (isListTab(home.dataset.tab) && !home.hidden) byId(home.dataset.tab + '-tab').focus({ preventScroll: true });
  } catch (error) {
    showMessage(homeMessage, error?.code === 'blocked' ? error.message : 'Arşiv açılamadı.');
  } finally {
    feed.setAttribute('aria-busy', 'false');
    todayFeed.setAttribute('aria-busy', 'false');
    resizeCapture();
  }
}

init();

const local = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
if (!isNative && 'serviceWorker' in navigator && (location.protocol === 'https:' || (location.protocol === 'http:' && local))) {
  navigator.serviceWorker.register('./sw.js').catch((error) => {
    console.warn('Çevrimdışı kullanım hazırlanamadı.', error);
  });
}

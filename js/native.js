/* Android uygulaması (Capacitor): bildirim, paylaşım, geri tuşu, sistem çubukları ve yazdırma.
   Tarayıcıda hiç yüklenmez; app.js yalnız uygulamanın içinde çağırır. */
import { planAlarms, planAlerts } from './alerts.js?v=51';

const plugins = () => globalThis.Capacitor.Plugins;
const storeKey = 'notita.alerts';
let ctx;
let fresh = true;
let timer;
let working = Promise.resolve();

function saved() {
  try { return JSON.parse(localStorage.getItem(storeKey)) || {}; }
  catch { return {}; }
}

export async function alertState() {
  const { display } = await plugins().LocalNotifications.checkPermissions();
  return display === 'denied' ? 'denied' : 'ready';
}

async function allowed() {
  const local = plugins().LocalNotifications;
  let { display } = await local.checkPermissions();
  if (display.startsWith('prompt')) ({ display } = await local.requestPermissions());
  return display === 'granted';
}

// Kurulu bildirimleri kayıtlarla eşitler; yalnız değişenlere dokunur.
async function syncAlerts() {
  const local = plugins().LocalNotifications;
  const now = new Date();
  const notes = ctx.notes();
  const alerts = planAlerts(notes, now);
  const old = saved();
  const alarms = planAlarms(ctx.alarms());
  const wanted = new Map([...alerts, ...alarms].map(alert => [String(alert.id), alert]));
  const open = new Set(notes.filter(note => note.remindAt && !note.remindDone).map(note => note.id));
  const kept = {};
  const gone = [];
  for (const [id, alert] of Object.entries(old)) {
    // Çalmış ama tamamlanmamış hatırlatma bildirim çubuğunda kalır.
    if (wanted.has(id) || (alert.at <= +now && open.has(alert.noteId))) kept[id] = alert;
    else gone.push(Number(id));
  }
  if (gone.length) {
    await local.cancel({ notifications: gone.map(id => ({ id })) });
    await local.removeDeliveredNotificationsById({ ids: gone });
  }
  // Açılışta hepsi yeniden kurulur: uygulama zorla durdurulduysa ya da veri başka telefondan geldiyse alarmlar silinmiştir.
  const added = alerts.filter(alert => fresh || !old[alert.id]);
  // Yinelenen hatırlatıcı bildirim çubuğunda duruyorsa zaten kuruludur; yeniden kurmak bildirimi siler.
  const shown = fresh && alarms.length
    ? new Set((await local.getDeliveredNotifications()).notifications.map(item => item.id)) : new Set();
  added.push(...alarms.filter(alarm => !old[alarm.id] || (fresh && !shown.has(alarm.id))));
  if (added.length && await allowed()) {
    await local.schedule({ notifications: added.map(({ id, noteId, alarmId, at, on, title, body }) => (alarmId
      ? { id, title, body, channelId: 'alarm', schedule: { on, allowWhileIdle: true }, extra: { alarmId } }
      : { id, title, body, channelId: 'hatirlatma', schedule: { at: at.toISOString(), allowWhileIdle: true }, extra: { noteId } })) });
    for (const { id, noteId, alarmId, at } of added) kept[id] = alarmId ? { alarmId } : { noteId, at: +at };
    fresh = false;
  } else if (added.length) {
    for (const { id } of added) delete kept[id];
  }
  localStorage.setItem(storeKey, JSON.stringify(kept));
}

export function notesChanged() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    working = working.then(syncAlerts).catch(error => console.warn('Bildirimler kurulamadı.', error));
  }, 800);
}

function syncTheme() {
  const dark = document.documentElement.dataset.theme === 'dark';
  plugins().SystemBars.setStyle({ style: dark ? 'DARK' : 'LIGHT' });
  plugins().Notita.setTheme({ dark });
}

function closeDialog(dialog) {
  if (dialog.requestClose) dialog.requestClose();
  else if (dialog.dispatchEvent(new Event('cancel', { cancelable: true }))) dialog.close();
}

// Geri: önce açık pencere, sonra menü ya da yazma çubuğu, sonra önceki ekran; en başta uygulama arkaya geçer.
function goBack({ canGoBack }) {
  const dialogs = document.querySelectorAll('dialog[open]');
  if (dialogs.length) return closeDialog(dialogs[dialogs.length - 1]);
  if (ctx.closeOverlay()) return;
  if (canGoBack) history.back();
  else plugins().App.minimizeApp();
}

async function takeShare() {
  const { title = '', text = '' } = await plugins().Notita.takeShare();
  if (title || text) await ctx.addShare(new URLSearchParams({ title, text }));
}

export async function init(context) {
  ctx = context;
  const { App, LocalNotifications, Notita } = plugins();
  window.print = () => Notita.print();
  syncTheme();
  new MutationObserver(syncTheme).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  App.addListener('backButton', goBack);
  Notita.addListener('share', () => takeShare().catch(() => ctx.showMessage('Paylaşılan kayıt eklenemedi.')));
  LocalNotifications.addListener('localNotificationActionPerformed', ({ notification }) => {
    const id = notification?.extra?.noteId;
    if (id) ctx.showNote(id);
  });
  await LocalNotifications.createChannel({ id: 'hatirlatma', name: 'Hatırlatmalar', importance: 4, visibility: 0, vibration: true });
  await LocalNotifications.createChannel({ id: 'alarm', name: 'İlaç, takviye ve mini alarmlar', importance: 4, visibility: 0, vibration: true });
  await takeShare().catch(() => ctx.showMessage('Paylaşılan kayıt eklenemedi.'));
  notesChanged();
}

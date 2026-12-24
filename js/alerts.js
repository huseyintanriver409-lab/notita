// Telefon bildirimlerinin planı: hangi hatırlatma ne zaman çalacak (saf mantık).
import { addDays, todayKey } from './dates.js?v=44';
import { reminderAt } from './recurrence.js?v=44';
import { isTask, isTaskDone } from './task.js?v=44';

const perNote = 30;
const dayOnly = 'T09:00'; // Saatsiz hatırlatma sabah 9'da bildirilir.
const shortDay = new Intl.DateTimeFormat('tr-TR', { day: 'numeric', month: 'long', timeZone: 'UTC' });

function hash(text) {
  let value = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) value = Math.imul(value ^ text.charCodeAt(i), 0x01000193);
  return value & 0x7fffffff || 1;
}

function describe(note, at) {
  const parts = [];
  if (note.event) {
    const start = new Date(+at + (note.remindBefore ?? 0) * 60000);
    const day = note.remindBefore == null ? note.date : todayKey(start);
    const today = todayKey(at);
    if (day && day !== today) parts.push(day === addDays(today, 1) ? 'Yarın' : shortDay.format(new Date(day + 'T00:00:00Z')));
    parts.push(`${note.event.start}–${note.event.end}`);
  }
  if (note.location) parts.push(note.location);
  return parts.join(' · ');
}

// Hatırlatıcılar her gün (ya da seçili günlerde) kendiliğinden yinelenir: telefon yeniden kurar, uygulamanın açılması gerekmez.
export function planAlarms(alarms, limit = 150) {
  const plan = [];
  for (const { id, name, times, days, on, removed } of alarms) {
    if (!on || removed) continue;
    for (const time of times) {
      const [hour, minute] = time.split(':').map(Number);
      for (const day of days.length === 7 ? [null] : days) {
        plan.push({ id: hash(['alarm', id, day ?? '*', time, name].join('\n')), alarmId: id, title: name, body: time,
          on: { ...(day !== null && { weekday: day + 1 }), hour, minute } }); // 1: pazar
      }
    }
  }
  return plan.slice(0, limit);
}

export function planAlerts(notes, now = new Date(), limit = 300) {
  const alerts = [];
  for (const note of notes) {
    if (!note.remindAt || note.remindDone) continue;
    const add = at => {
      const title = note.title || 'Hatırlatma';
      const body = describe(note, at);
      alerts.push({ id: hash([note.id, +at, title, body].join('\n')), noteId: note.id, at, title, body });
    };
    const first = new Date(note.remindAt.length === 10 ? note.remindAt + dayOnly : note.remindAt);
    // Eskiden hesaplanmış hatırlatma tiklenen güne ait olabilir: oluşum günü = hatırlatma + remindBefore.
    const done = isTask(note) && (!note.repeat || Number.isInteger(note.remindBefore))
      && isTaskDone(note, note.repeat ? todayKey(new Date(+first + note.remindBefore * 60000)) : note.date);
    if (first > now && !done) add(first);
    if (!note.repeat || !Number.isInteger(note.remindBefore)) continue;
    // Uygulama uzun süre açılmasa da serinin sonraki günleri bildirilir.
    let cursor = new Date(Math.max(+first, +now) + 60000);
    for (let i = 1; i < perNote; i++) {
      const next = reminderAt(note, cursor);
      if (!next) break;
      const at = new Date(next);
      add(at);
      cursor = new Date(+at + 60000);
    }
  }
  return alerts.sort((a, b) => a.at - b.at).slice(0, limit);
}

// Görev alanı (note.task): null = görev değil, [] = açık görev, ['2026-12-23'] = tiklenen oluşumların başlangıç günleri.
import { isValidDateKey } from './dates.js?v=47';

export function normalizeTask(task, date, repeat) {
  if (!Array.isArray(task) || !isValidDateKey(date)) return null;
  const days = [...new Set(task.filter(isValidDateKey))].sort();
  // Tekil kayıtta yalnız kendi günü sayılır: alanı bilmeyen eski istemci seriden ayırdığı güne bütün tikleri kopyalar,
  // yapılmamış iş yapılmış görünmesin.
  return repeat ? days : days.filter(day => day === date);
}

export const isTask = note => Array.isArray(note?.task);

// date: oluşumun başlangıç günü (çok günlü kayıtta ilk gün).
export function isTaskDone(note, date) {
  return isTask(note) && note.task.includes(date);
}

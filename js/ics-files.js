import * as db from './db.js?v=33';
import { isValidDateKey, todayKey } from './model.js?v=33';
import { fromIcs, toIcs } from './ics.js?v=33';

export function exportIcs(ctx) {
  const notes = ctx.notes().filter(note => isValidDateKey(note.date));
  if (!notes.length) return 'Tarihli kayıt yok.';
  const href = URL.createObjectURL(new Blob([toIcs(notes, [...ctx.groups().values()])], { type: 'text/calendar' }));
  const link = document.createElement('a');
  link.href = href;
  link.download = `notita-${todayKey()}.ics`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(href), 15_000);
  return `${notes.length} kayıt dışa aktarıldı.`;
}

export async function importIcs(ctx, file) {
  let found;
  try { found = fromIcs(await file.text()); }
  catch (error) { return error.message; }
  const known = new Set(ctx.notes().flatMap(note => [note.id, note.icsUid, note.id + '@notita']));
  const fresh = found.notes.filter(note => !known.has(note.id) && !known.has(note.icsUid));
  // Aynı adlı grup varsa yeni grup açılmaz.
  const names = new Map([...ctx.groups().values()].map(group => [group.name.toLocaleLowerCase('tr'), group.id]));
  const groupIds = new Map(found.groups.map(group => [group.id, names.get(group.name.toLocaleLowerCase('tr')) ?? group.id]));
  const used = new Set(fresh.map(note => note.groupId));
  for (const group of found.groups) if (groupIds.get(group.id) === group.id && used.has(group.id)) await db.putGroup(group);
  for (const note of fresh) await db.addIfMissing({ ...note, groupId: groupIds.get(note.groupId) ?? null });
  if (fresh.length) {
    ctx.scheduleSync();
    await ctx.reloadAll();
  }
  const same = found.notes.length - fresh.length;
  return [`${fresh.length} etkinlik eklendi.`, same && `${same} tanesi zaten vardı.`,
    found.simplified && `${found.simplified} tekrar kuralı desteklenmiyor, yalnız ilk günü alındı.`,
    found.skipped && `${found.skipped} kayıt atlandı.`].filter(Boolean).join(' ');
}

import * as db from './db.js?v=39';
import { isValidDateKey, todayKey } from './model.js?v=39';
import { fromIcs, toIcs } from './ics.js?v=39';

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
  const existing = ctx.groups();
  const names = new Map([...existing.values()]
    .map(group => [group.name.toLocaleLowerCase('tr'), group.id]));
  const groupIds = new Map();
  const used = new Set(fresh.map(note => note.groupId));
  for (const group of found.groups) {
    if (!used.has(group.id)) continue;
    const name = group.name.toLocaleLowerCase('tr');
    if (!names.has(name)) {
      const id = existing.has(group.id) ? crypto.randomUUID() : group.id;
      await db.putGroup({ ...group, id });
      names.set(name, id);
    }
    groupIds.set(group.id, names.get(name));
  }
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

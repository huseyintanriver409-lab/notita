import * as db from './db.js?v=41';
import { nextUpdatedAt } from './model.js?v=41';
import { splitOccurrence } from './recurrence.js?v=41';
import { element } from './ui.js?v=41';

let dialog;

// Tekrarlı kayıtta değişikliğin neyi kapsadığını sorar; vazgeçilirse null.
export function askScope(title, { single = true } = {}) {
  if (!dialog) {
    dialog = element('dialog');
    dialog.id = 'scope-dialog';
    dialog.setAttribute('aria-labelledby', 'scope-title');
    dialog.innerHTML = `<form method="dialog" class="dialog-content"><h2 id="scope-title"></h2><div class="scope-options">
      <button value="this">Yalnız bu</button><button value="following">Bu ve sonrakiler</button><button value="all">Tümü</button>
      </div><div class="dialog-actions"><button value="cancel">İptal</button></div></form>`;
    document.body.append(dialog);
  }
  dialog.querySelector('h2').textContent = title;
  const only = dialog.querySelector('[value="this"]');
  only.hidden = !single;
  dialog.returnValue = 'cancel';
  dialog.showModal();
  (single ? only : dialog.querySelector('[value="following"]')).focus();
  return new Promise(resolve => {
    dialog.addEventListener('close', () => {
      const value = dialog.returnValue;
      resolve(['this', 'following', 'all'].includes(value) ? value : null);
    }, { once: true });
  });
}

// Kaydın bir gününü yeni kayıt olarak kopyalar; tekrar kuralı kopyaya geçmez.
export async function copy(ctx, note, changes) {
  const now = new Date().toISOString();
  const row = { ...note, ...changes, id: crypto.randomUUID(), repeat: null, icsUid: null, remindAt: null, remindDone: false, createdAt: now, updatedAt: now };
  await db.addIfMissing(row);
  ctx.scheduleSync();
  await ctx.refreshNote(row.id);
  ctx.offerUndo({ change: { before: null, created: row.id }, label: 'Kopyalandı' });
  ctx.announce('Kopyalandı');
  return row;
}

// Kaydı ya da serinin bir bölümünü değiştirir; changes null ise siler.
// Dönen: null (vazgeçildi), false (kayıt bu arada değişti) veya etkilenen kayıtlar.
export async function change(ctx, note, date, changes, { title = 'Tekrarlanan etkinlik', label = 'Taşındı', single = true, undo = true } = {}) {
  const scope = note.repeat ? await askScope(title, { single }) : 'all';
  if (!scope) return null;
  const result = note.date ? splitOccurrence(note, date, scope, changes)
    : { update: { ...note, ...changes, updatedAt: nextUpdatedAt(note.updatedAt) }, create: null, remove: null };
  if (!result.update && !result.create && !result.remove) return false;
  if (!await db.applyChange(note, result)) {
    await ctx.refreshNote(note.id);
    return false;
  }
  ctx.scheduleSync();
  for (const id of [note.id, result.create?.id]) if (id) await ctx.refreshNote(id);
  if (undo) ctx.offerUndo({ change: { before: note, created: result.create?.id ?? null, written: result.update?.updatedAt ?? null }, label });
  ctx.announce(label);
  return result;
}

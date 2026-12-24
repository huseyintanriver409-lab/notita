import { validId, normalizeKind } from './kinds.js?v=50';
import { normalizeAlarms } from './alarms.js?v=50';
import * as db from './db.js?v=50';
import { saveFile } from './files.js?v=50';
import {
  calendarFields, detectNote, isValidDateKey, kinds, isMedia, normalizeDays, normalizeGroupColor, normalizeUrl, noteProgress, noteScore,
  normalizeCover, sourceFor, urlDomain, validReminder,
} from './model.js?v=50';
import { showMessage } from './ui.js?v=50';

let ctx;

export function init(context) {
  ctx = context;
}

const weekdays = [0, 1, 2, 3, 4, 5, 6];

function isoDate(value) {
  if (typeof value !== 'string') return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/u.exec(value.trim());
  if (!match) return null;
  const [, year, month, day] = match;
  const date = new Date(value.trim());
  if (!Number.isFinite(+date) || !isValidDateKey(`${year}-${month}-${day}`)) return null;
  return date.toISOString();
}

function normalizeNote(value, schema, plain = new Set()) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const id = typeof value.id === 'string' ? value.id.trim() : '';
  const kind = typeof value.kind === 'string' ? value.kind.trim().toLowerCase() : '';
  const createdAt = isoDate(value.createdAt);
  const updatedAt = isoDate(value.updatedAt);
  if (!id || !(schema >= 5 ? validId(value.kind) : kinds.includes(kind) && kind !== 'dizi') || !createdAt || !updatedAt || updatedAt < createdAt) return null;

  const text = typeof value.text === 'string' ? value.text : '';
  const url = normalizeUrl(value.url);
  const title = typeof value.title === 'string' ? value.title.trim() : '';
  const date = schema >= 3 && isValidDateKey(value.date) ? value.date : null;
  return {
    id, createdAt, updatedAt, kind,
    date,
    ...calendarFields(schema >= 5 ? value : { date, event: schema >= 4 ? value.event : null }),
    cover: normalizeCover(value.cover),
    title: title || detectNote(text).title || urlDomain(url),
    text,
    url,
    source: sourceFor(url),
    progress: plain.has(kind) ? null : noteProgress({ kind, progress: value.progress }),
    score: isMedia(kind) && !plain.has(kind) ? noteScore(value) : null,
    review: typeof value.review === 'string' ? value.review : '',
  };
}

function normalizeGroup(value) {
  const id = typeof value?.id === 'string' ? value.id.trim() : '';
  const name = typeof value?.name === 'string' ? value.name.trim() : '';
  const createdAt = isoDate(value?.createdAt);
  if (!id || !name || !createdAt) return null;
  const updatedAt = isoDate(value?.updatedAt) ?? createdAt;
  const color = normalizeGroupColor(value.color);
  return { id, name, color, createdAt, updatedAt };
}

function normalizeRoutine(value) {
  const id = typeof value?.id === 'string' ? value.id.trim() : '';
  const name = typeof value?.name === 'string' ? value.name.trim() : '';
  const createdAt = isoDate(value?.createdAt);
  const updatedAt = isoDate(value?.updatedAt);
  const days = value?.days;
  if (!id || !name || !createdAt || !updatedAt || updatedAt < createdAt
      || !Array.isArray(days) || !days.every((day) => weekdays.includes(day))) return null;
  return { id, name, days: normalizeDays(days), createdAt, updatedAt };
}

function normalizeCheck(value, routineIds) {
  const routineId = typeof value?.routineId === 'string' ? value.routineId.trim() : '';
  return routineIds.has(routineId) && isValidDateKey(value.date) ? { routineId, date: value.date } : null;
}

export function validateImport(value) {
  if (value?.app !== 'notita' || ![1, 2, 3, 4, 5].includes(value.schema) || !Array.isArray(value.notes)
      || (value.schema >= 2 && !Array.isArray(value.groups))
      || (value.schema >= 3 && (!Array.isArray(value.routines) || !Array.isArray(value.checks)))) {
    throw new Error('Geçersiz Notita yedeği.');
  }
  const definitions = value.schema >= 5 && value.kinds !== undefined ? value.kinds : [];
  if (!Array.isArray(definitions)) throw new Error('Geçersiz tür listesi.');
  const importedKinds = definitions.map(normalizeKind).filter(row => row && isoDate(row.createdAt)
    && isoDate(row.updatedAt) && Date.parse(row.updatedAt) >= Date.parse(row.createdAt))
    .map(row => ({ ...row, createdAt: isoDate(row.createdAt), updatedAt: isoDate(row.updatedAt) }));
  const plain = new Set(importedKinds.filter(row => row.area === 'notes').map(row => row.id));
  const legacy = value.schema === 1;
  const incomingGroups = legacy ? [] : value.groups;
  const groups = incomingGroups.map(normalizeGroup).filter(Boolean);
  const groupIds = new Set(groups.map((group) => group.id));
  const hasRoutines = value.schema >= 3;
  const incomingRoutines = hasRoutines ? value.routines : [];
  const incomingChecks = hasRoutines ? value.checks : [];
  const routines = incomingRoutines.map(normalizeRoutine).filter(Boolean);
  const routineIds = new Set(routines.map((routine) => routine.id));
  const checks = incomingChecks.map((check) => normalizeCheck(check, routineIds)).filter(Boolean);
  const notes = [];
  for (const incoming of value.notes) {
    const note = normalizeNote(incoming, value.schema, plain);
    if (!note) continue;
    const groupId = typeof incoming.groupId === 'string' ? incoming.groupId.trim() : null;
    note.groupId = !legacy && groupIds.has(groupId) ? groupId : null;
    note.status = null;
    if (isMedia(note.kind) && !plain.has(note.kind)) {
      note.status = !legacy && ['todo', 'done'].includes(incoming.status)
        ? incoming.status
        : (note.score === null ? 'todo' : 'done');
    }
    note.doneAt = value.schema >= 4 && note.status === 'done' ? isoDate(incoming.doneAt) : null;
    note.remindAt = value.schema >= 4 && validReminder(incoming.remindAt) ? incoming.remindAt : null;
    note.remindDone = value.schema >= 4 && incoming.remindDone === true;
    note.inbox = value.schema >= 4 && incoming.inbox === true && note.groupId === null;
    notes.push(note);
  }
  const skipped = value.notes.length - notes.length + incomingGroups.length - groups.length
    + incomingRoutines.length - routines.length + incomingChecks.length - checks.length;
  return { notes, groups, routines, checks, kinds: importedKinds, alarms: normalizeAlarms(value.alarms), skipped: skipped + definitions.length - importedKinds.length };
}

export function makeExport(notes, groups, routines = [], checks = [], kinds = [], alarms = []) {
  const groupIds = new Set(groups.map((group) => group.id));
  return {
    app: 'notita',
    schema: 5,
    kinds,
    exportedAt: new Date().toISOString(),
    // notes[].score: 100 üzerinden puan; eski yedeklerdeki rating (1–5) içe aktarırken ×20 çevrilir.
    groups: groups.map(({ id, name, color, createdAt, updatedAt }) => ({
      id, name, color, createdAt, updatedAt: updatedAt ?? createdAt,
    })),
    notes: notes.map(({ rating, ...note }) => ({
      ...note,
      cover: normalizeCover(note.cover),
      progress: noteProgress(note),
      score: isMedia(note.kind) ? noteScore({ score: note.score, rating }) : null,
      doneAt: note.status === 'done' ? isoDate(note.doneAt) : null,
      remindAt: validReminder(note.remindAt) ? note.remindAt : null,
      remindDone: note.remindDone === true,
      inbox: note.inbox === true,
      ...calendarFields(note),
      groupId: groupIds.has(note.groupId) ? note.groupId : null,
      date: isValidDateKey(note.date) ? note.date : null,
      status: isMedia(note.kind) ? note.status ?? null : null,
    })),
    routines,
    checks,
    alarms,
  };
}

export function downloadArchive(archive, prefix = 'notita') {
  const date = new Date(archive.exportedAt);
  const localDate = new Date(+date - date.getTimezoneOffset() * 60_000);
  return saveFile(`${prefix}-${localDate.toISOString().slice(0, 10)}.json`, JSON.stringify(archive, null, 2), 'application/json');
}

export async function exportNotes() {
  showMessage(ctx.homeMessage, '');
  try {
    const [currentNotes, currentGroups, currentRoutines, currentChecks, currentKinds, currentAlarms] = await Promise.all([
      db.listNotes(), db.listGroups(), db.listRoutines(), db.listChecks(), db.listKinds(), db.listAlarms(),
    ]);
    const archive = makeExport(currentNotes, currentGroups, currentRoutines, currentChecks, currentKinds,
      currentAlarms.filter(alarm => !alarm.removed));
    showMessage(ctx.homeMessage, await downloadArchive(archive));
  } catch {
    showMessage(ctx.homeMessage, 'Yedek dışa aktarılamadı.');
  }
}

export async function importNotes(file) {
  showMessage(ctx.homeMessage, '');
  let archive;
  try {
    archive = validateImport(JSON.parse(await file.text()));
  } catch {
    showMessage(ctx.homeMessage, 'Geçersiz Notita yedeği.');
    return;
  }
  try {
    await db.mergeArchive(archive);
    ctx.scheduleSync();
    await ctx.reloadAll();
    showMessage(ctx.homeMessage, archive.skipped ? `İçe aktarıldı, ${archive.skipped} geçersiz kayıt atlandı.` : 'İçe aktarıldı.');
    ctx.announce('İçe aktarma tamamlandı.');
  } catch {
    showMessage(ctx.homeMessage, 'Yedek içe aktarılamadı.');
  }
}

const key = 'notita.drafts';
const writing = ['title', 'text', 'review', 'url', 'location'];

function entries() {
  try {
    const items = JSON.parse(localStorage.getItem(key));
    return Array.isArray(items) ? items.filter(item => item?.fields && item.id) : [];
  } catch { return []; }
}

function store(items) {
  try {
    if (items.length) localStorage.setItem(key, JSON.stringify(items.slice(-20)));
    else localStorage.removeItem(key);
    return true;
  } catch { return false; }
}

export function forgetDraft(id, occurrence) {
  const items = entries();
  const rest = items.filter(item => item.id !== id || (occurrence !== undefined && occurrence !== item.occurrence));
  if (rest.length !== items.length) store(rest);
}

// Yalnız değişen alanlar saklanır. Başka cihazda değişen kayda eski takvim ve durum uygulanmaz.
export function saveDraft(note, occurrence, initial, form) {
  const fields = Object.fromEntries(Object.entries(form).filter(([field, value]) =>
    field !== 'cover' && initial[field] !== value));
  const items = entries();
  const rest = items.filter(item => item.id !== note.id || item.occurrence !== occurrence);
  if (Object.keys(fields).length) rest.push({ id: note.id, occurrence, updatedAt: note.updatedAt, fields });
  return JSON.stringify(items) === JSON.stringify(rest) || store(rest);
}

export function draftIsStale(note, occurrence) {
  const item = entries().find(row => row.id === note.id && row.occurrence === occurrence);
  return Boolean(item) && item.updatedAt !== note.updatedAt;
}

export function readDraft(note, occurrence) {
  const item = entries().find(row => row.id === note.id && row.occurrence === occurrence);
  if (!item) return null;
  if (note.updatedAt === item.updatedAt) return item.fields;
  const fields = Object.fromEntries(Object.entries(item.fields).filter(([field]) => writing.includes(field)));
  if (!Object.keys(fields).length) forgetDraft(note.id, occurrence);
  return Object.keys(fields).length ? fields : null;
}

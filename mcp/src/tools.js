// Claude'un araçları: hepsi Drive'daki arşivin (notita.json) bir kopyası üzerinde çalışan saf işlevler.
// Kurallar uygulamanın düzenleyicisiyle aynıdır (js/editor.js) ve js/model.js'ten paylaşılır.
import {
  addDays, calendarFields, checkKey, createNote, groupChecks, groupColorNames, groupColors, isMedia, isTask, isTaskDone, isValidDateKey,
  nextUpdatedAt, normalizeEvent, normalizeGroupColor, normalizeUrl, noteProgress, noteScore, overdueTasks, parseScore, routinesForDay,
  routineStreak, sourceFor, upcomingNotes, urlDomain, validReminder,
} from '../../js/model.js?v=49';
import { createAlarm, listAlarms, maxName, maxTimes } from '../../js/alarms.js?v=49';
import { builtins, catalog, normalizeKind, verbs } from '../../js/kinds.js?v=49';
import {
  completeReminder, nextOccurrence, normalizeEndDate, normalizeRepeat, occurrences, reminderAt, repeatText, splitOccurrence,
  tickFields,
} from '../../js/recurrence.js?v=49';
import { normalizeTask } from '../../js/task.js?v=49';

export class ToolError extends Error {}
const fail = message => { throw new ToolError(message); };
const has = (object, key) => Object.hasOwn(object, key);
const fold = value => String(value ?? '').toLocaleLowerCase('tr').normalize('NFKD')
  .replace(/\p{M}/gu, '').replace(/ı/gu, 'i').trim();

// Sunucu UTC'de çalışır; "bugün" kullanıcının saat dilimindedir.
const formats = new Map(); // biçimleyiciyi kurmak pahalıdır
export function clock(zone, now = new Date()) {
  if (!formats.has(zone)) formats.set(zone, new Intl.DateTimeFormat('en-CA', { timeZone: zone, hourCycle: 'h23', year: 'numeric',
    month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }));
  const part = Object.fromEntries(formats.get(zone).formatToParts(now).map(({ type, value }) => [type, value]));
  const today = `${part.year}-${part.month}-${part.day}`;
  return { today, now: `${today}T${part.hour}:${part.minute}` };
}

// ---- adlar
const builtinNames = { not: 'Not', link: 'Link', tarif: 'Tarif', film: 'Film', dizi: 'Dizi', anime: 'Anime', kitap: 'Kitap' };
const kindRow = (archive, id) => archive.kinds.find(row => row.id === id) ?? catalog.find(row => row.id === id);
const kindName = (archive, id) => builtinNames[id] ?? kindRow(archive, id)?.name ?? 'Diğer';

function statusName(archive, note) {
  if (!note.status) return null;
  const verb = note.kind === 'kitap' ? 'oku' : kindRow(archive, note.kind)?.verb;
  return (verbs[verb] ?? verbs.izle)[note.status === 'done' ? 1 : 0];
}

function findKind(archive, value) {
  const wanted = fold(value);
  const id = builtins.find(item => item === wanted || fold(builtinNames[item]) === wanted)
    ?? archive.kinds.find(row => row.id === value || fold(row.name) === wanted)?.id
    ?? catalog.find(row => row.id === wanted || fold(row.name) === wanted)?.id;
  if (id) return id;
  const names = [...Object.values(builtinNames), ...archive.kinds.map(row => row.name)].join(', ');
  return fail(`"${value}" diye bir tür yok. Türler: ${names}. Yeni özel tür uygulamadan eklenir.`);
}

// Hazır türlerden (Tiyatro, Oyun…) biri ilk kez kullanılınca uygulamadaki gibi kitaplığa eklenir.
function useKind(archive, value, stamp) {
  const id = findKind(archive, value);
  if (!builtins.includes(id) && !archive.kinds.some(row => row.id === id)) {
    const old = archive.deleted.find(row => row.store === 'kinds' && row.id === id);
    const updatedAt = old && old.deletedAt >= stamp ? nextUpdatedAt(old.deletedAt) : stamp;
    archive.kinds.push(normalizeKind({ ...catalog.find(row => row.id === id), createdAt: stamp, updatedAt }));
    unmark(archive, 'kinds', id);
  }
  return id;
}

function findNamed(list, value, label) {
  const direct = list.find(row => row.id === value);
  if (direct) return direct;
  const matches = list.filter(row => fold(row.name) === fold(value));
  if (matches.length === 1) return matches[0];
  if (matches.length) return fail(`"${value}" adında birden çok ${label} var; kimliğini kullan.`);
  return fail(`"${value}" diye bir ${label} yok.${list.length ? ` Olanlar: ${list.map(row => row.name).join(', ')}.` : ''}`);
}
const findNote = (archive, id) => archive.notes.find(note => note.id === id)
  ?? fail(`"${id}" kimlikli kayıt yok. Kimliği ara aracıyla bul.`);

// ---- silme izleri: telefondaki eski kopya geri gelmesin
function unmark(archive, store, id) {
  archive.deleted = archive.deleted.filter(row => row.store !== store || row.id !== id);
}
function mark(archive, store, id, deletedAt) {
  unmark(archive, store, id);
  archive.deleted.push({ store, id, deletedAt });
}

// ---- görünüm
const short = (value, length) => (value && value.length > length ? `${value.slice(0, length - 1)}…` : value);
const compact = object => Object.fromEntries(Object.entries(object)
  .filter(([, value]) => value !== null && value !== undefined && value !== ''));

function coverName(cover) {
  if (cover === 'none') return 'kapaksız';
  return cover?.startsWith('data:') ? 'kullanıcının kendi görseli' : cover;
}

// ---- tekrar
const freqs = { gun: 'day', hafta: 'week', ay: 'month', yil: 'year' };
const dayNames = ['pazar', 'pazartesi', 'sali', 'carsamba', 'persembe', 'cuma', 'cumartesi'];
const scopes = { bu: 'this', sonrakiler: 'following', hepsi: 'all' };
const dayGap = (from, to) => Math.round((Date.parse(to) - Date.parse(from)) / 86400000);
// Kaydı serinin bir gününe taşınmış gösterir; kaydın kendisi değişmez.
const shownOn = (note, date) => (date === note.date ? note
  : { ...note, date, endDate: note.endDate ? addDays(note.endDate, dayGap(note.date, date)) : null });

function repeatView(rule) {
  return rule && compact({
    siklik: Object.keys(freqs).find(key => freqs[key] === rule.freq), aralik: rule.interval,
    gunler: rule.days?.length ? rule.days.map(day => dayNames[day]) : null, bitis_tarihi: rule.until, kez: rule.count,
    haftanin_gunune_gore: rule.monthBy === 'weekday' || null,
  });
}

function parseRepeat(value, note) {
  if (empty(value)) return null;
  if (!note.date) fail('Tekrar için tarih de gerekli.');
  if (typeof value !== 'object' || Array.isArray(value) || !has(freqs, value.siklik)) fail('tekrar.siklik gun, hafta, ay ya da yil olmalı.');
  const { siklik, aralik, gunler, bitis_tarihi: until, kez, haftanin_gunune_gore: byWeekday, ...rest } = value;
  if (Object.keys(rest).length) fail(`Bilinmeyen tekrar alanı: ${Object.keys(rest).join(', ')}.`);
  const whole = (number, max) => number == null || (Number.isInteger(number) && number >= 1 && number <= max);
  if (!whole(aralik, 99)) fail('tekrar.aralik 1–99 olmalı.');
  if (!whole(kez, 999)) fail('tekrar.kez 1–999 olmalı.');
  if (kez != null && !empty(until ?? null)) fail('Tekrar için ya bitis_tarihi ya kez ver, ikisi birden olmaz.');
  if (!empty(until ?? null) && (!isValidDateKey(until) || until < note.date)) fail('tekrar.bitis_tarihi YYYY-AA-GG ve kaydın tarihinden sonra olmalı.');
  const days = (gunler ?? []).map(name => {
    const day = dayNames.indexOf(fold(name));
    return day < 0 ? fail(`Günler: ${dayNames.join(', ')}.`) : day;
  });
  if (days.length && siklik !== 'hafta') fail('tekrar.gunler yalnız haftalık tekrarda olur.');
  if (byWeekday && siklik !== 'ay') fail('tekrar.haftanin_gunune_gore yalnız aylık tekrarda olur.');
  return normalizeRepeat({ freq: freqs[siklik], interval: aralik ?? 1, days, until: until || null, count: kez ?? null,
    except: note.repeat?.except ?? [], ...(byWeekday && { monthBy: 'weekday' }) }, note.date);
}

// Serilerde verilen tarih, görünen ilk gündür. occurrence: çok günlü ya da tekrarlanan kaydın asıl başlangıcı.
const dateOf = note => note.occurrence ?? (note.repeat && note.date ? nextOccurrence(note, note.date)?.date : null) ?? note.date;

// Listede başlığı ve linki yineleyen metin (telefondan paylaşılan link) gösterilmez.
const repeats = note => String(note.text ?? '').split('\n').map(line => line.trim())
  .every(line => !line || line === note.title || line === note.url);

function view(archive, record, full = false) {
  const date = dateOf(record);
  const start = archive.notes.find(row => row.id === record.id) ?? record;
  const note = record.occurrence || !date ? { ...record, ...(date && { date, endDate: shownOn(start, date).endDate }) } : shownOn(record, date);
  return compact({
    id: note.id, tur: kindName(archive, note.kind), baslik: note.title,
    metin: full ? note.text : repeats(note) ? null : short(note.text, 160),
    link: note.url, grup: archive.groups.find(group => group.id === note.groupId)?.name,
    durum: statusName(archive, note), ilerleme: noteProgress(note), puan: isMedia(note.kind) ? noteScore(note) : null,
    elestiri: full ? note.review : short(note.review, 160),
    tarih: note.date, bitis_gunu: note.endDate, saat: note.event ? `${note.event.start}–${note.event.end}` : null,
    tekrar: full ? repeatView(note.repeat) : repeatText(start), konum: note.location,
    renk: note.color ? groupColorNames[groupColors.indexOf(note.color)] : null,
    once_hatirlat: note.remindBefore, hatirlatma: note.remindAt, hatirlatma_tamam: note.remindAt ? note.remindDone === true : null,
    gelen_kutusunda: note.inbox === true || null,
    ...(isTask(note) && note.date && { gorev: true, yapildi: isTaskDone(note, date),
      yapilan_gunler: full && note.repeat ? note.task : null }),
    ...(full && { bitirme: note.doneAt, kapak: coverName(note.cover), eklendi: note.createdAt, degisti: note.updatedAt }),
  });
}
const groupView = row => ({ id: row.id, ad: row.name,
  renk: groupColorNames[groupColors.indexOf(normalizeGroupColor(row.color))] });

// ---- alanlar
const limits = { baslik: 300, metin: 50000, elestiri: 20000, konum: 200 };
const fieldNames = ['baslik', 'metin', 'tur', 'grup', 'link', 'tarih', 'bitis_gunu', 'baslangic', 'bitis', 'tekrar', 'konum', 'renk',
  'hatirlatma', 'once_hatirlat', 'hatirlatma_tamam', 'durum', 'puan', 'ilerleme', 'elestiri', 'gorev', 'yapildi'];
const empty = value => value === null || value === '';

function text(value, label, limit) {
  if (empty(value)) return '';
  if (typeof value !== 'string') fail(`${label} metin olmalı.`);
  if (value.length > limit) fail(`${label} en çok ${limit} karakter olabilir.`);
  return value;
}

function parseStatus(value) {
  if (value === 'yapilacak') return 'todo';
  return value === 'bitti' ? 'done' : fail('Durum "yapilacak" ya da "bitti" olmalı.');
}

function applyEvent(note, fields) {
  const start = has(fields, 'baslangic') ? fields.baslangic : note.event?.start;
  const end = has(fields, 'bitis') ? fields.bitis : note.event?.end;
  if (!start && !end) return null;
  if (!note.date) fail('Saat vermek için tarih de gerekli.');
  return normalizeEvent({ start, end }, note.endDate)
    ?? fail('Başlangıç ve bitiş SS:DD olmalı; bitiş başlangıçtan sonra olmalı. Ertesi güne sarkıyorsa bitis_gunu de ver.');
}

const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
// Sunucunun saat dilimi kullanıcınınki değildir: hatırlatma, kullanıcının duvar saatiyle hesaplanır.
const wall = now => new Date(now);
function remind(note, now) {
  note.remindAt = reminderAt(note, wall(now));
  note.remindDone = !note.remindAt;
}

function checkDone(note, done) {
  if (typeof done !== 'boolean') fail('yapildi true ya da false olmalı.');
  if (!isTask(note)) fail('yapildi yalnız görevde olur; önce gorev: true ver.');
}

// Verilen alanları uygular: verilmeyen alan değişmez, boş değer (null ya da "") alanı temizler.
function applyFields(archive, original, fields, stamp, now) {
  const unknown = Object.keys(fields).filter(key => !fieldNames.includes(key));
  if (unknown.length) fail(`Bilinmeyen alan: ${unknown.join(', ')}. Alanlar: ${fieldNames.join(', ')}.`);
  const note = { ...original };
  const setStatus = status => {
    note.doneAt = status === 'done' ? (note.status === 'done' ? note.doneAt ?? null : stamp) : null;
    note.status = status;
  };
  if (has(fields, 'baslik')) note.title = text(fields.baslik, 'Başlık', limits.baslik).trim();
  if (has(fields, 'metin')) note.text = text(fields.metin, 'Metin', limits.metin);
  if (has(fields, 'elestiri')) note.review = text(fields.elestiri, 'Eleştiri', limits.elestiri);
  if (has(fields, 'tur')) {
    note.kind = useKind(archive, fields.tur, stamp);
    if (isMedia(note.kind)) note.status ??= 'todo';
    else Object.assign(note, { status: null, doneAt: null, score: null, cover: null });
    if (isMedia(note.kind) && note.task) note.task = null; // eser görev olamaz
  }
  if (has(fields, 'grup')) {
    note.groupId = empty(fields.grup) ? null : findNamed(archive.groups, fields.grup, 'grup').id;
    if (note.groupId) note.inbox = false;
  }
  if (has(fields, 'grup') && note.groupId && !(has(fields, 'tarih') ? !empty(fields.tarih) : note.date)) fail('Takvim yalnız tarihli kayda verilir; tarih de ver.');
  if (has(fields, 'tarih') && empty(fields.tarih)) note.groupId = null; // tarihsiz kayıt takvim taşımaz
  if (has(fields, 'link')) {
    note.url = empty(fields.link) ? null : normalizeUrl(fields.link) ?? fail('Link http:// ya da https:// ile başlamalı.');
    note.source = sourceFor(note.url);
  }
  if (has(fields, 'tarih')) {
    if (!empty(fields.tarih) && !isValidDateKey(fields.tarih)) fail('Tarih YYYY-AA-GG olmalı.');
    const moved = fields.tarih || null;
    if (moved && note.date && note.endDate) note.endDate = addDays(note.endDate, dayGap(note.date, moved));
    note.date = moved;
    if (!moved) {
      if (note.remindBefore != null) note.remindAt = null;
      Object.assign(note, { event: null, endDate: null, repeat: null, remindBefore: null });
      if (note.task) note.task = null;
    }
  }
  if (has(fields, 'bitis_gunu')) {
    const end = empty(fields.bitis_gunu) ? null : fields.bitis_gunu;
    if (end && !note.date) fail('Bitiş günü için tarih de gerekli.');
    if (end && end !== note.date && !normalizeEndDate(note.date, end)) fail('bitis_gunu YYYY-AA-GG, tarihten sonra ve en çok 366 gün ileride olmalı.');
    note.endDate = normalizeEndDate(note.date, end);
  }
  if (note.event || has(fields, 'baslangic') || has(fields, 'bitis')) note.event = applyEvent(note, fields);
  if (has(fields, 'tekrar')) note.repeat = parseRepeat(fields.tekrar, note);
  if (has(fields, 'konum')) note.location = text(fields.konum, 'Konum', limits.konum).trim();
  if (has(fields, 'renk')) {
    note.color = empty(fields.renk) ? null
      : groupColors[groupColorNames.findIndex(item => fold(item) === fold(fields.renk))] ?? fail(`Renkler: ${groupColorNames.join(', ')}.`);
  }
  if (has(fields, 'once_hatirlat')) {
    const before = empty(fields.once_hatirlat) ? null : fields.once_hatirlat;
    if (before !== null && !empty(fields.hatirlatma ?? null)) fail('Ya hatirlatma ya once_hatirlat ver.');
    if (before !== null && !note.date) fail('once_hatirlat için tarih de gerekli.');
    if (before !== null && (!Number.isInteger(before) || before < -1440 || before > 40320)) fail('once_hatirlat −1440 ile 40320 arasında dakika olmalı.');
    if (before === null && note.remindBefore != null) note.remindAt = null;
    note.remindBefore = before;
  }
  if (has(fields, 'hatirlatma') && !(empty(fields.hatirlatma) && fields.once_hatirlat != null)) {
    note.remindBefore = null;
    if (!empty(fields.hatirlatma) && !validReminder(fields.hatirlatma)) {
      fail('Hatırlatma YYYY-AA-GG ya da YYYY-AA-GGTSS:DD olmalı.');
    }
    const remindAt = fields.hatirlatma || null;
    if (remindAt !== (note.remindAt ?? null)) note.remindDone = false;
    note.remindAt = remindAt;
  }
  if (has(fields, 'gorev')) {
    if (![true, false, null, ''].includes(fields.gorev)) fail('gorev true ya da false olmalı.');
    if (!fields.gorev) note.task = null;
    else if (isMedia(note.kind)) fail('Eserler görev olamaz; durum kullan.');
    else if (!note.date) fail('Görev için tarih de gerekli.');
    else note.task ??= [];
  }
  // Tek günlük görevin tiki tarihiyle birlikte kayar.
  if (isTask(note)) note.task = normalizeTask(!original.repeat && isTaskDone(original, original.date) ? [note.date] : note.task, note.date, note.repeat);
  if (note.remindBefore != null && (isTask(note) !== isTask(original)
    || ['date', 'event', 'repeat', 'remindBefore'].some(key => !same(note[key], original[key])))) remind(note, now);
  if (has(fields, 'hatirlatma_tamam')) {
    if (!note.remindAt) fail('Bu kayıtta hatırlatma yok.');
    if (fields.hatirlatma_tamam === true) Object.assign(note, completeReminder(note, wall(now)));
    else note.remindDone = false;
  }
  if (has(fields, 'ilerleme')) {
    const progress = fields.ilerleme;
    if (progress !== null && !noteProgress({ kind: note.kind, progress })) fail('İlerleme yalnız dizi, anime, manga ve kitapta 1–9999 arasında tam sayı olmalı.');
    note.progress = progress;
  } else if (note.progress != null) note.progress = noteProgress(note);
  if (has(fields, 'puan') && (isMedia(note.kind) || !empty(fields.puan))) {
    if (!isMedia(note.kind)) fail('Puan yalnız eserlere (film, dizi, anime, kitap…) verilir.');
    note.score = empty(fields.puan) ? null : parseScore(fields.puan) ?? fail('Puan 1–100 arasında tam sayı olmalı.');
    delete note.rating;
    if (note.score !== null) setStatus('done');
  }
  if (has(fields, 'durum')) {
    if (!isMedia(note.kind)) fail('Durum yalnız eserlerde (film, dizi, anime, kitap…) olur.');
    setStatus(parseStatus(fields.durum));
  }
  if (has(fields, 'yapildi')) {
    checkDone(note, fields.yapildi);
    if (isTaskDone(note, note.date) !== fields.yapildi) Object.assign(note, tickFields(note, note.date, fields.yapildi, wall(now)));
  }
  note.title ||= createNote(note.text ?? '', 'all').title || urlDomain(note.url);
  if (!note.title) fail('Kayıt boş olamaz: başlık, metin ya da link ver.');
  return note;
}

// ---- araçlar: (arşiv, girdi, ortam) → sonuç. Yazanlar arşivi yerinde değiştirir.
function overview(archive, _input, { time: { today, now } }) {
  const brief = note => view(archive, note);
  const week = upcomingNotes(archive.notes, today);
  const checks = groupChecks(archive.checks);
  const due = note => note.remindAt <= (note.remindAt.length === 10 ? today : now);
  const reminders = archive.notes.filter(note => validReminder(note.remindAt) && !note.remindDone)
    .sort((a, b) => a.remindAt.localeCompare(b.remindAt));
  const todo = archive.notes.filter(note => note.status === 'todo');
  const todays = routinesForDay(archive.routines, today);
  return {
    simdi: now,
    bugun: week.filter(note => note.date === today).map(brief),
    geciken_gorevler: overdueTasks(archive.notes, today).slice(0, 20)
      .map(({ note, date, endDate }) => brief({ ...note, date, endDate, occurrence: date })),
    bu_hafta: week.filter(note => note.date !== today).slice(0, 30).map(brief),
    zamani_gelen_hatirlatmalar: reminders.filter(due).slice(0, 20).map(brief),
    yaklasan_hatirlatmalar: reminders.filter(note => !due(note)).slice(0, 10).map(brief),
    bugunun_rutinleri: todays.map(routine => ({ id: routine.id, ad: routine.name,
      yapildi: checks.get(routine.id)?.has(today) ?? false, seri: routineStreak(routine, checks, today) })),
    diger_rutinler: archive.routines.filter(routine => !todays.includes(routine)).map(({ id, name }) => ({ id, ad: name })),
    hatirlaticilar: listAlarms(archive.alarms ?? []).map(alarmView),
    gelen_kutusu: archive.notes.filter(note => note.inbox === true).slice(-10).map(brief),
    son_degisenler: [...archive.notes].sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt)).slice(0, 5).map(brief),
    bekleyen_eserler: Object.fromEntries([...new Set(todo.map(note => note.kind))]
      .map(kind => [kindName(archive, kind), todo.filter(note => note.kind === kind).length])),
    gruplar: archive.groups.map(group => ({ ...groupView(group),
      kayit: archive.notes.filter(note => note.groupId === group.id).length })),
    turler: [...builtins.map(id => ({ ad: builtinNames[id], alan: ['not', 'link', 'tarif'].includes(id) ? 'not' : 'kutuphane' })),
      ...archive.kinds.map(row => ({ ad: row.name, alan: row.area === 'notes' ? 'not' : 'kutuphane' }))],
    toplam_kayit: archive.notes.length,
  };
}

const orders = {
  yeni: (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt),
  eski: (a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt),
  puan: (a, b) => (noteScore(b) ?? 0) - (noteScore(a) ?? 0),
  tarih: (a, b) => (dateOf(a) ?? '9999').localeCompare(dateOf(b) ?? '9999') || (a.event?.start ?? '').localeCompare(b.event?.start ?? ''),
};

// Verilen aralığa değen günler. Uzun ya da ucu açık aralıkta seriyi yalnız ilk günü temsil eder.
function within(note, from, to) {
  if (!note.date) return [];
  const all = from && to && dayGap(from, to) <= 366;
  const found = all ? occurrences(note, from, to)
    : [(from && occurrences(note, from, from)[0]) || nextOccurrence(note, from || note.date)].filter(row => row && (!to || row.date <= to));
  return found.map(({ date, endDate }) => ({ ...note, date, endDate, occurrence: date }));
}

function search(archive, input) {
  const { baslangic: from, bitis: to, en_az_puan: minimum } = input;
  for (const day of [from, to]) if (day && !isValidDateKey(day)) fail('Tarih YYYY-AA-GG olmalı.');
  const kind = input.tur ? findKind(archive, input.tur) : null;
  const group = input.grup ? findNamed(archive.groups, input.grup, 'grup').id : null;
  const status = input.durum ? parseStatus(input.durum) : null;
  if (from && to && from > to) fail('baslangic bitis tarihinden sonra olamaz.');
  const order = input.sirala ?? (from || to ? 'tarih' : 'yeni');
  if (!has(orders, order)) fail('sirala: yeni, eski, puan ya da tarih.');
  const task = input.gorev || null;
  if (task && !['acik', 'yapildi', 'hepsi'].includes(task)) fail('gorev: acik, yapildi ya da hepsi.');
  // Tik oluşum başınadır: aralıkta her gün, aralıksız aramada kaydın gösterdiği gün sayılır.
  const tasked = note => !task || (isTask(note) && Boolean(note.date)
    && (task === 'hepsi' || isTaskDone(note, dateOf(note)) === (task === 'yapildi')));
  const needle = text(input.metin ?? '', 'Metin', 200).trim();
  const wanted = fold(needle);
  const matches = note => !needle || fold([note.title, note.text, note.url, note.review, note.location].join('\n')).includes(wanted);
  const found = archive.notes.filter(note => (!kind || note.kind === kind) && (!group || note.groupId === group)
    && (!status || note.status === status) && (!minimum || (noteScore(note) ?? 0) >= minimum) && matches(note))
    .flatMap(note => (from || to ? within(note, from, to) : [note]))
    .filter(tasked)
    .sort(orders[order]);
  const size = Math.min(Math.max(Math.trunc(input.limit) || 20, 1), 100);
  const skip = Math.max(Math.trunc(input.atla) || 0, 0);
  return { toplam: found.length, kayitlar: found.slice(skip, skip + size).map(note => view(archive, note)),
    ...(found.length > skip + size && { sonraki_atla: skip + size }) };
}

function add(archive, { kayitlar }, { stamp, uid, time: { now } }) {
  if (!Array.isArray(kayitlar) || !kayitlar.length || kayitlar.length > 50) fail('kayitlar 1–50 kayıtlık bir liste olmalı.');
  const added = [];
  const existing = [];
  kayitlar.forEach((input, index) => {
    try {
      if (!input || typeof input !== 'object' || Array.isArray(input)) fail('Kayıt bir nesne olmalı.');
      const { yine_de_ekle: force, ...fields } = input;
      // Birlikte eklenenler uygulamada verilen sırayla dursun.
      const createdAt = new Date(Date.parse(stamp) + index).toISOString();
      const base = createNote(text(fields.metin ?? '', 'Metin', limits.metin), fields.link ? 'link' : 'all', uid());
      if (fields.link && !fields.tur) base.kind = 'link';
      const note = applyFields(archive, { ...base, createdAt, updatedAt: createdAt }, fields, createdAt, now);
      const twin = force !== true && archive.notes.find(other => other.kind === note.kind && fold(other.title) === fold(note.title)
        && isTask(other) === isTask(note)
        && (isMedia(note.kind) || (other.text === note.text && (other.date ?? null) === note.date && same(other.event, note.event)
          && same(other.repeat, note.repeat) && (other.url ?? null) === note.url)));
      if (twin) existing.push(view(archive, twin));
      else {
        archive.notes.push(note);
        added.push(view(archive, note));
      }
    } catch (error) {
      if (error instanceof ToolError) fail(`${index + 1}. kayıt: ${error.message} Hiçbir kayıt eklenmedi.`);
      throw error;
    }
  });
  return { eklenen: added,
    ...(existing.length && { zaten_var: existing, not: 'Zaten olanlar eklenmedi; değiştirmek için guncelle kullan.' }) };
}

// Tekrarlanan kayıtta değişikliğin hangi günden başlayıp neyi kapsadığı.
function seriesPart(note, { olusum, kapsam }) {
  const scope = has(scopes, kapsam ?? '') ? scopes[kapsam]
    : fail('Bu kayıt tekrarlanıyor: kapsam ver (bu, sonrakiler ya da hepsi). Hangisi olduğu belli değilse kullanıcıya sor.');
  const date = olusum ?? (scope === 'all' ? nextOccurrence(note, note.date)?.date : fail('olusum ver: değişecek günün tarihi (YYYY-AA-GG).'));
  if (!isValidDateKey(date) || nextOccurrence(note, date)?.date !== date) fail(`Bu kayıt ${date} günü tekrarlanmıyor. Günleri ara aracında tarih aralığıyla bul.`);
  return { scope, date };
}

// splitOccurrence sonucunu arşive işler; dönen: yeni açılan kayıt ya da değişen kayıt.
function writeParts(archive, original, { update: changed, create, remove: removed }, now) {
  const rows = [changed, create].filter(Boolean).map(row => ({ ...row, ...calendarFields(row) }));
  for (const row of rows) if (row.remindBefore != null) remind(row, now);
  const index = archive.notes.indexOf(original);
  archive.notes.splice(index, 1, ...rows.filter(row => row.id === original.id));
  archive.notes.push(...rows.filter(row => row.id !== original.id));
  if (removed) mark(archive, 'notes', removed, nextUpdatedAt(original.updatedAt));
  return rows.at(-1);
}

// Bir günün tiki: seri bölünmez, yalnız o günün işareti değişir.
function tick(archive, note, date, done, now) {
  checkDone(note, done);
  if (note.repeat && nextOccurrence(note, date)?.date !== date) fail(`Bu kayıt ${date} günü tekrarlanmıyor. Günleri ara aracında tarih aralığıyla bul.`);
  const day = note.repeat ? date : note.date;
  let row = note;
  if (isTaskDone(note, day) !== done) {
    row = { ...note, ...tickFields(note, day, done, wall(now)), updatedAt: nextUpdatedAt(note.updatedAt) };
    archive.notes[archive.notes.indexOf(note)] = row;
  }
  return view(archive, day === row.date ? row : { ...row, date: day, occurrence: day }, true);
}

function update(archive, { id, degisiklikler, olusum, kapsam }, { stamp, time: { now } }) {
  const original = findNote(archive, id);
  if (!degisiklikler || typeof degisiklikler !== 'object' || !Object.keys(degisiklikler).length) fail('degisiklikler boş olamaz.');
  const series = Boolean(original.repeat && original.date);
  // Seride tik ayrı işlenir: öteki alanlar kapsama göre uygulanır, tik yalnız olusum gününe.
  const ticking = series && has(degisiklikler, 'yapildi');
  const { yapildi: done, ...others } = degisiklikler;
  const changed = ticking ? others : degisiklikler;
  if (ticking) {
    if (!isValidDateKey(olusum)) fail('olusum ver: tiklenecek günün tarihi (YYYY-AA-GG).');
    if (!Object.keys(changed).length) return { kayit: tick(archive, original, olusum, done, now) };
  }
  const result = (row, date) => ({ kayit: ticking ? tick(archive, row, date, done, now) : view(archive, row, true) });
  const onlyDone = Object.keys(changed).every(key => key === 'hatirlatma_tamam');
  if (series && !onlyDone) {
    const { scope, date } = seriesPart(original, { olusum, kapsam });
    if (scope === 'this' && !empty(changed.tekrar ?? null)) fail('Tek bir günün tekrarı değiştirilemez; kapsam sonrakiler ya da hepsi olmalı.');
    const shown = shownOn(original, date);
    const edited = applyFields(archive, shown, changed, stamp, now);
    if (!edited.date) {
      if (scope !== 'all') fail('Tarihi kaldırmak bütün seriyi etkiler: kapsam hepsi olmalı.');
    } else {
      const changes = Object.fromEntries(Object.entries(edited).filter(([key, value]) => !same(value, shown[key])));
      if (has(changed, 'tarih')) changes.date = edited.date;
      if (isTask(edited) === isTask(shown)) delete changes.task; // tikleri splitOccurrence taşır
      if (!Object.keys(changes).length) return result(original, date);
      return result(writeParts(archive, original, splitOccurrence(original, date, scope, changes, new Date(stamp)), now), edited.date);
    }
  }
  const note = { ...applyFields(archive, original, changed, stamp, now), updatedAt: nextUpdatedAt(original.updatedAt) };
  archive.notes[archive.notes.indexOf(original)] = note;
  return result(note, olusum);
}

function remove(archive, { id, olusum, kapsam }, { stamp, time: { now } }) {
  const note = findNote(archive, id);
  if (note.repeat && note.date && kapsam !== 'hepsi') {
    const { scope, date } = seriesPart(note, { olusum, kapsam });
    if (scope !== 'all') {
      const silinen = view(archive, { ...shownOn(note, date), occurrence: date }, true);
      writeParts(archive, note, splitOccurrence(note, date, scope, null, new Date(stamp)), now);
      return { silinen, kapsam };
    }
  }
  archive.notes = archive.notes.filter(row => row !== note);
  mark(archive, 'notes', id, nextUpdatedAt(note.updatedAt));
  return { silinen: view(archive, note, true) };
}

function saveGroup(archive, { grup, ad, renk }, { stamp, uid }) {
  const name = ad === undefined ? undefined : text(ad, 'Ad', 60).trim() || fail('Takvim adı boş olamaz.');
  let color;
  if (renk !== undefined) {
    color = groupColors[groupColorNames.findIndex(item => fold(item) === fold(renk))] ?? fail(`Renkler: ${groupColorNames.join(', ')}.`);
  }
  const original = grup === undefined ? null : findNamed(archive.groups, grup, 'grup');
  if (!original && !name) fail('Yeni takvim için ad ver; var olanı değiştirmek için grup ver.');
  if (original && !name && !color) fail('Yeni ad ya da renk ver.');
  const targetName = name ?? original.name;
  if (archive.groups.some(row => row !== original && fold(row.name) === fold(targetName))) {
    fail(`"${targetName}" adında bir takvim zaten var.`);
  }
  if (!original) {
    const row = { id: uid(), name, color: color ?? groupColors[archive.groups.length % groupColors.length], createdAt: stamp, updatedAt: stamp };
    archive.groups.push(row);
    return { eklenen: groupView(row) };
  }
  const row = { ...original, name: targetName, color: color ?? original.color,
    updatedAt: nextUpdatedAt(original.updatedAt ?? original.createdAt) };
  archive.groups[archive.groups.indexOf(original)] = row;
  return { grup: groupView(row) };
}

function tickRoutine(archive, { rutin, tarih, yapildi = true }, { stamp, time: { today } }) {
  const routine = findNamed(archive.routines, rutin, 'rutin');
  const date = tarih ?? today;
  if (!isValidDateKey(date)) fail('Tarih YYYY-AA-GG olmalı.');
  if (date > today) fail('Gelecek bir gün tiklenemez.');
  if (typeof yapildi !== 'boolean') fail('yapildi true ya da false olmalı.');
  const key = checkKey(routine.id, date);
  const current = archive.checks.find(check => check.routineId === routine.id && check.date === date);
  if (yapildi && !current) {
    const old = archive.deleted.find(row => row.store === 'checks' && row.id === key);
    archive.checks.push({ routineId: routine.id, date, checkedAt: old ? nextUpdatedAt(old.deletedAt) : stamp });
    unmark(archive, 'checks', key);
  } else if (!yapildi && current) {
    archive.checks = archive.checks.filter(check => check !== current);
    mark(archive, 'checks', key, current.checkedAt ? nextUpdatedAt(current.checkedAt) : stamp);
  }
  return { rutin: routine.name, tarih: date, yapildi, seri: routineStreak(routine, archive.checks, today) };
}

const alarmView = ({ id, name, times, days, on }) => ({ id, ad: name, saatler: times,
  gunler: days.length === 7 ? 'her gün' : days.map(day => dayNames[day]), acik: on });

function saveAlarm(archive, { hatirlatici, ad, saatler, gunler, acik, sil }, { stamp, uid }) {
  const original = hatirlatici === undefined ? null : findNamed(listAlarms(archive.alarms), hatirlatici, 'hatırlatıcı');
  const replace = row => { archive.alarms[archive.alarms.indexOf(original)] = { ...row, updatedAt: nextUpdatedAt(original.updatedAt) }; };
  if (sil === true) {
    if (!original) fail('Silinecek hatırlatıcıyı hatirlatici alanında ver.');
    replace({ ...original, removed: true });
    return { silinen: alarmView(original) };
  }
  if (!original && (ad === undefined || saatler === undefined)) fail('Yeni hatırlatıcı için ad ve saatler ver.');
  if (saatler !== undefined && (!Array.isArray(saatler) || !saatler.length || saatler.length > maxTimes
      || !saatler.every(time => typeof time === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/u.test(time)))) fail(`saatler 1–${maxTimes} tane SS:DD olmalı.`);
  if (gunler !== undefined && (!Array.isArray(gunler) || !gunler.length || !gunler.every(day => dayNames.includes(day)))) fail(`gunler: ${dayNames.join(', ')}.`);
  if (acik !== undefined && typeof acik !== 'boolean') fail('acik true ya da false olmalı.');
  const made = createAlarm(ad === undefined ? original.name : text(ad, 'Ad', maxName), saatler ?? original.times,
    gunler?.map(day => dayNames.indexOf(day)) ?? original?.days, original?.id ?? uid(), stamp) ?? fail('Ad boş olamaz.');
  const row = { ...made, on: acik ?? original?.on ?? true };
  if (!original) {
    const twin = listAlarms(archive.alarms).find(alarm => fold(alarm.name) === fold(row.name));
    if (twin) fail(`"${twin.name}" hatırlatıcısı zaten var (${twin.times.join(', ')}); değiştirmek için hatirlatici alanında ver.`);
    archive.alarms.push(row);
    return { eklenen: alarmView(row) };
  }
  replace({ ...row, createdAt: original.createdAt });
  return { hatirlatici: alarmView(row) };
}

// ---- tanımlar
const string = (description, extra = {}) => ({ type: 'string', description, ...extra });
const nullable = (description, extra = {}) => ({ type: ['string', 'null'], description, ...extra });
const schema = (properties, required = []) => ({ type: 'object', properties, required, additionalProperties: false });
const seriesFields = {
  olusum: string('Tekrarlanan kayıtta hangi gün: ozet ya da ara sonucundaki tarih. Seride yapildi için zorunlu.'),
  kapsam: string('Yalnız tekrarlanan kayıtta ve orada zorunlu: yalnız o gün, o gün ve sonrakiler ya da bütün seri.', { enum: Object.keys(scopes) }),
};
const recordId = string('Kayıt kimliği (ara ya da ozet sonucundaki id).');
const fields = {
  baslik: string('Başlık ya da eser adı. Verilmezse metnin ilk satırı.', { maxLength: limits.baslik }),
  metin: string('Notun gövdesi (tarifte malzeme ve yapılış).', { maxLength: limits.metin }),
  tur: string('Not, Link, Tarif, Film, Dizi, Anime, Kitap; hazır türler (Tiyatro, Opera, Müzikal, Konser, Sergi, Belgesel, Oyun, Albüm, Podcast, Manga) ya da ozet aracındaki özel tür adı. Verilmezse Not, link varsa Link.'),
  grup: nullable('Takvimin (grubun) adı ya da kimliği; yalnız tarihli kayıtlara verilir. Boş: Diğer takvim.'),
  link: nullable('http(s) adresi. Boş: kaldır.'),
  tarih: nullable('Takvim günü YYYY-AA-GG. Boş: tarihsiz.'),
  baslangic: nullable('Etkinlik başlangıcı SS:DD (tarih ve bitis de gerekir).'),
  bitis: nullable('Etkinlik bitişi SS:DD. bitis_gunu varsa o güne aittir.'),
  bitis_gunu: nullable('Çok günlü ya da gece yarısını geçen etkinliğin son günü YYYY-AA-GG. Boş: tek günlük.'),
  tekrar: {
    type: ['object', 'null'], description: 'Tekrar kuralı; tarih ilk gündür. Boş: tekrar kalksın. Verilince eski kuralın yerine geçer.',
    additionalProperties: false, required: ['siklik'],
    properties: {
      siklik: string('Birim.', { enum: Object.keys(freqs) }),
      aralik: { type: 'integer', minimum: 1, maximum: 99, description: 'Kaç birimde bir; varsayılan 1.' },
      gunler: { type: 'array', items: { type: 'string', enum: dayNames }, description: 'Yalnız haftalıkta; verilmezse tarihin günü.' },
      bitis_tarihi: nullable('Son gün YYYY-AA-GG. Boş: süresiz.'),
      kez: { type: ['integer', 'null'], minimum: 1, maximum: 999, description: 'Toplam kaç kez; bitis_tarihi yerine.' },
      haftanin_gunune_gore: { type: 'boolean', description: 'Aylıkta: ayın aynı haftasının aynı günü (ör. her ayın 3. çarşambası).' },
    },
  },
  konum: nullable('Yer ya da adres.', { maxLength: limits.konum }),
  renk: nullable('Takvimdeki rengi; boş: grubunun rengi.', { enum: [...groupColorNames, null] }),
  once_hatirlat: { type: ['integer', 'null'], minimum: -1440, maximum: 40320,
    description: 'Başlangıçtan kaç dakika önce hatırlatılsın; tekrarlarda her seferinde. Saatsiz kayıtta gün başına göre: −540 o gün 09:00. Boş: kaldır.' },
  hatirlatma: nullable('Tek seferlik: YYYY-AA-GG ya da YYYY-AA-GGTSS:DD. Boş: kaldır.'),
  durum: string('Yalnız eserlerde: yapilacak (izlenecek, okunacak) ya da bitti (izlendi, okundu).', { enum: ['yapilacak', 'bitti'] }),
  ilerleme: { type: ['integer', 'null'], minimum: 1, maximum: 9999, description: 'Kalınan yer: dizi, anime ve mangada bölüm, kitapta sayfa. Durumu değiştirmez. Boş: kaldır.' },
  puan: { type: ['integer', 'null'], minimum: 1, maximum: 100, description: 'Yalnız eserlerde, 100 üzerinden. Puan verilen eser bitti sayılır. Boş: puanı kaldır.' },
  elestiri: string('Kullanıcının eser hakkındaki yorumu.', { maxLength: limits.elestiri }),
  gorev: { type: ['boolean', 'null'], description: 'true: tiklenecek yapılacak iş (tarih gerekir, saat gerekmez; eser olamaz). Yemek planı gibi tiklenmeyecek gün notunda verme. false ya da boş: düz kayıt.' },
  yapildi: { type: 'boolean', description: 'Yalnız görevde: tik. Tekrarlanan görevde yalnız olusum gününü işaretler; tek başınaysa kapsam gerekmez.' },
};

export const tools = [
  {
    name: 'ozet', title: 'Notita özeti', run: overview, annotations: { readOnlyHint: true },
    description: 'Şu anki tarih ve saat, bugün, bu hafta, hatırlatmalar, rutinler, hatırlatıcılar (günlük mini alarmlar), geciken görevler, gelen kutusu, son değişenler, gruplar (takvimler; yalnız tarihli kayıtlara aittir) ve türler (alan: not ya da kutuphane). Değişiklik yapmadan önce çağır.',
    inputSchema: schema({}),
  },
  {
    name: 'ara', title: 'Kayıtlarda ara', run: search, annotations: { readOnlyHint: true },
    description: 'Kayıtları metin, tür, grup, durum, görev tiki, tarih ve puanla süzer; hepsi isteğe bağlıdır. Tarih aralığı verilirse tekrarlanan kayıtlar o aralıktaki her günüyle gelir. Uzun metinler kısaltılır, tamamı için getir.',
    inputSchema: schema({
      metin: string('Başlık, metin, eleştiri ya da adreste geçen söz.'), tur: string('Tür adı.'), grup: string('Grup adı ya da kimliği.'),
      durum: fields.durum, gorev: string('Yalnız görevler: açık, yapılmış ya da hepsi.', { enum: ['acik', 'yapildi', 'hepsi'] }), baslangic: string('Takvim tarihi bu günden itibaren, YYYY-AA-GG.'), bitis: string('Takvim tarihi bu güne kadar, YYYY-AA-GG.'),
      en_az_puan: { type: 'integer', minimum: 1, maximum: 100, description: 'Yalnız puanı en az bu olan eserler, 100 üzerinden.' }, sirala: string('Varsayılan yeni; tarih aralığında tarih.', { enum: Object.keys(orders) }),
      limit: { type: 'integer', minimum: 1, maximum: 100, description: 'Varsayılan 20.' },
      atla: { type: 'integer', minimum: 0, description: 'Sonraki sayfa için sonraki_atla değeri.' },
    }),
  },
  {
    name: 'getir', title: 'Kaydı getir', run: (archive, { id }) => ({ kayit: view(archive, findNote(archive, id), true) }),
    annotations: { readOnlyHint: true }, description: 'Bir kaydın bütün alanlarını ve tam metnini getirir.',
    inputSchema: schema({ id: recordId }, ['id']),
  },
  {
    name: 'ekle', title: 'Kayıt ekle', run: add, write: true, annotations: { readOnlyHint: false, destructiveHint: false },
    description: 'Bir ya da daha çok kayıt ekler: not, link, tarif, eser, saatli etkinlik ya da görev (yapılacak iş: gorev true; tiklenmeyecek gün notu düz kayıt). Aynısı zaten varsa yeniden eklemez, zaten_var içinde bildirir.',
    inputSchema: schema({ kayitlar: { type: 'array', minItems: 1, maxItems: 50, items: schema({ ...fields,
      yine_de_ekle: { type: 'boolean', description: 'Aynısı olsa da ekle; yalnız kullanıcı isterse.' } }) } }, ['kayitlar']),
  },
  {
    name: 'guncelle', title: 'Kaydı değiştir', run: update, write: true, annotations: { readOnlyHint: false, destructiveHint: true },
    description: 'Yalnız verilen alanları değiştirir. metin ve elestiri eskisinin yerine geçer: ekleme yapacaksan önce getir ile tamamını al. Tekrarlanan kayıtta kapsam zorunludur (yalnız yapildi veriliyorsa yalnız olusum).',
    inputSchema: schema({ id: recordId, degisiklikler: schema({ ...fields,
      hatirlatma_tamam: { type: 'boolean', description: 'Hatırlatmayı tamamlandı say.' } }), ...seriesFields }, ['id', 'degisiklikler']),
  },
  {
    name: 'sil', title: 'Kaydı sil', run: remove, write: true, annotations: { readOnlyHint: false, destructiveHint: true },
    description: 'Bir kaydı bütün cihazlardan siler. Yalnız kullanıcı açıkça isterse kullan; silinen kaydın metni cevapta döner. Tekrarlanan kayıtta kapsam zorunludur.',
    inputSchema: schema({ id: recordId, ...seriesFields }, ['id']),
  },
  {
    name: 'grup_kaydet', title: 'Takvim ekle ya da değiştir', run: saveGroup, write: true, annotations: { readOnlyHint: false, destructiveHint: false },
    description: 'Yeni takvim (grup) oluşturur. Takvimler yalnız tarihli kayıtlara aittir. grup verilirse adını ya da rengini günceller. Liste ve kimlikler ozet aracındadır.',
    inputSchema: schema({ grup: string('Değiştirilecek grubun adı ya da kimliği.'), ad: string('Yeni ad.', { maxLength: 60 }),
      renk: string('Renk adı.', { enum: groupColorNames }) }),
  },
  {
    name: 'rutin_tikle', title: 'Rutini tikle', run: tickRoutine, write: true,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    description: 'Bir rutini bir gün için yapıldı sayar ya da tiki kaldırır.',
    inputSchema: schema({ rutin: string('Rutin adı ya da kimliği.'), tarih: string('YYYY-AA-GG; varsayılan bugün.'),
      yapildi: { type: 'boolean', description: 'Varsayılan true; false tiki kaldırır.' } }, ['rutin']),
  },
  {
    name: 'hatirlatici_kaydet', title: 'Hatırlatıcı kur ya da değiştir', run: saveAlarm, write: true,
    annotations: { readOnlyHint: false, destructiveHint: true },
    description: 'İlaç, takviye gibi şeyler için telefonda her gün aynı saatte çalan mini alarm kurar; hatirlatici verilirse onu değiştirir, kapatır ya da siler. Takvimde görünmez, tiklenmez.',
    inputSchema: schema({ hatirlatici: string('Değiştirilecek hatırlatıcının adı ya da kimliği (ozet).'), ad: string('Bildirimde yazacak ad, ör. Kreatin 5 g.', { maxLength: maxName }),
      saatler: { type: 'array', minItems: 1, maxItems: maxTimes, items: string('SS:DD') },
      gunler: { type: 'array', items: string('Gün', { enum: dayNames }), description: 'Verilmezse her gün.' },
      acik: { type: 'boolean', description: 'false: silmeden kapatır.' },
      sil: { type: 'boolean', description: 'true: siler; yalnız kullanıcı açıkça isterse.' } }),
  },
];

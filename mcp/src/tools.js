// Claude'un araçları: hepsi Drive'daki arşivin (notita.json) bir kopyası üzerinde çalışan saf işlevler.
// Kurallar uygulamanın düzenleyicisiyle aynıdır (js/editor.js) ve js/model.js'ten paylaşılır.
import {
  checkKey, createNote, groupChecks, groupColorNames, groupColors, isMedia, isValidDateKey, nextUpdatedAt,
  normalizeEvent, normalizeGroupColor, normalizeUrl, noteMatches, noteScore, parseScore, routinesForDay,
  routineStreak, sourceFor, upcomingNotes, urlDomain, validReminder,
} from '../../js/model.js?v=27';
import { builtins, catalog, normalizeKind, verbs } from '../../js/kinds.js?v=27';

export class ToolError extends Error {}
const fail = message => { throw new ToolError(message); };
const has = (object, key) => Object.hasOwn(object, key);
const fold = value => String(value ?? '').toLocaleLowerCase('tr').normalize('NFKD')
  .replace(/\p{M}/gu, '').replace(/ı/gu, 'i').trim();

// Sunucu UTC'de çalışır; "bugün" kullanıcının saat dilimindedir.
export function clock(zone, now = new Date()) {
  const format = new Intl.DateTimeFormat('en-CA', { timeZone: zone, hourCycle: 'h23', year: 'numeric',
    month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
  const part = Object.fromEntries(format.formatToParts(now).map(({ type, value }) => [type, value]));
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

function view(archive, note, full = false) {
  return compact({
    id: note.id, tur: kindName(archive, note.kind), baslik: note.title,
    metin: full ? note.text : note.text === note.title ? null : short(note.text, 160),
    link: note.url, grup: archive.groups.find(group => group.id === note.groupId)?.name,
    durum: statusName(archive, note), puan: isMedia(note.kind) ? noteScore(note) : null,
    elestiri: full ? note.review : short(note.review, 160),
    tarih: note.date, saat: note.event ? `${note.event.start}–${note.event.end}` : null,
    hatirlatma: note.remindAt, hatirlatma_tamam: note.remindAt ? note.remindDone === true : null,
    gelen_kutusunda: note.inbox === true || null,
    ...(full && { bitirme: note.doneAt, kapak: coverName(note.cover), eklendi: note.createdAt, degisti: note.updatedAt }),
  });
}
const groupView = row => ({ id: row.id, ad: row.name, renk: groupColorNames[groupColors.indexOf(normalizeGroupColor(row.color))] });

// ---- alanlar
const limits = { baslik: 300, metin: 50000, elestiri: 20000 };
const fieldNames = ['baslik', 'metin', 'tur', 'grup', 'link', 'tarih', 'baslangic', 'bitis', 'hatirlatma',
  'hatirlatma_tamam', 'durum', 'puan', 'elestiri'];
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
  return normalizeEvent({ start, end })
    ?? fail('Başlangıç ve bitiş SS:DD olmalı; bitiş aynı gün içinde, başlangıçtan sonra olmalı.');
}

// Verilen alanları uygular: verilmeyen alan değişmez, boş değer (null ya da "") alanı temizler.
function applyFields(archive, original, fields, stamp) {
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
  }
  if (has(fields, 'grup')) {
    note.groupId = empty(fields.grup) ? null : findNamed(archive.groups, fields.grup, 'grup').id;
    if (note.groupId) note.inbox = false;
  }
  if (has(fields, 'link')) {
    note.url = empty(fields.link) ? null : normalizeUrl(fields.link) ?? fail('Link http:// ya da https:// ile başlamalı.');
    note.source = sourceFor(note.url);
  }
  if (has(fields, 'tarih')) {
    if (!empty(fields.tarih) && !isValidDateKey(fields.tarih)) fail('Tarih YYYY-AA-GG olmalı.');
    note.date = fields.tarih || null;
    if (!note.date) note.event = null;
  }
  if (has(fields, 'baslangic') || has(fields, 'bitis')) note.event = applyEvent(note, fields);
  if (has(fields, 'hatirlatma')) {
    if (!empty(fields.hatirlatma) && !validReminder(fields.hatirlatma)) {
      fail('Hatırlatma YYYY-AA-GG ya da YYYY-AA-GGTSS:DD olmalı.');
    }
    const remindAt = fields.hatirlatma || null;
    if (remindAt !== (note.remindAt ?? null)) note.remindDone = false;
    note.remindAt = remindAt;
  }
  if (has(fields, 'hatirlatma_tamam')) {
    if (!note.remindAt) fail('Bu kayıtta hatırlatma yok.');
    note.remindDone = fields.hatirlatma_tamam === true;
  }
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
    bu_hafta: week.filter(note => note.date !== today).slice(0, 30).map(brief),
    zamani_gelen_hatirlatmalar: reminders.filter(due).slice(0, 20).map(brief),
    yaklasan_hatirlatmalar: reminders.filter(note => !due(note)).slice(0, 10).map(brief),
    bugunun_rutinleri: todays.map(routine => ({ id: routine.id, ad: routine.name,
      yapildi: checks.get(routine.id)?.has(today) ?? false, seri: routineStreak(routine, checks, today) })),
    diger_rutinler: archive.routines.filter(routine => !todays.includes(routine)).map(({ id, name }) => ({ id, ad: name })),
    gelen_kutusu: archive.notes.filter(note => note.inbox === true).slice(-10).map(brief),
    son_degisenler: [...archive.notes].sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt)).slice(0, 5).map(brief),
    bekleyen_eserler: Object.fromEntries([...new Set(todo.map(note => note.kind))]
      .map(kind => [kindName(archive, kind), todo.filter(note => note.kind === kind).length])),
    gruplar: archive.groups.map(group => ({ ...groupView(group),
      kayit: archive.notes.filter(note => note.groupId === group.id).length })),
    turler: [...Object.values(builtinNames), ...archive.kinds.map(row => row.name)],
    toplam_kayit: archive.notes.length,
  };
}

const orders = {
  yeni: (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt),
  eski: (a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt),
  puan: (a, b) => (noteScore(b) ?? 0) - (noteScore(a) ?? 0),
  tarih: (a, b) => (a.date ?? '9999').localeCompare(b.date ?? '9999'),
};

function search(archive, input) {
  const { baslangic: from, bitis: to, en_az_puan: minimum } = input;
  for (const day of [from, to]) if (day && !isValidDateKey(day)) fail('Tarih YYYY-AA-GG olmalı.');
  const kind = input.tur ? findKind(archive, input.tur) : null;
  const group = input.grup ? findNamed(archive.groups, input.grup, 'grup').id : null;
  const status = input.durum ? parseStatus(input.durum) : null;
  const order = input.sirala ?? 'yeni';
  if (!has(orders, order)) fail('sirala: yeni, eski, puan ya da tarih.');
  const needle = text(input.metin ?? '', 'Metin', 200).trim();
  const matches = note => !needle || noteMatches(note, needle.toLocaleLowerCase('tr'), needle.toLowerCase())
    || fold([note.title, note.text, note.review].join('\n')).includes(fold(needle));
  const found = archive.notes.filter(note => (!kind || note.kind === kind) && (!group || note.groupId === group)
    && (!status || note.status === status) && (!from || (note.date && note.date >= from))
    && (!to || (note.date && note.date <= to)) && (!minimum || (noteScore(note) ?? 0) >= minimum) && matches(note))
    .sort(orders[order]);
  const size = Math.min(Math.max(Math.trunc(input.limit) || 20, 1), 100);
  const skip = Math.max(Math.trunc(input.atla) || 0, 0);
  return { toplam: found.length, kayitlar: found.slice(skip, skip + size).map(note => view(archive, note)),
    ...(found.length > skip + size && { sonraki_atla: skip + size }) };
}

function add(archive, { kayitlar }, { stamp, uid }) {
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
      const note = applyFields(archive, { ...base, createdAt, updatedAt: createdAt }, fields, createdAt);
      const twin = force !== true && archive.notes.find(other => other.kind === note.kind && fold(other.title) === fold(note.title)
        && (isMedia(note.kind) || (other.text === note.text && (other.date ?? null) === note.date && (other.url ?? null) === note.url)));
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

function update(archive, { id, degisiklikler }, { stamp }) {
  const original = findNote(archive, id);
  if (!degisiklikler || typeof degisiklikler !== 'object' || !Object.keys(degisiklikler).length) fail('degisiklikler boş olamaz.');
  const note = { ...applyFields(archive, original, degisiklikler, stamp), updatedAt: nextUpdatedAt(original.updatedAt) };
  archive.notes[archive.notes.indexOf(original)] = note;
  return { kayit: view(archive, note, true) };
}

function remove(archive, { id }) {
  const note = findNote(archive, id);
  archive.notes = archive.notes.filter(row => row !== note);
  mark(archive, 'notes', id, nextUpdatedAt(note.updatedAt));
  return { silinen: view(archive, note, true) };
}

function saveGroup(archive, { grup, ad, renk }, { stamp, uid }) {
  const name = ad === undefined ? undefined : text(ad, 'Ad', 60).trim() || fail('Grup adı boş olamaz.');
  let color;
  if (renk !== undefined) {
    color = groupColors[groupColorNames.findIndex(item => fold(item) === fold(renk))] ?? fail(`Renkler: ${groupColorNames.join(', ')}.`);
  }
  const original = grup === undefined ? null : findNamed(archive.groups, grup, 'grup');
  if (!original && !name) fail('Yeni grup için ad ver; var olanı değiştirmek için grup ver.');
  if (original && !name && !color) fail('Yeni ad ya da renk ver.');
  if (name && archive.groups.some(row => row !== original && fold(row.name) === fold(name))) fail(`"${name}" adında bir grup zaten var.`);
  if (!original) {
    const row = { id: uid(), name, color: color ?? groupColors[archive.groups.length % groupColors.length], createdAt: stamp, updatedAt: stamp };
    archive.groups.push(row);
    return { eklenen: groupView(row) };
  }
  const row = { ...original, name: name ?? original.name, color: color ?? original.color,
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

// ---- tanımlar
const string = (description, extra = {}) => ({ type: 'string', description, ...extra });
const nullable = (description, extra = {}) => ({ type: ['string', 'null'], description, ...extra });
const schema = (properties, required = []) => ({ type: 'object', properties, required, additionalProperties: false });
const recordId = string('Kayıt kimliği (ara ya da ozet sonucundaki id).');
const fields = {
  baslik: string('Başlık ya da eser adı. Verilmezse metnin ilk satırı.', { maxLength: limits.baslik }),
  metin: string('Notun gövdesi (tarifte malzeme ve yapılış).', { maxLength: limits.metin }),
  tur: string('Not, Link, Tarif, Film, Dizi, Anime, Kitap; hazır türler (Tiyatro, Opera, Müzikal, Konser, Sergi, Belgesel, Oyun, Albüm, Podcast, Manga) ya da ozet aracındaki özel tür adı. Verilmezse Not, link varsa Link.'),
  grup: nullable('Var olan grubun adı ya da kimliği. Boş: grupsuz.'),
  link: nullable('http(s) adresi. Boş: kaldır.'),
  tarih: nullable('Takvim günü YYYY-AA-GG. Boş: tarihsiz.'),
  baslangic: nullable('Etkinlik başlangıcı SS:DD (tarih ve bitis de gerekir).'),
  bitis: nullable('Etkinlik bitişi SS:DD, aynı gün içinde.'),
  hatirlatma: nullable('YYYY-AA-GG ya da YYYY-AA-GGTSS:DD. Boş: kaldır.'),
  durum: string('Yalnız eserlerde: yapilacak (izlenecek, okunacak) ya da bitti (izlendi, okundu).', { enum: ['yapilacak', 'bitti'] }),
  puan: { type: ['integer', 'null'], minimum: 1, maximum: 100, description: 'Yalnız eserlerde, 100 üzerinden. Puan verilen eser bitti sayılır. Boş: puanı kaldır.' },
  elestiri: string('Kullanıcının eser hakkındaki yorumu.', { maxLength: limits.elestiri }),
};

export const tools = [
  {
    name: 'ozet', title: 'Notita özeti', run: overview, annotations: { readOnlyHint: true },
    description: 'Şu anki tarih ve saat, bugün, bu hafta, hatırlatmalar, rutinler, gelen kutusu, son değişenler, gruplar ve türler. Değişiklik yapmadan önce çağır.',
    inputSchema: schema({}),
  },
  {
    name: 'ara', title: 'Kayıtlarda ara', run: search, annotations: { readOnlyHint: true },
    description: 'Kayıtları metin, tür, grup, durum, tarih ve puanla süzer; hepsi isteğe bağlıdır. Uzun metinler kısaltılır, tamamı için getir.',
    inputSchema: schema({
      metin: string('Başlık, metin, eleştiri ya da adreste geçen söz.'), tur: string('Tür adı.'), grup: string('Grup adı ya da kimliği.'),
      durum: fields.durum, baslangic: string('Takvim tarihi bu günden itibaren, YYYY-AA-GG.'), bitis: string('Takvim tarihi bu güne kadar, YYYY-AA-GG.'),
      en_az_puan: { type: 'integer', minimum: 1, maximum: 100 }, sirala: string('Varsayılan yeni.', { enum: Object.keys(orders) }),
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
    description: 'Bir ya da daha çok kayıt ekler: not, link, tarif, eser ya da saatli etkinlik. Aynısı zaten varsa yeniden eklemez, zaten_var içinde bildirir.',
    inputSchema: schema({ kayitlar: { type: 'array', minItems: 1, maxItems: 50, items: schema({ ...fields,
      yine_de_ekle: { type: 'boolean', description: 'Aynısı olsa da ekle; yalnız kullanıcı isterse.' } }) } }, ['kayitlar']),
  },
  {
    name: 'guncelle', title: 'Kaydı değiştir', run: update, write: true, annotations: { readOnlyHint: false, destructiveHint: true },
    description: 'Yalnız verilen alanları değiştirir. metin ve elestiri eskisinin yerine geçer: ekleme yapacaksan önce getir ile tamamını al.',
    inputSchema: schema({ id: recordId, degisiklikler: schema({ ...fields,
      hatirlatma_tamam: { type: 'boolean', description: 'Hatırlatmayı tamamlandı say.' } }) }, ['id', 'degisiklikler']),
  },
  {
    name: 'sil', title: 'Kaydı sil', run: remove, write: true, annotations: { readOnlyHint: false, destructiveHint: true },
    description: 'Bir kaydı bütün cihazlardan siler. Yalnız kullanıcı açıkça isterse kullan; silinen kaydın metni cevapta döner.',
    inputSchema: schema({ id: recordId }, ['id']),
  },
  {
    name: 'grup_kaydet', title: 'Grup ekle ya da değiştir', run: saveGroup, write: true, annotations: { readOnlyHint: false, destructiveHint: false },
    description: 'grup verilmezse yeni grup ekler; verilirse o grubun adını ya da rengini değiştirir. Grupların listesi ozet aracındadır.',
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
];

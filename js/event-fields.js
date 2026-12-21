import { groupColorNames, groupColorOrder, groupColors, isValidDateKey, normalizeDays } from './model.js?v=36';
import { normalizeEndDate, normalizeRepeat } from './recurrence.js?v=36';
import { cloneIcon, dayDate, dot, element, setupIcons } from './ui.js?v=36';

const byId = (id) => document.getElementById(id);
const longDate = new Intl.DateTimeFormat('tr-TR', { day: 'numeric', month: 'long', timeZone: 'UTC' });
const weekdayName = new Intl.DateTimeFormat('tr-TR', { weekday: 'long', timeZone: 'UTC' });
const dayNames = [[1, 'Pt', 'Pazartesi'], [2, 'Sa', 'Salı'], [3, 'Ça', 'Çarşamba'], [4, 'Pe', 'Perşembe'], [5, 'Cu', 'Cuma'], [6, 'Ct', 'Cumartesi'], [0, 'Pz', 'Pazar']];
const timed = [[0, 'Başlarken'], [5, '5 dakika önce'], [10, '10 dakika önce'], [15, '15 dakika önce'], [30, '30 dakika önce'], [60, '1 saat önce'], [120, '2 saat önce'], [1440, '1 gün önce'], [2880, '2 gün önce'], [10080, '1 hafta önce']];
const allDay = [[-540, 'Aynı gün 09:00'], [900, '1 gün önce 09:00'], [2340, '2 gün önce 09:00'], [9540, '1 hafta önce 09:00']];

const markup = `
<div class="field">
  <label for="repeat-kind" data-icon="repeat">Tekrar</label>
  <select id="repeat-kind"></select>
  <div id="repeat-custom" class="repeat-custom" hidden>
    <span class="repeat-every">Her <input id="repeat-interval" type="number" min="1" max="99" value="1" inputmode="numeric" aria-label="Tekrar aralığı">
      <select id="repeat-freq" aria-label="Tekrar birimi"><option value="day">gün</option><option value="week">hafta</option><option value="month">ay</option><option value="year">yıl</option></select></span>
    <div id="repeat-days" class="day-chips" role="group" aria-label="Haftanın günleri"></div>
  </div>
  <div id="repeat-end" class="repeat-end" hidden>
    <select id="repeat-stop" aria-label="Tekrarın bitişi"><option value="">Hiç bitmez</option><option value="until">Şu tarihte biter</option><option value="count">Şu kadar kez</option></select>
    <input id="repeat-until" type="date" aria-label="Son tekrar tarihi" hidden>
    <input id="repeat-count" type="number" min="1" max="999" value="10" inputmode="numeric" aria-label="Kaç kez" hidden>
  </div>
</div>
<details id="event-more" class="event-more">
  <summary>Daha fazla</summary>
  <div class="field"><label for="end-date">Bitiş günü</label>
    <div class="date-row"><input id="end-date" type="date"><button id="clear-end-date" type="button" class="icon-button" data-icon="close" aria-label="Bitiş gününü temizle" hidden></button></div></div>
  <div class="field"><label for="location" data-icon="pin">Konum</label>
    <div class="url-row"><input id="location" type="text" maxlength="200" autocomplete="off"><a id="open-map" class="icon-button" data-icon="external" aria-label="Haritada aç" target="_blank" rel="noopener noreferrer" hidden></a></div></div>
  <div class="field"><span id="event-color-label" class="field-label">Renk</span><div id="event-colors" class="group-colors" role="group" aria-labelledby="event-color-label"></div></div>
  <button id="duplicate" type="button" class="chip" data-icon="copy">Çoğalt</button>
</details>`;

let root;
let opened;                      // düzenleyici açıldığındaki kural (istisnalar dışında)

const select = (node, options, value) => {
  node.replaceChildren(...options.map(([id, name]) => Object.assign(element('option', '', name), { value: id })));
  node.value = value;
};
const weekOf = (date) => dayDate(date).getUTCDay();
const plain = (rule) => rule && JSON.stringify({ ...rule, except: [] });

function kindOf(rule, date) {
  if (!rule) return '';
  if (rule.interval !== 1) return 'custom';
  if (rule.freq === 'week') {
    if (String(rule.days) === '1,2,3,4,5') return 'workdays';
    return !rule.days.length || String(rule.days) === String(weekOf(date)) ? 'week' : 'custom';
  }
  return rule.monthBy === 'weekday' ? (rule.monthOrdinal === -1 ? 'last' : 'weekday') : rule.freq;
}

function kindOptions(date, current) {
  const day = dayDate(date);
  const name = weekdayName.format(day);
  const nth = Math.ceil(day.getUTCDate() / 7);
  const month = new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth() + 1, 0)).getUTCDate();
  const list = [['', 'Tekrarlanmaz'], ['day', 'Her gün'], ['week', `Her hafta ${name}`], ['workdays', 'Hafta içi her gün'],
    ['month', `Her ayın ${day.getUTCDate()}. günü`]];
  if (nth < 5) list.push(['weekday', `Her ayın ${nth}. ${name} günü`]);
  if (day.getUTCDate() > month - 7 || current === 'last') list.push(['last', `Her ayın son ${name} günü`]);
  list.push(['year', `Her yıl ${longDate.format(day)}`], ['custom', 'Özel…']);
  return list;
}

const pressedDays = () => [...byId('repeat-days').querySelectorAll('[aria-pressed="true"]')].map(button => Number(button.dataset.day)).sort();

function readRule(date) {
  const kind = byId('repeat-kind').value;
  if (!kind) return null;
  const rule = { freq: kind, interval: 1, days: [], until: null, count: null, except: [] };
  if (kind === 'workdays') Object.assign(rule, { freq: 'week', days: [1, 2, 3, 4, 5] });
  if (kind === 'weekday' || kind === 'last') Object.assign(rule, { freq: 'month', monthBy: 'weekday', ...(kind === 'last' ? { monthOrdinal: -1 } : {}) });
  if (kind === 'custom') {
    rule.freq = byId('repeat-freq').value;
    rule.interval = Math.min(99, Math.max(1, Math.round(byId('repeat-interval').valueAsNumber) || 1));
    if (rule.freq === 'week') rule.days = pressedDays();
  }
  const stop = byId('repeat-stop').value;
  if (stop === 'until') rule.until = byId('repeat-until').value || null;
  if (stop === 'count') rule.count = Math.min(999, Math.max(1, Math.round(byId('repeat-count').valueAsNumber) || 1));
  return normalizeRepeat(rule, date);
}

function drawRepeat() {
  const kind = byId('repeat-kind').value;
  const stop = byId('repeat-stop').value;
  byId('repeat-custom').hidden = kind !== 'custom';
  byId('repeat-days').hidden = byId('repeat-freq').value !== 'week';
  byId('repeat-end').hidden = !kind;
  byId('repeat-until').hidden = stop !== 'until';
  byId('repeat-count').hidden = stop !== 'count';
}

// Tarih ya da saat değişince seçenek adları ve hatırlatma listesi yenilenir.
export function refresh() {
  if (!root) return;
  const date = byId('note-date').value;
  const valid = isValidDateKey(date);
  root.hidden = !valid;
  byId('event-more').hidden = !valid;
  const before = byId('remind-before');
  before.hidden = !valid;
  const special = !valid || before.value === 'custom';
  byId('reminder-field').querySelector('.reminder-inputs').hidden = !special;
  if (!valid) return;
  const kind = byId('repeat-kind').value;
  const options = kindOptions(date, kind);
  select(byId('repeat-kind'), options, options.some(([id]) => id === kind) ? kind : 'last');
  const end = byId('end-date');
  end.min = date;
  byId('repeat-until').min = date;
  byId('clear-end-date').hidden = !end.value;
  drawBefore(before.value);
  drawRepeat();
  const place = byId('location').value.trim();
  const map = byId('open-map');
  map.hidden = !place;
  if (place) map.href = 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(place);
}

function drawBefore(value) {
  const list = byId('event-start').value ? timed : allDay;
  const options = [['', 'Yok'], ...list.map(([id, name]) => [String(id), name]), ['custom', 'Gün ve saat seç…']];
  if (!options.some(([id]) => id === value)) {
    // Saatli kayıt tüm güne döndüyse (ya da tersi) en yakın karşılık; dosyadan gelen özel süre aynen kalır.
    const known = [...timed, ...allDay].some(([id]) => String(id) === value);
    if (known) value = byId('event-start').value ? (Number(value) < 0 ? '0' : '1440') : Number(value) < 900 ? '-540' : '900';
    else options.splice(1, 0, [value, `${value} dakika önce`]);
  }
  select(byId('remind-before'), options, value);
}

function drawColors(color) {
  const option = (value, name) => {
    const label = element('label', 'color-option');
    label.title = name;
    const input = element('input', 'sr-only');
    Object.assign(input, { type: 'radio', name: 'event-color', value, checked: value === (color ?? '') });
    input.setAttribute('aria-label', name);
    label.append(input, dot(value || null));
    return label;
  };
  byId('event-colors').replaceChildren(option('', 'Grup rengi'), ...groupColorOrder.map(index => option(groupColors[index], groupColorNames[index])));
}

export function init(onDuplicate) {
  if (!byId('event-field')) return;
  root = element('div', 'schedule');
  root.innerHTML = markup;
  byId('event-field').after(root);
  byId('repeat-days').append(...dayNames.map(([day, short, name]) => {
    const button = element('button', 'chip', short);
    button.type = 'button';
    button.dataset.day = day;
    button.setAttribute('aria-label', name);
    return button;
  }));
  const before = element('select');
  before.id = 'remind-before';
  before.setAttribute('aria-label', 'Ne zaman hatırlatılsın');
  byId('reminder-field').querySelector('.reminder-inputs').before(before);
  setupIcons(root);
  byId('event-more').querySelector('summary').append(cloneIcon('chevron'));
  // Az kullanılanlar hatırlatmadan sonra, en sonda durur.
  const more = byId('event-more');
  more.classList.add('schedule');
  more.addEventListener('change', refresh);
  more.addEventListener('input', event => { if (event.target.id === 'location') refresh(); });
  byId('reminder-field').after(more);
  root.addEventListener('change', event => {
    if (event.target.id === 'repeat-kind' && event.target.value === 'custom' && !pressedDays().length) pressDays([weekOf(byId('note-date').value)]);
    refresh();
  });
  before.addEventListener('change', refresh);
  byId('repeat-days').addEventListener('click', event => {
    const button = event.target.closest('button');
    if (button) button.setAttribute('aria-pressed', String(button.getAttribute('aria-pressed') !== 'true'));
  });
  byId('clear-end-date').addEventListener('click', () => {
    byId('end-date').value = '';
    refresh();
    byId('end-date').focus();
  });
  byId('duplicate').addEventListener('click', onDuplicate);
}

function pressDays(days) {
  for (const button of byId('repeat-days').children) button.setAttribute('aria-pressed', String(days.includes(Number(button.dataset.day))));
}

export function fill(note) {
  if (!root) return;
  const rule = normalizeRepeat(note.repeat, note.date);
  opened = plain(rule);
  const date = isValidDateKey(note.date) ? note.date : null;
  const kind = rule ? kindOf(rule, date) : '';
  select(byId('repeat-kind'), date ? kindOptions(date, kind) : [['', 'Tekrarlanmaz']], kind);
  byId('repeat-interval').value = rule?.interval ?? 1;
  byId('repeat-freq').value = rule?.freq ?? 'week';
  pressDays(rule?.days.length ? normalizeDays(rule.days) : date ? [weekOf(date)] : []);
  byId('repeat-stop').value = rule?.until ? 'until' : rule?.count ? 'count' : '';
  byId('repeat-until').value = rule?.until ?? '';
  byId('repeat-count').value = rule?.count ?? 10;
  byId('end-date').value = note.endDate ?? '';
  byId('location').value = note.location ?? '';
  drawColors(note.color);
  byId('event-more').open = Boolean(note.endDate || note.location || note.color);
  drawBefore(note.remindBefore != null ? String(note.remindBefore) : note.remindAt ? 'custom' : '');
  refresh();
}

// Formdaki takvim alanları. ruleChanged: kullanıcı tekrar kuralına dokundu mu.
export function read(original) {
  if (!root) return { fields: {}, ruleChanged: false };
  const date = byId('note-date').value;
  if (!isValidDateKey(date)) return { fields: { endDate: null, repeat: null, remindBefore: null }, ruleChanged: Boolean(original.repeat) };
  const end = byId('end-date').value;
  if (end && end !== date && !normalizeEndDate(date, end)) return { error: end < date ? 'Bitiş günü başlangıçtan önce olamaz' : 'Etkinlik en çok 366 gün sürebilir', focus: 'end-date' };
  if (byId('repeat-kind').value && byId('repeat-stop').value === 'until' && !(byId('repeat-until').value >= date)) return { error: 'Tekrarın bitiş tarihini seçin', focus: 'repeat-until' };
  const rule = readRule(date);
  const before = byId('remind-before').value;
  // Haftanın başka gününe kaydırılan basit kural değişmiş sayılmaz; gün kaydırmasını seri bölme yapar.
  const simple = original.repeat && kindOf(normalizeRepeat(original.repeat, original.date), original.date) === byId('repeat-kind').value;
  const same = simple && byId('repeat-kind').value !== 'custom'
    ? (rule?.until ?? null) === (original.repeat.until ?? null) && (rule?.count ?? null) === (original.repeat.count ?? null)
    : plain(rule) === (opened ?? null);
  return {
    fields: {
      endDate: normalizeEndDate(date, end),
      repeat: rule && { ...rule, except: original.repeat?.except ?? [] },
      location: byId('location').value.trim(),
      color: byId('event-colors').querySelector('input:checked')?.value || null,
      remindBefore: before && before !== 'custom' ? Number(before) : null,
    },
    noReminder: before === '',
    ruleChanged: !same,
  };
}

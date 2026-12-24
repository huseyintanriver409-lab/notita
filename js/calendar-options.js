import { NO_GROUP, prefs } from './calendar-data.js?v=46';
import { dot, element, setupIcons, showMessage } from './ui.js?v=46';

const keys = [
  ['b', 'Bugün'], ['p g 3 h a y', 'Görünümler'], ['← →', 'Önceki, sonraki'], ['n', 'Yeni kayıt'], ['t', 'Tarihe git'], ['/', 'Ara'],
  ['Alt + oklar', 'Seçili etkinliği taşı'], ['Delete', 'Seçili etkinliği sil'], ['Ctrl + C, Ctrl + V', 'Kopyala, seçili güne yapıştır'], ['Ctrl + sürükle', 'Kopyasını taşı'], ['Alt + Shift + ↑ ↓', 'Süresini değiştir'],
];
let dialog;

function build(ctx) {
  dialog = element('dialog');
  dialog.id = 'calendar-dialog';
  dialog.setAttribute('aria-labelledby', 'calendar-dialog-title');
  dialog.innerHTML = `<div class="dialog-content">
    <div class="dialog-heading"><h2 id="calendar-dialog-title">Takvim</h2><button type="button" class="icon-button" data-close data-icon="close" aria-label="Kapat"></button></div>
    <div data-show></div>
    <h3 class="eyebrow">Takvimler</h3>
    <div data-groups></div>
    <h3 class="eyebrow">Takvim dosyası</h3>
    <div class="option-actions"><button type="button" class="chip" data-ics-in data-icon="upload">İçe aktar</button><button type="button" class="chip" data-ics-out data-icon="download">Dışa aktar</button></div>
    <p class="message" role="status" data-feedback hidden></p>
    <div class="option-actions"><button type="button" class="chip" data-print>Yazdır</button><button type="button" class="chip" data-keys>Kısayollar</button></div>
    <dl class="shortcut-list" hidden>${keys.map(([name, text]) => `<dt><kbd>${name}</kbd></dt><dd>${text}</dd>`).join('')}</dl>
    <input type="file" accept=".ics,text/calendar" aria-label="Takvim dosyası" data-ics-file hidden></div>`;
  setupIcons(dialog);
  document.body.append(dialog);
  const say = (text) => showMessage(dialog.querySelector('[data-feedback]'), text);
  const file = dialog.querySelector('[data-ics-file]');
  dialog.addEventListener('click', event => {
    const hit = (name) => event.target.closest(`[data-${name}]`);
    if (event.target === dialog || hit('close')) dialog.close();
    else if (hit('keys')) toggleKeys();
    else if (hit('print')) { dialog.close(); window.print(); }
    else if (hit('ics-in')) file.click();
    else if (hit('ics-out')) {
      import('./ics-files.js?v=46').then(mod => mod.exportIcs(ctx)).then(say).catch(() => say('Dosya hazırlanamadı.'));
    }
  });
  dialog.addEventListener('close', () => document.getElementById('calendar-options').focus({ preventScroll: true }));
  file.addEventListener('change', async () => {
    const [picked] = file.files;
    if (!picked) return;
    say('Okunuyor…');
    try { say(await (await import('./ics-files.js?v=46')).importIcs(ctx, picked)); }
    catch { say('Dosya okunamadı.'); }
    file.value = '';
  });
}

function option(label, checked, changed, color) {
  const row = element('label', 'option-row');
  const input = element('input');
  input.type = 'checkbox';
  input.checked = checked;
  input.addEventListener('change', () => changed(input.checked));
  if (color !== undefined) row.append(dot(color));
  row.append(element('span', '', label), input);
  return row;
}

function weekStart(setPrefs) {
  const row = element('label', 'option-row');
  const select = element('select');
  select.append(...[[1, 'Pazartesi'], [0, 'Pazar'], [6, 'Cumartesi']].map(([value, name]) => new Option(name, value, false, value === prefs.weekStart)));
  select.addEventListener('change', () => setPrefs({ weekStart: Number(select.value) }));
  row.append(element('span', '', 'Haftanın ilk günü'), select);
  return row;
}

function toggleKeys(open) {
  const list = dialog.querySelector('.shortcut-list');
  list.hidden = !(open ?? list.hidden);
  dialog.querySelector('[data-keys]').setAttribute('aria-expanded', String(!list.hidden));
  if (!list.hidden) list.scrollIntoView({ block: 'nearest' });
}

export function open(ctx, setPrefs, withKeys) {
  if (!dialog) build(ctx);
  showMessage(dialog.querySelector('[data-feedback]'), '');
  dialog.querySelector('[data-show]').replaceChildren(
    option('Resmî tatiller', prefs.holidays, holidays => setPrefs({ holidays })),
    option('Hafta sonu', prefs.weekends, weekends => setPrefs({ weekends })),
    option('Hafta numarası', prefs.weekNumbers, weekNumbers => setPrefs({ weekNumbers })),
    weekStart(setPrefs),
  );
  const groups = [...ctx.groups().values()];
  groups.push({ id: NO_GROUP, name: 'Diğer' });
  const editGroup = group => { dialog.close(); ctx.openGroup(group); };
  dialog.querySelector('[data-groups]').replaceChildren(...groups.map(group => {
    const row = option(group.name, !prefs.hidden.includes(group.id),
      shown => setPrefs({ hidden: shown ? prefs.hidden.filter(id => id !== group.id) : [...prefs.hidden, group.id] }), group.color ?? null);
    const wrap = element('div', 'group-toggle');
    // Diğer satırındaki boşluk onay kutularını aynı hizada tutar.
    if (group.id === NO_GROUP) {
      wrap.append(row, element('span', 'group-edit-space'));
      return wrap;
    }
    const edit = element('button', 'icon-button');
    edit.type = 'button';
    edit.dataset.icon = 'edit';
    edit.setAttribute('aria-label', `${group.name} takvimini düzenle`);
    edit.addEventListener('click', () => editGroup(group));
    wrap.append(row, edit);
    return wrap;
  }), Object.assign(element('button', 'chip group-new', '+ Yeni takvim'), { type: 'button', onclick: () => editGroup() }));
  setupIcons(dialog.querySelector('[data-groups]'));
  if (!dialog.open) dialog.showModal();
  toggleKeys(withKeys);
}

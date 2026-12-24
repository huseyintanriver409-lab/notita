// Rastgele seçme penceresi: kendi kütüphanem ve ortak listeler. Sunucu gerekmez.
import { coverBlob } from './covers.js?v=51';
import { pickRandom } from './friends-core.js?v=51';
import { cloneIcon, element } from './ui.js?v=51';

let dialog;

// rows: { id, title, info (tür), cover (afiş için kayıt), line }; onOpen verilirse eser açılabilir.
export function open({ title, rows, kind = 'all', empty, onOpen }) {
  if (!dialog) {
    dialog = element('dialog');
    dialog.id = 'pick-dialog';
    dialog.setAttribute('aria-labelledby', 'pick-heading');
    document.body.append(dialog);
  }
  const content = element('div', 'dialog-content');
  const head = element('div', 'dialog-heading');
  const name = element('h2', '', 'Rastgele seç');
  name.id = 'pick-heading';
  const close = element('button', 'icon-button');
  close.type = 'button';
  close.setAttribute('aria-label', 'Kapat');
  close.append(cloneIcon('close'));
  close.onclick = () => dialog.close();
  head.append(name, close);
  const kinds = [...new Map(rows.map(row => [row.info.id, row.info])).values()];
  if (!kinds.some(info => info.id === kind)) kind = 'all';
  const select = element('select', 'pick-kind');
  select.setAttribute('aria-label', 'Tür');
  for (const info of [{ id: 'all', name: 'Her tür' }, ...kinds]) {
    const option = element('option', '', info.name);
    option.value = info.id;
    select.append(option);
  }
  select.value = kind;
  select.hidden = kinds.length < 2;
  const result = element('div', 'pick-result');
  result.setAttribute('aria-live', 'polite');
  const actions = element('div', 'dialog-actions');
  const again = element('button', 'accent', 'Başka seç');
  again.type = 'button';
  const show = element('button', '', 'Aç');
  show.type = 'button';
  actions.append(show, again);
  let seen = new Set();
  let current;

  const pool = () => rows.filter(row => select.value === 'all' || row.info.id === select.value);
  function next() {
    const items = pool();
    if (!items.length) {
      current = null;
      result.replaceChildren(element('p', 'friends-note', empty));
      show.hidden = again.hidden = true;
      return;
    }
    current = pickRandom(items, seen);
    if (!current) {
      result.replaceChildren(element('p', 'friends-note', 'Hepsi çıktı.'));
      show.hidden = true;
      again.hidden = false;
      again.textContent = 'Baştan seç';
      seen = new Set();
      return;
    }
    again.textContent = 'Başka seç';
    again.hidden = items.length < 2;
    show.hidden = !onOpen;
    const shown = current;
    const cover = element('span', 'poster');
    cover.append(element('span', 'poster-blank', shown.title));
    result.replaceChildren(cover, element('strong', '', shown.title), element('small', '', [shown.info.name, shown.line].filter(Boolean).join(' · ')));
    coverBlob(shown.cover).then(blob => {
      if (!blob || current !== shown) return;
      const image = new Image();
      image.alt = '';
      image.src = URL.createObjectURL(blob);
      image.onload = image.onerror = () => URL.revokeObjectURL(image.src);
      cover.append(image);
    }).catch(() => {});
  }
  again.onclick = next;
  show.onclick = () => { dialog.close(); onOpen(current); };
  select.onchange = () => { seen = new Set(); next(); };
  content.append(head, ...(title ? [element('p', 'friends-note', title)] : []), select, result, actions);
  dialog.replaceChildren(content);
  next();
  dialog.showModal();
}

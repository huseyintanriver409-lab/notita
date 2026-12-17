import { catalog, customKinds, makeKind, verbs } from './kinds.js?v=30';
import { symbolNames, symbolLabels } from './icons.js?v=30';
import { cloneIcon, element } from './ui.js?v=30';
import * as db from './db.js?v=30';

export function open(opener, changed) {
  const dialog = document.querySelector('#kinds-dialog');
  if (dialog.open) return;
  const find = selector => dialog.querySelector(selector);
  const form = find('form');
  const input = form.elements.name;
  const feedback = find('[data-feedback]');
  // Tür eklenince satır yeniden çizilir ve opener sayfadan kopar; nereden açıldığı baştan alınır.
  const area = opener.closest('#kinds') ? 'kinds' : 'filters';
  let editing;
  let busy = false;

  function button(name, icon, action, compact = false) {
    const node = element('button', compact ? 'icon-button' : 'chip');
    node.type = 'button';
    node.title = name;
    node.setAttribute('aria-label',name);
    node.append(cloneIcon(icon));
    if (!compact) node.append(element('span','',name));
    node.onclick = action;
    return node;
  }

  function choices(container, name, entries, symbols) {
    for (const [value, title] of entries) {
      const label = element('label','chip');
      const radio = element('input');
      radio.type = 'radio';
      radio.name = name;
      radio.value = value;
      radio.setAttribute('aria-label',title);
      label.title = title;
      label.append(radio, symbols ? cloneIcon(value) : element('span','',title));
      container.append(label);
    }
  }
  if (!form.elements.symbol) {
    choices(find('[data-symbols]'),'symbol',symbolNames.map(key => [key,symbolLabels[key]]),true);
    choices(find('[data-verbs]'),'verb',Object.entries(verbs).map(([key,[title]]) => [key,title]),false);
  }

  function fill(row) {
    editing = row;
    find('[data-form-title]').textContent = row ? 'Türü düzenle' : 'Kendi türün';
    input.value = row?.name ?? '';
    form.elements.symbol.value = row?.icon ?? 'tag';
    form.elements.verb.value = row?.verb ?? 'izle';
    feedback.textContent = '';
  }
  async function save(fields, original, preset = false) {
    if (busy) return;
    busy = true;
    try {
      const row = makeKind(fields,original);
      await db.putKind(row);
      // Tür kaydedildi: ekran yenilenemezse bile "kaydedilemedi" deme.
      await changed(original ? null : row.id).catch(() => {});
      // Kütüphane'den açılınca hazır türler art arda eklenebilsin; düzenleyicide seçilen tür kayda geçer ve pencere kapanır.
      if (preset && area === 'filters') {
        draw();
        (find('[data-presets] button') ?? input).focus({ preventScroll: true });
      } else dialog.close();
    } catch (error) {
      find('.dialog-actions').before(feedback);
      feedback.textContent = error.message;
    }
    finally { busy = false; }
  }
  async function remove(row) {
    if (busy) return;
    // Açık kaydın henüz kaydedilmemiş türü veritabanında görünmez.
    if (area === 'kinds' && document.querySelector('#kinds [aria-pressed="true"]')?.dataset.kind === row.id) {
      find('[data-added]').after(feedback);
      feedback.textContent = 'Açık kayıt bu türde.';
      return;
    }
    busy = true;
    try {
      const count = await db.deleteKind(row.id);
      find('[data-added]').after(feedback);
      if (count) { feedback.textContent = count + ' kayıt bu türde.'; feedback.scrollIntoView({block:'nearest'}); return; }
      await changed().catch(() => {});
      fill(null);
      draw();
      input.focus();
    } catch { feedback.textContent = 'Tür silinemedi.'; }
    finally { busy = false; }
  }
  function draw() {
    const rows = customKinds();
    find('[data-presets]').replaceChildren(...catalog.filter(p => !rows.some(row => row.id === p.id))
      .map(p => button(p.name,p.icon,() => save(p, undefined, true))));
    find('[data-added]').replaceChildren(...rows.map(row => {
      const line = element('div','kind-entry');
      line.append(button(row.name,row.icon,() => { fill(row); input.focus(); }),
        button(row.name + ' türünü sil','trash',() => remove(row),true));
      return line;
    }));
  }
  form.onsubmit = event => {
    event.preventDefault();
    save({ name: input.value, icon: form.elements.symbol.value, verb: form.elements.verb.value },editing);
  };
  find('[data-close]').onclick = () => dialog.close();
  dialog.onclose = () => {
    const target = opener.isConnected ? opener : document.querySelector('#' + area + ' [data-manage-kinds]');
    target?.focus({ preventScroll: true });
  };
  fill(null);
  draw();
  dialog.showModal();
  dialog.scrollTop = 0;
}

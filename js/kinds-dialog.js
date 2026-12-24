import { catalog, customKinds, kindIcon, kindLabel, libraryKinds, makeKind, noteKinds, removable, removedKinds, verbs } from './kinds.js?v=51';
import { symbolNames, symbolLabels } from './icons.js?v=51';
import { cloneIcon, element } from './ui.js?v=51';
import * as db from './db.js?v=51';

// kindArea: 'library' (Kütüphane türleri) ya da 'notes' (Notlar'daki gruplar).
// setRemoved(id, on): hazır türü bu cihazda kaldırır ya da geri getirir.
export function open(opener, changed, kindArea = 'library', setRemoved = () => {}) {
  const dialog = document.querySelector('#kinds-dialog');
  if (dialog.open) return;
  const find = selector => dialog.querySelector(selector);
  const form = find('form');
  const input = form.elements.name;
  const feedback = find('[data-feedback]');
  // Tür eklenince satır yeniden çizilir ve opener sayfadan kopar; nereden açıldığı baştan alınır.
  const area = opener.closest('#kinds') ? 'kinds' : 'filters';
  const notes = kindArea === 'notes';
  const words = notes
    ? { title: 'Gruplar', add: 'Yeni grup', edit: 'Grubu düzenle', name: 'Grup adı', remove: ' grubunu sil', removeFail: 'Grup silinemedi.', open: 'Açık kayıt bu grupta.' }
    : { title: 'Türler', add: 'Kendi türün', edit: 'Türü düzenle', name: 'Tür adı', remove: ' türünü sil', removeFail: 'Tür silinemedi.', open: 'Açık kayıt bu türde.' };
  find('[data-heading]').textContent = words.title;
  input.placeholder = words.name;
  input.setAttribute('aria-label', words.name);
  find('[data-verbs]').hidden = notes;
  let editing;
  let busy = false;
  let pendingRemove = null; // Not grubu silinmeden önce bir kez uyarılır.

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
    find('[data-form-title]').textContent = row ? words.edit : words.add;
    input.value = row?.name ?? '';
    form.elements.symbol.value = row?.icon ?? 'tag';
    form.elements.verb.value = row?.verb ?? 'izle';
    feedback.textContent = '';
  }
  async function save(fields, original, preset = false) {
    if (busy) return;
    busy = true;
    try {
      const row = makeKind({ ...fields, area: kindArea },original);
      await db.putKind(row);
      // Tür kaydedildi: ekran yenilenemezse bile "kaydedilemedi" deme.
      await changed(original ? null : row.id).catch(() => {});
      // Kütüphane'den açılınca hazır türler art arda eklenebilsin; düzenleyicide seçilen tür kayda geçer ve pencere kapanır.
      if (preset && area === 'filters' && !notes) {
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
      feedback.textContent = words.open;
      return;
    }

    if (notes && pendingRemove !== row.id) {
      pendingRemove = row.id;
      find('[data-added]').after(feedback);
      feedback.textContent = `"${row.name}" silinsin mi? İçindeki notlar Not grubuna geçer. Onaylamak için silme düğmesine tekrar dokun.`;
      feedback.scrollIntoView({ block: 'nearest' });
      return;
    }
    pendingRemove = null;
    busy = true;
    try {
      if (row.builtin && notes) await db.moveKind(row.id, 'not');
      const count = await db.deleteKind(row.id);
      find('[data-added]').after(feedback);
      if (count) { offerMove(row, count); return; }
      if (row.builtin) setRemoved(row.id, true);
      await changed().catch(() => {});
      fill(null);
      draw();
      input.focus();
    } catch { feedback.textContent = words.removeFail; }
    finally { busy = false; }
  }
  // Kaydı olan Kütüphane türü, kayıtları başka türe geçirilerek kaldırılır.
  function offerMove(row, count) {
    const others = libraryKinds().filter(id => id !== row.id);
    feedback.textContent = `${row.name} türünde ${count} kayıt var.`;
    if (others.length) {
      const select = element('select');
      select.setAttribute('aria-label', 'Taşınacak tür');
      select.append(...others.map(id => {
        const option = element('option', '', kindLabel(id));
        option.value = id;
        return option;
      }));
      const line = element('span', 'kind-move');
      line.append(element('span', '', 'Şuraya taşı:'), select, button('Taşı ve kaldır', 'trash', async () => {
        if (busy) return;
        busy = true;
        try { await db.moveKind(row.id, select.value); }
        catch { feedback.textContent = words.removeFail; return; }
        finally { busy = false; }
        await remove(row);
      }));
      feedback.append(line);
    }
    feedback.scrollIntoView({ block: 'nearest' });
  }
  function draw() {
    const all = customKinds();
    const rows = all.filter(row => (row.area === 'notes') === notes);
    const back = removedKinds(notes);
    find('[data-presets]').hidden = notes && !back.length;
    find('[data-presets]').replaceChildren(...back.map(id => button(kindLabel(id), kindIcon(id), async () => {
      setRemoved(id, false);
      await changed().catch(() => {});
      draw();
    })), ...(notes ? [] : catalog.filter(p => !all.some(row => row.id === p.id))
      .map(p => button(p.name,p.icon,() => save(p, undefined, true)))));
    find('[data-added]').replaceChildren(...rows.map(row => {
      const line = element('div','kind-entry');
      line.append(button(row.name,row.icon,() => { fill(row); input.focus(); }),
        button(row.name + words.remove,'trash',() => remove(row),true));
      return line;
    }), ...(notes ? noteKinds() : libraryKinds()).filter(removable).map(id => {
      const line = element('div', 'kind-entry');
      const label = element('span', 'kind-name');
      label.append(cloneIcon(kindIcon(id)), element('span', '', kindLabel(id)));
      line.append(label, button(kindLabel(id) + words.remove, 'trash', () => remove({ id, name: kindLabel(id), builtin: true }), true));
      return line;
    }));
  }
  form.onsubmit = event => {
    event.preventDefault();
    save({ name: input.value, icon: form.elements.symbol.value, verb: notes ? undefined : form.elements.verb.value },editing);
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

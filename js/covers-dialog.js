import { coverFromFile, coverQueries, fetchCoverImage, searchCovers } from './covers.js?v=46';
import { element } from './ui.js?v=46';

export function open(opener, title, kind, current, choose, { upload = true } = {}) {
  const dialog = document.querySelector('#covers-dialog');
  if (dialog.open) return;
  const find = selector => dialog.querySelector(selector);
  const input = find('#cover-search');
  const results = find('[data-cover-results]');
  const feedback = find('[data-feedback]');
  const urls = [];
  let generation = 0;

  function clear() {
    generation++;
    results.replaceChildren();
    urls.splice(0).forEach(url => URL.revokeObjectURL(url));
    feedback.textContent = '';
  }
  function select(value) {
    choose(value);
    dialog.close();
  }
  async function search() {
    clear();
    const name = input.value.trim();
    if (!name) return;
    const request = generation;
    const active = () => dialog.open && request === generation;
    feedback.textContent = 'Aranıyor…';
    const shown = new Set();
    // Her kaynağın sonucu geldiği anda çizilir; yavaş olan ötekileri bekletmez.
    const add = matches => {
      if (!active()) return;
      for (const match of matches) {
        if (shown.has(match.url)) continue;
        shown.add(match.url);
        const button = element('button', 'cover-option');
        button.type = 'button';
        button.setAttribute('aria-pressed', String(match.url === current));
        const image = element('img');
        image.alt = '';
        button.append(image, element('span', '', [match.title, match.year].filter(Boolean).join(' · ')));
        button.onclick = () => select(match.url);
        results.append(button);
        // Küçük önizleme yeter; seçilince asıl boyu iner.
        fetchCoverImage(match.url.replace(/^(https:\/\/covers\.openlibrary\.org\/.+)-L\.jpg$/, '$1-M.jpg'), active, true).then(blob => {
          if (!active()) return;
          image.src = URL.createObjectURL(blob);
          urls.push(image.src);
        }).catch(() => { if (active()) image.hidden = true; });
      }
    };
    try {
      await searchCovers(kind, name, active, add);
      if (active()) feedback.textContent = shown.size ? '' : 'Sonuç yok.';
    } catch { if (active()) feedback.textContent = 'Bağlantı kurulamadı.'; }
  }
  find('form').onsubmit = event => { event.preventDefault(); search(); };
  find('[data-close]').onclick = () => dialog.close();
  for (const [selector, value] of [['[data-cover-auto]', null], ['[data-cover-none]', 'none']]) {
    const button = find(selector);
    button.setAttribute('aria-pressed', String(current === value));
    button.onclick = () => select(value);
  }
  const file = find('[data-cover-file]');
  find('[data-cover-upload]').hidden = !upload;
  find('[data-cover-upload]').onclick = () => file.click();
  file.onchange = async () => {
    const [picked] = file.files;
    file.value = '';
    if (!picked) return;
    clear();
    const request = generation;
    feedback.textContent = 'Görsel hazırlanıyor…';
    try {
      const data = await coverFromFile(picked);
      if (dialog.open && request === generation) select(data);
    } catch { if (request === generation) feedback.textContent = 'Bu görsel açılamadı. JPG ya da PNG dene.'; }
  };
  input.value = coverQueries(title).names[0] ?? '';
  input.oninput = clear;
  dialog.onclose = () => {
    clear();
    if (opener.isConnected && opener.getClientRects().length) opener.focus({ preventScroll: true });
  };
  dialog.showModal();
  dialog.scrollTop = 0;
  search();
}

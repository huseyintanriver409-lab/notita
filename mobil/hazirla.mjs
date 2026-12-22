// Web uygulamasını mobil/www klasörüne kopyalar; yazı tiplerini pakete koyar, böylece uygulama internetsiz de aynı görünür.
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';

const root = new URL('../', import.meta.url);
const www = new URL('./www/', import.meta.url);
await rm(www, { recursive: true, force: true });
await mkdir(new URL('fonts/', www), { recursive: true });
for (const name of ['js', 'css', 'icons']) await cp(new URL(name, root), new URL(name, www), { recursive: true });

let fonts = '';
for (const [family, weights] of [['inter', [400, 500, 600]], ['dm-serif-display', [400]]]) {
  const source = new URL(`./node_modules/@fontsource/${family}/`, import.meta.url);
  for (const weight of weights) {
    for (const subset of ['latin-ext', 'latin']) {
      const file = `${family}-${subset}-${weight}-normal.woff2`;
      await cp(new URL('files/' + file, source), new URL('fonts/' + file, www));
      fonts += await range(source, family, subset, weight, file);
    }
  }
}
await writeFile(new URL('fonts/fonts.css', www), fonts);

// unicode-range, paketin birleşik stil dosyasından alınır.
async function range(source, family, subset, weight, file) {
  const css = await readFile(new URL(`${weight}.css`, source), 'utf8');
  const face = css.split('@font-face').find(part => part.includes(`/${file}`));
  const unicode = face?.match(/unicode-range:\s*([^;}]+)/u)?.[1];
  if (!unicode) throw new Error(file + ' için unicode-range bulunamadı');
  const name = family === 'inter' ? 'Inter' : 'DM Serif Display';
  return `@font-face{font-family:"${name}";font-style:normal;font-weight:${weight};font-display:block;src:url(./${file}) format("woff2");unicode-range:${unicode}}\n`;
}

const html = (await readFile(new URL('index.html', root), 'utf8'))
  .replace(/\s*<noscript>.*?<\/noscript>/su, '')
  .replace(/\s*<link rel="(?:preconnect|manifest)"[^>]*>/gu, '')
  .replace(/<link rel="stylesheet"[^>]*fonts\.googleapis\.com[^>]*>/u, '<link rel="stylesheet" href="./fonts/fonts.css">');
if (/googleapis|gstatic/u.test(html) || !html.includes('fonts/fonts.css')) throw new Error('index.html yazı tipi satırları beklenen biçimde değil');
await writeFile(new URL('index.html', www), html);
console.log('mobil/www hazır.');

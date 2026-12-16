// Google istemci kimliğini uygulamaya ve sunucuya yazar, uygulama sürümünü bir artırır.
// Kullanım: node tools/google-istemcisi.mjs <kimlik>.apps.googleusercontent.com
import { readdir, readFile, writeFile } from 'node:fs/promises';

const id = (process.argv[2] ?? '').trim();
if (!/^\d+-[a-z0-9]+\.apps\.googleusercontent\.com$/u.test(id)) {
  console.error('İstemci kimliği "123456-abc.apps.googleusercontent.com" biçiminde olmalı. Gizli anahtarı (GOCSPX-…) buraya yazma.');
  process.exit(1);
}
const root = new URL('../', import.meta.url);
const folders = ['js', 'css', 'mcp/src', 'tests', 'tools/e2e'];
const paths = ['index.html', 'sw.js', 'mcp/wrangler.jsonc'];
for (const folder of folders) {
  for (const name of await readdir(new URL(`${folder}/`, root))) if (/\.(?:m?js|css)$/u.test(name)) paths.push(`${folder}/${name}`);
}
const files = new Map();
for (const path of paths) files.set(path, await readFile(new URL(path, root), 'utf8'));

const version = Number(files.get('index.html').match(/js\/app\.js\?v=(\d+)/u)[1]);
const cache = Number(files.get('sw.js').match(/'notita-v(\d+)'/u)[1]);
const updated = new Map([...files].map(([path, text]) => [path, text.replaceAll(new RegExp(`\\?v=${version}\\b`, 'gu'), `?v=${version + 1}`)]));
function replace(path, pattern, value) {
  const text = updated.get(path);
  if (!pattern.test(text)) throw new Error(`${path} beklenen biçimde değil; hiçbir dosya değişmedi.`);
  updated.set(path, text.replace(pattern, value));
}
replace('sw.js', /'notita-v\d+'/u, `'notita-v${cache + 1}'`);
replace('js/sync.js', /GOOGLE_CLIENT_ID = '[^']*'/u, `GOOGLE_CLIENT_ID = '${id}'`);
replace('mcp/wrangler.jsonc', /"GOOGLE_CLIENT_ID": "[^"]*"/u, `"GOOGLE_CLIENT_ID": "${id}"`);

if (files.get('js/sync.js').includes(`'${id}'`) && files.get('mcp/wrangler.jsonc').includes(`"${id}"`)) {
  console.log('Bu kimlik zaten yazılı; hiçbir şey değişmedi.');
} else {
  for (const [path, text] of updated) if (text !== files.get(path)) await writeFile(new URL(path, root), text);
  console.log(`Kimlik yazıldı. Uygulama sürümü notita-v${cache + 1} (?v=${version + 1}).`);
}

// Tarayıcı senaryoları için bellek içi yerel sunucu; Cloudflare'a bağlanmaz.
import { readdir, readFile } from 'node:fs/promises';
import { convertV4MiniflareOptions, Miniflare } from 'miniflare';

export async function startLocal({ origins, setup }) {
  const root = new URL('../', import.meta.url);
  const files = (await readdir(new URL('src/', root))).filter(file => file.endsWith('.js')).sort((a, b) => (b === 'index.js') - (a === 'index.js'));
  const modules = await Promise.all(files.map(async file => ({ type: 'ESModule', path: 'src/' + file, contents: await readFile(new URL('src/' + file, root), 'utf8') })));
  const server = new Miniflare(convertV4MiniflareOptions({
    modules, cf: false, compatibilityDate: '2026-10-01', d1Databases: ['DB'], bindings: { SETUP_CODE: setup, ORIGINS: origins },
    outboundService: () => { throw Error('Dış bağlantı'); },
  }));
  const db = await server.getD1Database('DB');
  const migration = await readFile(new URL('migrations/0001_ilk.sql', root), 'utf8');
  await db.batch(migration.split(';').filter(part => part.trim()).map(part => db.prepare(part)));
  const { port } = await server.ready;
  return { url: 'http://localhost:' + port, stop: () => server.dispose() };
}

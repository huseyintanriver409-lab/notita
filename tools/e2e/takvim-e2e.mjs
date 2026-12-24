// Notita takvim / etkinlik / hatırlatıcı / geçmişte bugün / rutin uçtan uca testi.
// Node 22+, paket yok. Çalıştır: node tools/e2e/takvim-e2e.mjs
// Ortam: E2E_SCRATCH (çıktı klasörü), E2E_FONTS=1 (Google Fonts'u gerçekten yükle), E2E_CLICK=1 (dokunma yerine el.click()),
//        E2E_ONLY=1,4,8 (yalnız bu senaryolar).
import { spawn, execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

const repo = path.resolve(fileURLToPath(new URL('../../', import.meta.url)));
const scratch = path.resolve(process.env.E2E_SCRATCH
  ?? path.join(repo, 'tools', 'e2e', 'out'));
const oldDir = path.join(scratch, 'notita-old');
const shotsDir = scratch;
const useFonts = process.env.E2E_FONTS === '1';
const useClick = process.env.E2E_CLICK === '1';
const only = process.env.E2E_ONLY ? new Set(process.env.E2E_ONLY.split(',').map(Number)) : null;
const timeoutMs = 30000;

// ---------------------------------------------------------------- sabitler / seçiciler
const epoch = Date.UTC(2026, 11, 13, 9);           // 2026-12-13 09:00 UTC = 12:00 Europe/Istanbul (Pazar)
const today = '2026-12-13';
const ua = 'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';
const S = {
  todayTab: '#today-tab', calTab: '#calendar-tab', archiveTab: '#archive-tab',
  calMonth: '#calendar-month', calPrev: '#calendar-prev', calNext: '#calendar-next', calGrid: '#calendar-grid',
  cell: d => `#calendar-grid .calendar-cell[data-day="${d}"]`,
  calAdd: '#calendar-add', calDate: '#calendar-date', calItems: '#calendar-items', calNotes: '#calendar-notes', calAllDay: '#calendar-allday',
  due: '#due-reminders', dueCard: '#due-reminders .reminder-card', todayEvents: '#today-events',
  anniv: '#anniversaries', annivCard: '#anniversaries .anniversary-card',
};
const groupsData = [
  { id: 'g1', name: 'Keşif', color: '#1F4FE0', createdAt: '2026-08-01T09:00:00.000Z', updatedAt: '2026-08-01T09:00:00.000Z' },
  { id: 'g2', name: 'Çalışma', color: '#3E8E5E', createdAt: '2026-08-02T09:00:00.000Z', updatedAt: '2026-08-02T09:00:00.000Z' },
];
function N(id, over) {
  const createdAt = over.createdAt;
  return { id, kind: 'not', title: id, text: over.title ?? id, url: null, source: null, rating: null, review: '',
    groupId: null, date: null, status: null, doneAt: null, remindAt: null, remindDone: false,
    updatedAt: createdAt, ...over };
}
const dateChecks = (id, days) => days.map(date => ({ routineId: id, date }));
const r1Checks = ['2026-12-12', '2026-12-11', '2026-12-10', '2026-12-07', '2026-12-06', '2026-12-05', '2026-12-04'];
function mainSeed({ extras = false } = {}) {
  const notes = [
    N('nToday', { createdAt: '2026-12-13T05:00:00.000Z', title: 'Bugünkü not', text: 'Bugünkü not\nayrıntı', groupId: 'g1' }),
    N('nDec5a', { createdAt: '2026-12-05T09:00:00.000Z', title: 'Beş Aralık notu', groupId: 'g2' }),
    N('nDec5b', { createdAt: '2026-12-05T10:00:00.000Z', title: 'Beş Aralık bağlantısı', kind: 'link', url: 'https://example.org/a', source: 'web' }),
    N('nDated', { createdAt: '2026-12-01T09:00:00.000Z', title: 'Tarihli not', date: '2026-12-09' }),
    N('nFilmDone', { createdAt: '2026-11-10T09:00:00.000Z', title: 'İzlenen film', kind: 'film', status: 'done', rating: 4, doneAt: '2026-12-07T10:00:00.000Z' }),
    N('nFilmOld', { createdAt: '2026-11-20T09:00:00.000Z', title: 'Eski izlendi', kind: 'film', status: 'done', rating: 3 }),
    N('nTodo', { createdAt: '2026-12-10T09:00:00.000Z', title: 'Okunacak kitap', kind: 'kitap', status: 'todo' }),
  ];
  if (extras) {
    notes.push(
      N('nDue', { createdAt: '2026-11-25T09:00:00.000Z', title: 'Fatura öde', remindAt: '2026-12-13' }),
      N('nAppt', { createdAt: '2026-11-25T10:00:00.000Z', title: 'Randevu', remindAt: '2026-12-05T14:00' }),
      N('nFuture', { createdAt: '2026-11-25T11:00:00.000Z', title: 'Gelecek hatırlatıcı', remindAt: '2026-12-16T09:30' }),
      N('nYear', { createdAt: '2025-12-13T09:00:00.000Z', title: 'Geçen yılın notu' }),
    );
  }
  const routines = [
    { id: 'r1', name: 'Yürüyüş', days: [0, 1, 2, 3, 4, 5, 6], createdAt: '2026-09-01T09:00:00.000Z', updatedAt: '2026-09-01T09:00:00.000Z' },
    { id: 'r2', name: 'Okuma', days: [1, 3, 5], createdAt: '2026-10-01T09:00:00.000Z', updatedAt: '2026-10-01T09:00:00.000Z' },
  ];
  const checks = [...dateChecks('r1', r1Checks), ...dateChecks('r2', ['2026-12-11', '2026-12-09'])];
  return { notes, groups: groupsData, routines, checks };
}

// ---------------------------------------------------------------- sonuç toplama
const results = [];
const visual = [];
const pageErrors = [];
const screenshots = [];

class Assert {
  constructor() { this.failures = []; this.notes = []; }
  ok(cond, msg) { if (!cond) this.failures.push(msg); return !!cond; }
  eq(actual, expected, msg) {
    const same = JSON.stringify(actual) === JSON.stringify(expected);
    if (!same) this.failures.push(`${msg}: beklenen ${JSON.stringify(expected)}, gelen ${JSON.stringify(actual)}`);
    return same;
  }
  info(msg) { this.notes.push(msg); }
}

async function scenario(id, name, fn) {
  if (only && !only.has(id)) { results.push({ id, name, status: 'SKIP', why: 'E2E_ONLY dışı' }); return; }
  const t = new Assert();
  const started = Date.now();
  console.error(`[${id}] ${name} ...`);
  currentScenario = `${id}`;
  try {
    const r = await fn(t);
    if (r?.skip) results.push({ id, name, status: 'SKIP', why: r.skip });
    else if (t.failures.length) results.push({ id, name, status: 'FAIL', why: t.failures.join(' | ') });
    else results.push({ id, name, status: 'PASS', why: t.notes.join('; ') });
  } catch (e) {
    results.push({ id, name, status: 'FAIL', why: [...t.failures, 'İstisna: ' + (e.stack?.split('\n').slice(0, 3).join(' / ') ?? e.message)].join(' | ') });
  }
  console.error(`[${id}] ${results.at(-1).status} (${((Date.now() - started) / 1000).toFixed(1)} sn) ${results.at(-1).why.slice(0, 300)}`);
}
let currentScenario = '-';

// ---------------------------------------------------------------- statik sunucu
const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' };
async function startServer() {
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://x');
      let p = decodeURIComponent(url.pathname);
      if (p === '/old') { res.writeHead(301, { Location: '/old/' }).end(); return; }
      let root = repo;
      if (p.startsWith('/old/')) { root = oldDir; p = p.slice(4); }
      if (p.endsWith('/')) p += 'index.html';
      const file = path.join(root, p);
      if (!file.startsWith(root) || /[\\/]\.git[\\/]/.test(file)) { res.writeHead(403).end(); return; }
      const body = await readFile(file);
      res.writeHead(200, { 'Content-Type': mime[path.extname(file)] ?? 'application/octet-stream', 'Cache-Control': 'no-cache' }).end(body);
    } catch { res.writeHead(404).end('not found'); }
  });
  await new Promise(resolve => server.listen(0, resolve));
  return { server, origin: 'http://localhost:' + server.address().port };
}

async function prepareOld() {
  await rm(oldDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  await mkdir(oldDir, { recursive: true });
  execFileSync('git', ['-C', repo, 'archive', process.env.E2E_OLD_REF ?? '6084e6f', '-o', path.join(oldDir, 'head.tar')]);
  execFileSync('tar', ['-xf', 'head.tar'], { cwd: oldDir });
  await rm(path.join(oldDir, 'head.tar'));
  if (!existsSync(path.join(oldDir, 'index.html'))) throw Error('v3 kopyası çıkarılamadı');
}

// ---------------------------------------------------------------- CDP
async function connect(url) {
  const ws = new WebSocket(url);
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => { ws.close(); reject(Error('WebSocket timeout')); }, 10000);
    ws.onopen = () => { clearTimeout(timer); resolve(); };
    ws.onerror = () => { clearTimeout(timer); reject(Error('WebSocket failed')); };
  });
  let serial = 0;
  const pending = new Map();
  const listeners = new Map();
  ws.onmessage = ({ data }) => {
    const msg = JSON.parse(data);
    if (msg.id) pending.get(msg.id)?.(msg.error && Error(msg.error.message), msg.result);
    else for (const fn of listeners.get(msg.method) ?? []) { try { fn(msg.params); } catch (e) { console.error('handler', e); } }
  };
  ws.onclose = () => { for (const done of pending.values()) done(Error('Chrome disconnected')); };
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++serial;
    const done = (error, result) => {
      clearTimeout(timer); pending.delete(id);
      if (error) reject(Error(method + ': ' + error.message)); else resolve(result);
    };
    const timer = setTimeout(() => done(Error(method + ' timeout')), timeoutMs);
    pending.set(id, done);
    try { ws.send(JSON.stringify({ id, method, params })); } catch (e) { done(e); }
  });
  const on = (method, fn) => { if (!listeners.has(method)) listeners.set(method, []); listeners.get(method).push(fn); };
  return { send, on, close: () => ws.close() };
}

const binaries = [String.raw`C:\Program Files\Google\Chrome\Application\chrome.exe`,
  String.raw`C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe`].filter(existsSync);

const expectedErrors = []; // senaryo içinde beklenen hata kalıpları (regex) eklenebilir

class Tab {
  constructor(cdp, origin) {
    this.cdp = cdp; this.origin = origin; this.send = cdp.send;
    this.requests = []; this.clockId = null; this.dialogs = [];
  }
  async ev(expression) {
    const { result, exceptionDetails } = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (exceptionDetails) throw Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value;
  }
  async until(expression, ms = 10000, label = expression) {
    const end = Date.now() + ms;
    let last;
    do {
      try { last = await this.ev(expression); if (last) return last; } catch (e) { last = e.message; }
      await delay(60);
    } while (Date.now() < end);
    throw Error('Zaman aşımı: ' + label.slice(0, 200) + (typeof last === 'string' ? ' (' + last.slice(0, 120) + ')' : ''));
  }
  q(selector, prop = 'textContent') {
    return this.ev(`document.querySelector(${JSON.stringify(selector)})?.${prop} ?? null`);
  }
  count(selector) { return this.ev(`document.querySelectorAll(${JSON.stringify(selector)}).length`); }
  texts(selector) {
    return this.ev(`[...document.querySelectorAll(${JSON.stringify(selector)})].map(e => e.textContent.trim().replace(/\\s+/g, ' '))`);
  }
  visible(selector) {
    return this.ev(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); return !!e && !e.hidden && !!e.getClientRects().length; })()`);
  }
  async goto(url) {
    const prev = await this.ev('performance.timeOrigin');
    const nav = await this.send('Page.navigate', { url });
    if (nav.errorText) throw Error(nav.errorText);
    await this.until(`performance.timeOrigin !== ${prev} && document.readyState === 'complete'`, 15000, 'sayfa yüklenmesi ' + url);
  }
  async openApp(base = '/') {
    await this.goto(this.origin + base);
    await this.until(`document.getElementById('today')?.getAttribute('aria-busy') === 'false'`, 15000, 'uygulama hazır');
    await this.settle();
  }
  async settings() {
    await this.tap('#menu-toggle'); await this.tap('#settings-menu');
    await this.until(`!document.getElementById('settings').hidden`);
  }
  // Sekmenin + düğmesiyle yeni kayıt sayfası; before: kaydetmeden önce yapılacaklar.
  async add(title, before) {
    await this.tap('#capture-toggle');
    await this.until(`document.getElementById('detail').dataset.area && !document.getElementById('detail').hidden`, 5000, 'yeni kayıt sayfası');
    await this.type('#title', title);
    await before?.();
    await this.tap('#save');
    await this.until(`document.getElementById('detail').hidden`, 8000, 'eklendi: ' + title);
    await this.settle(80);
  }
  async settle(ms = 60) {
    await this.ev(`new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, ${ms}))))`);
    // Eser sayfasının açılış hareketi bitmeden sıradaki dokunuşa geçilmez.
    await this.until(`!document.documentElement.dataset.motion`, 3000, 'geçiş hareketi');
  }
  async tap(selector) {
    if (useClick) {
      await this.ev(`document.querySelector(${JSON.stringify(selector)}).click()`);
      await this.settle(20);
      return;
    }
    const pt = await this.ev(`(async () => {
      const el = document.querySelector(${JSON.stringify(selector)});
      if (!el) return { error: 'yok' };
      el.scrollIntoView({ block: 'center', inline: 'center' });
      await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
      const r = el.getBoundingClientRect();
      const x = r.left + r.width / 2, y = r.top + r.height / 2;
      const hit = document.elementFromPoint(x, y);
      if (!hit || !(el === hit || el.contains(hit) || hit.contains(el))) {
        return { error: 'başka öğe kapatıyor: ' + (hit ? hit.tagName + '#' + hit.id + '.' + hit.className : 'null') + ' @' + Math.round(x) + ',' + Math.round(y) };
      }
      if (el.disabled) return { error: 'disabled' };
      return { x, y };
    })()`);
    if (pt.error) throw Error(`tap ${selector}: ${pt.error}`);
    await this.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: pt.x, y: pt.y }] });
    await this.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await this.settle(20);
  }
  async swipe(selector, dx) {
    const r = await this.ev(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 3 }; })()`);
    const x0 = r.x - dx / 2;
    await this.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x0, y: r.y }] });
    for (let i = 1; i <= 6; i++) {
      await this.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x0 + dx * i / 6, y: r.y }] });
    }
    await this.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await this.settle(40);
  }
  async type(selector, text) {
    await this.ev(`document.querySelector(${JSON.stringify(selector)}).focus()`);
    await this.send('Input.insertText', { text });
    await this.settle(20);
  }
  async setValue(selector, value) {
    await this.ev(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); e.value = ${JSON.stringify(value)};
      e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  }
  async setClock(ms) {
    if (this.clockId) await this.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: this.clockId });
    this.clockId = (await this.send('Page.addScriptToEvaluateOnNewDocument', { source: `(${instrument})(${ms})` })).identifier;
  }
  async dump() {
    return this.ev(`(async () => {
      const db = await new Promise((res, rej) => { const r = indexedDB.open('notita'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
      const out = { version: db.version, stores: {} };
      for (const name of db.objectStoreNames) {
        const s = db.transaction(name).objectStore(name);
        out.stores[name] = { keyPath: s.keyPath, indexes: [...s.indexNames],
          rows: await new Promise(r => { const q = s.getAll(); q.onsuccess = () => r(q.result); }) };
      }
      db.close();
      return out;
    })()`);
  }
  async seed(data) {
    await this.goto(this.origin + '/css/style.css');
    await this.ev(`(async () => { const db = await import('/js/db.js'); await db.mergeArchive(${JSON.stringify(data)}); return 1; })()`);
  }
  async shot(name) {
    await this.ev('document.fonts.ready.then(() => new Promise(r => requestAnimationFrame(() => setTimeout(r, 120))))');
    const { data } = await this.send('Page.captureScreenshot', { format: 'png' });
    const file = path.join(shotsDir, name);
    await writeFile(file, Buffer.from(data, 'base64'));
    screenshots.push(file);
  }
  async audit(label) {
    const warnings = await this.ev(`(${auditPage})(${process.env.E2E_VERBOSE === "1"})`);
    for (const w of warnings) visual.push(`${label}: ${w}`);
    return warnings;
  }
}

// Sayfa içinde, yeni belge öncesi çalışır: saati dondur, rozet API'sini izle.
function instrument(base) {
  // Açılış animasyonu dokunmaları örter; yalnız kendi senaryosunda oynar.
  try { if (!localStorage.getItem('e2e-intro')) sessionStorage.setItem('notita-intro', '1'); } catch {}
  window.__advanceMinute = () => { base += 60000; };
  window.__advanceDay = () => { base += 86400000; };
  const NativeDate = Date;
  window.Date = class extends NativeDate {
    constructor(...args) { super(...(args.length ? args : [base])); }
    static now() { return base; }
  };
  const badge = window.__badge = [];
  Object.defineProperty(navigator, 'setAppBadge', { configurable: true, value: n => { badge.push(n === undefined ? 'set' : n); return Promise.resolve(); } });
  Object.defineProperty(navigator, 'clearAppBadge', { configurable: true, value: () => { badge.push(0); return Promise.resolve(); } });
}

// Sayfa içi görsel denetim: yatay taşma, ekran dışı öğe, boş bölüm, kontrast.
function auditPage(verbose) {
  const out = [];
  const vw = document.documentElement.clientWidth;
  if (document.documentElement.scrollWidth > vw + 1) out.push(`sayfa yatay taşıyor (scrollWidth ${document.documentElement.scrollWidth} > ${vw})`);
  const screens = [...document.querySelectorAll('.screen:not([hidden])')];
  for (const screen of screens) {
    const seen = new Set();
    for (const el of screen.querySelectorAll('*')) {
      if (el.closest('[hidden]') || el.closest('.sr-only') || !el.getClientRects().length) continue;
      const cs = getComputedStyle(el);
      if (cs.visibility === 'hidden' || cs.position === 'fixed') continue;
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) continue;
      // Kaydırılabilir şerit içindekileri (chips) sayma
      if (el.closest('.filter-row, .chips, [id=routine-heatmap]') && !el.closest('#routine-heatmap')) continue;
      if (r.right > vw + 1 || r.left < -1) {
        const key = el.tagName + '#' + el.id + '.' + String(el.className).slice(0, 30);
        if (!seen.has(key) && seen.size < 6) { seen.add(key); out.push(`ekran dışı: ${key} [${Math.round(r.left)}..${Math.round(r.right)}]`); }
      }
    }
  }
  for (const section of document.querySelectorAll('.today-section:not([hidden])')) {
    if (!section.querySelector('li, #past-plan .card, #evening .card')) out.push('boş bölüm görünüyor: ' + (section.querySelector('h2')?.textContent ?? section.id));
  }
  for (const list of document.querySelectorAll('ul.compact-list:not([hidden])')) {
    if (!list.children.length && list.getClientRects().length) out.push('boş liste görünüyor: #' + list.id);
  }
  // metin kırpılması: tek satırlık başlıklarda taşan metin
  for (const el of document.querySelectorAll('.card-title, .compact-body span, #calendar-month, .routine-label')) {
    if (!el.getClientRects().length || el.closest('[hidden]')) continue;
    if (el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).textOverflow !== 'ellipsis') {
      out.push(`metin kutudan taşıyor: ${el.className || el.id} "${el.textContent.slice(0, 30)}"`);
    }
  }
  // gereksiz görünür kaydırma çubuğu (kaydırma alanı içeriği kadar değil, çubuk yer kaplıyor)
  for (const el of document.querySelectorAll('.screen:not([hidden]) *, .screen:not([hidden])')) {
    if (el.closest('[hidden]') || !el.getClientRects().length) continue;
    const cs = getComputedStyle(el);
    if (!/auto|scroll/.test(cs.overflowY)) continue;
    const bar = el.offsetWidth - el.clientWidth - parseFloat(cs.borderLeftWidth) - parseFloat(cs.borderRightWidth);
    if (bar >= 4 || (verbose && el.scrollHeight > el.clientHeight)) {
      out.push(`kaydırma çubuğu: ${el.tagName}#${el.id}.${String(el.className).slice(0, 25)} çubuk ${bar}px, içerik ${el.scrollHeight} > kutu ${el.clientHeight}`);
    }
  }
  // kontrast
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1;
  const g = canvas.getContext('2d', { willReadFrequently: true });
  const rgba = color => {
    g.clearRect(0, 0, 1, 1); g.fillStyle = '#000'; g.fillStyle = color; g.fillRect(0, 0, 1, 1);
    const d = g.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2], d[3] / 255];
  };
  const over = (top, bottom) => {
    const a = top[3] + bottom[3] * (1 - top[3]);
    if (!a) return [0, 0, 0, 0];
    return [0, 1, 2].map(i => (top[i] * top[3] + bottom[i] * bottom[3] * (1 - top[3]) / 1) / a).concat(a);
  };
  const lum = c => { const f = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]); };
  const bgOf = el => {
    let layers = []; let opacity = 1;
    for (let n = el; n; n = n.parentElement) {
      const c = rgba(getComputedStyle(n).backgroundColor);
      if (c[3] > 0) layers.push(c);
      if (c[3] >= 1) break;
    }
    let base = [255, 255, 255, 1];
    const html = rgba(getComputedStyle(document.body).backgroundColor);
    if (html[3] > 0) base = html;
    for (const c of layers.reverse()) base = over(c, base);
    return base;
  };
  const probes = ['#calendar-month', '.week-labels span', '.calendar-cell:not(.outside) .cell-number', '.calendar-cell.outside .cell-number',
    '#calendar-date .date-number', '#calendar-date .eyebrow', '#calendar-items .compact-body', '#today-events .compact-body',
    '#due-reminders .compact-body', '#today-events .day-card', '.reminder-snooze', '.bottom-nav button', '#anniversaries .compact-body', '.today-section .eyebrow',
    '#day-name', '#day-date', '.routine-label', '.routine-stats span', '.routine-stats strong', '.routine-week-day', '.card-title'];
  for (const sel of probes) {
    const el = [...document.querySelectorAll(sel)].find(e => e.getClientRects().length && !e.closest('[hidden]'));
    if (!el) continue;
    let alpha = 1;
    for (let n = el; n; n = n.parentElement) alpha *= Number(getComputedStyle(n).opacity);
    const bg = bgOf(el);
    let fg = rgba(getComputedStyle(el).color);
    fg[3] *= alpha;
    const eff = over(fg, bg);
    const [l1, l2] = [lum(eff), lum(bg)].sort((a, b) => b - a);
    const ratio = (l1 + 0.05) / (l2 + 0.05);
    if (verbose) out.push(`[ratio] ${ratio.toFixed(2)} ${sel}`);
    else if (ratio < 4.5) out.push(`kontrast ${ratio.toFixed(2)}:1 ${ratio < 3 ? "(DÜŞÜK)" : "(sınırda)"}: ${sel}`);
  }
  return out;
}

async function withTab(opts, work) {
  const { origin, fetchHandler, fetchPatterns, clock = epoch } = opts;
  const profile = await mkdtemp(path.join(scratch, 'notita-e2e-profile-'));
  const args = ['--headless=new', '--remote-debugging-port=0', '--user-data-dir=' + profile, '--no-first-run',
    '--no-default-browser-check', '--disable-background-networking', '--disable-component-update', '--no-proxy-server'];
  if (process.env.E2E_RESTRICTED === '1') args.push('--disable-gpu', '--no-sandbox');
  if (!useFonts) args.push('--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost');
  args.push('about:blank');
  const proc = spawn(binaries[0], args, { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
  let stderr = '', failure, cdp;
  proc.stderr.on('data', c => { stderr = (stderr + c).slice(-1600); });
  const closed = new Promise(resolve => { proc.on('error', e => { failure = e; resolve(); }); proc.on('exit', resolve); });
  try {
    let port;
    for (let i = 0; i < 150; i++) {
      if (failure || proc.exitCode !== null) throw failure ?? Error('Chrome çıktı ' + proc.exitCode + ' ' + stderr);
      try { port = Number((await readFile(path.join(profile, 'DevToolsActivePort'), 'utf8')).split('\n')[0]); }
      catch (e) { if (!['ENOENT', 'EBUSY'].includes(e.code)) throw e; }
      if (port) break;
      await delay(100);
    }
    if (!port) throw Error('DevToolsActivePort yok ' + stderr);
    const list = await (await fetch('http://127.0.0.1:' + port + '/json/list', { signal: AbortSignal.timeout(5000) })).json();
    cdp = await connect(list.find(t => t.type === 'page').webSocketDebuggerUrl);
    const tab = new Tab(cdp, origin);
    tab.port = port;
    tab.targets = async () => (await fetch('http://127.0.0.1:' + port + '/json/list')).json();
    const scenarioName = currentScenario;
    const fail = (kind, text) => {
      if (!useFonts && /ERR_BLOCKED_BY_CLIENT|fonts\.g(oogleapis|static)\.com/.test(text)) return;
      // Hazırlık belgesi (/css/style.css) tarayıcıdan favicon ister; uygulamanın kendi belgesi <link rel=icon> kullanır.
      if (/localhost:\d+\/favicon\.ico/.test(text)) return;
      if (expectedErrors.some(re => re.test(text))) return;
      pageErrors.push(`[${scenarioName}] ${kind}: ${text.slice(0, 300)}`);
    };
    cdp.on('Runtime.exceptionThrown', p => fail('yakalanmamış hata', p.exceptionDetails.exception?.description ?? p.exceptionDetails.text));
    cdp.on('Runtime.consoleAPICalled', p => { if (p.type === 'error') fail('console.error', p.args.map(a => a.value ?? a.description ?? '').join(' ')); });
    cdp.on('Log.entryAdded', p => { if (p.entry.level === 'error') fail('log', `${p.entry.text} ${p.entry.url ?? ''}`); });
    cdp.on('Network.requestWillBeSent', p => tab.requests.push({ url: p.request.url, method: p.request.method, type: p.type }));
    cdp.on('Page.javascriptDialogOpening', p => {
      tab.dialogs.push({ type: p.type, message: p.message });
      tab.send('Page.handleJavaScriptDialog', { accept: true }).catch(() => {});
    });
    await tab.send('Page.enable'); await tab.send('Runtime.enable'); await tab.send('Log.enable'); await tab.send('Network.enable');
    const blockedURLs = useFonts ? [] : ['https://fonts.googleapis.com/*', 'https://fonts.gstatic.com/*'];
    if (!fetchHandler) blockedURLs.push('https://accounts.google.com/*');
    if (!opts.mockCovers) blockedURLs.push(...['graphql.anilist.co', 'api.tvmaze.com', 'en.wikipedia.org', 'tr.wikipedia.org',
      'openlibrary.org', 'covers.openlibrary.org', 'static.tvmaze.com', 'upload.wikimedia.org', 's4.anilist.co']
      .map(host => 'https://' + host + '/*'));
    await tab.send('Network.setBlockedURLs', { urls: blockedURLs });
    await tab.send('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 2, mobile: true });
    await tab.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
    await tab.send('Emulation.setScrollbarsHidden', { hidden: true });
    await tab.send('Emulation.setTimezoneOverride', { timezoneId: 'Europe/Istanbul' });
    await tab.send('Network.setUserAgentOverride', { userAgent: ua, platform: 'Android' });
    if (fetchHandler) {
      cdp.on('Fetch.requestPaused', p => {
        Promise.resolve(fetchHandler(p, tab)).catch(e => tab.send('Fetch.failRequest', { requestId: p.requestId, errorReason: 'Failed' }).catch(() => {}));
      });
      await tab.send('Fetch.enable', { patterns: fetchPatterns });
    }
    await tab.setClock(clock);
    await work(tab);
  } catch (error) {
    throw Error([error.message, stderr.split('\n').filter(l => l && !/extensions|external_registry/.test(l)).join(' ').trim()].filter(Boolean).join(' / '));
  } finally {
    if (cdp) { await Promise.race([cdp.send('Browser.close').catch(() => {}), delay(2000)]); cdp.close(); }
    if (proc.pid && proc.exitCode === null) { await Promise.race([closed, delay(750)]); if (proc.exitCode === null) proc.kill(); }
    await closed;
    proc.stderr.destroy();
    await rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }).catch(() => {});
  }
}

const monthLabel = async tab => (await tab.q(S.calMonth))?.trim();
const dotsOf = (tab, day) => tab.ev(`[...document.querySelectorAll(${JSON.stringify(S.cell(day) + ' .calendar-dot')})].map(d => d.className.replace('calendar-dot ', '') + (d.dataset.color ? ':' + d.dataset.color : ''))`);
const noteById = (dump, id) => dump.stores.notes.rows.find(n => n.id === id);

// ---------------------------------------------------------------- ana akış
await mkdir(shotsDir, { recursive: true });
if (!binaries.length) throw Error('Chrome / Edge bulunamadı');
if (!only || only.has(1)) await prepareOld();
const { server, origin } = await startServer();
console.error('Sunucu', origin, '| eski sürüm', oldDir);

// 1 ---------------------------------------------------------------- v3 -> v7 yükseltme
await scenario(1, 'v3→v7 yükseltme (gerçek v3 verisi)', async t => {
  const v3 = {
    app: 'notita', schema: 3, exportedAt: '2026-12-12T09:00:00.000Z',
    groups: groupsData,
    notes: [
      N('o1', { createdAt: '2026-11-10T09:00:00.000Z', title: 'Eski izlendi film', kind: 'film', status: 'done', rating: 5, review: 'Güzeldi', groupId: 'g1' }),
      N('o2', { createdAt: '2026-12-01T09:00:00.000Z', title: 'Tarihli eski not', date: '2026-12-09', groupId: 'g2' }),
      N('o3', { createdAt: '2026-12-03T09:00:00.000Z', title: 'Sade eski not' }),
      N('o4', { createdAt: '2026-12-04T09:00:00.000Z', title: 'Okunacak eski kitap', kind: 'kitap', status: 'todo' }),
    ].map(({ doneAt, remindAt, remindDone, ...rest }) => rest), // v3'te bu alanlar yok
    routines: [{ id: 'r1', name: 'Yürüyüş', days: [0, 1, 2, 3, 4, 5, 6], createdAt: '2026-09-01T09:00:00.000Z', updatedAt: '2026-09-01T09:00:00.000Z' }],
    checks: dateChecks('r1', ['2026-12-12', '2026-12-11', '2026-12-10']),
  };
  const importFile = path.join(scratch, 'notita-e2e-v3.json');
  await writeFile(importFile, JSON.stringify(v3));
  await withTab({ origin }, async tab => {
    await tab.goto(origin + '/old/index.html');
    await tab.until(`document.getElementById('today')?.getAttribute('aria-busy') === 'false'`, 15000, 'eski uygulama hazır');
    const versions = await tab.ev(`indexedDB.databases().then(d => d.filter(x => x.name === 'notita').map(x => x.version))`);
    t.eq(versions, [3], 'eski uygulama IndexedDB sürümü');
    // Eski uygulamanın kendi içe aktarma akışı
    await tab.send('DOM.enable');
    const { root } = await tab.send('DOM.getDocument', { depth: 1 });
    const { nodeId } = await tab.send('DOM.querySelector', { nodeId: root.nodeId, selector: '#import-file' });
    await tab.send('DOM.setFileInputFiles', { files: [importFile], nodeId });
    await tab.until(`!!document.querySelector('#announcement')?.textContent.includes('tamamlandı')`, 10000, 'eski içe aktarma');
    // Eski arayüzle bir not daha
    await tab.tap('#capture-toggle');
    await tab.type('#capture-text', 'Eski arayüzle yazılan not');
    await tab.tap('#send');
    await tab.until(`!!document.querySelector('#announcement')?.textContent.includes('Kaydedildi')`, 8000, 'eski yakalama');
    await tab.tap('#archive-tab');
    const oldDump = await tab.dump();
    t.eq(oldDump.version, 3, 'içe aktarma sonrası sürüm');
    t.ok(!oldDump.stores.notes.indexes.includes('doneAt'), 'v3 notes deposunda doneAt indeksi olmamalı');
    t.ok(!('gcal' in oldDump.stores), 'v3 veritabanında gcal deposu olmamalı');
    t.eq([oldDump.stores.notes.rows.length, oldDump.stores.routines.rows.length, oldDump.stores.checks.rows.length, oldDump.stores.groups.rows.length],
      [5, 1, 3, 2], 'v3 kayıt sayıları (not, rutin, tik, grup)');
    // Yeni uygulamaya geç
    await tab.openApp('/');
    const dump = await tab.dump();
    t.eq(dump.stores.kinds?.keyPath, 'id', 'tür deposu');
    t.eq(dump.version, 8, 'yeni uygulama IndexedDB sürümü');
    t.eq(dump.stores.covers?.keyPath, 'id', 'cihaza özel kapak deposu');
    t.eq([dump.stores.notes.rows.length, dump.stores.routines.rows.length, dump.stores.checks.rows.length, dump.stores.groups.rows.length],
      [5, 1, 3, 2], 'yükseltme sonrası kayıt sayıları');
    for (const idx of ['createdAt', 'doneAt', 'remindAt']) t.ok(dump.stores.notes.indexes.includes(idx), `notes.${idx} indeksi yok`);
    t.ok('gcal' in dump.stores && dump.stores.gcal.keyPath === 'key', 'gcal deposu (keyPath key) yok');
    t.eq(dump.stores.deleted?.keyPath, ['store', 'id'], 'silinen kayıtların bileşik anahtarı');
    t.eq(dump.stores.deleted?.rows, [], 'yükseltmede sahte silme oluşmaz');
    for (const store of ['groups', 'checks', 'routines']) t.eq(dump.stores[store].rows, oldDump.stores[store].rows, store + ' kayıtları korunur');
    // veri kaybı yok: eski kayıtların alanları aynen duruyor
    const byId = new Map(dump.stores.notes.rows.map(n => [n.id, n]));
    let drift = 0;
    for (const old of oldDump.stores.notes.rows) {
      const now = byId.get(old.id);
      if (!now) { drift++; continue; }
      for (const k of Object.keys(old)) if (JSON.stringify(old[k]) !== JSON.stringify(now[k])) drift++;
    }
    t.eq(drift, 0, 'eski not alanlarında kayıp/değişiklik');
    const done = byId.get('o1');
    t.ok(done.doneAt == null, `eski done notta doneAt uydurulmuş: ${done.doneAt}`);
    const appNotes = await tab.ev(`(async () => {
      const entry = performance.getEntriesByType('resource').find(e => /\\/js\\/db\\.js/.test(e.name));
      const db = await import(entry.name);
      return (await db.listNotes()).map(n => ({ id: n.id, doneAt: n.doneAt, remindAt: n.remindAt, remindDone: n.remindDone, status: n.status }));
    })()`);
    const o1 = appNotes.find(n => n.id === 'o1');
    t.ok(o1 && o1.doneAt === null && o1.remindAt === null && o1.remindDone === false, 'normalize: eski notta doneAt/remindAt null, remindDone false olmalı: ' + JSON.stringify(o1));
    // Arayüz: Notlar'da tarihsiz 2 kart (tarihli not takvimde), Kütüphane'de 2 eser; takvimde done not oluşturma gününde
    await tab.tap(S.archiveTab);
    t.eq(await tab.count('#notes .card'), 2, 'Notlar sekmesinde kart sayısı (eserler ve tarihliler hariç)');
    t.eq(await tab.ev(`(async () => { const s = document.getElementById('search'); s.value = ' '; s.dispatchEvent(new Event('input')); await new Promise(r => setTimeout(r, 300));
      s.value = 'a'; s.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' })); const n = document.querySelectorAll('#notes .card').length;
      s.value = ''; s.dispatchEvent(new Event('input')); return n > 2; })()`), true, 'aranınca tarihli not da bulunur');
    t.eq(await tab.q('#app-title'), 'Notlar', 'Notlar başlığı');
    t.ok(!(await tab.visible('#filters .status-chip')), 'Notlar’da durum filtresi gizli');
    t.eq(await tab.ev(`[...document.querySelectorAll('#filters [data-kind]')].map(c => c.dataset.kind)`), ['all', 'not', 'link', 'tarif'], 'Notlar tür düğmeleri');
    await tab.tap('#library-tab');
    t.eq(await tab.count('#notes .card'), 2, 'Kütüphane’de eser sayısı');
    t.eq(await tab.ev(`document.querySelector('#notes .card[data-id="o1"] .poster-meta').textContent.split(' · ').pop()`), '100', 'eski 5 yıldız 100 puan olarak görünür');
    t.eq(await tab.count('#notes .card[data-id="o4"] .card-score'), 0, 'puansız eserde puan rozeti yok');
    await tab.tap('#notes .card[data-id="o4"]');
    await tab.until(`!document.getElementById('detail').hidden`);
    t.eq(await tab.q('#score', 'value'), '', 'puansız eserde puan kutusu boş');
    await tab.setValue('#score', '150');
    t.eq(await tab.q('#score-range', 'value'), '100', '100 üstü giriş 100’e sıkışır');
    await tab.setValue('#score', '87');
    t.eq(await tab.q('#score-range', 'value'), '87', 'kaydırıcı sayı kutusunu izler');
    await tab.tap('#save');
    await tab.until(`document.getElementById('detail').hidden`);
    t.eq(await tab.ev(`document.querySelector('#notes .card[data-id="o4"] .poster-meta').textContent.split(' · ').pop()`), '87', 'kaydedilen puan kartta');
    const scored = noteById(await tab.dump(), 'o4');
    t.eq([scored.score, scored.status, 'rating' in scored], [87, 'done', false], 'kayıtta score 87, durum okundu, rating yok');
    t.eq(await tab.q('#app-title'), 'Kütüphane', 'Kütüphane başlığı');
    t.eq(await tab.ev(`[...document.querySelectorAll('#filters [data-kind]')].map(c => c.dataset.kind)`), ['all', 'film', 'dizi', 'anime', 'kitap'], 'Kütüphane tür düğmeleri');
    t.ok(!(await tab.ev(`document.querySelector('#filters .status-chip').hidden`)), 'Kütüphane’de durum filtresi görünür');
    await tab.tap('#filters [data-kind="kitap"]');
    t.eq(await tab.count('#notes .card'), 1, 'Kütüphane kitap filtresi');
    await tab.tap(S.archiveTab);
    t.eq(await tab.ev(`document.querySelector('#filters [aria-pressed="true"]').dataset.kind`), 'all', 'Notlar kendi filtresini korur');
    await tab.tap('#library-tab');
    t.eq(await tab.ev(`document.querySelector('#filters [aria-pressed="true"]').dataset.kind`), 'kitap', 'Kütüphane kendi filtresini korur');
    await tab.tap(S.calTab);
    await tab.until(`document.querySelectorAll('#calendar-grid .calendar-cell').length === 42`);
    await tab.tap(S.cell('2026-12-09'));
    t.ok((await tab.texts(S.calAllDay + ' .card-title')).includes('Tarihli eski not'), 'tarihli eski not 9 Aralık gününde görünmeli');
    await tab.tap(S.calPrev);
    await tab.tap(S.cell('2026-11-10'));
    t.ok((await tab.texts(S.calNotes + ' .card-title')).includes('Eski izlendi film'), 'doneAt’i olmayan eski izlendi notu oluşturma gününde (10 Kasım) görünmeli');
    await tab.tap(S.todayTab);
    await tab.until(`!document.getElementById('today').hidden`);
    t.ok((await tab.texts('#today-routines .routine-label')).includes('Yürüyüş'), 'rutin Bugün’de görünmeli');
    t.info('v3: 5 not/1 rutin/3 tik/2 grup korundu; sürüm 3→8');
  });
});

// 2 ---------------------------------------------------------------- Takvim
await scenario(2, 'Takvim: ay gezinme, noktalar, gün listesi', async t => {
  await withTab({ origin }, async tab => {
    await tab.seed(mainSeed({ extras: true }));
    await tab.openApp();
    await tab.tap(S.calTab);
    await tab.until(`!document.getElementById('calendar').hidden && document.querySelectorAll('#calendar-grid .calendar-cell').length === 42`);
    t.eq(await monthLabel(tab), 'Aralık 2026', 'ay başlığı');
    t.eq(await tab.ev(`document.querySelector('${S.cell(today)}').getAttribute('aria-current')`), 'date', 'bugün işareti');
    t.eq(await tab.ev(`document.querySelector('${S.cell(today)}').getAttribute('aria-pressed')`), 'true', 'bugün seçili');
    t.eq(await tab.texts('.week-labels span'), ['Pt', 'Sa', 'Ça', 'Pe', 'Cu', 'Ct', 'Pz'], 'gün başlıkları');
    t.eq(await tab.ev(`document.querySelector('#calendar-grid .calendar-cell').dataset.day`), '2026-11-30', 'ızgara Pazartesi ile başlamalı (30 Kasım)');
    await tab.tap(S.calPrev);
    t.eq(await monthLabel(tab), 'Kasım 2026', 'önceki ay');
    t.eq(await tab.count('#calendar-grid .calendar-cell.outside'), 12, 'Kasım ay dışı hücre sayısı');
    t.ok((await dotsOf(tab, '2026-11-20')).includes('dot-notes'), 'doneAt’siz izlendi notu 20 Kasım’da nokta vermeli');
    t.eq(await dotsOf(tab, '2026-11-10'), [], '10 Kasım (done notun oluşturma günü) boş olmalı; not doneAt gününde (7 Aralık) görünür');
    await tab.tap(S.calNext);
    t.eq(await monthLabel(tab), 'Aralık 2026', 'sonraki ay (Aralık)');
    await tab.tap(S.calNext);
    t.eq(await monthLabel(tab), 'Ocak 2027', 'sonraki ay (Ocak)');
    t.eq(await tab.count('#calendar-grid .calendar-cell'), 42, 'Ocak hücre sayısı');
    await tab.tap('#calendar-today');
    t.eq(await monthLabel(tab), 'Aralık 2026', 'Bugün düğmesiyle dönüş');
    t.eq(await tab.ev(`document.querySelector('#calendar-grid [aria-pressed="true"]').dataset.day`), today, 'dönüşte bugün seçili');
    // noktalar
    t.eq(await dotsOf(tab, '2026-12-05'), ['dot-reminders', 'dot-notes:2', 'dot-checks'], '5 Aralık: grupsuz hatırlatıcı ile grupsuz not tek nötr nokta, Çalışma notu yeşil, rutin');
    t.eq(await dotsOf(tab, '2026-12-02'), [], '2 Aralık noktasız');
    const label = await tab.ev(`document.querySelector('${S.cell('2026-12-05')}').getAttribute('aria-label')`);
    t.ok(['not', 'rutin tiki', 'hatırlatıcı'].every(kind => label.includes(kind)), 'hücre içerik türlerini bildirir');
    t.ok((await dotsOf(tab, '2026-12-09')).includes('dot-notes'), '9 Aralık: date alanlı not noktası');
    t.ok((await dotsOf(tab, '2026-12-16')).includes('dot-reminders'), '16 Aralık hatırlatıcı noktası');
    t.ok((await dotsOf(tab, '2026-12-07')).includes('dot-notes'), '7 Aralık: doneAt günü film noktası');
    t.eq(await tab.ev(`Math.max(...[...document.querySelectorAll('#calendar-grid .calendar-cell')].map(c => c.querySelectorAll('.calendar-dot').length))`), 3, 'hücre başına en fazla 3 nokta');
    await tab.shot('takvim-ay.png');
    await tab.audit('takvim-ay');
    // gün listesi
    await tab.tap(S.cell('2026-12-05'));
    t.eq(await tab.q(S.calDate, 'dateTime'), '2026-12-05', 'gün başlığı dateTime');
    t.eq((await tab.texts(S.calDate)).join(''), '5Cmt'.replace('Cmt', await tab.ev(`new Intl.DateTimeFormat('tr-TR',{weekday:'short',timeZone:'UTC'}).format(new Date('2026-12-05T00:00:00Z'))`)), 'gün bloğu (numara + kısa gün adı)');
    t.eq((await tab.texts(S.calNotes + ' .card-title')).sort(), ['Beş Aralık bağlantısı', 'Beş Aralık notu'], '5 Aralık not listesi');
    const items = await tab.texts(S.calItems + ' li');
    const blocks = await tab.ev(`[...document.querySelectorAll('#calendar-timeline .timeline-block')].map(b => b.getAttribute('aria-label'))`);
    t.eq(blocks, ['14:00, Randevu, hatırlatıcı'], '5 Aralık saatli hatırlatıcı şeritte');
    t.ok(items.some(x => x.includes('Yürüyüş')), '5 Aralık rutin tik satırı: ' + JSON.stringify(items));
    await tab.ev(`document.getElementById('calendar').scrollTop = document.getElementById('calendar').scrollHeight`);
    await tab.shot('takvim-gun.png');
    await tab.audit('takvim-gun');
    await tab.ev(`document.getElementById('calendar').scrollTop = 0`);
    await tab.tap(S.cell('2026-12-07'));
    t.ok((await tab.texts(S.calNotes + ' .card-title')).includes('İzlenen film'), '7 Aralık: doneAt günündeki film');
    await tab.tap(S.cell('2026-12-01'));
    t.eq(await tab.count(S.calNotes + ' .card'), 0, '1 Aralık: date alanlı notun createdAt günü boş olmalı');
    await tab.tap(S.cell('2026-12-09'));
    t.ok((await tab.texts(S.calAllDay + ' .card-title')).includes('Tarihli not'), '9 Aralık: Tarihli not');
    // kart dokununca ayrıntı
    await tab.tap(S.calAllDay + ' .card');
    await tab.until(`!document.getElementById('detail').hidden`);
    t.eq(await tab.q('#title', 'value'), 'Tarihli not', 'karta dokununca ayrıntı');
    await tab.ev('history.back()');
    await tab.until(`document.getElementById('detail').hidden && !document.getElementById('home').hidden`);
    t.eq(await tab.ev(`document.getElementById('home').dataset.tab`), 'calendar', 'geri dönünce takvim sekmesi');
    // kaydırma (swipe): ızgara ekranda olmalı
    await tab.ev(`document.getElementById('calendar').scrollTop = 0`);
    await tab.swipe(S.calGrid, -160);
    t.eq(await monthLabel(tab), 'Ocak 2027', 'sola kaydırınca sonraki ay');
    await tab.swipe(S.calGrid, 160);
    t.eq(await monthLabel(tab), 'Aralık 2026', 'sağa kaydırınca önceki ay');
    t.ok(await tab.ev(`document.documentElement.scrollWidth <= innerWidth`), 'yatay sayfa taşması');
  });
});

// 3 ---------------------------------------------------------------- Takvimden not ekleme
await scenario(3, 'Takvimden not ekleme (geçmiş gün, bugün)', async t => {
  await withTab({ origin }, async tab => {
    await tab.seed(mainSeed());
    await tab.openApp();
    await tab.tap(S.calTab);
    await tab.until(`document.querySelectorAll('#calendar-grid .calendar-cell').length === 42`);
    await tab.tap(S.cell('2026-12-03'));
    t.eq(await tab.count(S.calNotes + ' .card'), 0, '3 Aralık başlangıçta boş');
    await tab.tap(S.calAdd);
    t.ok(await tab.visible('#capture'), 'yakalama formu açılmalı');
    await tab.type('#capture-text', 'Takvimden eklenen not');
    await tab.tap('#send');
    await tab.until(`[...document.querySelectorAll('#calendar-allday .card-title')].some(e => e.textContent === 'Takvimden eklenen not')`, 8000, 'yeni not günün listesinde');
    let dump = await tab.dump();
    const added = dump.stores.notes.rows.find(n => n.title === 'Takvimden eklenen not');
    t.eq(added?.date, '2026-12-03', 'kayıtın date alanı');
    t.ok(added?.createdAt === new Date(epoch).toISOString(), 'createdAt bugünün saatinde kalmalı (gün date alanıyla taşınır): ' + added?.createdAt);
    t.ok((await dotsOf(tab, '2026-12-03')).includes('dot-notes'), '3 Aralık hücresinde not noktası');
    // bugüne ekleme: date boş
    await tab.tap('#calendar-today');
    await tab.tap(S.calAdd);
    await tab.type('#capture-text', 'Bugüne eklenen not');
    await tab.tap('#send');
    await tab.until(`[...document.querySelectorAll('#calendar-allday .card-title')].some(e => e.textContent === 'Bugüne eklenen not')`, 8000, 'bugünün listesinde');
    dump = await tab.dump();
    // Bugün ve Takvim'de yazılan kayıt bugünün takvimine gider (seçili takvim "Diğer" olsa da tarihli).
    t.eq(dump.stores.notes.rows.find(n => n.title === 'Bugüne eklenen not')?.date ?? null, '2026-12-13', 'bugün için tarih bugün olur');
    // Açık form gece yarısında seçili günle birlikte ilerler.
    await tab.tap(S.calAdd);
    await tab.type('#capture-text', 'Gece yarısından sonra');
    await tab.ev("window.__advanceDay(); document.dispatchEvent(new Event('visibilitychange'))");
    await tab.tap('#send');
    await tab.until("document.querySelector('#calendar-date').dateTime === '2026-12-14' && [...document.querySelectorAll('#calendar-allday .card-title')].some(e => e.textContent === 'Gece yarısından sonra')");
    // Başka bir günü elle seçince yakalama kapanır.
    await tab.tap(S.calAdd);
    t.ok(await tab.visible('#capture'), 'form tekrar açık');
    await tab.tap(S.cell('2026-12-04'));
    t.ok(!(await tab.visible('#capture')), 'gün değişince yakalama formu kapanmalı (yanlış güne not yazılmasın)');
  });
});

// 4 ---------------------------------------------------------------- Hatırlatıcı
await scenario(4, 'Hatırlatıcı: Bugün kartı, Yarın, Tamam, rozet', async t => {
  await withTab({ origin }, async tab => {
    await tab.seed(mainSeed());
    await tab.openApp();
    const badge = () => tab.ev('window.__badge.at(-1)');
    const openBySearch = async (text, id) => {
      await tab.ev(`document.getElementById('search-row').hidden && document.getElementById('search-toggle').click()`);
      await tab.setValue('#search', text);
      await tab.until(`!!document.querySelector('#notes .card[data-id="${id}"]')`);
    };
    const setReminder = async (id, date, time) => {
      await tab.tap(S.archiveTab);
      // Takvime yerleşmiş not Notlar'da yalnız aramayla görünür.
      if (!await tab.count(`#notes .card[data-id="${id}"]`)) await openBySearch(noteById(await tab.dump(), id).title, id);
      await tab.tap(`#notes .card[data-id="${id}"]`);
      await tab.until(`!document.getElementById('detail').hidden`);
      if (await tab.q('#search', 'value')) await tab.setValue('#search', '');
      if (!await tab.ev(`document.getElementById('remind-before').hidden || document.getElementById('remind-before').value === 'custom'`)) await tab.setValue('#remind-before', 'custom');
      await tab.setValue('#reminder-date', date);
      if (time) {
        await tab.until(`!document.getElementById('reminder-time').disabled`, 3000, 'saat alanı açılmalı');
        await tab.setValue('#reminder-time', time);
      }
      t.ok(await tab.visible('#clear-reminder'), 'temizle ikonu görünmeli');
      await tab.tap('#save');
      await tab.until(`document.getElementById('detail').hidden && !document.getElementById('home').hidden`);
    };
    t.eq(await badge(), 0, 'açılışta rozet temizlenmeli');
    await setReminder('nToday', today, '09:00');            // geçmiş saatli
    await tab.tap(S.todayTab);
    await tab.until(`document.querySelectorAll('#due-reminders .reminder-card').length === 1`, 8000, 'ilk kart');
    t.ok(await tab.ev(`document.getElementById('today').firstElementChild.id === 'due-reminders'`), 'hatırlatıcı kartları Bugün’ün en üstünde olmalı');
    t.ok(await tab.visible(S.due), 'due-reminders görünür');
    t.eq(await badge(), 1, 'rozet = 1');
    await setReminder('nDec5a', today, '');                 // yalnız tarih, bugün
    await setReminder('nDated', today, '18:00');            // gelecek saat: vadesi gelmedi
    await tab.tap(S.todayTab);
    t.eq(await tab.count(S.dueCard), 2, 'vadesi gelen kart sayısı (tarih-only + geçmiş saatli)');
    t.eq(await badge(), 2, 'rozet = 2 (gelecek saatli sayılmaz)');
    const cardTitles = await tab.texts(S.dueCard);
    t.ok(cardTitles.some(x => x.includes('Bugünkü not')) && cardTitles.some(x => x.includes('Beş Aralık notu')) && !cardTitles.some(x => x.includes('Tarihli not')), 'kart başlıkları: ' + JSON.stringify(cardTitles));
    await tab.ev(`document.getElementById('today').scrollTop = 0`);
    await tab.shot('takvim-bugun-hatirlatici.png');
    await tab.audit('takvim-bugun-hatirlatici');
    // Yarın
    await tab.ev(`document.querySelector('.reminder-snooze[data-id="nToday"]').focus(); document.activeElement.click()`);
    await tab.until(`document.querySelectorAll('#due-reminders .reminder-card').length === 1`, 8000, 'ertelenince kart kaybolmalı');
    let dump = await tab.dump();
    const snoozed = noteById(dump, 'nToday');
    t.ok(await tab.ev(`document.activeElement.matches('.reminder-snooze[data-id="nDec5a"]')`), 'odak kalan ertele düğmesinde');
    t.eq([snoozed.remindAt, snoozed.remindDone], ['2026-12-14T09:00', false], 'ertelenen not (saat korunur)');
    t.eq(await badge(), 1, 'ertelemeden sonra rozet = 1');
    await tab.tap(S.calTab);
    await tab.until(`document.querySelectorAll('#calendar-grid .calendar-cell').length === 42`);
    // Tarihsiz kayıt düzenleyiciden kaydedilince takvimi (Keşif) düşer: nokta renksizdir.
    t.ok((await dotsOf(tab, '2026-12-14')).includes('dot-reminders'), 'yarının hücresinde hatırlatıcı noktası');
    await tab.tap(S.cell('2026-12-14'));
    t.ok((await tab.ev(`[...document.querySelectorAll('#calendar-timeline .timeline-block')].map(b => b.getAttribute('aria-label'))`)).some(x => x.startsWith('09:00') && x.includes('Bugünkü not')), 'yarının şeridinde hatırlatıcı');
    t.ok((await dotsOf(tab, today)).includes('dot-reminders'), 'bugünün hücresinde gelecek saatli hatırlatıcı noktası (18:00)');
    // Tamam
    await tab.tap(S.todayTab);
    await tab.ev(`document.querySelector('.reminder-done[data-id="nDec5a"]').focus(); document.activeElement.click()`);
    await tab.until(`document.querySelectorAll('#due-reminders .reminder-card').length === 0`, 8000, 'tamamlanınca kart kaybolmalı');
    t.ok(!(await tab.visible(S.due)), 'kart kalmayınca liste gizli');
    t.eq(await tab.ev('document.activeElement.id'), 'today', 'son kart kalkınca odak Bugün bölümünde');
    dump = await tab.dump();
    t.eq(noteById(dump, 'nDec5a').remindDone, true, 'remindDone true');
    t.eq(await badge(), 0, 'tamamdan sonra rozet temizlendi (0)');
    t.ok(await tab.ev('window.__badge.includes(1) && window.__badge.includes(2)'), 'rozet dizisi 1 ve 2 değerlerini görmeli: ' + JSON.stringify(await tab.ev('window.__badge')));
    // hatırlatmayı temizleme: editörde sil → remindAt null
    await tab.tap(S.archiveTab);
    await tab.ev(`document.getElementById('search-row').hidden && document.querySelector('[aria-controls="search-row"], #search-toggle').click()`);
    await tab.setValue('#search', 'Tarihli');                // tarihli not Notlar'da yalnız aramayla görünür
    await tab.until(`!!document.querySelector('#notes .card[data-id="nDated"]')`);
    await tab.settle(200);
    await tab.tap('#notes .card[data-id="nDated"]');
    await tab.until(`!document.getElementById('detail').hidden`);
    await tab.tap('#clear-reminder');
    t.ok(await tab.ev(`document.getElementById('reminder-date').value === '' && document.getElementById('reminder-time').disabled`), 'temizle: tarih boş, saat kilitli');
    await tab.tap('#save');
    await tab.until(`document.getElementById('detail').hidden`);
    dump = await tab.dump();
    t.eq(noteById(dump, 'nDated').remindAt, null, 'temizlenen hatırlatma null');
  });
});

// 5 ---------------------------------------------------------------- Geçmişte bugün
await scenario(5, 'Geçmişte bugün (1/2/3 yıl, 29 Şubat)', async t => {
  const seed = mainSeed();
  seed.notes.push(
    N('a1', { createdAt: '2025-12-13T09:00:00.000Z', title: 'Bir yıl önceki not' }),
    N('a2', { createdAt: '2024-12-13T08:00:00.000Z', title: 'İki yıl önceki not' }),
    N('a3', { createdAt: '2023-11-01T09:00:00.000Z', title: 'Üç yıl önce bitti', kind: 'film', status: 'done', rating: 5, doneAt: '2023-12-12T22:30:00.000Z' }),
    N('a4', { createdAt: '2022-12-13T09:00:00.000Z', title: 'Dört yıl önceki not' }),
    N('trapDone', { createdAt: '2022-12-13T09:00:00.000Z', title: 'Tuzak: sonradan izlendi', kind: 'film', status: 'done', rating: 2, doneAt: '2022-12-20T10:00:00.000Z' }),
    N('trapUpdated', { createdAt: '2025-06-01T09:00:00.000Z', updatedAt: '2025-12-13T09:00:00.000Z', title: 'Tuzak: güncellenme günü' }),
    N('leap', { createdAt: '2024-02-29T10:00:00.000Z', title: 'Artık gün notu' }),
  );
  await withTab({ origin }, async tab => {
    await tab.seed(seed);
    await tab.openApp();
    const rows = await tab.texts(S.annivCard);
    t.eq(rows, ['1 yıl önce · Bir yıl önceki not', '2 yıl önce · İki yıl önceki not', '3 yıl önce bitirdin · Üç yıl önce bitti'], '13 Aralık kartları (artan yıl, en fazla 3)');
    t.ok(await tab.ev(`!document.querySelector('#anniversaries').closest('section').hidden`), 'bölüm görünür olmalı');
    t.eq(await tab.q('#anniversary-title'), 'Geçmişte bugün', 'bölüm başlığı');
    t.ok(!rows.some(r => /Bugünkü|Tuzak|Dört/.test(r)), 'bugüne ait, tuzak ve 4. yıl kartları görünmemeli');
    const order = await tab.ev(`(() => { const s = [...document.querySelectorAll('#today > *')].map(e => e.id || e.querySelector('h2')?.id || e.tagName);
      return { s, r: s.indexOf('routines-title'), a: s.indexOf('anniversary-title') }; })()`);
    t.ok(order.r >= 0 && order.a > order.r, 'Geçmişte bugün rutinlerden sonra gelmeli: ' + JSON.stringify(order.s));
    await tab.ev(`document.getElementById('anniversary-title').scrollIntoView({ block: 'center' })`);
    await tab.shot('takvim-gecmiste-bugun.png');
    await tab.audit('takvim-gecmiste-bugun');
    // karta dokununca not açılır
    await tab.tap(S.annivCard);
    await tab.until(`!document.getElementById('detail').hidden`);
    t.eq(await tab.q('#title', 'value'), 'Bir yıl önceki not', 'karta dokununca not açılıyor');
    await tab.ev('history.back()');
    await tab.until(`document.getElementById('detail').hidden`);
    // 29 Şubat kuralları: saat değiştir
    const check = async (iso, expected, label) => {
      await tab.setClock(Date.parse(iso));
      await tab.openApp();
      const got = await tab.texts(S.annivCard);
      t.eq(got, expected, label);
      if (!expected.length) t.ok(!(await tab.ev(`!document.querySelector('#anniversaries').closest('section').hidden`)), label + ': boş bölüm gizli olmalı');
    };
    await check('2027-02-28T09:00:00Z', ['3 yıl önce · Artık gün notu'], '2027-02-28: 2024-02-29 notu görünür');
    await check('2028-02-29T09:00:00Z', ['4 yıl önce · Artık gün notu'], '2028-02-29 (artık yıl): 29 Şubat’ta görünür');
    await check('2028-02-28T09:00:00Z', [], '2028-02-28 (artık yıl): görünmez');
    await check('2026-12-14T09:00:00Z', [], '14 Aralık: eşleşme yok, bölüm gizli');
  });
});

// 6 ---------------------------------------------------------------- Rutin ayrıntısı
await scenario(6, 'Rutin ayrıntısı: seri, 7 gün, ısı haritası, tik', async t => {
  const data = mainSeed();
  await withTab({ origin }, async tab => {
    await tab.seed(data);
    await tab.openApp();
    const has = await tab.count('#today-routines [data-open-routine]');
    if (!has) return { skip: 'Bugün’de rutin adı dokunulabilir değil ([data-open-routine] yok) — rutin ayrıntısı henüz yok' };
    const clickedRoute = await tab.ev(`(() => {
      document.querySelector('[data-open-routine="r1"]').click();
      const id = history.state?.notitaRoutineId;
      document.querySelector('#archive-tab').click();
      return id;
    })()`);
    t.eq(clickedRoute, 'r1', 'rutin rotası tıklama sırasında kaydedilir');
    await tab.ev("import('./js/routines.js?v=21').then(() => true)");
    t.eq(await tab.ev('history.state.notitaTab'), 'archive', 'geç yükleme Notlar rotasını korur');
    await tab.tap(S.todayTab);
    await tab.tap('#today-routines [data-open-routine="r1"]');
    await tab.until(`!document.getElementById('routine-detail').hidden && document.querySelectorAll('#routine-heatmap .heat-cell').length > 0`, 8000, 'ayrıntı açılmalı');
    t.eq(await tab.q('#routine-detail-title'), 'Yürüyüş', 'ad');
    t.eq((await tab.q('#routine-current-streak'))?.trim(), '3', 'güncel seri (bugün tiklenmedi → dünden sayılır)');
    t.eq((await tab.q('#routine-longest-streak'))?.trim(), '4', 'en uzun seri');
    t.eq(await tab.count('#routine-week button'), 7, '7 gün satırı');
    const weekDates = await tab.ev(`[...document.querySelectorAll('#routine-week button')].map(b => b.dataset.date)`);
    t.eq([weekDates[0], weekDates[6]], ['2026-12-07', today], '7 gün aralığı');
    const weekState = await tab.ev(`[...document.querySelectorAll('#routine-week button')].map(b => b.getAttribute('aria-pressed'))`);
    t.eq(weekState, ['true', 'false', 'false', 'true', 'true', 'true', 'false'], '7 gün satırı tik durumları');
    t.eq(await tab.count('#routine-heatmap .heat-cell'), 182, 'ısı haritası hücre sayısı (26x7)');
    const inWindow = r1Checks.filter(d => d >= '2026-06-15').length;
    const states = await tab.ev(`(() => { const o = {}; for (const c of document.querySelectorAll('#routine-heatmap .heat-cell')) o[c.dataset.state] = (o[c.dataset.state] ?? 0) + 1; return o; })()`);
    t.eq(states, { off: 78, planned: 182 - 78 - inWindow, checked: inWindow }, 'hücre durumları (plansız/planlı/tikli/gelecek)');
    // yerleşim: sütun = hafta, satır = gün, Pazartesi üstte
    const geo = await tab.ev(`(() => { const c = [...document.querySelectorAll('#routine-heatmap .heat-cell')]; const r = i => c[i].getBoundingClientRect();
      return { first: c[0].dataset.date, sameCol: r(0).left === r(6).left, nextCol: r(7).left > r(0).left, down: r(1).top > r(0).top,
        width: document.getElementById('routine-heatmap').getBoundingClientRect().right, cell: r(0).width,
        wd: new Date(c[0].dataset.date + 'T00:00:00Z').getUTCDay() }; })()`);
    t.ok(geo.wd === 1 && geo.sameCol && geo.nextCol && geo.down, 'ısı haritası: sütun=hafta, satır=gün, Pazartesi üstte ' + JSON.stringify(geo));
    t.ok(geo.width <= 375 && geo.cell >= 8, `ısı haritası ekrana sığmalı/okunur olmalı (sağ kenar ${geo.width}, hücre ${geo.cell.toFixed(1)}px)`);
    await tab.shot('takvim-rutin.png');
    await tab.audit('takvim-rutin');
    // tik ekle/kaldır (7 gün satırı)
    const idbHas = async d => (await tab.dump()).stores.checks.rows.some(c => c.routineId === 'r1' && c.date === d);
    await tab.tap('#routine-week button[data-date="2026-12-09"]');
    await tab.until(`document.getElementById('routine-current-streak').textContent.trim() === '4'`, 5000, 'seri 4');
    t.ok(await idbHas('2026-12-09'), '7 gün satırı: tik IndexedDB’ye eklendi');
    await tab.tap('#routine-week button[data-date="2026-12-09"]');
    await tab.until(`document.getElementById('routine-current-streak').textContent.trim() === '3'`, 5000, 'seri 3');
    t.ok(!(await idbHas('2026-12-09')), '7 gün satırı: tik kaldırıldı');
    // ısı haritası hücresi (geçmiş)
    await tab.tap('#routine-heatmap .heat-cell[data-date="2026-12-08"]');
    await tab.until(`document.querySelector('#routine-heatmap .heat-cell[data-date="2026-12-08"]').dataset.state === 'checked'`, 5000, 'hücre tikli');
    t.ok(await idbHas('2026-12-08'), 'ısı haritası: geçmiş hücre tiki eklendi');
    await tab.tap('#routine-heatmap .heat-cell[data-date="2026-12-08"]');
    await tab.until(`document.querySelector('#routine-heatmap .heat-cell[data-date="2026-12-08"]').dataset.state === 'planned'`, 5000, 'hücre planlı');
    t.ok(!(await idbHas('2026-12-08')), 'ısı haritası: tik kaldırıldı');
    // bugünkü hücre
    await tab.tap(`#routine-heatmap .heat-cell[data-date="${today}"]`);
    await tab.until(`document.getElementById('routine-current-streak').textContent.trim() === '4'`, 5000, 'bugün tiki seriyi 4 yapar');
    await tab.tap(`#routine-heatmap .heat-cell[data-date="${today}"]`);
    await tab.until(`document.getElementById('routine-current-streak').textContent.trim() === '3'`, 5000);
    // düzenle ikonu
    await tab.tap('#routine-detail-edit');
    await tab.until(`document.getElementById('routine-dialog').open && !document.getElementById('routine-form').hidden`, 5000, 'düzenleme diyaloğu');
    t.eq(await tab.q('#routine-name', 'value'), 'Yürüyüş', 'düzenleme diyaloğu rutin adıyla açılmalı');
    await tab.tap('#routine-cancel');
    await tab.tap('#routine-close');
    await tab.until(`!document.getElementById('routine-dialog').open`);
    // geri: history ve geri düğmesi
    await tab.ev('history.back()');
    await tab.until(`document.getElementById('routine-detail').hidden && !document.getElementById('home').hidden`, 5000, 'geri tuşu kapatmalı');
    t.eq(await tab.ev('history.state?.notitaRoutineId ?? null'), null, 'geri sonrası history durumu');
    await tab.tap('#today-routines [data-open-routine="r1"]');
    await tab.until(`!document.getElementById('routine-detail').hidden`);
    await tab.tap('#routine-back');
    await tab.until(`document.getElementById('routine-detail').hidden && !document.getElementById('home').hidden`, 5000, 'geri düğmesi kapatmalı');
    // Bugün satırındaki tik alanı hâlâ tikliyor
    await tab.tap('#today-routines [data-check-routine="r1"]');
    await tab.until(`document.querySelector('#today-routines [data-check-routine="r1"]').getAttribute('aria-pressed') === 'true'`, 5000, 'tik alanı');
    t.ok(await idbHas(today), 'Bugün satırı tik alanı tiklemeye devam ediyor');
    await tab.tap('#today-routines [data-check-routine="r1"]');
    await tab.until(`document.querySelector('#today-routines [data-check-routine="r1"]').getAttribute('aria-pressed') === 'false'`, 5000);
  });
});

// 7 ---------------------------------------------------------------- Koyu tema
await scenario(7, 'Koyu tema: Bugün ve Takvim', async t => {
  await withTab({ origin }, async tab => {
    await tab.seed(mainSeed({ extras: true }));
    await tab.openApp();
    await tab.settings();
    await tab.tap('#theme-toggle');
    await tab.tap('#settings-back');
    t.eq(await tab.ev('document.documentElement.dataset.theme'), 'dark', 'tema koyu');
    t.eq(await tab.ev(`localStorage.getItem('notita-theme')`), 'dark', 'tema kalıcı');
    await tab.ev(`document.getElementById('today').scrollTop = 0`);
    await tab.shot('takvim-koyu-bugun.png');
    await tab.audit('koyu-bugun');
    await tab.ev(`document.getElementById('anniversary-title').scrollIntoView({ block: 'center' })`);
    await tab.audit('koyu-bugun-gecmiste');
    await tab.tap(S.calTab);
    await tab.until(`document.querySelectorAll('#calendar-grid .calendar-cell').length === 42`);
    await tab.tap(S.cell('2026-12-05'));
    await tab.ev(`document.getElementById('calendar').scrollTop = 0`);
    await tab.shot('takvim-koyu-ay.png');
    await tab.audit('koyu-takvim');
    await tab.ev(`document.getElementById('calendar').scrollTop = document.getElementById('calendar').scrollHeight`);
    await tab.audit('koyu-takvim-gun');
    // yenilemede tema korunuyor
    await tab.openApp();
    t.eq(await tab.ev('document.documentElement.dataset.theme'), 'dark', 'yeniden açılışta koyu tema korunuyor');
  });
});

// 8 ---------------------------------------------------------------- Uygulama içi etkinlikler (saatlik gün şeridi)
await scenario(8, 'Etkinlikler: Bugünün planı, saatlik şerit, dokunarak ekleme', async t => {
  await withTab({ origin }, async tab => {
    const seed = mainSeed();
    seed.notes.push(
      N('eStand', { createdAt: '2026-12-10T09:00:00.000Z', title: 'Günlük toplantı', date: today, event: { start: '09:00', end: '09:30' } }),
      N('eReview', { createdAt: '2026-12-10T09:01:00.000Z', title: 'Tasarım <b>incelemesi</b>', date: today, event: { start: '09:15', end: '10:30' }, groupId: 'g2' }),
      N('eLate', { createdAt: '2026-12-10T09:02:00.000Z', title: 'Gece dersi', date: today, event: { start: '22:30', end: '23:30' } }),
      N('eOther', { createdAt: '2026-12-10T09:03:00.000Z', title: 'Yarınki iş', date: '2026-12-14', event: { start: '10:00', end: '11:00' } }),
      N('eBad', { createdAt: '2026-12-10T09:04:00.000Z', title: 'Bozuk aralık', date: today, event: { start: '12:00', end: '11:00' } }),
    );
    await tab.seed(seed);
    // Eski Google bağlantısından kalan iz silinmeli.
    await tab.ev(`localStorage.setItem('notita.gcal', '1')`);
    await tab.openApp();
    await tab.until(`localStorage.getItem('notita.gcal') === null`, 5000, 'eski Google bayrağı silinmeli');
    t.eq(await tab.count('#gcal-menu'), 0, 'menüde Google Takvim yok');
    // Bugün
    await tab.until("document.querySelectorAll('#today-events .past, #today-events .next').length === 3", 8000, 'Bugünün planı');
    t.eq(await tab.ev("[...document.querySelectorAll('#today-events .past, #today-events .next')].map(r => [r.className, r.querySelector('.plan-time').firstChild.data, r.querySelector('small').textContent, r.querySelector('.day-name').textContent])"),
      [['past', '09:00', '09:30', 'Günlük toplantı'], ['past', '09:15', '10:30', 'Tasarım <b>incelemesi</b>'], ['next', '22:30', '23:30', 'Gece dersi']], 'Bugünün planı sırası');
    t.eq(await tab.count('#today-events b'), 0, 'başlıkta HTML enjeksiyonu yok');
    t.ok(await tab.visible('#events-title'), 'Bugünün planı başlığı görünür');
    t.ok(!(await tab.texts('#week-notes .card-title')).some(x => x.includes('toplantı')), 'bugünün etkinliği "Bu hafta"da tekrar etmez');
    // Takvim
    await tab.tap(S.calTab);
    await tab.until(`document.querySelectorAll('#calendar-timeline .timeline-block').length === 3`, 8000, 'şeritte 3 blok');
    t.eq(await tab.ev(`[...document.querySelectorAll('#calendar-timeline .timeline-block')].map(b => b.getAttribute('aria-label'))`),
      ['09:00–09:30, Günlük toplantı', '09:15–10:30, Tasarım <b>incelemesi</b>', '22:30–23:30, Gece dersi'], 'blok etiketleri');
    t.eq(await tab.ev(`[...document.querySelectorAll('#calendar-timeline .timeline-item')].map(li => li.style.width)`),
      ['50%', '50%', '100%'], 'çakışan iki blok yan yana');
    t.eq(await tab.ev(`document.querySelector('#calendar-timeline .timeline-label').textContent`), '08:00', 'şerit 08:00’de başlar');
    t.eq(await tab.ev(`document.querySelector('#calendar-timeline .timeline-slot:last-child').dataset.time`), '23:00', '23:30’a uzanan etkinlik için 23:00 satırı');
    t.ok(await tab.ev(`!!document.querySelector('#calendar-timeline .timeline-now')`), 'bugünde şu an çizgisi');
    t.ok(await tab.ev(`document.querySelector('#calendar-timeline [data-id="eReview"]').dataset.color === '2'`), 'grup rengi bloğa geçer');
    const todayDots = await dotsOf(tab, today);
    t.ok(todayDots[0].startsWith('dot-events'), 'bugünün hücresinde etkinlik çizgisi ilk sırada: ' + todayDots);
    t.eq(todayDots.filter(d => d.startsWith('dot-events')).sort(), ['dot-events', 'dot-events:2'], 'grupsuz ve Çalışma etkinlikleri iki renkli çizgi, aynı renk tekrarlanmaz');
    t.ok((await dotsOf(tab, '2026-12-14')).includes('dot-events'), 'yarının hücresinde etkinlik çizgisi');
    t.ok(!(await tab.texts(':is(#calendar-allday, #calendar-notes) .card-title')).some(x => x.includes('toplantı')), 'etkinlik not kartı olarak tekrar etmez');
    t.ok((await tab.texts(S.calAllDay + ' .card-title')).includes('Bozuk aralık'), 'geçersiz aralıklı not sıradan not olarak kalır');
    await tab.ev(`document.getElementById('calendar-timeline').scrollIntoView()`);
    await tab.shot('takvim-serit.png');
    await tab.audit('takvim-serit');
    // Boş saate dokununca etkinlik
    await tab.tap('#calendar-timeline .timeline-slot[data-time="15:00"]');
    await tab.until(`!document.getElementById('capture').hidden`, 5000, 'yakalama açılmalı');
    t.ok((await tab.ev(`document.getElementById('capture-text').placeholder`)).includes('için başlık'), 'yakalama saat ipucu gösterir');
    await tab.type('#capture-text', 'Diş hekimi');
    await tab.ev(`document.getElementById('send').click()`);
    await tab.until(`[...document.querySelectorAll('#calendar-timeline .timeline-block')].some(b => b.textContent.includes('Diş hekimi'))`, 8000, 'yeni blok');
    const added = (await tab.dump()).stores.notes.rows.find(row => row.title === 'Diş hekimi');
    t.eq([added?.date, added?.event?.end], [today, added?.event ? String(Number(added.event.start.slice(0, 2)) + 1).padStart(2, '0') + added.event.start.slice(2) : null], 'yeni etkinlik bugünde, bir saatlik');
    t.ok(/^15:(00|30)$/.test(added?.event?.start ?? ''), 'dokunulan saatte başlar: ' + added?.event?.start);
    t.ok(await tab.ev(`document.getElementById('capture').hidden`), 'etkinlik eklenince yakalama kapanır');
    t.eq(await tab.ev(`document.getElementById('capture-text').placeholder`), 'Yaz…', 'ipucu sıfırlanır');
    // Düzenleyicide saat
    await tab.tap('#calendar-timeline [data-id="eStand"]');
    await tab.until(`!document.getElementById('detail').hidden`);
    t.eq([await tab.q('#event-start', 'value'), await tab.q('#event-end', 'value')], ['09:00', '09:30'], 'düzenleyici saatleri');
    await tab.setValue('#event-end', '08:00');
    await tab.ev(`document.getElementById('save').click()`);
    await tab.until(`!document.getElementById('detail-message').hidden`, 3000, 'hata mesajı');
    t.eq((await tab.texts('#detail-message'))[0], 'Bitiş saati başlangıçtan sonra olmalı; ertesi güne sarkıyorsa bitiş günü seçin', 'ters aralık reddedilir');
    await tab.setValue('#event-end', '11:00');
    await tab.ev(`document.getElementById('save').click()`);
    await tab.until(`document.getElementById('detail').hidden`, 5000, 'kaydedilip kapanmalı');
    t.eq(noteById(await tab.dump(), 'eStand').event, { start: '09:00', end: '11:00' }, 'bitiş kaydedildi');
    await tab.tap('#calendar-timeline [data-id="eStand"]');
    await tab.until(`!document.getElementById('detail').hidden`);
    await tab.tap('#clear-date');
    t.ok(await tab.ev(`document.getElementById('event-start').disabled && document.getElementById('event-start').value === ''`), 'tarih silinince saat de silinir');
    await tab.ev(`document.getElementById('save').click()`);
    await tab.until(`document.getElementById('detail').hidden`, 5000, 'kaydedilip kapanmalı');
    t.eq(noteById(await tab.dump(), 'eStand').event, null, 'tarihsiz not etkinlik değil');
    t.ok(await tab.ev(`document.documentElement.scrollWidth <= innerWidth`), 'yatay sayfa taşması');
  });
});

// 10 --------------------------------------------------------------- İki bağımsız cihaz, ortak appDataFolder.
await scenario(10, 'Drive eşitlemesi: iki cihaz, silmeler, çatışma ve çevrimdışı kullanım', async t => {
  let remote, version = 0, offline = false, profileFile = null, profileVersion = 0;
  const profileMeta = () => ({ id: 'profil', version: String(profileVersion), modifiedTime: new Date(epoch + profileVersion).toISOString() });
  let beforeMediaResponse;
  const traffic = [];
  const gis = `window.google = { accounts: { oauth2: {
    initTokenClient: config => ({requestAccessToken: () => { window.__google = (window.__google ?? 0) + 1; config.callback({access_token:'fake-token', expires_in:3600}); }}),
    hasGrantedAllScopes: () => true, revoke: () => {}
  }}};`;
  const opts = { origin, fetchPatterns: [
    { urlPattern: 'https://accounts.google.com/*' }, { urlPattern: 'https://www.googleapis.com/*' },
  ], fetchHandler: async ({ requestId, request }, tab) => {
    const url = new URL(request.url);
    const meta = () => ({ id: 'shared', version: String(version), modifiedTime: new Date(epoch + version).toISOString() });
    const respond = (body, type = 'application/json', status = 200) => tab.send('Fetch.fulfillRequest', {
      requestId, responseCode: status, responseHeaders: [
        { name: 'Content-Type', value: type }, { name: 'Access-Control-Allow-Origin', value: '*' },
        { name: 'Access-Control-Allow-Headers', value: 'authorization,content-type,if-match' },
        { name: 'Access-Control-Allow-Methods', value: 'GET,POST,PATCH,OPTIONS' },
      ], body: Buffer.from(typeof body === 'string' ? body : JSON.stringify(body)).toString('base64'),
    });
    traffic.push([request.method, url.pathname]);
    if (url.hostname === 'accounts.google.com') return respond(gis, 'application/javascript');
    if (offline) return tab.send('Fetch.failRequest', { requestId, errorReason: 'InternetDisconnected' });
    if (request.method === 'OPTIONS') return respond('');
    if (url.pathname.endsWith('/about')) return respond({ user: { emailAddress: 'test@example.com' } });
    if (request.headers.Authorization !== 'Bearer fake-token' && request.headers.authorization !== 'Bearer fake-token') return respond({}, 'application/json', 401);
    // Profil ayrı dosyadadır
    const forProfile = url.searchParams.get('q')?.includes('notita-profil.json');
    if (forProfile) return respond({ files: profileVersion ? [profileMeta()] : [] });
    if (request.method === 'POST' && !url.pathname.includes('/upload/')) { profileVersion++; return respond(profileMeta()); }
    if (url.pathname.endsWith('/profil')) {
      if (request.method === 'GET') return respond(profileFile);
      profileFile = JSON.parse(request.postData); profileVersion++;
      return respond(profileMeta());
    }
    if (request.method === 'GET' && url.pathname.endsWith('/files')) return respond({ files: remote ? [meta()] : [] });
    if (request.method === 'GET' && url.searchParams.get('alt') === 'media' && remote) {
      const snapshot = structuredClone(remote);
      const hook = beforeMediaResponse;
      beforeMediaResponse = undefined;
      if (hook) await hook();
      return respond(snapshot);
    }
    if (request.method === 'POST' && !remote) {
      const parts = request.postData.split('\r\n').filter(line => line.startsWith('{')).map(line => JSON.parse(line));
      if (parts[0]?.name !== 'notita.json' || parts[0]?.parents?.[0] !== 'appDataFolder') return respond({}, 'application/json', 400);
      remote = parts[1];
    } else if (request.method === 'PATCH' && remote) remote = JSON.parse(request.postData);
    else return respond({}, 'application/json', 404);
    version++;
    return respond(meta());
  }};
  const status = "document.querySelector('#sync-status')?.textContent";
  const synced = tab => tab.until(status + "?.includes('Eşitlendi')", 8000, 'eşitleme tamamlandı');
  const click = (tab, id) => tab.ev(`document.querySelector(${JSON.stringify(id)}).click()`);
  const sync = async tab => {
    await click(tab, '#sync-now');
    await synced(tab);
  };
  const dbCall = (tab, expr) => tab.ev(`(async () => {
    const db = await import(performance.getEntriesByType('resource').find(e => /\\/js\\/db\\.js/.test(e.name)).name);
    return ${expr};
  })()`);
  const row = async (tab, id) => noteById(await tab.dump(), id);
  const edit = (tab, id, title, time) => dbCall(tab, `(async () => {
    const n = await db.getNote(${JSON.stringify(id)});
    return db.updateNote(n, {...n, title:${JSON.stringify(title)}, updatedAt:${JSON.stringify(time)}});
  })()`);
  const setup = async tab => {
    await tab.goto(origin + '/css/style.css');
    await tab.ev("localStorage.setItem('notita.sync.clientId','fake-client-id')");
    await tab.openApp();
    await tab.settings();
    await tab.until("document.querySelector('#sync-connect') && !document.querySelector('#sync-connect').disabled");
    await click(tab, '#sync-connect');
    await synced(tab);
    await tab.tap('#settings-back');
  };
  await withTab(opts, async a => {
    await a.openApp();
    // Gerçek istemci kimliği yazılınca bu durum artık oluşmaz; kimlik boşken sınanır.
    const source = await readFile(new URL('../../js/sync.js', import.meta.url), 'utf8');
    if (source.includes("GOOGLE_CLIENT_ID = ''")) {
      await a.settings();
      await click(a, '#sync-connect');
      await a.until(status + "?.includes('Kurulum bekliyor')");
      t.eq(traffic.length, 0, 'istemci kimliği yokken GIS ve Drive isteği yok');
    }
    await a.seed({ notes: [], groups: [], routines: mainSeed().routines, checks: [] });
    const directory = await mkdtemp(path.join(scratch, 'backup-'));
    try {
      await a.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: directory });
      await setup(a);
      let backup;
      for (let i = 0; i < 50 && !backup; i++) {
        const files = await readdir(directory);
        const file = files.find(name => name.endsWith('.json'));
        if (file) backup = JSON.parse(await readFile(path.join(directory, file), 'utf8'));
        else await delay(100);
      }
      t.eq(backup?.routines?.map(r => r.id), ['r1','r2'], 'ilk eşitleme öncesi indirilen JSON yerel rutinleri içerir');
      await withTab(opts, async b => {
        await b.send('Browser.setDownloadBehavior', { behavior: 'deny' });
        await setup(b);
        const kind = { id: 'k-ses', name: 'Ses', verb: 'dinle', icon: 'heart', createdAt: '2026-12-11T08:00:00.000Z', updatedAt: '2026-12-11T08:00:00.000Z' };
        await dbCall(a, `db.putKind(${JSON.stringify(kind)})`);
        const n = N('shared-note', { kind: kind.id, status: 'todo', createdAt: '2026-12-11T08:00:00.000Z', title: 'A kaydı' });
        t.ok(await dbCall(a, `db.addIfMissing(${JSON.stringify(n)})`), 'A not oluşturdu');
        await sync(a); await sync(b);
        const [received] = await dbCall(b,'db.listKinds()');
        for (const field of Object.keys(kind)) t.eq(received?.[field], kind[field], 'B tür alanını aldı: ' + field);
        t.eq((await row(b,n.id))?.kind, kind.id, 'B notun türünü korudu');
        t.eq((await row(b,n.id))?.title, n.title, 'B yeni notu aldı');
        t.ok(await edit(b,n.id,'B düzenledi','2026-12-11T09:00:00.000Z'), 'B notu değiştirdi');
        await sync(b); await sync(a);
        t.eq((await row(a,n.id))?.title, 'B düzenledi', 'A B düzenlemesini aldı');
        await edit(a,n.id,'A son','2026-12-11T11:00:00.000Z');
        await edit(b,n.id,'B önce','2026-12-11T10:00:00.000Z');
        await sync(a); await sync(b); await sync(a);
        t.eq([(await row(a,n.id))?.title,(await row(b,n.id))?.title], ['A son','A son'], 'çatışmada zaman damgası daha yeni olan sürüm kazanır');
        await dbCall(a, "db.deleteNote('shared-note')");
        await sync(a); await sync(b); await sync(a);
        t.ok(!await row(b,n.id) && !remote.notes.some(note => note.id === n.id), 'silme sonrasında B ve Drive’da kayıt yok');
        const checked = async tab => (await tab.dump()).stores.checks.rows.some(c => c.routineId === 'r1' && c.date === today);
        await dbCall(a, `db.toggleCheck('r1','${today}')`);
        await sync(a); await sync(b);
        t.ok(await checked(b), 'B rutin tikini aldı');
        await b.ev('window.__advanceDay()');
        await dbCall(b, `db.toggleCheck('r1','${today}')`);
        await sync(b); await sync(a);
        t.ok(!await checked(a), 'A rutin tikinin kaldırılmasını aldı');
        const stale = structuredClone(remote);
        remote = { schema: 4, notes: 'hatalı' };
        await click(a, '#sync-now');
        await a.until(status + "?.includes('Eşitlenemedi')");
        t.eq(remote, { schema: 4, notes: 'hatalı' }, 'bozuk uzak dosyanın üstüne yazılmaz');
        t.eq((await a.dump()).stores.routines.rows.length, 2, 'bozuk dosyada yerel rutinler korunur');
        remote = stale;
        const first = N('pending', { createdAt: '2026-12-10T09:00:00.000Z', title: 'Bekleyen yazım' });
        const concurrent = N('concurrent', { createdAt: '2026-12-10T09:00:00.000Z', title: 'Yerel eşzamanlı' });
        const fromRemote = N('remote-new', { createdAt: '2026-12-10T09:00:00.000Z', title: 'Yeni uzak sürüm' });
        await dbCall(a, `db.addIfMissing(${JSON.stringify(first)})`);
        beforeMediaResponse = async () => {
          await dbCall(a, `db.addIfMissing(${JSON.stringify(concurrent)})`);
          remote.notes.push(fromRemote);
          remote.rev++;
          version++;
        };
        await sync(a);
        t.ok(await row(a, concurrent.id), 'Drive yanıtı beklenirken yapılan yerel kayıt korunur');
        t.ok(await row(a, fromRemote.id), 'değişen Drive sürümü yeniden okunur');
        await sync(a); await sync(b);
        t.ok(await row(b, concurrent.id) && await row(b, fromRemote.id), 'iki eşzamanlı yazım B’ye ulaşır');
        // Ad ve fotoğraf öteki cihaza geçer; silinen fotoğraf orada da kalkar
        const photo = 'data:image/webp;base64,UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA==';
        const face = (tab, change) => tab.ev(`(async () => { const m = await import(performance.getEntriesByType('resource').find(e => /\\/js\\/profile\\.js/.test(e.name)).name); ${change ? `m.saveProfile(${JSON.stringify(change)});` : ''} return [m.profile().name, m.profile().photo]; })()`);
        await face(a, { name: 'Arch', photo }); await sync(a); await a.settle(200); await sync(b);
        await b.until(`JSON.parse(localStorage.getItem('notita-profile') ?? '{}').name === 'Arch'`, 5000, 'profil geldi');
        t.eq(await face(b), ['Arch', photo], 'ad ve fotoğraf ikinci cihazda');
        t.ok(await b.ev(`!!document.querySelector('#profile-open img') && !document.getElementById('profile-open').hidden`), 'fotoğraf ekranda');
        await delay(5); await face(b, { photo: null }); await sync(b); await b.settle(200); await sync(a);
        await a.until(`JSON.parse(localStorage.getItem('notita-profile')).photo === null`, 5000, 'silinen fotoğraf');
        t.eq(await face(a), ['Arch', null], 'silinen fotoğraf birinci cihazda da kalktı');
        // Sayfa yenilenince Google penceresi yeniden açılmadan eşitlenir
        await a.openApp(); await a.settings(); await synced(a);
        await sync(a);
        t.eq(await a.ev('window.__google ?? 0'), 0, 'yenilemeden sonra yeni izin penceresi yok');
        await a.tap('#settings-back');
        offline = true;
        expectedErrors.push(/ERR_INTERNET_DISCONNECTED.*www\.googleapis\.com/);
        try {
          await click(a, '#sync-now');
          await a.until(status + "?.includes('Çevrimdışı, bekliyor')");
          await click(a, '#capture-toggle');
          await a.until("!document.querySelector('#detail').hidden");
          await a.type('#title', 'Çevrimdışı kayıt');
          await click(a, '#save');
          await a.until("document.querySelector('#detail').hidden");
          t.ok((await a.dump()).stores.notes.rows.some(note => note.title === 'Çevrimdışı kayıt'), 'ağ hatasında uygulama not kaydeder');
        } finally { offline = false; expectedErrors.pop(); }
        await click(a, '#sync-off');
        t.eq(await a.ev("JSON.parse(localStorage.getItem('notita.sync')).enabled"), false, 'eşitleme kapatıldı');
      });
    } finally { await rm(directory, { recursive: true, force: true }); }
  });
});

// 9 ---------------------------------------------------------------- Hata denetimi
await scenario(11, 'Not grupları, Kütüphane türleri, taslak ve dar ekran', async t => {
  await withTab({ origin }, async tab => {
    const openManager = async area => {
      await tab.tap(area + ' [data-manage-kinds]');
      await tab.until("document.querySelector('#kinds-dialog').open");
    };
    const preset = name => tab.tap('#kinds-dialog [data-presets] [aria-label="' + name + '"]');
    await tab.seed(mainSeed());
    await tab.openApp();
    await tab.send('Emulation.setDeviceMetricsOverride', { width: 320, height: 700, deviceScaleFactor: 2, mobile: true });
    await tab.tap(S.archiveTab);
    t.eq(await tab.count('#filters [data-group], #group-filters'), 0, 'Notlar’da renkli grup çipi ya da grup satırı yok');
    t.eq(await tab.ev("[...document.querySelectorAll('#filters > button')].at(-1).dataset.area"), 'notes', '"+" simgesi sırada en sonda');
    t.eq(await tab.q('#filters [data-manage-kinds]', 'ariaLabel'), 'Yeni grup', '"+" düğmesinin adı Yeni grup');
    await openManager('#filters');
    t.eq(await tab.q('#kinds-heading'), 'Gruplar', 'pencere başlığı Gruplar');
    t.ok(!(await tab.visible('#kinds-dialog [data-verbs]')) && !(await tab.visible('#kinds-dialog [data-presets] button')), 'fiil seçimi ve katalog önerileri gizli');
    await tab.setValue('#kinds-dialog [name=name]', 'Okul');
    await tab.tap('#kinds-dialog [value=heart]');
    await tab.tap('#kinds-dialog [type=submit]');
    await tab.until("!document.querySelector('#kinds-dialog').open");
    const chip = '#filters [data-kind^="k-"]';
    await tab.until("document.querySelector('#filters [data-kind^=\"k-\"]')");
    t.eq(await tab.q(chip, 'ariaLabel'), 'Okul', 'Okul simgesi sırada');
    t.eq(await tab.count('#filters [data-kind^="k-"]'), 1, 'tek özel grup');
    t.ok(await tab.ev("document.querySelector('#filters [data-kind^=\"k-\"]').nextElementSibling.dataset.area === 'notes'"), '"+" Okul’un da sonunda');
    await tab.tap(chip);
    t.eq(await tab.count('#notes .card'), 0, 'yeni grup boş');
    await tab.add('Okul defteri');
    await tab.until("document.querySelectorAll('#notes .card').length === 1");
    const kindId = await tab.q(chip, 'dataset.kind');
    const captured = (await tab.dump()).stores.notes.rows.find(n => n.title === 'Okul defteri');
    t.eq([captured?.kind, captured?.groupId, captured?.date ?? null], [kindId, null, null], 'yakalanan not seçili grubun türünü alır, takvime bağlanmaz');
    await tab.tap('#filters [data-kind="link"]');
    t.eq(await tab.texts('#notes .card-title'), ['Beş Aralık bağlantısı'], 'başka simge süzer');
    await tab.tap('#filters [data-kind="all"]');
    t.ok(await tab.count('#notes .card') > 1, 'Tümü hepsini gösterir');
    await tab.tap(chip);
    // Düzenleyici: tarihsiz kayıtta Grup satırı, tarihli kayıtta takvim şeridi.
    await tab.tap('#notes .card');
    await tab.until("!document.getElementById('detail').hidden");
    t.ok(await tab.visible('#kind-row') && !(await tab.visible('#group-picker')), 'tarihsiz kayıtta Grup satırı var, takvim şeridi yok');
    t.eq(await tab.q('#kinds-title'), 'Grup', 'satır etiketi Grup');
    t.eq(await tab.texts('#kinds [data-kind]'), ['Not', 'Link', 'Tarif', 'Okul'], 'tarihsiz kayıt Not gruplarını sunar');
    t.eq(await tab.q('#kinds [aria-pressed=true]', 'ariaLabel'), 'Okul', 'Grup satırı Okul’u gösterir');
    await tab.setValue('#note-date', today);
    t.ok(!(await tab.visible('#kind-row')) && await tab.visible('#group-picker'), 'tarih eklenince şerit gelir, Grup satırı gizlenir');
    t.ok((await tab.q('#group-picker summary', 'textContent')).includes('Takvim: Diğer'), 'şerit takvimi gösterir');
    t.eq(await tab.ev("getComputedStyle(document.querySelector('#group-picker summary')).borderInlineStartWidth"), '4px', 'şeridin sol kenarı 4px');
    await tab.tap('#group-picker summary');
    await tab.shot('11-takvim-seridi-320.png');
    t.eq((await tab.texts('#group-picker label.group-option')).sort(), ['Diğer', 'Keşif', 'Çalışma'].sort(), 'takvim listesi');
    t.ok(await tab.visible('#group-picker .group-new-option'), 'listede + Yeni takvim var');
    await tab.tap('#group-picker label.group-option:nth-child(2)');
    t.ok((await tab.q('#group-picker summary', 'textContent')).includes('Takvim: Keşif'), 'takvim seçildi');
    await tab.setValue('#note-date', '');
    t.ok(await tab.visible('#kind-row') && !(await tab.visible('#group-picker')), 'tarih silinince Grup satırı geri gelir');
    t.eq(await tab.q('#kinds [aria-pressed=true]', 'ariaLabel'), 'Okul', 'grup seçimi kaybolmadı');
    await tab.setValue('#note-date', today);
    t.ok((await tab.q('#group-picker summary', 'textContent')).includes('Takvim: Keşif'), 'takvim seçimi session’da kaldı');
    await tab.setValue('#note-date', '');
    await tab.tap('#save');
    await tab.until("document.getElementById('detail').hidden");
    const saved = (await tab.dump()).stores.notes.rows.find(n => n.title === 'Okul defteri');
    t.eq([saved.kind, saved.groupId, saved.date ?? null], [kindId, null, null], 'tarihsiz kayıt takvim taşımaz');
    // Eski veri: tarihsiz ama takvimli kayıt bozulmaz, kaydedilince takvim düşer.
    await tab.tap('#filters [data-kind="all"]');
    await tab.ev("[...document.querySelectorAll('#notes .card')].find(card => card.textContent.includes('Bugünkü not')).click()");
    await tab.until("!document.getElementById('detail').hidden");
    t.ok(await tab.visible('#kind-row'), 'eski tarihsiz kayıtta da Grup satırı');
    await tab.tap('#save');
    await tab.until("document.getElementById('detail').hidden");
    t.eq((await tab.dump()).stores.notes.rows.find(n => n.id === 'nToday').groupId, null, 'düzenlenip kaydedilen tarihsiz kaydın takvimi düşer');
    // Grup düzenleme ve silme: kayıtlar düz nota döner.
    await openManager('#filters');
    await tab.tap('#kinds-dialog [data-added] .chip:not(.icon-button)');
    t.ok(!await tab.ev(`!!document.querySelector('#kinds-dialog [aria-label="Not grubunu sil"]')`), 'Not grubu kaldırılamaz');
    t.eq(await tab.q('#kinds-dialog [data-form-title]'), 'Grubu düzenle', 'düzenleme başlığı');
    await tab.setValue('#kinds-dialog [name=name]', 'Fikirler');
    await tab.tap('#kinds-dialog [type=submit]');
    await tab.until("!document.querySelector('#kinds-dialog').open");
    t.eq(await tab.q(chip, 'ariaLabel'), 'Fikirler', 'grup yeniden adlandırıldı');
    await openManager('#filters');
    await tab.tap('[aria-label="Fikirler grubunu sil"]');
    t.ok((await tab.ev("document.querySelector('#kinds-dialog [data-feedback]')?.textContent ?? ''")).includes('silinsin mi'), 'not grubu silme önce sorar');
    await tab.tap('[aria-label="Fikirler grubunu sil"]');
    await tab.until("!document.querySelector('#filters [data-kind^=\"k-\"]')");
    t.ok(await tab.ev("document.querySelector('#kinds-dialog').open"), 'pencere açık kalır');
    await tab.tap('#kinds-dialog [data-close]');
    t.eq((await tab.dump()).stores.notes.rows.find(n => n.id === captured.id).kind, 'not', 'silinen grubun kayıtları Not olur');
    t.eq(await tab.ev("localStorage.getItem('notita-note-group')"), null, 'eski not grubu anahtarı yok');
    await tab.tap('#library-tab');
    t.eq(await tab.count('#filters [data-area="notes"], #filters [data-group]'), 0, 'Kütüphane not gruplarını göstermez');
    await openManager('#filters');
    await preset('Tiyatro');
    await tab.until("!!document.querySelector('[data-added] [aria-label=\"Tiyatro\"]')");
    await preset('Opera');
    await tab.until("!!document.querySelector('[data-added] [aria-label=\"Opera\"]')");
    t.ok(await tab.ev("document.querySelector('#kinds-dialog').open"), 'hazır türler art arda eklenir');
    await tab.tap('#kinds-dialog [data-close]');
    await tab.tap('#filters [data-kind="tiyatro"]');
    await tab.add('Sahne');
    await tab.until("!!document.querySelector('#feed .card')");
    t.ok(await tab.ev(`(async () => {
      const { icon } = await import('/js/icons.js?v=43');
      const template = document.createElement('template');
      template.innerHTML = icon('tiyatro');
      return template.content.firstElementChild.isEqualNode(document.querySelector('#filters [data-kind="tiyatro"] svg'));
    })()`),'maske simgesi');
    t.eq(await tab.ev("document.querySelector('#feed .poster-meta').textContent"), 'Tiyatro · İzlenecek', 'kart türü');
    t.eq(await tab.ev("document.querySelector('#feed .card-status').title"), 'İzlenecek', 'kart durumu');
    await openManager('#filters');
    await tab.tap('[aria-label="Tiyatro türünü sil"]');
    t.eq(await tab.ev("document.querySelector('#kinds-dialog [data-feedback]').firstChild.textContent"), 'Tiyatro türünde 1 kayıt var.', 'kullanılan tür korunur');
    await tab.tap('#kinds-dialog [data-close]');
    await tab.tap('#feed .card');
    await tab.setValue('#text','Taslak metni');
    await openManager('#kinds');
    await preset('Konser');
    await tab.until("!document.querySelector('#kinds-dialog').open");
    t.eq(await tab.ev("document.querySelector('#kinds [aria-pressed=true]').dataset.kind"), 'konser', 'düzenleyicide hazır tür seçilir');
    await openManager('#kinds');
    await tab.tap('[aria-label="Konser türünü sil"]');
    t.eq(await tab.ev("document.querySelector('#kinds-dialog [data-feedback]').textContent"), 'Açık kayıt bu türde.', 'taslaktaki tür silinmez');
    await tab.setValue('#kinds-dialog [name=name]', 'Sesli eser');
    await tab.tap('#kinds-dialog [value=heart]');
    await tab.tap('#kinds-dialog [value=dinle]');
    await tab.tap('#kinds-dialog [type=submit]');
    await tab.until("!document.querySelector('#kinds-dialog').open");
    t.eq(await tab.ev("document.querySelector('#text').value"),'Taslak metni','taslak korundu');
    t.eq(await tab.ev("document.querySelector('#new-status .chip').textContent"), 'Dinlenecek','seçilen türün durumu');
    await tab.setValue('#score','81');
    await tab.tap('#save');
    await tab.openApp();
    const dump = await tab.dump();
    const custom = dump.stores.kinds.rows.find(row => row.name === 'Sesli eser');
    t.eq([custom.icon, custom.verb], ['heart','dinle'], 'tür ayarları korundu');
    const note = dump.stores.notes.rows.find(row => row.text === 'Taslak metni');
    t.eq([note.kind,note.score],[custom.id,81],'özel tür ve puan korundu');
    await tab.tap('#library-tab');
    await openManager('#filters');
    await tab.tap('[aria-label="Tiyatro türünü sil"]');
    await tab.until("!document.querySelector('[data-added] [aria-label^=Tiyatro]')");
    await tab.tap('#kinds-dialog [data-close]');
    // Takvimin hızlı satırı: takvim düğmesi, seçim hatırlanır, kayıt seçili takvime bugünün tarihiyle yazılır.
    const quickRow = async () => { await tab.tap(S.calTab); await tab.until(`!document.getElementById('calendar').hidden && document.getElementById('calendar-add-note')`); await tab.tap('#calendar-add-note'); };
    await quickRow();
    t.ok(await tab.visible('#capture-calendar'), 'hızlı satırda takvim düğmesi var');
    t.eq(await tab.q('#capture-calendar', 'ariaLabel'), 'Takvim: Diğer', 'varsayılan takvim Diğer');
    await tab.tap('#capture-calendar');
    t.eq(await tab.texts('#capture-calendars [role=option]'), ['Diğer', 'Keşif', 'Çalışma'], 'takvim listesi açılır');
    await tab.tap('#capture-calendars [data-calendar="g1"]');
    t.eq(await tab.q('#capture-calendar', 'ariaLabel'), 'Takvim: Keşif', 'seçilen takvim düğmede');
    t.eq(await tab.ev("localStorage.getItem('notita-capture-calendar')"), 'g1', 'seçim hatırlanır');
    t.ok(await tab.ev(`(() => { const form = document.getElementById('capture').getBoundingClientRect(), b = document.getElementById('capture-calendar').getBoundingClientRect(), x = document.getElementById('capture-text').getBoundingClientRect(); return b.width <= form.width * 0.36 && x.width >= 120 && b.height >= 44; })()`), '320 px: takvim düğmesi yazı alanını boğmaz');
    await tab.shot('11-bugun-yakalama-320.png');
    await tab.type('#capture-text', 'Keşif kaydı');
    await tab.tap('#send');
    await tab.until("document.getElementById('capture-text').value === ''");
    await tab.settle(200);
    const quick = (await tab.dump()).stores.notes.rows.find(n => n.text === 'Keşif kaydı');
    t.eq([quick?.groupId, quick?.date], ['g1', today], 'yakalanan kayıt seçili takvimde ve bugünde');
    await tab.openApp();
    await quickRow();
    t.eq(await tab.q('#capture-calendar', 'ariaLabel'), 'Takvim: Keşif', 'seçim yeniden açılışta korunur');
    await tab.ev("localStorage.setItem('notita-capture-calendar', 'silinmis')");
    await tab.openApp();
    await quickRow();
    t.eq(await tab.q('#capture-calendar', 'ariaLabel'), 'Takvim: Diğer', 'silinen takvim Diğer’e düşer');
    t.ok(await tab.ev('document.documentElement.scrollWidth <= 320'),'yatay taşma yok');
  });
});

await scenario(12, 'Defter kapakları: afiş, bez kapak, elle seçim, çevrimdışı', async t => {
  const poster = (await readFile(path.join(repo, 'icons', 'icon-192.png'))).toString('base64');
  let offline = false;
  const traffic = [];
  const hosts = ['graphql.anilist.co', 'en.wikipedia.org', 'tr.wikipedia.org', 's4.anilist.co', 'upload.wikimedia.org'];
  const opts = { origin, mockCovers: true, fetchPatterns: hosts.map(host => ({ urlPattern: `https://${host}/*` })),
    fetchHandler: async ({ requestId, request }, tab) => {
      const url = new URL(request.url);
      if (offline) return tab.send('Fetch.failRequest', { requestId, errorReason: 'InternetDisconnected' });
      const reply = (body, type = 'application/json') => tab.send('Fetch.fulfillRequest', { requestId, responseCode: 200,
        responseHeaders: [{ name: 'Content-Type', value: type }, { name: 'Access-Control-Allow-Origin', value: '*' },
          { name: 'Access-Control-Allow-Headers', value: 'content-type' }],
        body: type === 'image/png' ? body : Buffer.from(JSON.stringify(body)).toString('base64') });
      if (request.method === 'OPTIONS') return reply({});
      traffic.push(request.url + (request.postData ?? ''));
      if (url.hostname === 's4.anilist.co' || url.hostname === 'upload.wikimedia.org') return reply(poster, 'image/png');
      // Toplu istek: her arama q0, q1… adıyla döner.
      if (url.hostname === 'graphql.anilist.co') return reply({ data: Object.fromEntries([...request.postData.matchAll(/\b(q\d+):Page/g)].map(([, name]) =>
        [name, { media: [{ title: { romaji: 'Perfect Blue' }, synonyms: [], popularity: 9, startDate: { year: 1998 }, coverImage: { extraLarge: 'https://s4.anilist.co/pb.png' } }] }])) });
      if (url.searchParams.has('titles')) return reply({ query: {} });
      return reply({ query: { pages: { 1: { index: 1, title: 'Başka Film', description: '2001 film',
        thumbnail: { source: 'https://upload.wikimedia.org/baska.png', width: 200, height: 300 } } } } });
    } };
  const at = day => `2026-12-${day}T09:00:00.000Z`;
  const notes = [
    N('kFilm', { createdAt: at('08'), title: 'Bilinmeyen Film', kind: 'film', status: 'todo' }),
    N('kAnime', { createdAt: at('09'), title: 'Perfect Blue', kind: 'anime', status: 'done', score: 91, doneAt: at('10') }),
    N('kTiyatro', { createdAt: at('07'), title: 'Uzun başlıklı bir oyunun defteri ve devamı', kind: 'tiyatro', status: 'todo' }),
    N('nEski', { createdAt: at('01'), title: 'Eski not', text: 'gizli metin' }),
    N('nYeni', { createdAt: at('11'), title: 'Yeni not' }),
  ];
  await withTab(opts, async tab => {
    await tab.seed({ notes, groups: [], routines: [], checks: [] });
    const seeded = (await tab.dump()).stores.notes.rows;
    await tab.openApp();
    t.eq(traffic.length, 0, 'açılışta kapak isteği yok');
    await tab.tap('#library-tab');
    const book = id => `.poster-row:has([data-id="${id}"])`;
    await tab.until(`document.querySelector('${book('kAnime')} img')?.naturalWidth > 0`);
    await tab.until(`indexedDB && (${async () => {
      const db = await new Promise(done => { const r = indexedDB.open('notita'); r.onsuccess = () => done(r.result); });
      const rows = await new Promise(done => { const r = db.transaction('covers').objectStore('covers').getAll(); r.onsuccess = () => done(r.result); });
      db.close();
      return rows.length === 2;
    }})()`);
    t.eq(await tab.ev(`[...document.querySelectorAll('#notes .card')].map(c => c.dataset.id)`), ['kAnime', 'kFilm', 'kTiyatro'], 'en yeni üstte');
    t.eq(await tab.count('#notes img'), 1, 'emin olunmayan eser düz kart alır');
    t.eq([await tab.q(book('kAnime') + ' .poster-meta'), await tab.q(book('kFilm') + ' .poster-meta')], ['Anime · 91', 'Film · İzlenecek'], 'kartta tür ve puan ya da durum');
    t.eq(await tab.ev(`getComputedStyle(document.querySelector('#filters [data-kind="all"]')).boxShadow !== 'none' && document.querySelector('#filters [data-kind="film"]').textContent`), 'Film', 'türler yazılı sekme');
    t.ok(!traffic.some(line => /gizli|Uzun|91/.test(decodeURIComponent(line))), 'not metni, puan ve desteklenmeyen tür dışarı gitmez');
    const before = await tab.dump();
    t.eq(before.stores.notes.rows, seeded, 'otomatik kapak notu değiştirmez');
    await tab.shot('12-defter-kapaklari.png');

    await tab.ev(`window.__poster = document.querySelector('${book('kAnime')} img')`);
    await tab.tap(`.status-button[data-id="kAnime"]`);
    await tab.until(`document.querySelector('${book('kAnime')} .status-button')?.dataset.status !== 'done'`);
    t.ok(await tab.ev(`document.querySelector('${book('kAnime')} img') === window.__poster && window.__poster.naturalWidth > 0`), 'durum değişince afiş yeniden yüklenmez');

    const choose = async (id, selector) => {
      await tab.tap(`#notes .card[data-id="${id}"]`);
      await tab.until(`!document.querySelector('#detail').hidden && !document.documentElement.dataset.motion`);
      t.ok(await tab.ev(`!!document.querySelector('#work-cover img') === !!document.querySelector('.poster-card[data-id="${id}"] img')`), id + ': karttaki kapak sayfada da görünür');
      await tab.tap('#change-cover');
      await tab.until(`document.querySelector('#covers-dialog').open`);
      await tab.until(`!!document.querySelector('.cover-option')`);
      await tab.tap(selector);
      await tab.until(`!document.querySelector('#covers-dialog').open`);
      await tab.tap('#save');
      await tab.until(`document.querySelector('#detail').hidden`);
    };
    await choose('kFilm', '.cover-option');
    await tab.until(`document.querySelector('${book('kFilm')} img')?.naturalWidth > 0`);
    await choose('kAnime', '[data-cover-none]');
    await tab.until(`!document.querySelector('${book('kAnime')} img')`);
    const saved = Object.fromEntries((await tab.dump()).stores.notes.rows.map(n => [n.id, n.cover]));
    t.eq([saved.kFilm, saved.kAnime], ['https://upload.wikimedia.org/baska.png', 'none'], 'seçimler kaydedilir');

    // Kendi görseli: ağsız çalışır, notun içine yazılır.
    offline = true;
    expectedErrors.push(/ERR_INTERNET_DISCONNECTED https:\/\/((?:en|tr)\.wikipedia\.org|graphql\.anilist\.co)\//);
    const sent = traffic.length;
    await tab.tap('#notes .card[data-id="kTiyatro"]');
    await tab.tap('#change-cover');
    await tab.until(`document.querySelector('#covers-dialog').open`);
    await tab.shot('12-kapagi-degistir.png');
    const setFile = async file => {
      const { result } = await tab.send('Runtime.evaluate', { expression: `document.querySelector('[data-cover-file]')` });
      await tab.send('DOM.setFileInputFiles', { objectId: result.objectId, files: [file] });
    };
    await setFile(path.join(repo, 'index.html'));
    await tab.until(`document.querySelector('#covers-dialog [data-feedback]').textContent.startsWith('Bu görsel')`);
    await setFile(path.join(repo, 'icons', 'icon-512.png'));
    await tab.until(`!document.querySelector('#covers-dialog').open`);
    await tab.until(`document.querySelector('#work-cover img')?.complete`);
    t.ok(await tab.ev(`document.querySelector('#work-cover img').naturalWidth > 0`), 'seçilen kapak kaydetmeden sayfada görünür');
    await tab.tap('#save');
    await tab.until(`document.querySelector('${book('kTiyatro')} img')?.naturalWidth === 480`);
    const own = (await tab.dump()).stores.notes.rows.find(n => n.id === 'kTiyatro').cover;
    t.ok(/^data:image\/(webp|jpeg);base64,/.test(own) && own.length < 150000, 'kendi görseli notta küçük saklanır');
    t.eq(traffic.length, sent, 'kendi görseli dışarı gönderilmez');

    await tab.tap(S.todayTab);
    for (let i = 0; i < 3 && !await tab.count('#evening [data-id=kTiyatro]'); i++) await tab.tap('#evening .another');
    await tab.until("document.querySelector('#evening [data-id=kTiyatro] img')?.naturalWidth === 480");
    await tab.tap('#library-tab');
    t.ok(await tab.ev("['#evening', '#notes'].every(root => document.querySelector(root + ' [data-id=kTiyatro] img')?.naturalWidth === 480)"), 'aynı eserin iki afişi de duruyor');
    await tab.tap('#archive-tab');
    t.eq(await tab.ev(`[...document.querySelectorAll('#notes .card')].map(c => c.dataset.id)`), ['nEski', 'nYeni'], 'Notlar: en yeni altta');
    t.eq(await tab.count('#notes .poster-row'), 0, 'Notlar afiş olmaz');

    offline = true;
    await tab.openApp();
    await tab.tap('#library-tab');
    await tab.until(`['kFilm', 'kTiyatro'].every(id => document.querySelector('.poster-row:has([data-id="' + id + '"]) img')?.naturalWidth > 0)`, 10000, 'çevrimdışı afiş');
    await tab.send('Emulation.setDeviceMetricsOverride', { width: 320, height: 700, deviceScaleFactor: 2, mobile: true });
    await tab.settle();
    t.eq(await tab.audit('defterler 320'), [], '320 px görsel denetim');
    await tab.ev(`document.documentElement.dataset.theme = 'dark'`);
    await tab.shot('12-defter-kapaklari-320-koyu.png');
  });
});

// 13-15 ------------------------------------------------------------ Takvim görünümleri, etkileşim, seçenekler
const rule = (freq, more = {}) => ({ freq, interval: 1, days: [], until: null, count: null, except: [], ...more });
const weekSeed = () => ({
  app: 'notita', schema: 5, exportedAt: '2026-12-13T09:00:00.000Z', groups: groupsData, routines: [{ id: 'r1', name: 'Yürüyüş', days: [0, 1, 2, 3, 4, 5, 6], createdAt: '2026-09-01T09:00:00.000Z', updatedAt: '2026-09-01T09:00:00.000Z' }],
  checks: dateChecks('r1', ['2026-12-12', '2026-12-08']),
  notes: [
    N('wSeri', { title: 'Kültürel çalışma ve düşünce atölyesi', date: '2026-12-08', event: { start: '10:00', end: '11:30' }, repeat: rule('week', { days: [2, 4] }), groupId: 'g2' }),
    N('wDers', { title: 'Ders', date: '2026-12-08', event: { start: '10:30', end: '12:00' }, groupId: 'g1' }),
    N('wGece', { title: 'Gece treni', date: '2026-12-11', endDate: '2026-12-12', event: { start: '23:00', end: '02:00' } }),
    N('wGezi', { title: 'Kapadokya gezisi', date: '2026-12-09', endDate: '2026-12-11', groupId: 'g2' }),
    N('wDogum', { title: 'Ece’nin doğum günü', date: '2025-12-10', repeat: rule('year') }),
    N('wUzun', { title: 'Nöbet', date: '2026-12-07', endDate: '2026-12-08', event: { start: '08:00', end: '09:00' } }),
    N('wBugun', { title: 'Diş hekimi', date: '2026-12-13', event: { start: '14:00', end: '15:00' }, location: 'Kadıköy' }),
    N('wSabah', { title: 'Kahvaltı', date: '2026-12-13', event: { start: '09:00', end: '10:00' } }),
    N('wHatir', { title: 'İlaç', remindAt: '2026-12-13T18:00' }),
  ],
});
const openCalendar = async (tab, data, prefs) => {
  data.notes = data.notes.map(n => ({ ...n, createdAt: n.createdAt ?? '2026-10-01T09:00:00.000Z', updatedAt: '2026-10-01T09:00:00.000Z' }));
  await tab.seed(data);
  if (prefs) await tab.ev(`localStorage.setItem('notita.calendar', ${JSON.stringify(JSON.stringify(prefs))})`);
  await tab.openApp();
  await tab.tap(S.calTab);
  await tab.until(`!document.getElementById('calendar').hidden && !!document.getElementById('calendar').dataset.view`);
  if (prefs?.view) await view(tab, prefs.view); // Telefon boyutunda açılış hep Gün
};
const view = async (tab, id) => { await tab.ev(`document.querySelector('[data-view="${id}"]').click()`); await tab.settle(40); };
const size = (tab, width, height = 812, mobile = true) => tab.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: mobile ? 2 : 1, mobile });
const block = (id, extra = '') => `#calendar-week-view .timeline-block[data-id="${id}"]${extra}`;
const overflow = tab => tab.ev(`(() => { const bad = []; for (const el of document.querySelectorAll('#calendar button, #calendar .tg-day, #calendar header')) {
  const r = el.getBoundingClientRect(); if (r.width && (r.left < -1 || r.right > innerWidth + 1)) bad.push(el.id || el.className || el.textContent); }
  return { page: document.documentElement.scrollWidth > innerWidth, bad }; })()`);
const pointOf = (tab, selector, fy = .4) => tab.ev(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); el.scrollIntoView({ block: 'center' });
  const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height * ${fy}, bottom: r.bottom, width: r.width }; })()`);
const mouse = (tab, type, x, y, buttons = 1) => tab.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons, clickCount: 1 });
const dragMouse = async (tab, from, to) => {
  await mouse(tab, 'mousePressed', from.x, from.y);
  for (let i = 1; i <= 6; i++) await mouse(tab, 'mouseMoved', from.x + (to.x - from.x) * i / 6, from.y + (to.y - from.y) * i / 6);
  await mouse(tab, 'mouseReleased', to.x, to.y, 0);
  await tab.settle(120);
};
const dragTouch = async (tab, from, to, hold = 450) => {
  await tab.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: from.x, y: from.y }] });
  await delay(hold);
  for (let i = 1; i <= 6; i++) await tab.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: from.x + (to.x - from.x) * i / 6, y: from.y + (to.y - from.y) * i / 6 }] });
  await tab.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await tab.settle(120);
};
const key = async (tab, name, modifiers = 0) => {
  const base = { key: name, code: name.length === 1 ? 'Key' + name.toUpperCase() : name, modifiers };
  await tab.send('Input.dispatchKeyEvent', { type: 'keyDown', ...base, ...(name.length === 1 && !modifiers ? { text: name } : {}) });
  await tab.send('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
  await tab.settle(120);
};
const rowOf = async (tab, id) => noteById(await tab.dump(), id);

await scenario(13, 'Takvim görünümleri: Hafta, 3 Gün, Gün, Program, Yıl', async t => {
  await withTab({ origin }, async tab => {
    await openCalendar(tab, weekSeed());
    t.eq(await tab.ev(`document.getElementById('calendar').dataset.view`), 'day', 'telefonda ilk açılış Gün');
    await view(tab, 'week');
    t.eq(await tab.ev(`[...document.querySelectorAll('.tg-day')].map(d => d.dataset.openDay)`), ['07', '08', '09', '10', '11', '12', '13'].map(d => '2026-12-' + d), 'hafta Pazartesi başlar');
    t.eq(await tab.ev(`document.querySelector('.tg-day[aria-current]').dataset.openDay`), today, 'bugün işaretli');
    t.eq(await tab.ev(`[...document.querySelectorAll('#calendar-week-view .tg-col')].map(c => [...c.querySelectorAll('.timeline-block')].map(b => b.dataset.id).join())`),
      ['', 'wSeri,wDers', '', 'wSeri', 'wGece', 'wGece', 'wSabah,wBugun,wHatir'], 'günlere düşen etkinlikler (tekrar ve gece yarısını aşan dahil)');
    t.eq(await tab.ev(`[...document.querySelectorAll('#calendar-week-view .tg-col[data-day="2026-12-08"] .timeline-item')].map(li => li.style.width)`), ['50%', '50%'], 'çakışanlar yan yana');
    t.eq(await tab.ev(`[...document.querySelectorAll('.tg-bar')].map(b => [b.dataset.id, b.style.gridArea])`),
      [['wUzun', '1 / 1 / auto / span 2'], ['wGezi', '1 / 3 / auto / span 3'], ['wDogum', '2 / 4 / auto / span 1']], 'tüm gün çubukları');
    t.eq(await tab.count('.tg-check'), 2, 'rutin tikleri');
    t.ok(await tab.ev(`document.querySelector('${block('wBugun')}').getAttribute('aria-label').includes('Kadıköy')`), 'etikette konum');
    t.ok(await tab.ev(`document.querySelector('${block('wSabah')}').closest('li').classList.contains('past')`), 'geçmiş etkinlik soluk');
    t.ok(await tab.ev(`(() => { const s = document.querySelector('.tg-scroll'), l = s.querySelector('.timeline-now'); const y = l.getBoundingClientRect().top - s.getBoundingClientRect().top; return s.scrollTop > 0 && y > 60 && y < s.offsetHeight; })()`), 'şu ana kaydırıldı, çizgi görünür');
    for (const [width, theme] of [[320, 'paper'], [390, 'paper'], [390, 'dark'], [768, 'paper']]) {
      await size(tab, width);
      await tab.ev(`document.documentElement.dataset.theme = '${theme}'`);
      await tab.settle(80);
      t.eq(await overflow(tab), { page: false, bad: [] }, `hafta ${width} taşma`);
      await tab.shot(`13-hafta-${width}-${theme}.png`);
      await tab.audit(`hafta-${width}-${theme}`);
    }
    await tab.ev(`document.documentElement.dataset.theme = 'paper'`);
    await size(tab, 390);
    await tab.swipe('.tg-scroll', -160);
    await tab.tap('.tg-corner'); // öykünmede kaydırmadan sonraki ilk dokunuş yalnız savrulmayı durdurur (ay görünümünde de böyle)
    t.eq(await tab.ev(`document.querySelector('.tg-day').dataset.openDay`), '2026-12-14', 'kaydırınca sonraki hafta');
    t.ok(await tab.visible('#calendar-today'), 'Bugün düğmesi çıkar');
    await tab.tap('#calendar-today');
    t.eq(await tab.ev(`document.querySelector('.tg-day').dataset.openDay`), '2026-12-07', 'bu haftaya döner');
    await tab.tap('.tg-day[data-open-day="2026-12-08"]');
    const page = `[document.querySelector('#calendar-views [aria-pressed="true"]').dataset.view, document.getElementById('calendar-week-view').hidden, document.querySelector('#calendar-grid [aria-pressed="true"]')?.dataset.day, document.getElementById('calendar-day').hidden, document.querySelectorAll('.cell-dots').length, document.querySelectorAll('.cell-names').length]`;
    t.eq(await tab.ev(page), ['day', true, '2026-12-08', false, 42, 0], 'başlığa dokununca Gün: küçük ay ve çizelge');
    t.eq(await tab.ev(`document.querySelector('#calendar-date .date-number').textContent`), '8', 'çizelge dokunulan günün');
    await tab.shot('13-gun-390.png');
    // Telefonda Ay: adlar görünür, gün çizelgesi yoktur; güne dokununca Gün sayfası açılır
    await view(tab, 'month');
    t.eq(await tab.ev(page), ['month', true, '2026-12-08', true, 0, 42], 'telefonda adlı ay');
    t.ok(await tab.ev(`[...document.querySelectorAll('.cell-name')].some(n => n.textContent.includes('Diş hekimi'))`), 'ayda etkinlik adı');
    for (const width of [320, 390]) { await size(tab, width); t.eq(await overflow(tab), { page: false, bad: [] }, 'adlı ay taşma ' + width); }
    await tab.shot('13-ay-390.png');
    await tab.tap('#calendar-grid [data-day="2026-12-11"] .cell-number');
    t.eq(await tab.ev(page), ['day', true, '2026-12-11', false, 42, 0], 'aydan güne');
    await tab.tap('#calendar-next');
    t.eq(await monthLabel(tab), 'Ocak 2027', 'Gün sayfasında ok bir ay ilerler');
    await tab.setValue('#calendar-goto', '2026-12-08');
    // Geniş ekranda Gün saatlik ızgaradır
    await size(tab, 1280, 860, false);
    await tab.settle(80);
    t.eq(await tab.ev(`[document.getElementById('calendar').dataset.view, document.querySelectorAll('#calendar-week-view .tg-col').length]`), ['week', 1], 'geniş ekranda Gün');
    await size(tab, 390, 844);
    await tab.settle(80);
    await view(tab, 'days3');
    t.eq(await tab.count('#calendar-week-view .tg-col'), 3, '3 gün');
    await tab.tap('#calendar-next');
    t.eq(await tab.ev(`document.querySelector('.tg-day').dataset.openDay`), '2026-12-11', 'üç gün ileri');
    await tab.shot('13-uc-gun-390.png');
    // Kayıttan dönünce yer korunur; telefonda açılış Gün, geniş ekranda son görünüm
    await tab.ev(`document.querySelector('.tg-scroll').scrollTop = 700`);
    await tab.settle(60);
    await tab.ev(`document.querySelector('${block('wBugun')}').click()`);
    await tab.until(`!document.getElementById('detail').hidden`);
    await tab.tap('#back');
    await tab.until(`document.getElementById('detail').hidden`);
    t.eq(await tab.ev(`document.querySelector('.tg-scroll').scrollTop`), 700, 'kaydırma yeri korunur');
    await tab.openApp();
    await tab.tap(S.calTab);
    const opened = `document.getElementById('calendar').dataset.view + ' ' + !document.getElementById('calendar-month-view').hidden`;
    await tab.until(`(${opened}) === 'day true'`, 5000, 'telefonda açılış Gün');
    t.eq(await tab.ev(`document.querySelector('#calendar-grid [aria-pressed="true"]').dataset.day`), today, 'açılışta bugün seçili');
    await size(tab, 1280, 860, false);
    await view(tab, 'days3');
    await tab.openApp();
    await tab.tap(S.calTab);
    await tab.until(`document.querySelectorAll('#calendar-week-view .tg-col').length === 3`, 5000, 'geniş ekranda görünüm hatırlanır');
    await size(tab, 390, 844);
    await view(tab, 'agenda');
    t.eq(await tab.ev(`document.querySelector('.agenda-day').dataset.day`), today, 'Program bugünden başlar');
    t.eq(await tab.ev(`[...document.querySelector('.agenda-day').querySelectorAll('.agenda-item')].map(b => b.dataset.id)`), ['wSabah', 'wBugun', 'wHatir'], 'bugünün programı');
    t.ok(await tab.ev(`[...document.querySelectorAll('.agenda-day')].some(d => d.dataset.day === '2026-12-15' && d.textContent.includes('atölyesi'))`), 'tekrar Programda');
    await tab.shot('13-program-390.png');
    const before = await tab.count('.agenda-day');
    await tab.ev(`document.getElementById('calendar').scrollTop = 1e6`);
    await tab.until(`document.querySelectorAll('.agenda-day').length > ${before}`, 5000, 'aşağı indikçe devamı gelir');
    await tab.ev(`document.querySelector('.agenda-earlier').click()`);
    t.ok(await tab.ev(`document.querySelector('.agenda-day').dataset.day < '${today}'`), 'önceki günler');
    await view(tab, 'year');
    t.eq(await tab.count('.year-month'), 12, '12 ay');
    t.ok(await tab.ev(`document.querySelector('[data-month="2026-12"]').getAttribute('aria-label').includes('dolu gün')`), 'yılda dolu günler');
    await size(tab, 320);
    t.eq(await overflow(tab), { page: false, bad: [] }, 'yıl 320 taşma');
    await tab.shot('13-yil-320.png');
    await tab.tap('[data-month="2026-11"]');
    t.eq([await tab.ev(`document.getElementById('calendar').dataset.view`), await monthLabel(tab)], ['month', 'Kasım 2026'], 'aya dokununca Ay');
    for (const id of ['week', 'month', 'year', 'agenda']) {
      await size(tab, 1280, 860, false);
      await view(tab, id);
      await tab.ev(`document.getElementById('calendar-today').hidden || document.getElementById('calendar-today').click()`);
      await tab.settle(80);
      t.eq(await overflow(tab), { page: false, bad: [] }, `${id} 1280 taşma`);
      await tab.shot(`13-genis-${id}.png`);
      await tab.audit(`genis-${id}`);
    }
  });
});

await scenario(14, 'Takvim etkileşimi: oluşturma, taşıma, süre, seri kapsamı, geri al', async t => {
  await withTab({ origin }, async tab => {
    await openCalendar(tab, weekSeed(), { view: 'week' });
    await size(tab, 1280, 860, false);
    await tab.send('Emulation.setTouchEmulationEnabled', { enabled: false });
    await tab.settle(80);
    // Fareyle aralık seçerek oluşturma
    let col = await pointOf(tab, '#calendar-week-view .tg-col[data-day="2026-12-09"] .timeline-events', .5);
    const base = await tab.ev(`(() => { const r = document.querySelector('#calendar-week-view .tg-col[data-day="2026-12-09"]').getBoundingClientRect(); return { x: r.left + r.width / 2, top: r.top, width: r.width }; })()`);
    const at = (hour, dx = 0) => ({ x: base.x + dx * base.width, y: base.top + hour * 56 });
    await dragMouse(tab, at(12.02), at(13.5));
    t.ok(await tab.ev(`!document.getElementById('capture').hidden && !!document.querySelector('.tg-draft')`), 'sürükleyince yakalama ve taslak');
    await tab.type('#capture-text', 'Öğle arası');
    await tab.ev(`document.getElementById('send').click()`);
    await tab.until(`[...document.querySelectorAll('#calendar-week-view .tg-col[data-day="2026-12-09"] .timeline-title')].some(e => e.textContent === 'Öğle arası')`, 5000, 'yeni blok');
    const created = (await tab.dump()).stores.notes.rows.find(n => n.title === 'Öğle arası');
    t.eq([created.date, created.event], ['2026-12-09', { start: '12:00', end: '13:30' }], 'seçilen aralık');
    // Tek tıklama: bir saat
    const spot = await tab.ev(`(() => { const r = document.querySelector('#calendar-week-view .tg-col[data-day="2026-12-07"]').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + 13.1 * 56 }; })()`);
    await mouse(tab, 'mousePressed', spot.x, spot.y); await mouse(tab, 'mouseReleased', spot.x, spot.y, 0); await tab.settle(80);
    t.ok((await tab.q('#capture-text', 'placeholder')).startsWith('13:00'), 'tıklanan saat');
    await tab.ev(`document.getElementById('capture-toggle').click()`);
    // Taşıma: yan güne ve bir saat sonraya
    let p = await pointOf(tab, block('wDers'));
    await dragMouse(tab, p, { x: p.x + base.width, y: p.y + 56 });
    t.eq([(await rowOf(tab, 'wDers')).date, (await rowOf(tab, 'wDers')).event], ['2026-12-09', { start: '11:30', end: '13:00' }], 'taşındı');
    t.ok(await tab.ev(`document.getElementById('detail').hidden`), 'sürükleme kaydı açmaz');
    t.ok((await tab.texts('#undo-bar'))[0].includes('Taşındı'), 'geri al çubuğu');
    await tab.ev(`document.getElementById('undo').click()`);
    await tab.settle(120);
    t.eq([(await rowOf(tab, 'wDers')).date, (await rowOf(tab, 'wDers')).event], ['2026-12-08', { start: '10:30', end: '12:00' }], 'geri alındı');
    // Süre
    p = await pointOf(tab, block('wDers'));
    await dragMouse(tab, { x: p.x, y: p.bottom - 3 }, { x: p.x, y: p.bottom - 3 + 28 });
    t.eq((await rowOf(tab, 'wDers')).event, { start: '10:30', end: '12:30' }, 'süre uzadı');
    // Esc vazgeçer
    p = await pointOf(tab, block('wDers'));
    await mouse(tab, 'mousePressed', p.x, p.y); await mouse(tab, 'mouseMoved', p.x, p.y + 80);
    t.ok(await tab.ev(`!!document.querySelector('.drag-ghost')`), 'sürükleme gölgesi');
    await tab.shot('14-surukleme.png');
    await key(tab, 'Escape');
    await mouse(tab, 'mouseReleased', p.x, p.y + 80, 0); await tab.settle(80);
    t.eq([(await rowOf(tab, 'wDers')).event.start, await tab.ev(`!!document.querySelector('.drag-ghost')`), await tab.ev(`document.getElementById('detail').hidden`)], ['10:30', false, true], 'Esc iptal eder');
    // Klavye
    await tab.ev(`document.querySelector('${block('wDers')}').focus()`);
    await key(tab, 'ArrowDown', 1);
    t.eq((await rowOf(tab, 'wDers')).event, { start: '10:45', end: '12:45' }, 'Alt+aşağı 15 dakika');
    await key(tab, 'ArrowUp', 9);
    t.eq((await rowOf(tab, 'wDers')).event, { start: '10:45', end: '12:30' }, 'Alt+Shift+yukarı süre');
    await key(tab, 'ArrowRight', 1);
    t.eq((await rowOf(tab, 'wDers')).date, '2026-12-09', 'Alt+sağ ertesi gün');
    t.eq(await tab.ev(`document.activeElement.dataset.id`), 'wDers', 'odak blokta kalır');
    // Gece yarısını aşan kayıt ikinci günden taşınır
    p = await pointOf(tab, `#calendar-week-view .tg-col[data-day="2026-12-12"] .timeline-block[data-id="wGece"]`);
    await dragMouse(tab, p, { x: p.x, y: p.y + 56 });
    let g = await rowOf(tab, 'wGece');
    t.eq([g.date, g.endDate, g.event], ['2026-12-12', null, { start: '00:00', end: '03:00' }], 'gece kaydı ikinci günden bir saat ileri');
    // Tüm güne bırakma ve geri
    p = await pointOf(tab, block('wBugun'));
    const strip = await tab.ev(`(() => { const r = document.querySelector('[data-new-day="2026-12-12"]').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + 8 }; })()`);
    await dragMouse(tab, p, strip);
    let w = await rowOf(tab, 'wBugun');
    t.eq([w.date, w.event], ['2026-12-12', null], 'tüm gün oldu');
    // Seri: yalnız bu
    p = await pointOf(tab, block('wSeri', '[data-occurrence="2026-12-10"]'));
    await dragMouse(tab, p, { x: p.x, y: p.y + 56 * 2 });
    await tab.until(`document.getElementById('scope-dialog')?.open`, 3000, 'kapsam sorusu');
    await tab.shot('14-kapsam.png');
    await tab.ev(`document.querySelector('#scope-dialog [value="this"]').click()`);
    await tab.settle(200);
    let rows = (await tab.dump()).stores.notes.rows;
    t.eq(rows.find(n => n.id === 'wSeri').repeat.except, ['2026-12-10'], 'istisna yazıldı');
    t.eq(rows.filter(n => n.id.startsWith('wSeri~')).map(n => [n.date, n.event.start, n.repeat]), [['2026-12-10', '12:00', null]], 'tek kayıt ayrıldı');
    await tab.ev(`document.getElementById('undo').click()`);
    await tab.settle(200);
    rows = (await tab.dump()).stores.notes.rows;
    t.eq([rows.find(n => n.id === 'wSeri').repeat.except, rows.filter(n => n.id.startsWith('wSeri~')).length], [[], 0], 'seri geri geldi');
    // Seriyi düzenleyicide: bu ve sonrakiler
    await tab.ev(`document.querySelector('${block('wSeri', '[data-occurrence="2026-12-10"]')}').click()`);
    await tab.until(`!document.getElementById('detail').hidden`);
    t.eq([await tab.q('#note-date', 'value'), await tab.q('#repeat-kind', 'value')], ['2026-12-10', 'custom'], 'düzenleyici dokunulan günü gösterir');
    await tab.setValue('#title', 'Yeni atölye');
    await tab.ev(`document.getElementById('save').click()`);
    await tab.until(`document.getElementById('scope-dialog').open`, 3000, 'kaydederken kapsam');
    await tab.ev(`document.querySelector('#scope-dialog [value="following"]').click()`);
    await tab.until(`document.getElementById('detail').hidden`, 5000, 'kaydedildi');
    rows = (await tab.dump()).stores.notes.rows;
    const next = rows.find(n => n.id.startsWith('wSeri~'));
    t.eq([rows.find(n => n.id === 'wSeri').repeat.until, next.date, next.title, next.repeat.days], ['2026-12-09', '2026-12-10', 'Yeni atölye', [2, 4]], 'seri ikiye bölündü');
    // Serinin bir gününü silme
    await tab.ev(`document.querySelector('.timeline-block[data-id^="wSeri~"]').click()`);
    await tab.until(`!document.getElementById('detail').hidden`);
    await tab.ev(`document.getElementById('delete').click()`);
    await tab.until(`document.getElementById('scope-dialog').open`, 3000, 'silerken kapsam');
    await tab.ev(`document.querySelector('#scope-dialog [value="all"]').click()`);
    await tab.until(`document.getElementById('detail').hidden`, 5000, 'silindi');
    t.ok(!(await tab.dump()).stores.notes.rows.some(n => n.id === next.id), 'seri silindi');
    await tab.ev(`document.getElementById('undo').click()`);
    await tab.settle(200);
    t.ok((await tab.dump()).stores.notes.rows.some(n => n.id === next.id), 'silinen seri geri geldi');
    // Dokunma: basılı tutup taşıma, kısa kaydırma taşımaz
    await tab.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
    await size(tab, 390);
    await tab.settle(100);
    const start = (await rowOf(tab, 'wDers')).event.start;
    p = await pointOf(tab, block('wDers'));
    await dragTouch(tab, p, { x: p.x, y: p.y - 60 }, 30);
    t.eq((await rowOf(tab, 'wDers')).event.start, start, 'hızlı kaydırma kaydı taşımaz');
    await delay(900);
    p = await pointOf(tab, block('wDers'));
    await dragTouch(tab, p, { x: p.x, y: p.y + 56 });
    t.eq((await rowOf(tab, 'wDers')).event.start, '11:45', 'basılı tutunca taşınır');
    t.ok(await tab.ev(`document.getElementById('detail').hidden`), 'dokunarak taşıma kaydı açmaz');
    // Ay görünümünün günlük şeridinde de taşıma
    await view(tab, 'month');
    await tab.tap(S.cell('2026-12-09'));
    p = await pointOf(tab, '#calendar-timeline .timeline-block[data-id="wDers"]');
    await dragTouch(tab, p, { x: p.x, y: p.y - 56 });
    t.eq((await rowOf(tab, 'wDers')).event.start, '10:45', 'günlük şeritte de taşınır');
  });
});

await scenario(15, 'Takvim alanları, hızlı ekleme, süzgeç, tatil, kısayol, .ics', async t => {
  await withTab({ origin }, async tab => {
    await openCalendar(tab, weekSeed());
    // Hızlı ekleme önerisi
    await tab.tap('#calendar-add');
    await tab.type('#capture-text', 'yarın 15:00 dişçi');
    await tab.ev(`document.getElementById('capture-text').dispatchEvent(new Event('input', { bubbles: true }))`);
    await tab.until(`!document.getElementById('quick-date').hidden`, 5000, 'öneri');
    t.ok((await tab.texts('#quick-date'))[0].includes('14 Ara'), 'öneri günü: ' + (await tab.texts('#quick-date'))[0]);
    await tab.tap('#quick-date');
    t.eq(await tab.ev(`document.getElementById('quick-date').getAttribute('aria-pressed')`), 'true', 'öneri seçildi');
    await tab.shot('15-hizli-ekleme.png');
    await tab.ev(`document.getElementById('send').click()`);
    await tab.settle(250);
    let rows = (await tab.dump()).stores.notes.rows;
    let made = rows.find(n => n.title === 'dişçi');
    t.eq([made?.date, made?.event], ['2026-12-14', { start: '15:00', end: '16:00' }], 'öneriyle eklendi');
    await tab.ev(`document.getElementById('capture').hidden || document.getElementById('capture-toggle').click()`);
    // Düzenleyici alanları
    await tab.tap(S.cell('2026-12-14'));
    await tab.ev(`document.querySelector('#calendar-timeline .timeline-block[data-id="${made?.id}"]').click()`);
    await tab.until(`!document.getElementById('detail').hidden`);
    await tab.setValue('#repeat-kind', 'custom');
    await tab.setValue('#repeat-interval', '2');
    await tab.setValue('#repeat-stop', 'count');
    await tab.setValue('#repeat-count', '4');
    await tab.setValue('#remind-before', '30');
    await tab.ev(`document.getElementById('event-more').open = true`);
    await tab.setValue('#location', 'Moda Caddesi 12');
    t.ok((await tab.q('#open-map', 'href')).includes('Moda%20Caddesi'), 'harita bağlantısı');
    await tab.ev(`document.querySelector('#event-colors input[value="#B5502F" i], #event-colors label:nth-child(4) input').click()`);
    for (const [width, theme] of [[320, 'dark'], [390, 'paper']]) {
      await size(tab, width);
      await tab.ev(`document.documentElement.dataset.theme = '${theme}'; document.getElementById('event-field').scrollIntoView()`);
      t.ok(await tab.ev(`document.documentElement.scrollWidth <= innerWidth && document.querySelector('.editor-body').scrollWidth <= document.querySelector('.editor-body').clientWidth`), `düzenleyici ${width} taşma`);
      await tab.shot(`15-duzenleyici-${width}.png`);
      await tab.ev(`document.querySelector('.editor-body').scrollTop = 1e5`);
      await tab.shot(`15-duzenleyici-alt-${width}.png`);
      await tab.audit(`duzenleyici-${width}`);
    }
    await tab.ev(`document.getElementById('save').click()`);
    await tab.until(`document.getElementById('detail').hidden`, 5000, 'kaydedildi');
    made = await rowOf(tab, made.id);
    t.eq([made.repeat.freq, made.repeat.interval, made.repeat.days, made.repeat.count, made.remindBefore, made.remindAt, made.location, Boolean(made.color)],
      ['week', 2, [1], 4, 30, '2026-12-14T14:30', 'Moda Caddesi 12', true], 'alanlar kaydedildi');
    // Çoğalt
    await tab.ev(`document.querySelector('#calendar-timeline .timeline-block[data-id="${made.id}"]').click()`);
    await tab.until(`!document.getElementById('detail').hidden`);
    await tab.ev(`document.getElementById('duplicate').click()`);
    await tab.until(`document.getElementById('detail-message').textContent.includes('Kopya')`, 5000, 'kopya');
    rows = (await tab.dump()).stores.notes.rows;
    t.eq(rows.filter(n => n.title === 'dişçi').length, 2, 'iki kayıt');
    await tab.tap('#back');
    await tab.until(`document.getElementById('detail').hidden`);
    // Seçenekler: süzgeç, hafta sonu, hafta numarası, tatil
    await view(tab, 'week');
    await tab.tap('#calendar-options');
    await tab.until(`document.getElementById('calendar-dialog')?.open`, 5000, 'seçenekler');
    await tab.shot('15-secenekler.png');
    t.eq((await tab.texts('#calendar-dialog [data-groups] .option-row')).sort(),
      ['Keşif', 'Çalışma', 'Diğer'].sort(), 'seçeneklerde yalnız takvimler ve Diğer görünür');
    const option = name => tab.ev(`[...document.querySelectorAll('#calendar-dialog .option-row')].find(r => r.textContent.trim() === ${JSON.stringify(name)}).querySelector('input').click()`);
    await option('Diğer'); await option('Hafta sonu'); await option('Hafta numarası');
    await tab.ev(`document.querySelector('#calendar-dialog [data-close]').click()`);
    await tab.settle(80);
    t.eq(await tab.count('#calendar-week-view .tg-col'), 5, 'hafta sonu gizli');
    t.eq((await tab.texts('.tg-corner'))[0], '51', 'hafta numarası');
    t.eq(await tab.count('#calendar-week-view [data-id="wGece"]'), 0, 'gizlenen grup görünmez');
    await view(tab, 'month');
    t.eq([await tab.count('#calendar-grid .calendar-cell'), await tab.count('.cell-week')], [30, 6], 'ayda da geçerli');
    t.eq(await overflow(tab), { page: false, bad: [] }, 'numaralı ay taşma');
    await tab.shot('15-ay-numarali.png');
    await tab.ev(`localStorage.removeItem('notita.calendar')`);
    await tab.openApp();
    await tab.tap(S.calTab);
    await tab.until(`document.querySelectorAll('#calendar-grid .calendar-cell').length === 42`);
    // Tarihe git + tatil
    await tab.setValue('#calendar-goto', '2027-04-23');
    t.eq(await monthLabel(tab), 'Nisan 2027', 'tarihe git');
    t.ok((await tab.texts('#calendar-items'))[0].includes('Ulusal Egemenlik'), 'tatil adı');
    // Kısayollar
    for (const [name, want] of [['h', 'week'], ['y', 'year'], ['p', 'agenda'], ['a', 'month']]) {
      await key(tab, name);
      t.eq(await tab.ev(`document.getElementById('calendar').dataset.view`), want, 'kısayol ' + name);
    }
    await key(tab, 'b');
    t.eq(await monthLabel(tab), 'Aralık 2026', 'b bugüne döner');
    await key(tab, '?');
    await tab.until(`document.getElementById('calendar-dialog')?.open && !document.querySelector('.shortcut-list').hidden`, 5000, 'kısayol listesi');
    // .ics içe aktarma: iki kez, ikinci seferde çoğalmaz
    const file = path.join(scratch, 'ornek.ics');
    await writeFile(file, ['BEGIN:VCALENDAR', 'VERSION:2.0', 'BEGIN:VEVENT', 'UID:abc@ornek', 'DTSTART;TZID=Europe/Istanbul:20261216T090000', 'DTEND;TZID=Europe/Istanbul:20261216T100000',
      'RRULE:FREQ=WEEKLY;COUNT=3', 'SUMMARY:İçe aktarılan', 'LOCATION:Ofis', 'CATEGORIES:İş', 'END:VEVENT', 'END:VCALENDAR', ''].join('\r\n'));
    for (const want of ['1 etkinlik eklendi', 'zaten vardı']) {
      await tab.send('DOM.enable');
      const { root } = await tab.send('DOM.getDocument', { depth: 1 });
      const { nodeId } = await tab.send('DOM.querySelector', { nodeId: root.nodeId, selector: '[data-ics-file]' });
      await tab.send('DOM.setFileInputFiles', { files: [file], nodeId });
      await tab.until(`document.querySelector('#calendar-dialog [data-feedback]').textContent.includes('${want}')`, 8000, '.ics: ' + want);
    }
    made = (await tab.dump()).stores.notes.rows.filter(n => n.title === 'İçe aktarılan');
    t.eq([made.length, made[0]?.repeat?.count, made[0]?.location], [1, 3, 'Ofis'], '.ics kaydı');
    await tab.ev(`document.querySelector('#calendar-dialog [data-close]').click()`);
    // Klavye yolu: günün düğmesi saati okla seçer, Enter o saatte kayıt açar
    await view(tab, 'week');
    await tab.ev(`document.querySelector('.tg-col[data-day="2026-12-10"] .tg-slot').focus()`);
    for (const name of ['ArrowDown', 'ArrowDown', 'ArrowUp']) await tab.send('Input.dispatchKeyEvent', { type: 'keyDown', key: name, code: name });
    t.eq(await tab.ev(`document.activeElement.textContent`), '09:30', 'ok saati değiştirir');
    await tab.ev(`document.activeElement.click()`);
    await tab.until(`!document.getElementById('capture').hidden`, 5000, 'klavyeyle hızlı ekleme');
    t.ok((await tab.ev(`document.getElementById('capture-text').placeholder`)).includes('09:30'), 'seçilen saat hızlı eklemede');
    await tab.ev(`document.getElementById('capture-toggle').click()`);
    // İlk günü çıkarılmış seri Notlar'dan açılınca da düzenlenir
    const skipped = (await tab.dump()).stores.notes.rows.find(n => n.id === 'wSeri');
    await tab.ev(`import('./js/db.js?v=' + document.querySelector('script[src*="app.js"]').src.split('v=')[1]).then(db => db.updateNote(${JSON.stringify(skipped)}, ${JSON.stringify({ ...skipped, repeat: { ...skipped.repeat, except: [skipped.date] }, updatedAt: '2026-12-13T08:00:00.000Z' })}))`);
    await tab.openApp();
    await tab.tap(S.archiveTab);
    await tab.ev(`document.getElementById('search-row').hidden && document.querySelector('[aria-controls="search-row"], #search-toggle').click()`);
    await tab.setValue('#search', 'Kültürel');               // takvimdeki seri Notlar'da aramayla bulunur
    await tab.until(`document.querySelector('[data-id="wSeri"]')`, 5000, 'seri listede');
    await tab.ev(`[...document.querySelectorAll('[data-id="wSeri"]')].find(n => n.offsetParent).click()`);
    await tab.until(`!document.getElementById('detail').hidden`);
    await tab.setValue('#title', 'Seri yeni ad');
    await tab.ev(`document.getElementById('save').click()`);
    await tab.until(`document.getElementById('scope-dialog')?.open`, 5000, 'kapsam sorusu');
    await tab.ev(`document.querySelector('#scope-dialog [value="all"]').click()`);
    await tab.until(`document.getElementById('detail').hidden`, 5000, 'seri kaydedildi');
    t.eq((await rowOf(tab, 'wSeri')).title, 'Seri yeni ad', 'ilk günü çıkarılmış seri düzenlendi');
    // Saatli serinin her tekrarı kendi gününde bir kez görünür.
    await tab.tap(S.todayTab);
    t.eq(await tab.ev("[...document.querySelectorAll('#week-notes .card-title')].filter(n => n.textContent === 'Seri yeni ad').map(n => n.closest('button').dataset.day)"),
      ['2026-12-15', '2026-12-17'], 'Bu haftanın iki tekrar günü');
  });
});

await scenario(17, 'Takvim: ayda ve tüm gün şeridinde sürükleme, sil, kopyala, haftanın ilk günü', async t => {
  await withTab({ origin }, async tab => {
    await size(tab, 1280, 860, false);
    await openCalendar(tab, weekSeed());
    const cell = day => pointOf(tab, S.cell(day), .9);
    const nameIn = (day, text) => tab.ev(`(() => { const el = [...document.querySelectorAll('${S.cell(day)} .cell-name')].find(n => n.textContent.includes('${text}')); const r = el.getBoundingClientRect(); return { x: r.left + 12, y: r.top + r.height / 2, right: r.right, width: r.width }; })()`);
    const title = async name => (await tab.dump()).stores.notes.rows.filter(n => n.title === name);
    // Çok günlü kayıt tek çubuk
    const trip = await nameIn('2026-12-09', 'Kapadokya');
    const width = await tab.ev(`document.querySelector('${S.cell('2026-12-09')}').offsetWidth`);
    t.ok(trip.width > width * 2.8 && trip.width < width * 3, 'gezi üç hücreye uzanır: ' + trip.width);
    t.eq(await overflow(tab), { page: false, bad: [] }, 'geniş ay taşma');
    await tab.shot('17-ay-cubuk.png');
    // Çubuğun üzerindeki ikinci güne tıklamak o günü seçer
    const second = await cell('2026-12-10');
    await mouse(tab, 'mousePressed', second.x, trip.y); await mouse(tab, 'mouseReleased', second.x, trip.y, 0);
    await tab.settle(80);
    t.eq(await tab.ev(`document.querySelector('#calendar-grid [aria-pressed="true"]').dataset.day`), '2026-12-10', 'çubuk üstünden gün seçimi');
    // Taşıma, uzatma, oluşturma
    let to = await cell('2026-12-15');
    await dragMouse(tab, await nameIn('2026-12-13', 'Diş'), to);
    t.eq([(await rowOf(tab, 'wBugun')).date, (await rowOf(tab, 'wBugun')).event], ['2026-12-15', { start: '14:00', end: '15:00' }], 'ayda taşındı, saati kaldı');
    to = await cell('2026-12-12');
    const bar = await nameIn('2026-12-09', 'Kapadokya');
    await dragMouse(tab, { x: bar.right - 3, y: bar.y }, to);
    t.eq([(await rowOf(tab, 'wGezi')).date, (await rowOf(tab, 'wGezi')).endDate], ['2026-12-09', '2026-12-12'], 'çubuk ucundan uzadı');
    await dragMouse(tab, await cell('2026-12-22'), await cell('2026-12-24'));
    t.ok(!await tab.ev(`document.getElementById('capture').hidden`), 'boş günlerden sürükleyince yakalama açılır');
    await tab.type('#capture-text', 'Kış izni');
    await tab.ev(`document.getElementById('capture-text').dispatchEvent(new Event('input', { bubbles: true }))`);
    await tab.ev(`document.getElementById('send').click()`);
    await tab.settle(250);
    t.eq((await title('Kış izni')).map(n => [n.date, n.endDate, n.event]), [['2026-12-22', '2026-12-24', null]], 'çok günlü kayıt');
    // Ctrl ile sürükleme kopyalar
    to = await cell('2026-12-18');
    const from = await nameIn('2026-12-15', 'Diş');
    await mouse(tab, 'mousePressed', from.x, from.y);
    for (let i = 1; i <= 5; i++) await mouse(tab, 'mouseMoved', from.x + (to.x - from.x) * i / 5, from.y + (to.y - from.y) * i / 5);
    await tab.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: to.x, y: to.y, button: 'left', buttons: 0, clickCount: 1, modifiers: 2 });
    await tab.settle(200);
    t.eq((await title('Diş hekimi')).map(n => n.date).sort(), ['2026-12-15', '2026-12-18'], 'kopya');
    // Kopyayı geri almak aslına dokunmaz
    const source = (await rowOf(tab, 'wBugun')).updatedAt;
    await tab.ev(`[...document.querySelectorAll('button')].find(b => b.textContent === 'Geri al' && b.offsetParent).click()`);
    await tab.settle(250);
    t.eq([(await title('Diş hekimi')).length, (await rowOf(tab, 'wBugun')).updatedAt], [1, source], 'kopya geri alındı');
    // Tüm gün şeridi: oluşturma ve uç
    await tab.setValue('#calendar-goto', '2026-12-16');
    await view(tab, 'week');
    const strip = day => pointOf(tab, `.tg-cell[data-new-day="${day}"]`, .95);
    await dragMouse(tab, await strip('2026-12-18'), await strip('2026-12-20'));
    const open = await tab.ev(`document.getElementById('capture-text').placeholder`);
    t.ok(open.includes('18') && open.includes('20'), 'şeritten aralık: ' + open);
    await tab.ev(`document.getElementById('capture').hidden || document.getElementById('capture-toggle').click()`);
    // Klavye: kopyala, yapıştır, sil, geri al
    const focus = id => tab.ev(`document.querySelector('#calendar-week-view .timeline-block[data-id="${id}"]').focus()`);
    await focus('wBugun');
    await key(tab, 'c', 2);
    await key(tab, 'v', 2);
    t.eq((await title('Diş hekimi')).length, 2, 'yapıştırıldı');
    await focus('wBugun');
    await key(tab, 'Delete');
    t.eq(await rowOf(tab, 'wBugun') ?? null, null, 'Delete siler');
    await tab.ev(`[...document.querySelectorAll('button')].find(b => b.textContent === 'Geri al' && b.offsetParent).click()`);
    await tab.settle(250);
    t.eq((await rowOf(tab, 'wBugun'))?.date, '2026-12-15', 'silme geri alındı');
    // Haftanın ilk günü
    await tab.tap('#calendar-options');
    await tab.until(`document.getElementById('calendar-dialog')?.open`);
    await tab.ev(`(() => { const s = document.querySelector('#calendar-dialog select'); s.value = '0'; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    await tab.shot('17-secenekler.png');
    await tab.ev(`document.querySelector('#calendar-dialog [data-close]').click()`);
    t.eq(await tab.ev(`[...document.querySelectorAll('.tg-day')].map(d => d.dataset.openDay.slice(8)).join()`), '13,14,15,16,17,18,19', 'hafta pazarla başlar');
    await view(tab, 'month');
    t.eq([(await tab.texts('.week-labels span'))[0], await tab.ev(`document.querySelector('#calendar-grid .calendar-cell').dataset.day`)], ['Pz', '2026-11-29'], 'ay pazarla başlar');
    // Dokunmada: telefonda şeritte basılı tutup sürükleme
    await size(tab, 390);
    await view(tab, 'week');
    await dragTouch(tab, await strip('2026-12-16'), await strip('2026-12-18'));
    t.ok((await tab.ev(`document.getElementById('capture-text').placeholder`)).includes('16'), 'dokunmayla çok günlü');
  });
});

// Hız ------------------------------------------------------------- 900 kayıt + 100 kural, 4x yavaş işlemci
await scenario(16, 'Hız: kalabalık takvimde görünüm çizimi', async t => {
  await withTab({ origin }, async tab => {
    const notes = [];
    for (let i = 0; i < 900; i++) notes.push(N('p' + i, { title: 'Kayıt ' + i, date: new Date(Date.UTC(2026, 6 + i % 12, 1 + i % 28)).toISOString().slice(0, 10), event: i % 3 ? { start: String(8 + i % 10).padStart(2, '0') + ':00', end: String(9 + i % 10).padStart(2, '0') + ':30' } : null }));
    for (let i = 0; i < 100; i++) notes.push(N('k' + i, { title: 'Seri ' + i, date: '2024-01-0' + (1 + i % 9), event: { start: String(6 + i % 16).padStart(2, '0') + ':15', end: String(7 + i % 16).padStart(2, '0') + ':00' }, repeat: rule(['day', 'week', 'month', 'year'][i % 4], { interval: 1 + i % 3 }) }));
    await openCalendar(tab, { ...weekSeed(), notes }, { view: 'week' });
    await tab.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    const times = await tab.ev(`(async () => { const out = {}; const next = document.getElementById('calendar-next');
      for (const view of ['day', 'days3', 'week', 'month', 'year', 'agenda']) { document.querySelector('[data-view="' + view + '"]').click();
        const list = []; for (let i = 0; i < 7; i++) { const a = performance.now(); next.click(); list.push(performance.now() - a); await new Promise(r => setTimeout(r, 30)); }
        out[view] = Math.round(list.sort((a, b) => a - b)[3] * 10) / 10; } return out; })()`);
    await tab.send('Emulation.setCPUThrottlingRate', { rate: 1 });
    t.info('ortanca ms: ' + JSON.stringify(times));
    t.ok(times.week < 50, 'hafta 50 ms altında: ' + times.week);
  });
});

await scenario(18, 'Bugün: saat, akşam, değerlendirme, hafta ve taslak', async t => {
  await withTab({ origin }, async tab => {
    await size(tab, 320);
    const note = (id, fields) => N(id, { createdAt: '2026-10-01T08:00:00.000Z', ...fields });
    await tab.seed({ groups: [], routines: [], checks: [], notes: [
      note('ders', { title: 'COM1007', date: today, event: { start: '11:00', end: '12:35' } }),
      note('yarin', { date: '2026-12-14', title: 'Seminer', event: { start: '09:30', end: '10:30' } }),
      note('film', { title: 'Interstellar', kind: 'film', status: 'todo', date: '2026-12-12', event: { start: '20:30', end: '22:30' } }),
      note('dizi', { title: 'Dizi', kind: 'dizi', status: 'todo', progress: 9, cover: 'none' }),
    ] });
    await tab.openApp();
    t.eq(await tab.texts('#day-line'), ['Şu an COM1007. 35 dakika kaldı, sonra gün boş.'], 'saat cümlesi');
    t.eq(await tab.texts('#today-events .now .remaining'), ['35 dk kaldı'], 'devam eden ders');
    t.eq(await tab.texts('#past-plan .card'), ['Dün 20:30 · Interstellar'], 'geçmiş plan');
    t.ok(await tab.ev("document.getElementById('today').scrollWidth <= document.getElementById('today').clientWidth"), '320 piksele sığar');
    await tab.shot('18-bugun.png');
    t.eq(await tab.ev(`(() => {
      const slider = document.querySelector('#past-plan input');
      slider.focus();
      const feed = document.getElementById('today');
      const top = feed.scrollTop;
      window.__advanceMinute();
      document.dispatchEvent(new Event('visibilitychange'));
      return [document.activeElement === slider, top === feed.scrollTop, document.querySelector('.remaining').textContent];
    })()`), [true, true, '34 dk kaldı'], 'dakika değişince odak ve kaydırma korunur');
    await tab.tap('#evening .day-actions button');
    await tab.until("document.querySelector('#today-events [data-id=dizi]')");
    const planned = await rowOf(tab, 'dizi');
    t.eq([planned.date, planned.groupId, planned.event], [today, null, { start: '17:00', end: '18:00' }], 'eserin kendisi planlandı');
    t.ok(!await tab.visible('#evening'), 'bugün eser varken öneri gizli');
    await tab.setValue('#past-plan input', '89');
    await tab.ev("document.querySelector('#today-events [data-id=dizi]').focus()");
    await tab.ev("document.getElementById('undo').click()");
    await tab.until("document.querySelector('#evening .card')");
    t.eq((await rowOf(tab, 'dizi')).date, null, 'akşam planı geri alındı');
    t.eq(await tab.ev("document.querySelector('#past-plan input').value"), '89', 'yeniden çizimde seçilen puan durur');
    await tab.tap('#past-plan .day-actions button');
    await tab.until("document.querySelector('#past-plan').parentElement.hidden");
    const done = await rowOf(tab, 'film');
    t.eq([done.status, done.score, done.doneAt], ['done', 89, '2026-12-12T19:30:00.000Z'], 'bitiş anında puanla tamamlandı');
    await tab.tap('#undo');
    await tab.until("document.querySelector('#past-plan .card')");
    t.eq((await rowOf(tab, 'film')).status, 'todo', 'değerlendirme geri alındı');
    await tab.tap('#past-plan .day-actions button:last-child');
    await tab.until("document.querySelector('#past-plan').parentElement.hidden");
    const skipped = await rowOf(tab, 'film');
    t.eq([skipped.status, skipped.date, skipped.event, skipped.endDate, skipped.groupId, skipped.remindBefore],
      ['todo', null, null, null, null, null], 'Olmadı yalnız planı kaldırır');
    await tab.tap('#undo');
    await tab.until("document.querySelector('#past-plan .card')");
    await tab.tap('#week-notes .week-row');
    await tab.until("document.querySelector('#calendar[data-view=day] .timeline-block[data-id=yarin]')");
    await tab.ev('history.back()');
    await tab.until("!document.querySelector('#today').hidden");
    await tab.tap('#today-events .card');
    await tab.until("!document.querySelector('#detail').hidden");
    await tab.setValue('#text', 'Kaybolmasın');
    await tab.tap('#back');
    await tab.until("document.querySelector('#detail').hidden");
    await tab.tap('#today-events .card');
    await tab.until("!document.querySelector('#draft-message').hidden");
    t.eq(await tab.ev("document.querySelector('#text').value"), 'Kaybolmasın', 'taslak geri geldi');
    await tab.setValue('#text', 'Kapanışta da koru');
    await tab.ev("window.dispatchEvent(new PageTransitionEvent('pagehide'))");
    t.eq(await tab.ev("JSON.parse(localStorage.getItem('notita.drafts')).find(d => d.id === 'ders').fields.text"), 'Kapanışta da koru', 'kapanışta gecikmeden saklanır');
    await tab.tap('#discard-draft');
    t.eq(await tab.ev("document.querySelector('#text').value"), 'COM1007', 'vazgeç kayıtlı metni getirir');
    await tab.tap('#back');
    await tab.tap('#evening .card');
    await tab.until("!document.querySelector('#detail').hidden");
    await tab.setValue('#progress', '10000');
    await tab.tap('#save');
    t.ok((await tab.q('#detail-message')).includes('1–9999'), 'geçersiz bölüm uyarır');
    t.eq((await rowOf(tab, 'dizi')).progress, 9, 'geçersiz bölüm eskisini silmez');
    await tab.setValue('#progress', '12');
    await tab.tap('#save');
    await tab.until("document.querySelector('#detail').hidden");
    t.eq((await rowOf(tab, 'dizi')).progress, 12, 'ilerleme kaydedildi');
    await tab.tap('#evening .day-actions button:last-child');
    await tab.until("document.querySelector('#evening').textContent.includes('13. bölümde kaldın')");
    t.eq((await rowOf(tab, 'dizi')).progress, 13, 'bölüm ilerledi');
  });
});

await scenario(19, 'Afişler Kütüphane açılmadan arka planda iner', async t => {
  await withTab({ origin }, async tab => {
    await tab.seed({ groups: [], routines: [], checks: [], notes: ['Bir', 'İki'].map((title, i) =>
      N('afis' + i, { title, kind: i ? 'film' : 'anime', status: 'todo', createdAt: '2026-10-01T08:00:00.000Z' })) });
    // Sahte sunucular: arama boş dizi ya da tek eşleşme, görsel küçük bir PNG döner.
    await tab.send('Page.addScriptToEvaluateOnNewDocument', { source: `(() => {
      const real = window.fetch;
      const png = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='), c => c.charCodeAt(0));
      window.fetch = async (url, options) => {
        const at = String(url);
        if (at.includes('graphql.anilist.co')) return Response.json({ data: { q0: { media: [{ title: { romaji: 'Bir' }, synonyms: [], popularity: 9999, startDate: { year: 2001 }, coverImage: { large: 'https://s4.anilist.co/a.png' } }] } } });
        if (at.includes('s4.anilist.co')) return new Response(png, { headers: { 'Content-Type': 'image/png' } });
        if (at.includes('wikipedia')) return Response.json({});
        return real(url, options);
      };
    })()` });
    await tab.openApp();
    const covers = () => tab.dump().then(d => d.stores.covers.rows.map(r => r.id).sort());
    for (let i = 0; i < 60 && (await covers()).length < 2; i++) await delay(250);
    t.eq(await covers(), ['afis0', 'afis1'], 'iki eser de Kütüphane açılmadan işlendi');
    t.ok(await tab.ev("document.getElementById('feed').hidden"), 'Kütüphane hiç açılmadı');
  });
});

await scenario(20, 'Android kabuğu: bildirim, paylaşım, geri tuşu, dosya, tema', async t => {
  // Capacitor köprüsünün taklidi; sayfa mobil/www yerine depodaki aynı koddan açılır.
  const mock = `(${() => {
    if (location.pathname !== '/') return;
    const calls = window.__calls = [];
    const listeners = window.__listeners = {};
    const on = (event, callback) => { listeners[event] = callback; };
    const log = (name, value) => async options => { calls.push([name, options]); return typeof value === 'function' ? value() : value; };
    window.__share = { title: 'Paylaşılan yazı', text: 'https://example.org/paylas' };
    window.Capacitor = { isNativePlatform: () => true, Plugins: {
      App: { addListener: on, minimizeApp: log('minimize') },
      SystemBars: { setStyle: log('style') },
      LocalNotifications: { addListener: on, createChannel: log('channel'), checkPermissions: log('check', { display: 'granted' }),
        schedule: log('schedule'), cancel: log('cancel'), getDeliveredNotifications: log('delivered', { notifications: [] }), removeDeliveredNotificationsById: log('remove') },
      Notita: { addListener: on, setTheme: log('theme'), saveFile: log('file'), print: log('print'),
        takeShare: log('share', () => { const value = window.__share ?? {}; window.__share = null; return value; }) },
    } };
  }})()`;
  await withTab({ origin }, async tab => {
    await tab.seed(mainSeed({ extras: true }));
    await tab.send('Page.addScriptToEvaluateOnNewDocument', { source: mock });
    await tab.openApp();
    const calls = name => tab.ev(`window.__calls.filter(c => c[0] === '${name}').map(c => c[1])`);
    await tab.until(`window.__calls.some(c => c[0] === 'schedule')`);
    const planned = (await calls('schedule')).flatMap(c => c.notifications);
    t.eq(planned.map(n => [n.title, n.schedule.at, n.extra.noteId]), [['Gelecek hatırlatıcı', '2026-12-16T06:30:00.000Z', 'nFuture']], 'yalnız gelecek hatırlatma kurulur');
    t.eq(await calls('style'), [{ style: 'LIGHT' }], 'açık tema çubukları');
    t.eq(await tab.ev('navigator.serviceWorker.getRegistrations().then(r => r.length)'), 0, 'uygulamada service worker kurulmaz');
    let dump = await tab.dump();
    const shared = dump.stores.notes.rows.filter(n => n.inbox);
    t.eq(shared.length, 1, 'soğuk açılışta paylaşım bir kez eklenir');
    t.ok(shared[0]?.text.includes('https://example.org/paylas'), 'paylaşılan bağlantı kayıtta');
    // Uygulama açıkken paylaşım
    await tab.ev(`window.__share = { title: '', text: 'İkinci paylaşım' }; window.__listeners.share({}); 1`);
    await tab.until(`document.querySelector('#inbox-notes')?.textContent.includes('İkinci paylaşım')`);
    // Bildirime dokununca kayıt açılır, geri tuşu Bugün'e döner
    await tab.ev(`window.__listeners.localNotificationActionPerformed({ actionId: 'tap', notification: { extra: { noteId: 'nFuture' } } }); 1`);
    await tab.until(`!document.getElementById('detail').hidden`);
    const back = canGoBack => tab.ev(`window.__listeners.backButton({ canGoBack: ${canGoBack} }); 1`);
    await back(true);
    await tab.until(`document.getElementById('detail').hidden && !document.getElementById('home').hidden`);
    // Menü ve yazma çubuğu geri tuşuyla kapanır, uygulama kapanmaz
    await tab.tap('#menu-toggle');
    await back(true);
    t.ok(!await tab.visible('#archive-menu'), 'geri tuşu menüyü kapatır');
    await tab.tap('#capture-toggle'); await tab.until(`!document.getElementById('detail').hidden`);
    await back(true);
    await tab.until(`document.getElementById('detail').hidden`, 5000, 'geri tuşu yeni kayıt sayfasını kapatır');
    await tab.tap(S.calTab);
    await tab.until(`!document.getElementById('calendar').hidden`);
    await tab.tap('#calendar-options');
    await tab.until(`document.getElementById('calendar-dialog')?.open`);
    await back(true);
    t.ok(!await tab.ev(`document.getElementById('calendar-dialog').open`), 'geri tuşu pencereyi kapatır');
    await back(true);
    await tab.until(`!document.getElementById('today').hidden`);
    await back(false);
    t.eq((await calls('minimize')).length, 1, 'ilk ekranda geri tuşu uygulamayı arkaya alır');
    // Tamamlanan hatırlatmanın bildirimi kalkar
    await tab.ev(`(async () => { const db = await import('/js/db.js'); const n = await db.getNote('nFuture'); await db.updateNote(n, { ...n, remindDone: true, updatedAt: '2026-12-13T09:30:00.000Z' }); })()`);
    await tab.openApp();
    await tab.until(`window.__calls.some(c => c[0] === 'cancel')`);
    t.eq((await calls('cancel'))[0].notifications, [{ id: planned[0].id }], 'tamamlanan hatırlatma iptal edilir');
    t.eq((await calls('schedule')).length, 0, 'yeni bildirim kurulmaz');
    // Koyu tema ve yedek dosyası
    await tab.settings();
    await tab.tap('#theme-toggle');
    t.eq((await calls('style')).at(-1), { style: 'DARK' }, 'koyu temada açık renk simgeler');
    await tab.tap('#export');
    await tab.until(`window.__calls.some(c => c[0] === 'file')`);
    const [file] = await calls('file');
    t.eq(file.name, 'notita-2026-12-13.json', 'yedek adı');
    // 11 örnek kayıt + üç paylaşım (yeniden açılışta taklit köprü ilk paylaşımı bir daha verir)
    t.eq(JSON.parse(file.text).notes.length, 14, 'yedekte bütün kayıtlar');
    await tab.until(`document.getElementById('settings-message').textContent.includes('İndirilenler')`);
    await tab.shot('20-android.png'); await tab.audit('ayarlar');
    await back(true);
    await tab.until(`document.getElementById('settings').hidden && !document.getElementById('home').hidden`);
  });
});

await scenario(21, 'Görevler ve gün notu', async t => {
  await withTab({ origin }, async tab => {
    const seed = mainSeed();
    const at = '2026-12-01T09:00:00.000Z';
    seed.notes.push(
      N('gRep', { createdAt: at, title: 'Vitamin', date: '2026-12-13', repeat: rule('day'), task: [] }),
      N('gLate', { createdAt: at, title: 'Ödev teslimi', date: '2026-12-10', task: [] }),
      N('gTimed', { createdAt: at, title: 'Rapor yaz', date: '2026-12-13', event: { start: '14:00', end: '14:15' }, task: [] }),
    );
    await tab.seed(seed);
    await tab.openApp();
    const row = async title => (await tab.dump()).stores.notes.rows.find(n => n.title === title);
    const tick = (scope, id, date = today) => `${scope} button.task-tick[data-task-id="${id}"][data-date="${date}"]`;
    const pressed = selector => tab.q(selector, `getAttribute('aria-pressed')`);
    const struck = selector => tab.ev(`getComputedStyle(document.querySelector(${JSON.stringify(selector)})).textDecorationLine`);
    const wait = (selector, value) => tab.until(`document.querySelector(${JSON.stringify(selector)})?.getAttribute('aria-pressed') === '${value}'`, 5000, 'tik ' + value);
    const sound = async label => {
      t.eq(await tab.count('button button'), 0, label + ': iç içe düğme yok');
      t.ok(await tab.ev(`document.documentElement.scrollWidth <= innerWidth`), label + ': yatay taşma yok');
    };
    await size(tab, 360);

    // Gecikmiş bölümü
    t.eq(await tab.texts('#overdue .day-body'), ['Ödev teslimi3 gün gecikti'], 'gecikmiş satırı');
    await tab.tap('#overdue .day-card');
    await tab.until(`!document.getElementById('detail').hidden`);
    t.eq([await tab.q('#title', 'value'), await tab.q('#note-task', 'checked')], ['Ödev teslimi', true], 'gecikmişten açılan kayıt');
    await tab.tap('#back');
    await tab.until(`document.getElementById('detail').hidden`);
    await tab.tap('#overdue .task-tick');
    await tab.until(`!document.querySelector('#overdue li') && document.querySelector('#overdue').closest('section').hidden`, 5000, 'tiklenen gecikmiş gider');
    t.ok(await tab.visible('#undo-bar'), 'geri al çubuğu kalır');
    t.eq((await row('Ödev teslimi')).task, ['2026-12-10'], 'gecikmiş tiklendi');

    // Bugün'den görev ekle, tikle, geri al; tiksiz gün notu
    await tab.add('Faturayı öde', async () => { await tab.tap('#note-task'); await sound('yeni görev'); });
    await tab.until(`[...document.querySelectorAll('#today-events .day-name')].some(e => e.textContent === 'Faturayı öde')`, 5000, 'görev planda');
    let note = await row('Faturayı öde');
    t.eq([note.task, note.date, note.event], [[], today, null], 'görev alanı');
    await tab.add('Akşam: Balık');
    await tab.until(`[...document.querySelectorAll('#today-events .day-name')].some(e => e.textContent === 'Akşam: Balık')`, 5000, 'gün notu planda');
    const plain = await row('Akşam: Balık');
    t.eq([plain.task, plain.date], [null, today], 'gün notu görev değil');
    t.eq(await tab.count(`.task-tick[data-task-id="${plain.id}"]`), 0, 'gün notunda tik yok');
    const mine = tick('#today-events', note.id);
    await tab.tap(mine);
    await wait(mine, true);
    t.ok(await tab.ev(`document.getElementById('detail').hidden`), 'tik kartı açmaz');
    t.eq([(await row('Faturayı öde')).task, await struck('#today-events .task-done .day-name')], [[today], 'line-through'], 'tiklendi, üstü çizili');
    t.eq(await tab.texts('#undo-bar span:first-child'), ['Tamamlandı'], 'geri al etiketi');
    t.ok(await tab.ev(`[...document.querySelectorAll('#today-events li.has-task')].every(li => { const a = li.querySelector('.task-tick').getBoundingClientRect(), c = li.querySelector('.day-card').getBoundingClientRect(), n = li.querySelector('.day-body .day-name').getBoundingClientRect(), m = li.querySelector('.plan-time').getBoundingClientRect(); return a.top >= c.top - 1 && a.bottom <= c.bottom + 1 && a.right <= n.left + 1 && a.left >= m.right - 8; })`), 'planda tik saatin yanında, yazıya binmez');
    await tab.shot('21-bugun-360.png');
    await sound('Bugün');
    await tab.tap('#undo');
    await wait(mine, false);
    t.eq((await row('Faturayı öde')).task, [], 'geri alındı');
    // Klavye: Boşluk ve Enter tikler, odak tikte kalır
    await tab.ev(`document.querySelector(${JSON.stringify(mine)}).focus()`);
    for (const [name, code, text, value] of [[' ', 'Space', ' ', true], ['Enter', 'Enter', '\r', false]]) {
      await tab.send('Input.dispatchKeyEvent', { type: 'keyDown', key: name, code, text, windowsVirtualKeyCode: text === ' ' ? 32 : 13 });
      await tab.send('Input.dispatchKeyEvent', { type: 'keyUp', key: name, code, windowsVirtualKeyCode: text === ' ' ? 32 : 13 });
      await wait(mine, value);
      await tab.settle(80);
      t.eq(await tab.ev(`document.activeElement.dataset.taskId`), note.id, code + ' sonrası odak tikte');
    }

    // Telefon Gün sayfası
    await tab.tap(S.calTab);
    await tab.until(`document.querySelectorAll('#calendar-grid .calendar-cell').length === 42`);
    t.ok((await tab.texts(S.calAllDay + ' .card-title')).includes('Akşam: Balık'), 'gün notu tüm gün bölümünde');
    t.ok(await tab.ev(`document.querySelector('#calendar-allday').getBoundingClientRect().top < document.querySelector('#calendar-timeline').getBoundingClientRect().top`), 'bölüm çizelgenin üstünde');
    await tab.tap('#calendar-add-note');
    t.eq(await tab.texts('#capture-kind > *'), ['Gün notu', 'Görev', 'Bugün · tüm gün', 'Ayrıntılı'], 'ekleme satırı tüm gün açar');
    await tab.shot('21-yakalama-360.png');
    await sound('yakalama');
    await tab.type('#capture-text', 'Sayfadan not');
    await tab.tap('#send');
    await tab.until(`[...document.querySelectorAll('#calendar-allday .card-title')].some(e => e.textContent === 'Sayfadan not')`, 5000, 'satırdan eklenen');
    await tab.tap(S.cell('2026-12-15'));
    await tab.tap('#calendar-add-note');
    t.eq(await tab.texts('#capture-where'), ['15 Ara Sal · tüm gün'], 'başka güne hedef');
    await tab.tap('#capture-toggle');
    await tab.tap(S.cell(today));
    await tab.ev(`document.getElementById('calendar').scrollTop = 320`);
    await tab.shot('21-gun-ust-360.png');
    const sheet = tick(S.calAllDay, note.id);
    await tab.tap(sheet);
    await wait(sheet, true);
    t.eq(await struck(S.calAllDay + ' .task-done .card-title'), 'line-through', 'Gün sayfasında üstü çizili');
    const short = tick('#calendar-timeline', 'gTimed');
    t.ok(await tab.ev(`(() => { const a = document.querySelector(${JSON.stringify(short)}).getBoundingClientRect(), li = document.querySelector(${JSON.stringify(short)}).closest('li'), b = li.getBoundingClientRect(), s = li.querySelector('.timeline-title').getBoundingClientRect(); return a.bottom <= b.bottom + 1 && a.top >= b.top - 1 && a.right <= s.left + 1; })()`), 'kısa blokta tik taşmaz, yazıya binmez');
    await tab.tap(short);
    await wait(short, true);
    t.ok(await tab.ev(`document.getElementById('detail').hidden && document.getElementById('capture').hidden`), 'çizelgede tik kayıt açmaz, yakalama açmaz');
    await tab.shot('21-gun-360.png');
    await sound('Gün sayfası');

    // Hafta: tek gün tiki, kapsam sorulmaz
    await view(tab, 'week');
    const rep = tick('#calendar-week-view', 'gRep');
    await tab.tap(rep);
    await wait(rep, true);
    t.eq((await row('Vitamin')).task, [today], 'yalnız o gün tiklendi');
    t.ok(!(await tab.ev(`document.getElementById('scope-dialog')?.open ?? false`)), 'kapsam sorulmaz');
    t.ok(await tab.ev(`document.getElementById('capture').hidden`), 'haftada tik yakalama açmaz');
    t.eq(await struck('#calendar-week-view .tg-bar.task-done span'), 'line-through', 'haftada üstü çizili');
    t.ok(await tab.ev(`document.querySelector('#calendar-week-view .tg-bar.task-done').getAttribute('aria-label').includes('görev, tamamlandı')`), 'çubuk etiketi');
    await tab.shot('21-hafta-360.png');
    await sound('Hafta');
    await tab.tap('#calendar-next');
    t.eq(await pressed(tick('#calendar-week-view', 'gRep', '2026-12-14')), 'false', 'öteki gün etkilenmez');
    await tab.tap('#calendar-today');

    // Program
    await view(tab, 'agenda');
    const list = tick('#calendar-list-view', 'gRep');
    t.eq([await pressed(list), await pressed(tick('#calendar-list-view', 'gRep', '2026-12-14'))], ['true', 'false'], 'Programda tikler');
    t.eq(await struck('#calendar-list-view .task-done .agenda-title'), 'line-through', 'Programda üstü çizili');
    await tab.tap(list);
    await wait(list, false);
    await tab.tap(list);
    await wait(list, true);
    await tab.shot('21-program-360.png');
    await sound('Program');

    // Ay: yalnız görsel
    await view(tab, 'month');
    t.eq(await tab.count('#calendar-grid button.task-tick'), 0, 'ayda düğme tik yok');
    t.ok(await tab.count('#calendar-grid span.task-tick[aria-hidden="true"]') > 0, 'ayda görsel tik');
    t.eq(await struck('#calendar-grid .cell-name.task-done > span'), 'line-through', 'ayda üstü çizili');
    t.ok(await tab.ev(`document.querySelector('${S.cell(today)}').getAttribute('aria-label').includes('görev')`), 'hücre etiketi');
    await tab.shot('21-ay-360.png');
    await sound('Ay');

    // Düzenleyiciden göreve çevirme ve geri
    await tab.tap(S.todayTab);
    await tab.ev(`[...document.querySelectorAll('#today-events .day-card')].find(b => b.textContent.includes('Akşam: Balık')).click()`);
    await tab.until(`!document.getElementById('detail').hidden`);
    t.eq([await tab.visible('#task-field'), await tab.q('#note-task', 'checked')], [true, false], 'görev kutusu kapalı');
    await tab.tap('#note-task');
    await tab.shot('21-duzenleyici-360.png');
    await sound('düzenleyici');
    await tab.tap('#save');
    await tab.until(`document.getElementById('detail').hidden`, 5000, 'kaydedildi');
    t.eq((await row('Akşam: Balık')).task, [], 'göreve çevrildi');
    t.eq(await tab.count(`#today-events .task-tick[data-task-id="${plain.id}"]`), 1, 'planda tik belirir');
    // Kutuya dokunmadan kaydetmek tikleri korur
    await tab.ev(`[...document.querySelectorAll('#today-events .day-card')].find(b => b.textContent.includes('Rapor yaz')).click()`);
    await tab.until(`!document.getElementById('detail').hidden`);
    await tab.setValue('#title', 'Rapor yazıldı');
    await tab.tap('#save');
    await tab.until(`document.getElementById('detail').hidden`, 5000, 'kaydedildi');
    t.eq((await row('Rapor yazıldı')).task, [today], 'tik korunur');
  });
});

await scenario(22, 'Geri tuşu sekme içinde adım adım döner', async t => {
  await withTab({ origin }, async tab => {
    const seed = weekSeed();
    seed.notes = seed.notes.map(n => ({ ...n, createdAt: '2026-10-01T09:00:00.000Z', updatedAt: '2026-10-01T09:00:00.000Z' }));
    await tab.seed(seed);
    await tab.openApp();
    await size(tab, 390);
    const place = () => tab.ev(`(() => { const on = document.querySelector('#calendar-views [aria-pressed="true"]')?.dataset.view; return [document.getElementById('home').dataset.tab, on, document.getElementById('calendar-date')?.dateTime]; })()`);
    const back = async () => { await tab.ev('history.back(); 1'); await tab.settle(120); };
    await tab.tap(S.calTab);
    await tab.until(`document.querySelectorAll('#calendar-grid .calendar-cell').length === 42`);
    // Gün sayfasında gezinme tek adımdır
    await tab.tap(S.cell('2026-12-15'));
    await tab.tap(S.cell('2026-12-17'));
    t.eq(await place(), ['calendar', 'day', '2026-12-17'], 'gün seçildi');
    await back();
    t.eq(await place(), ['calendar', 'day', today], 'geri: gezmeye başlanan gün');
    // Ay → gün → kayıt; geri her adımı ayrı döner
    await view(tab, 'month');
    await tab.tap(S.cell('2026-12-24'));
    t.eq(await place(), ['calendar', 'day', '2026-12-24'], 'aydan güne');
    await tab.ev(`document.querySelector('#calendar-timeline .card').click()`);
    await tab.until(`!document.getElementById('detail').hidden`);
    await back();
    await tab.until(`document.getElementById('detail').hidden`);
    t.eq(await place(), ['calendar', 'day', '2026-12-24'], 'kayıttan güne');
    await back();
    t.eq((await place()).slice(0, 2), ['calendar', 'month'], 'günden aya');
    await back();
    t.eq(await place(), ['calendar', 'day', today], 'aydan ilk ekrana');
    // Hafta ilerletilir, başlangıca elle dönülürse boş adım kalmaz
    await view(tab, 'week');
    await tab.tap('#calendar-next');
    await tab.tap('#calendar-next');
    await back();
    t.eq((await place()).slice(0, 2), ['calendar', 'day'], 'haftadan geldiği görünüme');
    await back();
    t.eq((await place())[0], 'today', 'en son Bugün');
    // Bugün'deki hafta satırından açılan gün doğrudan Bugün'e döner
    await tab.ev(`document.querySelector('#week-notes .week-row').click()`);
    await tab.until(`!document.getElementById('calendar').hidden`);
    await tab.settle(80);
    await back();
    t.eq((await place())[0], 'today', 'Bugün satırından açılan gün Bugün' + "'e döner");
    // Notlar: grup seçimi
    const kind = () => tab.ev(`document.querySelector('#filters [aria-pressed="true"]')?.dataset.kind ?? 'all'`);
    await tab.tap('#library-tab');
    await tab.ev(`document.querySelector('#filters [data-kind="kitap"]').click()`);
    t.eq(await kind(), 'kitap', 'tür seçildi');
    await back();
    t.eq([(await place())[0], await kind()], ['library', 'all'], 'geri önce türü kaldırır');
    await back();
    t.eq((await place())[0], 'today', 'sonra sekmeden çıkar');
  });
});

await scenario(23, 'Hatırlatıcılar: kurma, düzenleme, kapatma, silme ve geri alma', async t => {
  const mock = `(${() => {
    if (location.pathname !== '/') return;
    const calls = window.__calls = [];
    const log = (name, value) => async options => { calls.push([name, options]); return value; };
    const addListener = () => {};
    window.Capacitor = { isNativePlatform: () => true, Plugins: {
      App: { addListener }, SystemBars: { setStyle: log('style') },
      LocalNotifications: { addListener, createChannel: log('channel'), checkPermissions: log('check', { display: 'granted' }),
        schedule: log('schedule'), cancel: log('cancel'), getDeliveredNotifications: log('delivered', { notifications: [] }), removeDeliveredNotificationsById: log('remove') },
      Notita: { addListener, setTheme: log('theme'), takeShare: log('share', {}) },
    } };
  }})()`;
  await withTab({ origin }, async tab => {
    await tab.seed(mainSeed({ extras: true }));
    await tab.send('Page.addScriptToEvaluateOnNewDocument', { source: mock });
    await tab.openApp();
    const alarms = () => tab.ev(`window.__calls.filter(c => c[0] === 'schedule').flatMap(c => c[1].notifications).filter(n => n.extra.alarmId).map(n => [n.title, n.schedule.on, n.schedule.allowWhileIdle, n.channelId])`);
    const fill = (selector, value) => tab.ev(`(() => { const i = document.querySelector('${selector}'); i.value = '${value}'; i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await tab.tap('#menu-toggle');
    await tab.tap('#alarms-menu');
    await tab.until(`document.getElementById('alarm-dialog')?.open`);
    await tab.tap('#new-alarm');
    await fill('#alarm-name', 'Kreatin');
    await fill('#alarm-times input', '23:00');
    await tab.shot('hatirlatici-form.png');
    await tab.audit('hatirlatici-form');
    await tab.tap('#alarm-form [type=submit]');
    await tab.until(`document.querySelectorAll('#alarm-list li').length === 1`);
    await tab.until(`window.__calls.some(c => c[0] === 'schedule' && c[1].notifications.some(n => n.extra.alarmId))`);
    t.eq(await alarms(), [['Kreatin', { hour: 23, minute: 0 }, true, 'alarm']], 'her gün 23.00 yinelenen bildirim');
    // İkinci saat: eskisi kalır, yalnız yenisi kurulur
    await tab.tap('#alarm-list .alarm-open');
    await tab.tap('#alarm-add-time');
    await fill('#alarm-times .alarm-time:nth-of-type(2) input', '08:30');
    await tab.tap('#alarm-form [type=submit]');
    await tab.until(`window.__calls.filter(c => c[0] === 'schedule').flatMap(c => c[1].notifications).filter(n => n.extra.alarmId).length === 2`);
    t.eq((await alarms())[1][1], { hour: 8, minute: 30 }, 'ikinci saat kurulur');
    t.eq((await tab.texts('#alarm-list strong')).join(), '08:30 · 23:00', 'listede iki saat');
    await tab.shot('hatirlatici-liste.png');
    await tab.audit('hatirlatici-liste');
    // Kapatınca iptal edilir
    await tab.tap('#alarm-list [role=switch]');
    await tab.until(`window.__calls.some(c => c[0] === 'cancel' && c[1].notifications.length === 2)`);
    t.eq(await tab.ev(`document.querySelector('#alarm-list [role=switch]').getAttribute('aria-checked')`), 'false', 'anahtar kapalı');
    // Silme ve geri alma
    await tab.tap('#alarm-list .alarm-open');
    await tab.tap('#alarm-delete');
    await tab.until(`!document.getElementById('alarm-dialog').open && !document.getElementById('undo-bar').hidden`);
    t.eq((await tab.dump()).stores.alarms.rows.map(a => a.removed), [true], 'silinen satır iz olarak kalır');
    await tab.tap('#undo');
    await tab.until(`document.getElementById('undo-bar').hidden`);
    const dump = await tab.dump();
    t.eq(dump.stores.alarms.rows.map(a => [a.name, a.removed]), [['Kreatin', false]], 'geri alındı');
    t.eq([dump.stores.routines.rows.length, dump.stores.checks.rows.length], [mainSeed({ extras: true }).routines.length, mainSeed({ extras: true }).checks.length], 'rutin ve tiklere dokunulmaz');
  });
});

await scenario(24, 'Arkadaşlar: ekleme, kütüphane, ortak liste, rastgele seçme (iki profil)', async t => {
  const worker = path.join(repo, 'arkadas');
  if (!existsSync(path.join(worker, 'node_modules', 'miniflare'))) return { skip: 'arkadas klasöründe npm install yapılmamış' };
  const { startLocal } = await import(new URL('../../arkadas/test/sunucu.mjs', import.meta.url).href);
  const setup = 'KURULUMDENEMEKODU1234';
  const local = await startLocal({ origins: origin, setup });
  const at = '2026-12-01T09:00:00.000Z';
  const W = (id, title, over = {}) => N(id, { createdAt: at, title, kind: 'film', status: 'todo', ...over });
  const secret = 'COKGIZLI';
  const arch = { groups: [], routines: [], checks: [], notes: [
    W('a1', 'Solaris (1972)', { status: 'done', score: 90, text: secret + ' metin', review: secret + ' eleştiri' }),
    W('a2', 'Persona'), W('a3', "Pan'ın Labirenti", { status: 'done', score: 70 }), W('a4', 'Gizli Film', { score: 12, status: 'done' }),
    W('a5', 'Dune', { kind: 'kitap' }), N('a6', { createdAt: at, title: secret + ' not' }), N('a7', { createdAt: at, title: secret + ' tarif', kind: 'tarif' }),
    N('a8', { createdAt: at, title: secret + ' görev', date: '2026-12-14', task: [] })] };
  const deniz = { groups: [], routines: [], checks: [], notes: [
    W('d1', 'Solaris', { status: 'done', score: 60 }), W('d2', "Pan's Labyrinth", { score: 95, status: 'done' }), W('d3', 'Stalker'), W('d4', 'Persona')] };
  expectedErrors.push(/status of 400 .*\/join/, /status of 409 .*\/items\//, /status of 401 .*\/state/);
  // E2E_FONTS=1 E2E_COVERS=1: tanıtım görüntüleri için gerçek afişler (yalnız örnek eser adları sorulur).
  const covers = process.env.E2E_COVERS === '1';
  const sent = [];
  const watch = tab => tab.cdp.on('Network.requestWillBeSent', p => {
    if (p.request.url.startsWith(local.url)) sent.push({ url: p.request.url, method: p.request.method, body: p.request.postData ?? '' });
  });
  // Ortak liste Kütüphane'nin içinde, öteki arkadaş ekranları kendi sayfasında açılır.
  const onScreen = ':is(#friends, #home):not([hidden])';
  const back = async tab => { await tab.ev(`document.getElementById('friends').hidden ? history.back() : document.getElementById('friends-back').click()`); await tab.settle(80); };
  const press = async (tab, label, scope = onScreen) => {
    const mark = `(() => { document.querySelectorAll('[data-e2e]').forEach(n => n.removeAttribute('data-e2e'));
      const n = [...document.querySelectorAll('${scope} button')].find(b => b.getClientRects().length && (b.getAttribute('aria-label') ?? b.textContent).trim().startsWith(${JSON.stringify(label)}));
      if (!n) return false; n.dataset.e2e = '1'; return true; })()`;
    await tab.until(mark, 10000, 'düğme: ' + label);
    // Arka planda gelen yenileme düğmeyi o anda yeniden çizebilir.
    try { await tab.tap('[data-e2e]'); } catch { await delay(150); await tab.until(mark, 10000, 'düğme: ' + label); await tab.tap('[data-e2e]'); }
  };
  const shows = (tab, text, scope = onScreen) => tab.until(`document.querySelector('${scope}')?.innerText.includes(${JSON.stringify(text)})`, 10000, 'metin: ' + text);
  const has = (tab, text, scope = onScreen) => tab.ev(`document.querySelector('${scope}').innerText.includes(${JSON.stringify(text)})`);
  const library = async tab => { await tab.tap('#library-tab'); await tab.tap('#friends-open'); await tab.until(`!document.getElementById('friends').hidden && document.querySelector('#friends-body h1')`); };
  const refresh = tab => tab.ev(`document.dispatchEvent(new Event('visibilitychange'))`);
  const start = async (tab, seed) => {
    watch(tab);
    await tab.seed(seed);
    await tab.ev(`localStorage.setItem('notita.friends.server', ${JSON.stringify(local.url)})`);
    await tab.openApp();
  };
  try {
    await withTab({ origin, mockCovers: covers }, a => withTab({ origin, mockCovers: covers }, async b => {
      await start(a, arch); await start(b, deniz);
      await a.tap('#library-tab');
      // Rastgele seçme hesap istemez
      await a.tap('#pick-open');
      await a.until(`document.getElementById('pick-dialog')?.open`);
      const first = await a.q('#pick-dialog .pick-result strong');
      t.ok(['Persona', 'Dune'].includes(first), 'kendi kütüphanemden bitmemiş eser: ' + first);
      await a.ev(`document.getElementById('pick-dialog').close()`);
      await a.tap('#friends-open');
      await a.until(`document.getElementById('friends-name')`);
      await a.shot('arkadas-1-giris.png'); await a.audit('arkadas-giris');
      t.eq(sent.length, 0, 'paylaşım kapalıyken sunucuya istek yok');

      await a.type('#friends-name', 'Arda'); await a.type('#friends-code', setup); await press(a, 'Bağlan');
      await press(a, 'Arkadaş ekle'); await press(a, 'Kod göster', '#friends-dialog');
      await a.until(`/\\w{4} \\w{4}/.test(document.querySelector('.friends-code')?.textContent)`);
      const code = await a.q('.friends-code');
      await a.shot('arkadas-2-kod.png');
      await press(a, 'Kapat', '#friends-dialog');

      await library(b);
      await b.type('#friends-name', 'Deniz'); await b.type('#friends-code', 'ABCDEFGH'); await press(b, 'Bağlan');
      await shows(b, 'Kod geçersiz');
      await b.setValue('#friends-code', code); await press(b, 'Bağlan');
      await shows(b, 'Onay bekliyor');
      t.ok(!await has(b, 'Arda'), 'onaydan önce kod sahibinin adı görünmez');
      t.ok(!sent.some(r => r.url.endsWith('/library') && r.body.includes('Stalker')), 'onaydan önce kütüphane gönderilmez');
      await refresh(a); await shows(a, 'Deniz');
      await a.shot('arkadas-3-istek.png');
      await press(a, 'Onayla');
      await refresh(b); await shows(b, 'Arda');
      await b.until(`document.querySelector('#friends-body').innerText.includes('5 eser')`, 15000).catch(async () => { await refresh(b); await shows(b, '5 eser'); });

      // Gizleme: karşı tarafta da hemen kaybolur
      await press(a, 'Paylaşımım'); await shows(a, 'Gizli Film');
      await a.shot('arkadas-4-paylasimim.png'); await a.audit('arkadas-paylasimim');
      await press(a, 'Gizli Film');
      await a.until(`document.querySelector('[role=switch][aria-label="Gizli Film"]')?.getAttribute('aria-checked') === 'false'`);
      await back(a);
      await refresh(b); await shows(b, '4 eser');

      await press(b, 'Arda'); await shows(b, 'Solaris');
      t.ok(!await has(b, 'Gizli Film') && !await has(b, secret), 'gizli eser ve kişisel metin görünmez');
      t.ok((await b.texts('.poster-meta')).includes('90 · Sen 60'), 'iki puan yan yana (ad eşleşti): ' + await b.texts('.poster-meta'));
      if (covers) await delay(9000); await b.shot('arkadas-5-kutuphane.png'); await b.audit('arkadas-kutuphane');
      // Türkçe / İngilizce ad: elle eşleme
      const friendWork = async title => { await press(b, title); await b.until(`document.getElementById('detail').dataset.area === 'item' && !document.getElementById('detail').hidden`, 10000, 'arkadaşın eseri'); await b.settle(80); };
      const leave = async () => { await b.tap('#back'); await b.until(`document.getElementById('detail').hidden && !document.getElementById('friends').hidden && document.querySelector('.poster-meta')`); };
      await friendWork("Pan'ın Labirenti"); await b.shot('arkadas-6-eser.png'); await b.audit('arkadas-eser');
      t.eq([await b.ev(`document.getElementById('title').readOnly`), await b.visible('#delete'), await b.visible('#change-cover'), await b.visible('#new-remark'), await b.visible('#score')], [true, false, false, false, true], 'arkadaşın eseri değiştirilemez, kendi puanım verilir');
      t.eq(await b.count('#new-status [aria-pressed="true"]'), 0, 'kütüphanemde olmayan eserde durum seçili değil');
      await press(b, 'Eşleştir', '#item-box'); await press(b, "Pan's Labyrinth", '#friends-dialog');
      await shows(b, '95', '#item-box');
      await leave();
      t.ok((await b.texts('.poster-meta')).includes('70 · Sen 95'), 'elle eşlenen puan');
      // Kütüphaneme ekle
      await friendWork('Dune'); await press(b, 'Kütüphaneme ekle', '#item-box'); await shows(b, 'Kütüphanemde aç', '#item-box'); await leave();
      t.eq((await b.dump()).stores.notes.rows.filter(n => n.title === 'Dune').map(n => [n.kind, n.status, n.score]), [['kitap', 'todo', null]], 'eser puansız, izlenecek olarak eklendi');
      await back(b);

      // Ortak liste
      await press(b, 'Yeni liste'); await b.type('#friends-list-name', 'Birlikte izlenecekler'); await press(b, 'Kaydet', '#friends-dialog');
      await shows(b, 'Liste boş');
      const pickPanel = async tab => { await tab.tap('#capture-toggle'); await tab.until(`!document.getElementById('detail').hidden`); await tab.tap('#new-pick'); await tab.until(`document.getElementById('friends-dialog').open`); };
      const add = async (tab, title) => { await pickPanel(tab); await tab.type('#friends-dialog input[type=search]', title); await press(tab, title, '#friends-dialog'); await shows(tab, 'Eklendi: ' + title); };
      await add(b, 'Stalker'); await add(b, 'Persona'); await add(b, 'Solaris');
      await refresh(a); await shows(a, 'Birlikte izlenecekler'); await press(a, 'Birlikte izlenecekler');
      await shows(a, 'Stalker');
      // Aynı anda iki ekleme: ikisi de kalır
      const typed = async (tab, title) => { await pickPanel(tab); await tab.type('#friends-dialog input[type=search]', title); };
      await typed(a, 'Ayna'); await typed(b, 'Nostalji');
      await Promise.all([press(a, 'Ekle', '#friends-dialog'), press(b, 'Ekle', '#friends-dialog')]);
      await shows(a, 'Eklendi: Ayna'); await shows(b, 'Eklendi: Nostalji');
      await refresh(a); await shows(a, 'Nostalji'); await refresh(b); await shows(b, 'Ayna');
      t.eq((await a.texts('.friends-works .card-title')).sort(), ['Ayna', 'Nostalji', 'Persona', 'Solaris', 'Stalker'], 'listede beş eser');
      t.ok(await has(a, 'Sen 90 · Deniz 60'), 'listede herkesin puanı');
      t.ok(await has(a, 'Deniz ekledi') && await has(a, 'Sen ekledin'), 'kimin eklediği');
      if (covers) await delay(9000); await a.shot('arkadas-7-liste.png'); await a.audit('arkadas-liste');
      // Rastgele: Solaris bitti, çıkmaz; turda yinelenmez
      await press(a, 'Rastgele seç');
      await a.until(`document.getElementById('pick-dialog')?.open`);
      if (covers) await delay(9000); await a.shot('arkadas-8-rastgele.png');
      const picks = [];
      for (let i = 0; i < 4; i++) { picks.push(await a.q('#pick-dialog .pick-result strong')); await press(a, 'Başka seç', '#pick-dialog'); }
      t.eq([...picks].sort(), ['Ayna', 'Nostalji', 'Persona', 'Stalker'], 'bitmemiş dört eser birer kez');
      await shows(a, 'Hepsi çıktı', '#pick-dialog');
      await a.ev(`document.getElementById('pick-dialog').close()`);
      // Listedeki eser Kütüphane'deki sayfada açılır. Kapak ve not karşıya gider, herkes yalnız kendi notunu yazar
      const openItem = async (tab, title) => { await press(tab, title); await tab.until(`document.getElementById('detail').dataset.area === 'item' && !document.getElementById('detail').hidden`, 10000, 'eser sayfası'); await tab.settle(80); };
      const saveItem = async tab => { await tab.tap('#save'); await tab.until(`document.getElementById('detail').hidden && !document.getElementById('shared-feed').hidden && document.querySelector('.friends-works li')`, 10000, 'listeye dönüş'); await tab.settle(80); };
      await openItem(a, 'Stalker');
      t.eq([await a.visible('#work-cover'), await a.visible('#kinds'), await a.visible('#new-status'), await a.visible('#score'), await a.visible('#review'), await a.visible('#delete')], [true, true, true, true, true, true], 'Kütüphane sayfasının alanları');
      await a.type('#new-remark', 'Yavaş ama çok güzel');
      await a.tap('#change-cover'); await a.until(`document.querySelector('#covers-dialog').open`);
      t.ok(!await a.visible('[data-cover-upload]'), 'ortak listeye kendi görseli yüklenmez');
      await a.tap('[data-cover-none]'); await a.until(`!document.querySelector('#covers-dialog').open`);
      await a.shot('arkadas-12-liste-eseri.png'); await a.audit('arkadas-liste-eseri');
      await saveItem(a); await shows(a, '1 not');
      t.ok(!(await a.dump()).stores.notes.rows.some(n => n.title === 'Stalker'), 'yalnız not yazmak eseri kütüphaneme eklemez');
      await refresh(b); await shows(b, '1 not'); await openItem(b, 'Stalker'); await shows(b, 'Yavaş ama çok güzel', '#item-box');
      t.eq(await b.ev(`document.getElementById('new-remark').value`), '', 'arkadaşın notu benim kutuma gelmez');
      await b.type('#new-remark', 'Katılıyorum'); await b.shot('arkadas-13-iki-not.png'); await saveItem(b);
      t.eq(await b.ev(`import('/js/friends-sync.js?v=51').then(m => { const w = m.current().state.lists[0].items.find(i => i.title === 'Stalker'); return [w.cover, w.remarks.length]; })`), ['none', 2], 'kapak seçimi ve iki not iki tarafta da var');
      // Puan ve durum: eser kütüphanemde yoksa eklenir
      await refresh(a); await openItem(a, 'Stalker'); await a.setValue('#score', '77'); await a.shot('arkadas-14-puan.png'); await saveItem(a);
      t.eq((await a.dump()).stores.notes.rows.filter(n => n.title === 'Stalker').map(n => [n.kind, n.status, n.score]), [['film', 'done', 77]], 'puan kütüphanemde durur');
      await openItem(a, 'Stalker'); t.ok((await a.q('#item-box', 'innerText')).includes('77'), 'puan listede kendi satırımda');
      await a.tap('#new-status [data-status="todo"]'); await saveItem(a);
      t.eq((await a.dump()).stores.notes.rows.filter(n => n.title === 'Stalker').map(n => [n.status, n.score]), [['todo', 77]], 'durum sayfadan değişir');
      // Ad düzeltme: var olan ada çevrilemez, düzeltilen ad karşıya gider
      await openItem(a, 'Stalker'); await a.setValue('#title', 'Persona'); await a.tap('#save');
      await a.until(`document.getElementById('detail-message').textContent.includes('Bu eser listede zaten var')`);
      await a.setValue('#title', 'Stalker (1979)'); await saveItem(a);
      await refresh(b); await b.until(`!!document.querySelector('.friends-works [aria-label^="Stalker (1979)"]')`);
      // Karttaki durum simgesi Kütüphane'deki gibi çalışır
      await a.tap('.friends-works [aria-label^="Stalker"] ~ .card-status');
      await a.until(`document.querySelector('.friends-works [aria-label^="Stalker"] ~ .card-status')?.dataset.status === 'done'`);
      t.eq((await a.dump()).stores.notes.rows.filter(n => n.title === 'Stalker (1979)').map(n => [n.status, n.score]), [['done', 77]], 'karttan durum değişir, puan kalır');
      // Listede sıralama: puan ortalaması yüksek olan önce
      await a.tap('.sort-chip'); await a.tap('[data-sort="score"]'); await a.settle(100);
      t.eq((await a.texts('.friends-works .card-title')).slice(0, 2), ['Stalker', 'Solaris'], 'ortak liste puana göre');
      await a.tap('.sort-chip'); await a.tap('[data-sort="added"]'); await a.settle(100);
      // Durum süzgeci benim durumuma bakar
      await a.tap('#shared-feed .friends-filters [aria-label="İzlendi"]'); await a.settle(80);
      t.eq((await a.texts('.friends-works .card-title')).sort(), ['Solaris', 'Stalker'], 'listede izlediklerim');
      await a.tap('#shared-feed .friends-filters [aria-label="İzlendi"]'); await a.settle(80);
      // Rastgele seçilen eser kendi sayfasında açılır
      await a.tap('#pick-open'); await a.until(`document.getElementById('pick-dialog')?.open`);
      const luck = await a.q('#pick-dialog .pick-result strong');
      await press(a, 'Aç', '#pick-dialog'); await a.until(`!document.getElementById('detail').hidden`);
      t.eq(await a.ev(`document.getElementById('title').value`), luck, 'seçilen eserin sayfası');
      await a.tap('#back'); await a.until(`document.getElementById('detail').hidden && document.querySelectorAll('.friends-works li').length === 5`);
      // Listede arama
      await a.tap('#search-toggle'); await a.type('#search', 'nost');
      await a.until(`document.querySelectorAll('.friends-works li').length === 1`);
      await a.tap('#search-toggle'); await a.until(`document.querySelectorAll('.friends-works li').length === 5`);
      await a.shot('arkadas-15-liste-kutuphanede.png'); await a.audit('arkadas-liste-kutuphanede');
      // Profil adı arkadaşlardaki adla birdir
      t.eq(await a.ev(`JSON.parse(localStorage.getItem('notita-profile')).name`), 'Arda', 'arkadaşlarda yazılan ad profile geçti');
      await b.settings(); await b.setValue('#profile-name', 'Deniz K'); await b.tap('#settings-back');
      await b.until(`JSON.parse(localStorage.getItem('notita-profile')).pending === false`);
      await refresh(a); await shows(a, 'Deniz K');
      await b.settings(); await b.setValue('#profile-name', 'Deniz'); await b.tap('#settings-back');
      await b.until(`JSON.parse(localStorage.getItem('notita-profile')).pending === false`);
      await refresh(a); await a.until(`!document.querySelector('#shared-feed').innerText.includes('Deniz K')`);
      // Çıkar ve geri al
      await openItem(a, 'Ayna'); await a.tap('#delete'); await shows(a, 'Listeden çıkarıldı'); await a.until(`document.querySelectorAll('.friends-works li').length === 4`);
      t.eq(await a.count('.friends-works li'), 4, 'çıkarıldı');
      await press(a, 'Geri al'); await a.until(`document.querySelectorAll('.friends-works li').length === 5`);
      // Yenilenen sayfa aynı listede açılır; geri tuşu adım adım döner
      await a.openApp();
      await shows(a, 'Stalker');
      await back(a); await shows(a, 'Paylaşımım');
      await a.shot('arkadas-9-ana.png'); await a.audit('arkadas-ana');
      await back(a);
      await a.until(`document.getElementById('friends').hidden && !document.getElementById('home').hidden && document.getElementById('home').dataset.tab === 'library'`);
      t.ok((await a.q('#shared-lists')).includes('Birlikte izlenecekler'), 'ortak liste Kütüphane ekranında');
      await a.shot('arkadas-10-kutuphanem.png'); await a.audit('arkadas-kutuphanem');
      // Ortak liste Kütüphane'nin tür sırasından açılır, geri tuşu Kütüphane'ye döner
      await a.tap('#shared-lists [data-list]'); await shows(a, 'Stalker');
      t.ok(await a.visible('.bottom-nav') && await a.visible('#filters') && await a.ev(`document.querySelector('#shared-lists [aria-current]')?.innerText.includes('Birlikte')`), 'liste Kütüphane içinde açılır, adı seçili');
      await a.tap('#filters [data-kind="film"]');
      t.ok(await a.visible('#feed') && !await a.visible('#shared-feed') && await a.count('#feed .poster-card') === 5, 'türe dokununca kendi kitaplığım');
      await a.tap('#filters [data-kind="all"]');
      await a.tap('#shared-lists [data-list]'); await shows(a, 'Stalker');
      await a.tap(S.todayTab); t.ok(!await a.visible('#shared-feed') && await a.visible('#today'), 'başka sekme listeyi kapatır');
      await a.tap('#library-tab'); t.ok(await a.visible('#feed') && !await a.visible('#shared-feed'), 'Kütüphane kendi kitaplığımla açılır');
      await a.tap('#shared-lists [data-list]'); await shows(a, 'Stalker');
      await back(a);
      await a.until(`document.getElementById('friends').hidden && !document.getElementById('home').hidden`);
      t.ok(await a.visible('#filters [data-manage-kinds]') && await a.visible('#filters .status-chip'), 'durum ve tür düğmeleri yerinde');
      await a.tap('#archive-tab');
      t.ok(!await a.visible('#shared-lists'), 'ortak listeler yalnız Kütüphane sekmesinde');
      // Koyu tema
      await library(a); await a.ev(`document.documentElement.dataset.theme = 'dark'`); await press(a, 'Birlikte'); await shows(a, 'Stalker');
      await a.shot('arkadas-11-koyu.png'); await a.audit('arkadas-koyu');
      // İkinci cihaz: aynı kişi olur; Drive eşitlemesi yokken boş kitaplığı asıl yayını ezmez
      await back(a); await press(a, 'Paylaşımım'); await press(a, 'Cihaz ekle');
      await a.until(`/\\w{4} \\w{4}/.test(document.querySelector('.friends-code')?.textContent)`);
      const deviceCode = await a.q('.friends-code');
      await press(a, 'Kapat', '#friends-dialog');
      await withTab({ origin }, async c => {
        await start(c, { groups: [], routines: [], checks: [], notes: [W('c1', 'Tek Film')] });
        await library(c);
        await press(c, 'Bu benim ikinci cihazım'); await c.type('#friends-code', deviceCode); await press(c, 'Bağlan');
        await shows(c, 'Birlikte izlenecekler'); await shows(c, 'Deniz');
        await delay(800);
        t.ok(!sent.some(r => r.body.includes('Tek Film')), 'ikinci cihaz Drive olmadan yayın yapmaz');
        await press(c, 'Paylaşımım'); await shows(c, 'ilk cihazından yayınlanıyor');
        // Bayat eşitleme yetmez; bu açılışta eşitlenmiş olmalı
        const can = sync => c.ev(`(async () => { localStorage.setItem('notita.sync', JSON.stringify(${sync}));
          const ok = (await import('/js/friends-sync.js?v=51')).canPublish(); localStorage.removeItem('notita.sync'); return ok; })()`);
        t.eq([await can(`{ enabled: true, lastSync: '2020-01-01T00:00:00.000Z' }`), await can(`{ enabled: true, lastSync: '2099-01-01T00:00:00.000Z' }`)], [false, true], 'yayın izni bu açılıştaki eşitlemeye bağlı');
        // İkinci cihazdan gizleyip açılan eser, asıl cihaz yeniden yayınlayınca geri gelir
        const puts = () => sent.filter(r => r.method === 'PUT' && r.body.includes('Solaris (1972)')).length;
        const key = await c.ev(`import('/js/friends-core.js?v=51').then(m => m.workKey('a1'))`);
        await c.ev(`import('/js/friends-sync.js?v=51').then(async m => { await m.call('POST', '/settings', { hide: ['${key}'] }); await m.call('POST', '/settings', { show: ['${key}'] }); })`);
        const putsBefore = puts();
        await refresh(a);
        for (let i = 0; i < 50 && puts() === putsBefore; i++) await delay(100);
        await delay(300);
        t.eq(await a.ev(`import('/js/friends-sync.js?v=51').then(m => m.call('GET', '/library/' + m.account().id)).then(l => l.works.some(w => w.title === 'Solaris (1972)'))`), true, 'gizlenip açılan eser yeniden yayında');
        await refresh(a); await press(a, 'Diğer cihazları çıkar (1)'); await press(a, 'Çıkar', '#friends-dialog');
        await a.until(`!document.querySelector('#friends-dialog')?.open`);
        await refresh(c); await c.until(`document.getElementById('friends-name')`);
        t.eq(await c.ev(`localStorage.getItem('notita.friends')`), null, 'çıkarılan cihazda anahtar kalmaz');
      });
      await back(a); await press(a, 'Birlikte');
      // Çevrimdışı: son görülen hâl durur
      expectedErrors.push(/ERR_INTERNET_DISCONNECTED/);
      await b.send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
      await refresh(b); await shows(b, 'Bağlantı yok');
      t.ok(await has(b, 'Stalker'), 'çevrimdışı liste görünür');
      await b.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
      // Arkadaşlıktan çıkınca iki tarafta da veri kalmaz
      await back(a); await press(a, 'Deniz'); await press(a, 'Arkadaşlıktan çıkar'); await press(a, 'Çıkar', '#friends-dialog');
      await a.until(`!document.querySelector('#friends-dialog')?.open`);
      await refresh(b); await shows(b, 'Bu liste artık yok').catch(() => shows(b, 'Nostalji'));
      await back(b);
      await b.until(`!document.querySelector('#friends-body').innerText.includes('Arda')`);
      const cached = await b.ev(`new Promise(r => { const q = indexedDB.open('notita-friends'); q.onsuccess = () => { const g = q.result.transaction('state').objectStore('state').get('state'); g.onsuccess = () => { q.result.close(); r(Object.keys(g.result.libraries).length); }; }; })`);
      t.eq(cached, 0, 'eski arkadaşın kütüphanesi cihazdan da silindi');
      // Paylaşımı kapatma
      await press(b, 'Paylaşımım'); await press(b, 'Paylaşımı kapat'); await press(b, 'Kapat ve sil', '#friends-dialog');
      await b.until(`document.getElementById('friends-name')`);
      t.eq(await b.ev(`localStorage.getItem('notita.friends')`), null, 'anahtar silindi');
      const before = sent.length;
      await b.openApp(); await delay(1500);
      t.eq(sent.length, before, 'kapandıktan sonra istek yok');
    }));
    // Giden bütün istekler: gizli hiçbir metin yok
    const all = decodeURIComponent(sent.map(r => r.url + r.body).join('\n'));
    t.ok(sent.some(r => r.url.endsWith('/library') && r.method === 'PUT' && r.body.includes('Persona')), 'kütüphane isteği yakalandı');
    t.ok(!all.includes(secret), 'hiçbir istekte not, görev, tarif, metin ya da eleştiri yok');
    t.info(`${sent.length} istek denetlendi`);
  } finally { await local.stop(); }
});

await scenario(25, 'Açılış animasyonu: ilk açılışta oynar, dokununca geçilir', async t => {
  await withTab({ origin }, async tab => {
    await tab.seed(mainSeed());
    const fresh = async (path = '/') => {
      await tab.ev(`localStorage.setItem('e2e-intro', '1'); sessionStorage.clear(); history.replaceState(null, ''); 1`);
      await tab.openApp(path);
    };
    const gone = `!document.getElementById('intro') && !document.documentElement.dataset.intro`;
    await fresh();
    t.ok(await tab.ev(`!!document.getElementById('intro') && document.elementFromPoint(100, 100).closest('#intro') !== null`), 'animasyon ekranı örter');
    await tab.until(gone);
    t.eq(await tab.ev(`document.querySelectorAll('.bottom-nav svg').length && document.getAnimations().length`), 0, 'bitince hareket kalmaz');
    await tab.tap(S.calTab);
    await tab.until(`!document.getElementById('calendar').hidden`);
    await tab.openApp();
    t.ok(await tab.ev(gone), 'yenilemede oynamaz');
    await fresh();
    t.ok(!await tab.ev(gone), 'yeniden oynar');
    const spot = await tab.ev(`(() => { const r = document.querySelector('${S.calTab}').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    await tab.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [spot] });
    await tab.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await delay(400);
    t.ok(await tab.ev(gone), 'dokununca geçilir');
    t.ok(await tab.ev(`document.getElementById('calendar').hidden`), 'geçen dokunuş alttaki düğmeye basmaz');
    await fresh('/?text=merhaba');
    t.ok(await tab.ev(gone), 'paylaşımda oynamaz');
    await tab.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    await fresh();
    t.ok(await tab.ev(gone), 'hareketi azaltan cihazda oynamaz');
  });
});

await scenario(26, 'Hazır türleri kaldırma, taşıma ve geri getirme', async t => {
  await withTab({ origin }, async tab => {
    await tab.seed({ groups: [], routines: [], checks: [], notes: [
      N('f1', { createdAt: '2026-12-01T09:00:00.000Z', title: 'Heat', kind: 'film', status: 'done', score: 80 }),
      N('l1', { createdAt: '2026-12-01T10:00:00.000Z', title: 'Bir bağlantı', kind: 'link', url: 'https://example.org/a', source: 'web' })] });
    await tab.openApp();
    await tab.tap('#library-tab');
    const chips = () => tab.ev(`[...document.querySelectorAll('#filters [data-kind]')].map(n => n.dataset.kind)`);
    const press = async label => { await tab.tap(`#kinds-dialog [aria-label="${label}"]`); await tab.settle(120); };
    const said = () => tab.ev(`document.querySelector('#kinds-dialog [data-feedback]').innerText`);
    await tab.tap('#filters [data-manage-kinds]');
    await tab.until(`document.querySelector('#kinds-dialog').open`);
    await press('Dizi türünü sil');
    t.eq(await chips(), ['all', 'film', 'anime', 'kitap'], 'boş hazır tür hemen kalkar');
    await press('Film türünü sil');
    t.ok((await said()).includes('Film türünde 1 kayıt var'), 'kayıtlı tür sorar');
    await tab.shot('26-tur-tasima.png'); await tab.audit('tur-tasima');
    await tab.ev(`document.querySelector('.kind-move select').value = 'kitap'`);
    await press('Taşı ve kaldır');
    await tab.until(`!document.querySelector('#filters [data-kind="film"]')`);
    let note = (await tab.dump()).stores.notes.rows.find(n => n.id === 'f1');
    t.eq([note.kind, note.status, note.score], ['kitap', 'done', 80], 'kayıt puanıyla taşındı');
    await press('Dizi');
    t.eq(await chips(), ['all', 'dizi', 'anime', 'kitap'], 'kaldırılan tür geri gelir');
    await tab.tap('#kinds-dialog [data-close]');
    // Başka cihazdan gelen kayıt türünü geri gösterir
    await tab.ev(`import('/js/db.js?v=51').then(db => db.mergeArchive({ groups: [], routines: [], checks: [], notes: [${JSON.stringify(N('f2', { createdAt: '2026-12-02T09:00:00.000Z', title: 'Alien', kind: 'film', status: 'todo' }))}] }))`);
    await tab.openApp();
    await tab.tap('#library-tab');
    t.eq(await chips(), ['all', 'film', 'dizi', 'anime', 'kitap'], 'kaydı olan tür gizli kalmaz');
    // Notlar: Link kaldırılınca kayıtları ve yeni bağlantılar Not olur
    await tab.tap(S.archiveTab);
    await tab.tap('#filters [data-manage-kinds]');
    await tab.until(`document.querySelector('#kinds-dialog').open`);
    t.ok(!await tab.ev(`!!document.querySelector('#kinds-dialog [aria-label="Not grubunu sil"]')`), 'Not kaldırılamaz');
    await press('Link grubunu sil');
    t.ok((await said()).includes('silinsin mi'), 'önce sorar');
    await press('Link grubunu sil');
    await tab.until(`!document.querySelector('#filters [data-kind="link"]')`);
    await tab.tap('#kinds-dialog [data-close]');
    await tab.add('https://example.org/yeni');
    await tab.until(`document.querySelectorAll('#feed .card').length === 2`);
    const rows = (await tab.dump()).stores.notes.rows.filter(n => n.url);
    t.eq(rows.map(n => n.kind), ['not', 'not'], 'bağlantılar not olarak durur, adresleri kalır');
  });
});

await scenario(27, 'Kütüphane sıralaması', async t => {
  await withTab({ origin }, async tab => {
    const W = (id, title, day, score, doneAt) => N(id, { createdAt: `2026-11-0${day}T09:00:00.000Z`, title, kind: 'film', status: score ? 'done' : 'todo', score, doneAt });
    await tab.seed({ groups: [], routines: [], checks: [], notes: [W('s1', 'Zodiac', 1, 70, '2026-12-01T09:00:00.000Z'), W('s2', 'Çağrı', 2, null, null),
      W('s3', 'Alien', 3, 90, '2026-11-20T09:00:00.000Z'), W('s4', 'İklimler', 4, 80, null)] });
    await tab.openApp();
    await tab.tap('#library-tab');
    const order = () => tab.texts('#notes .card-title');
    const by = async key => { await tab.tap('.sort-chip'); await tab.until(`document.getElementById('sort-dialog').open`); await tab.tap(`[data-sort="${key}"]`); await tab.settle(80); };
    t.eq(await order(), ['İklimler', 'Alien', 'Çağrı', 'Zodiac'], 'başta en yeni önce');
    t.ok(await tab.ev(`(() => { const f = document.getElementById('filters'); return f.scrollWidth <= f.clientWidth; })()`), 'üç simge satıra sığar');
    await by('title'); t.eq(await order(), ['Alien', 'Çağrı', 'İklimler', 'Zodiac'], 'ada göre');
    await by('title'); t.eq(await order(), ['Zodiac', 'İklimler', 'Çağrı', 'Alien'], 'yeniden dokununca ters');
    await by('score'); t.eq(await order(), ['Alien', 'İklimler', 'Zodiac', 'Çağrı'], 'puana göre, puansız sonda');
    await by('finished'); t.eq(await order(), ['Zodiac', 'Alien', 'İklimler', 'Çağrı'], 'bitirmeye göre, tarihsiz sonda');
    // Bitirdiğin tarih: boş kalabilir, elle yazılır, ileri gün olmaz
    const open = async id => { await tab.tap(`#notes .card[data-id="${id}"]`); await tab.until(`!document.getElementById('detail').hidden`); };
    const save = async () => { await tab.tap('#save'); await tab.until(`document.getElementById('detail').hidden`); };
    const done = async id => (await tab.dump()).stores.notes.rows.find(n => n.id === id).doneAt;
    await open('s4');
    t.eq(await tab.ev(`document.getElementById('done-date').value`), '', 'tarihi olmayan biten eser boş görünür');
    await save(); t.eq(await done('s4'), null, 'kaydetmek tarih uydurmaz');
    await open('s4'); await tab.setValue('#done-date', '2026-12-20'); await tab.tap('#save');
    await tab.until(`document.getElementById('detail-message').textContent.includes('ileride olamaz')`);
    await tab.setValue('#done-date', '2025-07-03'); await tab.shot('27-bitirme-tarihi.png'); await save();
    t.ok((await done('s4')).startsWith('2025-07-03'), 'elle yazılan tarih saklanır');
    t.eq(await order(), ['Zodiac', 'Alien', 'İklimler', 'Çağrı'], 'sıralama yeni tarihe bakar');
    await open('s1'); await save(); t.eq(await done('s1'), '2026-12-01T09:00:00.000Z', 'dokunulmayan tarihin saati korunur');
    await open('s2'); t.ok(!await tab.visible('#done-field'), 'bitmemiş eserde alan yok');
    await tab.tap('#new-status [data-status="done"]'); t.eq(await tab.ev(`document.getElementById('done-date').value`), today, 'bitirince bugün gelir');
    await tab.tap('#new-status [data-status="todo"]'); t.ok(!await tab.visible('#done-field'), 'geri alınca alan gider');
    await save(); t.eq(await done('s2'), null, 'bitmemişte tarih yok');
    await tab.openApp(); await tab.tap('#library-tab');
    t.eq(await order(), ['Zodiac', 'Alien', 'İklimler', 'Çağrı'], 'seçim hatırlanır');
    await tab.shot('27-kutuphane-sirali.png');
    await tab.tap('.sort-chip'); await tab.until(`document.getElementById('sort-dialog').open`);
    await tab.shot('27-sirala.png'); await tab.audit('sirala');
    await tab.ev(`document.getElementById('sort-dialog').close()`);
    await tab.tap(S.archiveTab); t.ok(!await tab.visible('.sort-chip'), 'Notlar sırası değişmez');
  });
});

await scenario(28, 'Ayarlar sayfası', async t => {
  await withTab({ origin }, async tab => {
    await tab.seed(mainSeed());
    await tab.openApp();
    await tab.tap(S.archiveTab);
    await tab.tap('#menu-toggle');
    t.eq(await tab.texts('#archive-menu button'), ['Rutinler', 'Hatırlatıcılar', 'Ayarlar'], 'menüde yalnız üç iş');
    await tab.tap('#settings-menu');
    await tab.until(`!document.getElementById('settings').hidden && document.getElementById('home').hidden`);
    await tab.until(`!document.querySelector('#sync-connect').disabled`);
    await tab.shot('28-ayarlar.png'); await tab.audit('ayarlar');
    await tab.send('DOM.enable');
    const file = path.join(scratch, 'notita-e2e-ayarlar.json');
    await writeFile(file, '{}');
    const { root } = await tab.send('DOM.getDocument', { depth: 1 });
    const { nodeId } = await tab.send('DOM.querySelector', { nodeId: root.nodeId, selector: '#import-file' });
    await tab.send('DOM.setFileInputFiles', { files: [file], nodeId });
    await tab.until(`document.getElementById('settings-message').textContent.includes('Geçersiz')`);
    t.ok(await tab.visible('#settings-message'), 'ileti ayarlarda görünür');
    await tab.openApp();
    t.ok(await tab.visible('#settings'), 'yenilenince ayarlarda kalır');
    // Profil: ad Bugün cümlesinde, fotoğraf köşede; ikisi de kalıcı
    await tab.setValue('#profile-name', '  Arda ');
    const photo = path.join(repo, 'icons', 'icon-512.png');
    const doc = (await tab.send('DOM.getDocument', { depth: 1 })).root;
    const pick = await tab.send('DOM.querySelector', { nodeId: doc.nodeId, selector: '#profile-file' });
    await tab.send('DOM.setFileInputFiles', { files: [photo], nodeId: pick.nodeId });
    await tab.until(`document.querySelector('#profile-photo img')?.naturalWidth === 192`);
    await tab.shot('28-profil.png'); await tab.audit('profil');
    await tab.tap('#theme-toggle'); await tab.shot('28-ayarlar-koyu.png');
    await tab.tap('#settings-back');
    await tab.until(`document.getElementById('settings').hidden && !document.getElementById('home').hidden`);
    t.eq(await tab.ev(`document.getElementById('home').dataset.tab`), 'archive', 'geldiği sekmeye döner');
    t.ok(!await tab.visible('#profile-open'), 'fotoğraf öteki sekmelerde yer kaplamaz');
    await tab.openApp(); await tab.tap(S.todayTab);
    t.ok((await tab.q('#day-line')).startsWith('Arda, '), 'Bugün adıyla seslenir: ' + await tab.q('#day-line'));
    await tab.shot('28-bugun-profil.png'); await tab.audit('bugun-profil');
    await tab.tap('#profile-open'); await tab.until(`!document.getElementById('settings').hidden`);
    await tab.tap('#profile-clear'); t.ok(!await tab.visible('#profile-photo img'), 'fotoğraf kalkar');
  });
});

await scenario(29, 'Eklenen eser her sıralama ve süzgeçte görünür; ortak listede ortalama puan', async t => {
  const worker = path.join(repo, 'arkadas');
  if (!existsSync(path.join(worker, 'node_modules', 'miniflare'))) return { skip: 'arkadas klasöründe npm install yapılmamış' };
  const { startLocal } = await import(new URL('../../arkadas/test/sunucu.mjs', import.meta.url).href);
  const setup = 'KURULUMDENEMEKODU1234';
  const local = await startLocal({ origins: origin, setup });
  // İkinci kişi tarayıcısız, doğrudan sunucuyla konuşur.
  const deniz = async (method, route, body, token) => (await fetch(local.url + route, { method, headers: { 'Content-Type': 'application/json', ...(token && { Authorization: 'Bearer ' + token }) }, ...(body && { body: JSON.stringify(body) }) })).json();
  try {
    await withTab({ origin }, async tab => {
      const at = i => new Date(Date.UTC(2026, 10, 1, 9, i)).toISOString();
      const many = Array.from({ length: 40 }, (_, i) => N('m' + i, { createdAt: at(i), title: 'Eser ' + i, kind: 'film', status: 'done', score: 50 + i, doneAt: at(i) }));
      await tab.seed({ groups: [], routines: [], checks: [], notes: many });
      await tab.ev(`localStorage.setItem('notita.friends.server', ${JSON.stringify(local.url)})`);
      await tab.openApp();
      await tab.tap('#library-tab');
      const by = async key => { await tab.tap('.sort-chip'); await tab.tap(`[data-sort="${key}"]`); await tab.settle(80); };
      const enter = async () => { for (const type of ['rawKeyDown', 'keyUp']) await tab.send('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 }); await tab.settle(150); };
      const onView = (area, title) => tab.ev(`(() => { const card = [...document.querySelectorAll('${area} .card-title')].find(n => n.textContent === ${JSON.stringify(title)});
        if (!card) return 'yok'; const r = card.getBoundingClientRect(), f = document.querySelector('${area}').getBoundingClientRect(); return r.top >= f.top && r.top < f.bottom ? 'görünür' : 'ekran dışı'; })()`);
      await by('score');
      await tab.add('Yeni bir');
      t.eq(await onView('#feed', 'Yeni bir'), 'görünür', 'puana göre sıralıyken eklenen eser');
      await tab.tap('.status-chip'); await tab.tap('.status-chip'); await tab.settle(100);
      t.eq(await tab.ev(`document.querySelectorAll('#feed .card').length > 0 && ![...document.querySelectorAll('#feed .card-title')].some(n => n.textContent === 'Yeni bir')`), true, 'durum süzgeci: izlenenler');
      await tab.add('Yeni iki');
      t.eq(await onView('#feed', 'Yeni iki'), 'görünür', 'izlenenler süzülüyken eklenen eser');
      t.eq((await tab.dump()).stores.notes.rows.filter(n => n.title.startsWith('Yeni')).length, 2, 'ikisi de kayıtlı');

      await tab.ev(`import('/js/friends-sync.js?v=51').then(m => m.join({ code: '${setup}', name: 'Arda' }))`);
      const code = await tab.ev(`import('/js/friends-sync.js?v=51').then(m => m.call('POST', '/code', { kind: 'friend' })).then(r => r.code)`);
      const { token, me } = await deniz('POST', '/join', { code, as: 'new', name: 'Deniz' });
      await tab.ev(`import('/js/friends-sync.js?v=51').then(async m => { await m.call('POST', '/requests/${me.id}', { accept: true }); await m.refresh(); })`);
      await deniz('PUT', '/library', { works: [{ k: 'a'.repeat(16), title: 'Eser 0', kind: 'film', status: 'done', score: 81 }], kinds: [] }, token);
      await tab.openApp(); await tab.tap('#library-tab');
      const press = (label, scope = '#friends-dialog') => tab.ev(`(() => { const b = [...document.querySelectorAll('${scope} button')].find(b => b.getClientRects().length && (b.getAttribute('aria-label') ?? b.textContent).trim().startsWith(${JSON.stringify(label)})); if (!b) throw Error('düğme yok: ' + ${JSON.stringify(label)}); b.click(); })()`);
      const closed = () => tab.until(`!document.getElementById('friends-dialog').open`);
      const metas = () => tab.texts('.friends-works .poster-meta');

      // Kurarken ortalama seçilir
      await tab.tap('#friends-open'); await tab.until(`document.getElementById('friends').innerText.includes('Yeni liste')`);
      await press('Yeni liste', '#friends');
      await tab.until(`document.getElementById('friends-list-name')`);
      await tab.type('#friends-list-name', 'Birlikte');
      t.eq(await tab.ev(`document.getElementById('friends-average')?.checked ?? 'yok'`), false, 'ortalama seçeneği var, kapalı başlar');
      await tab.tap('#friends-average'); await tab.shot('29-yeni-liste.png'); await tab.audit('ortalama-secimi');
      await press('Kaydet'); await tab.until(`document.querySelector('#shared-feed')?.innerText.includes('Liste boş')`);

      // Klavyeden gönderme eseri ekler
      const pickPanel = async () => { await tab.tap('#capture-toggle'); await tab.until(`!document.getElementById('detail').hidden`); await tab.tap('#new-pick'); await tab.until(`document.getElementById('friends-dialog').open`); };
      await pickPanel(); await tab.type('#friends-dialog input[type=search]', 'Eser 0'); await enter();
      await closed(); await tab.until(`document.querySelectorAll('.friends-works li').length === 1`);
      t.eq((await tab.texts('.friends-works .card-title')), ['Eser 0'], 'Enter kütüphanemdeki eseri ekler');
      await tab.until(`document.querySelector('.friends-works .poster-meta')?.textContent.includes('Deniz')`);
      t.eq(await metas(), ['Ortalama 65.5 · Sen 50 · Deniz 81'], 'ortalama kartta');
      await pickPanel(); await tab.type('#friends-dialog input[type=search]', 'Listeye yeni'); await enter();
      await closed(); await tab.until(`document.querySelectorAll('.friends-works li').length === 2`);
      t.eq(await onView('#shared-feed', 'Listeye yeni'), 'görünür', 'puansız yeni eser listede görünür');
      t.eq((await tab.texts('.friends-works .card-title'))[0], 'Listeye yeni', 'yeni eser başta');
      await tab.ev(`document.querySelector('.friends-works [aria-label^="Eser 0"]').click()`);
      await tab.until(`!document.getElementById('detail').hidden && document.querySelector('.friends-average')?.textContent.includes('65.5')`);
      await tab.shot('29-ortalama.png'); await tab.audit('ortalama-sayfa');
      await tab.tap('#back'); await tab.until(`document.getElementById('detail').hidden && document.querySelector('.friends-works li')`);

      // Sonradan kapatılıp açılır
      const toggle = async () => { await press('Listeyi düzenle', '#shared-feed'); await tab.until(`document.getElementById('friends-average')`); await tab.tap('#friends-average'); await press('Kaydet'); await closed(); await tab.settle(80); };
      await toggle(); t.ok((await metas()).includes('Sen 50 · Deniz 81'), 'kapatınca ortalama gider: ' + await metas());
      t.eq((await deniz('GET', '/state', undefined, token)).lists[0].average, false, 'ayar öteki üyede de kapalı');
      await toggle(); t.ok((await metas()).includes('Ortalama 65.5 · Sen 50 · Deniz 81'), 'yeniden açılır');

      // Ekleme, süren bir yenilemeye denk gelirse de eser hemen görünür
      await tab.ev(`(() => { const real = window.fetch; let slow = true; window.fetch = async (...args) => {
        const answer = await real(...args); if (slow && String(args[0]).endsWith('/state')) { slow = false; await new Promise(r => setTimeout(r, 2500)); } return answer; }; })()`);
      await tab.ev(`void import('/js/friends-sync.js?v=51').then(m => m.refresh())`); await delay(400);
      await pickPanel(); await tab.type('#friends-dialog input[type=search]', 'Yarışan eser'); await enter();
      await closed();
      t.eq(await onView('#shared-feed', 'Yarışan eser'), 'görünür', 'yenileme sürerken eklenen eser');

      // Yeni eser sayfası: listeden açılınca hedef o liste, kütüphanem de seçilebilir
      const pressed = selector => tab.ev(`document.querySelector('${selector}')?.getAttribute('aria-pressed') ?? null`);
      const listId = await tab.ev(`document.querySelector('#shared-lists [data-list]').dataset.list`);
      await tab.tap('#capture-toggle'); await tab.until(`!document.getElementById('detail').hidden`);
      t.eq([await tab.q('#new-heading'), await pressed('[data-target="me"]'), await pressed(`[data-target="${listId}"]`)], ['Yeni eser', 'false', 'true'], 'listeden açılan sayfa');
      t.ok(!await tab.visible('#media') && await tab.visible('#new-remark'), 'yalnız liste seçiliyken puan yok, liste notu var');
      await tab.shot('30-yeni-eser-liste.png'); await tab.audit('yeni-eser-liste');
      await tab.type('#title', 'İkisine birden'); await tab.type('#new-remark', 'Birlikte izleyelim');
      await tab.tap('#kinds [data-kind="dizi"]'); await tab.tap('[data-target="me"]');
      await tab.tap('#new-status [data-status="done"]'); await tab.setValue('#score', '88');
      await tab.shot('30-yeni-eser-ikisi.png'); await tab.audit('yeni-eser-ikisi');
      await tab.tap('#change-cover'); await tab.until(`document.getElementById('covers-dialog').open`);
      await tab.tap('[data-cover-none]'); await tab.until(`!document.getElementById('covers-dialog').open`);
      await tab.tap('#save'); await tab.until(`document.getElementById('detail').hidden && !document.getElementById('shared-feed').hidden`);
      t.eq(await onView('#shared-feed', 'İkisine birden'), 'görünür', 'listede görünür');
      const own = (await tab.dump()).stores.notes.rows.find(n => n.title === 'İkisine birden');
      t.eq([own?.kind, own?.status, own?.score, own?.cover], ['dizi', 'done', 88, 'none'], 'kütüphanemde türü, durumu, puanı, kapağı');
      const shared = (await deniz('GET', '/state', undefined, token)).lists[0].items.find(i => i.title === 'İkisine birden');
      t.eq([shared?.kind, shared?.cover, shared?.remarks[0]?.text], ['dizi', 'none', 'Birlikte izleyelim'], 'arkadaşımda türü, kapağı ve notum');
      // Yalnız listeye eklenen eser kütüphaneme girmez; yarım kalan yazı geri gelir
      await tab.tap('#capture-toggle'); await tab.until(`!document.getElementById('detail').hidden`);
      await tab.type('#title', 'Yalnız listeye'); await tab.settle(450);
      await tab.tap('#back'); await tab.until(`document.getElementById('detail').hidden`);
      await tab.tap('#capture-toggle'); await tab.until(`!document.getElementById('detail').hidden`);
      t.eq(await tab.ev(`document.getElementById('title').value`), 'Yalnız listeye', 'yarım kalan yazı geri gelir');
      await tab.tap('#save'); await tab.until(`document.getElementById('detail').hidden`);
      t.eq(await onView('#shared-feed', 'Yalnız listeye'), 'görünür', 'listeye eklendi');
      t.ok(!(await tab.dump()).stores.notes.rows.some(n => n.title === 'Yalnız listeye'), 'kütüphaneme girmedi');
      await tab.tap('#capture-toggle'); await tab.until(`!document.getElementById('detail').hidden`);
      t.eq(await tab.ev(`document.getElementById('title').value`), '', 'eklendikten sonra sayfa boş açılır');
      await tab.tap('#save'); t.ok((await tab.q('#detail-message')).includes('Eserin adını yaz'), 'boş ad uyarır');
      await tab.tap('#back'); await tab.until(`document.getElementById('detail').hidden`);
    });
  } finally { await local.stop(); }
});

await scenario(30, 'Yeni kayıt sayfası: her sekmenin kendi alanları', async t => {
  await withTab({ origin }, async tab => {
    await tab.seed(mainSeed());
    await tab.openApp();
    const open = async () => { await tab.tap('#capture-toggle'); await tab.until(`!document.getElementById('detail').hidden`); await tab.settle(100); };
    const shown = async () => { const out = []; for (const id of ['title', 'kind-row', 'work-cover', 'new-status', 'score', 'url', 'note-date', 'event-start', 'note-group-value', 'note-task', 'new-target', 'delete', 'duplicate']) if (await tab.visible('#' + id)) out.push(id); return out; };
    const row = async title => (await tab.dump()).stores.notes.rows.find(n => n.title === title);
    // Bugün: plan
    await open();
    t.eq([await tab.q('#new-heading'), await tab.q('#save'), await tab.ev(`document.activeElement.id`)], ['Yeni plan', 'Ekle', 'title'], 'Bugün başlığı');
    t.eq(await shown(), ['title', 'note-date', 'event-start', 'note-group-value', 'note-task'], 'planın alanları');
    t.eq(await tab.ev(`document.getElementById('note-date').value`), today, 'gün hazır');
    await tab.shot('30-yeni-plan.png'); await tab.audit('yeni-plan');
    await tab.type('#title', 'yarın 15:00 dişçi');
    await tab.until(`!document.getElementById('new-quick').hidden`);
    await tab.shot('30-yeni-plan-oneri.png');
    await tab.tap('#new-quick'); await tab.tap('#save'); await tab.until(`document.getElementById('detail').hidden`);
    t.eq((({ date, event }) => [date, event])(await row('dişçi')), ['2026-12-14', { start: '15:00', end: '16:00' }], 'yazılan gün ve saat alanlara geçti');
    // Notlar
    await tab.tap('#archive-tab'); await open();
    t.eq(await tab.q('#new-heading'), 'Yeni not', 'Notlar başlığı');
    t.eq(await shown(), ['title', 'kind-row', 'url'], 'notun alanları');
    await tab.shot('30-yeni-not.png'); await tab.audit('yeni-not');
    await tab.type('#text', 'Yalnız metin yazdım'); await tab.tap('#save'); await tab.until(`document.getElementById('detail').hidden`);
    t.eq((({ kind, date }) => [kind, date])(await row('Yalnız metin yazdım')), ['not', null], 'not eklendi');
    // Kütüphane
    await tab.tap('#library-tab'); await open();
    t.eq(await shown(), ['title', 'kind-row', 'work-cover', 'new-status', 'score'], 'eserin alanları');
    await tab.type('#title', 'Izlenen film'.replace('I', 'İ')); await tab.settle(80);
    t.ok((await tab.q('#new-hint')).includes('zaten var'), 'aynı eser uyarısı');
    await tab.setValue('#title', 'Dune'); await tab.tap('#kinds [data-kind="kitap"]');
    t.eq(await tab.texts('#new-status .chip'), ['Okunacak', 'Okundu'], 'durum adları türe uyar');
    await tab.shot('30-yeni-eser.png'); await tab.audit('yeni-eser');
    await tab.tap('#save'); await tab.until(`document.getElementById('detail').hidden`);
    t.eq((await tab.texts('#feed .card-title'))[0], 'Dune', 'eklenen eser başta');
    // Var olan kaydın sayfası değişmedi
    await tab.tap('#feed .card'); await tab.until(`!document.getElementById('detail').hidden`);
    t.eq([await tab.q('#save'), await tab.visible('#delete'), await tab.visible('#url'), await tab.visible('#new-status')], ['Kaydet', true, true, true], 'düzenleme sayfası aynı');
    await tab.tap('#back'); await tab.until(`document.getElementById('detail').hidden`);
    // Takvim: seçili gün, hızlı satırdan ayrıntıya
    await tab.tap(S.calTab); await tab.until(`document.querySelectorAll('#calendar-grid .calendar-cell').length === 42`);
    await tab.tap(S.cell('2026-12-16')); await open();
    t.eq(await tab.ev(`document.getElementById('note-date').value`), '2026-12-16', 'seçili gün');
    await tab.tap('#back'); await tab.until(`document.getElementById('detail').hidden`);
    await tab.tap('#calendar-add-note'); await tab.type('#capture-text', 'Uzun iş'); await tab.tap('#capture-more');
    await tab.until(`!document.getElementById('detail').hidden`);
    t.eq([await tab.ev(`document.getElementById('title').value`), await tab.ev(`document.getElementById('note-date').value`)], ['Uzun iş', '2026-12-16'], 'yazılan ayrıntılı sayfaya geçer');
  });
});

await scenario(31, 'Sitede kalıcı Google bağlantısı: bir kez girilir, izin arkada yenilenir', async t => {
  const calls = [];
  const live = new Set();
  let count = 0, drive = null, version = 0, down = false;
  const reply = (tab, requestId, body, status = 200) => tab.send('Fetch.fulfillRequest', { requestId, responseCode: status, responseHeaders: [
    { name: 'Content-Type', value: 'application/json' }, { name: 'Access-Control-Allow-Origin', value: '*' },
    { name: 'Access-Control-Allow-Headers', value: 'authorization,content-type,if-match' }, { name: 'Access-Control-Allow-Methods', value: 'GET,POST,PATCH,DELETE' }],
    body: Buffer.from(JSON.stringify(body)).toString('base64') });
  expectedErrors.push(/status of (401|503)/);
  const opts = { origin, fetchPatterns: [{ urlPattern: 'http://localhost:9/*' }, { urlPattern: 'https://www.googleapis.com/*' }, { urlPattern: 'https://accounts.google.com/*' }],
    fetchHandler: async ({ requestId, request }, tab) => {
      const url = new URL(request.url);
      if (request.method === 'OPTIONS') return reply(tab, requestId, {});
      const auth = (request.headers.Authorization ?? '').slice(7);
      calls.push(`${request.method} ${url.host}${url.pathname}`);
      if (url.host === 'localhost:9') {
        if (down) return reply(tab, requestId, { error: 'google' }, 503);
        if (url.pathname === '/site/giris') { const { code, verifier } = JSON.parse(request.postData); if (code !== 'kod' || verifier.length < 43) return reply(tab, requestId, {}, 400);
          live.add('oturum'); return reply(tab, requestId, { key: 'oturum', token: 'izin' + ++count, expiresIn: 3600, email: 'a@example.com' }); }
        if (request.method === 'DELETE') { live.delete(auth); return reply(tab, requestId, { ok: true }); }
        return live.has(auth) ? reply(tab, requestId, { token: 'izin' + ++count, expiresIn: 3600 }) : reply(tab, requestId, { error: 'oturum' }, 401);
      }
      if (auth !== 'izin' + count) return reply(tab, requestId, {}, 401);
      if (url.searchParams.get('q')?.includes('profil')) return reply(tab, requestId, { files: [] });
      const meta = { id: 'd', version: String(version), modifiedTime: '2026-12-01T00:00:00.000Z' };
      if (request.method === 'GET') return reply(tab, requestId, url.searchParams.get('alt') === 'media' ? drive : { files: drive ? [meta] : [] });
      const lines = request.postData.split('\r\n').filter(line => line.startsWith('{'));
      drive = JSON.parse(lines.at(-1)); version++;
      return reply(tab, requestId, { ...meta, version: String(version) });
    } };
  await withTab(opts, async tab => {
    await tab.goto(origin + '/css/style.css');
    await tab.ev(`localStorage.setItem('notita.sync.server', 'http://localhost:9'); localStorage.setItem('notita.sync', JSON.stringify({ backedUp: true }))`);
    // Yenilenen sayfa Ayarlar'da açılabilir
    const settings = async () => { if (!await tab.visible('#settings')) await tab.settings(); };
    const status = text => tab.until(`document.getElementById('sync-status').textContent.includes(${JSON.stringify(text)})`, 8000, 'durum: ' + text);
    // Google penceresi: adresi okur, baglayici.html gibi kodu yollar
    const popup = (code = 'code=kod') => tab.ev(`window.__open = 0; window.open = () => { window.__open++; const w = { closed: false, location: { set href(value) { window.__google = value; const state = new URL(value).searchParams.get('state');
      setTimeout(() => { const c = new BroadcastChannel('notita-giris'); c.postMessage('?code=yanlis&state=site.baska'); c.postMessage('?${code}&state=' + encodeURIComponent(state)); c.close(); w.closed = true; }, 50); } } }; return w; }`);
    await tab.openApp(); await settings(); await tab.until(`!document.getElementById('sync-connect').disabled`);
    await popup('error=access_denied'); await tab.tap('#sync-connect'); await status('Yeniden bağlan');
    t.ok(!await tab.ev(`localStorage.getItem('notita.sync.session')`), 'vazgeçilince oturum yok');
    await popup(); await tab.tap('#sync-connect'); await status('Eşitlendi');
    const google = new URL(await tab.ev('window.__google'));
    t.eq(['access_type', 'code_challenge_method', 'response_type', 'redirect_uri'].map(key => google.searchParams.get(key)), ['offline', 'S256', 'code', 'https://huseyintanriver409-lab.github.io/notita/baglayici.html'], 'Google adresi');
    t.ok(!calls.some(call => call.includes('accounts.google.com')), 'eski Google betiği yüklenmez');
    // Yeni sekme gibi: anahtar yok, oturum var; pencere açılmadan bağlanır
    await tab.ev(`sessionStorage.removeItem('notita.sync.token')`); await tab.openApp(); await popup(); await settings();
    await tab.tap('#sync-now'); await status('Eşitlendi');
    t.eq([await tab.ev('window.__open'), count], [0, 2], 'izin arkada yenilendi');
    // Drive anahtarı reddederse bir kez yenilenir
    count++; await tab.tap('#sync-now'); await tab.settle(400); await status('Eşitlendi');
    t.eq([await tab.ev('window.__open'), count], [0, 4], 'eskimiş anahtar yenilendi');
    // Sunucu geçici kapalıysa oturum silinmez
    down = true; await tab.ev(`sessionStorage.removeItem('notita.sync.token')`); await tab.openApp(); await settings(); await status('Çevrimdışı');
    t.eq(await tab.ev(`localStorage.getItem('notita.sync.session')`), 'oturum', 'arızada oturum durur');
    down = false; await tab.tap('#sync-now'); await status('Eşitlendi');
    // Oturum bitince nokta çıkar
    live.clear(); await tab.ev(`sessionStorage.removeItem('notita.sync.token')`); await tab.openApp();
    await tab.until(`document.getElementById('menu-toggle').classList.contains('has-dot')`, 8000, 'uyarı noktası');
    await popup(); await settings(); await tab.tap('#sync-connect'); await status('Eşitlendi');
    t.ok(!await tab.ev(`document.getElementById('menu-toggle').classList.contains('has-dot')`), 'bağlanınca nokta kalkar');
    await tab.tap('#sync-off'); await tab.settle(200);
    t.eq([await tab.ev(`localStorage.getItem('notita.sync.session')`), live.size], [null, 0], 'kapatınca oturum iki yerden silinir');
  });
});

await scenario(9, 'Yakalanmamış sayfa/konsol hatası yok', async t => {
  t.ok(pageErrors.length === 0, `${pageErrors.length} hata: ` + pageErrors.slice(0, 5).join(' || '));
  t.info(`${results.length} senaryo boyunca`);
});

// ---------------------------------------------------------------- özet
await new Promise(resolve => server.close(resolve));
const pad = (s, n) => String(s).padEnd(n);
console.log('\n| # | Senaryo | Sonuç | Ayrıntı |\n|---|---|---|---|');
for (const r of results) console.log(`| ${r.id} | ${r.name} | ${r.status} | ${r.why.replace(/\|/g, '\\|').slice(0, 600)} |`);
const fails = results.filter(r => r.status === 'FAIL').length;
console.log(`\nÖzet: ${results.filter(r => r.status === 'PASS').length} PASS, ${fails} FAIL, ${results.filter(r => r.status === 'SKIP').length} SKIP`);
if (visual.length) { console.log('\nGörsel denetim uyarıları:'); for (const v of [...new Set(visual)]) console.log(' - ' + v); }
if (screenshots.length) { console.log('\nEkran görüntüleri:'); for (const s of screenshots) console.log(' ' + s); }
if (pageErrors.length) { console.log('\nSayfa hataları:'); for (const e of [...new Set(pageErrors)]) console.log(' ' + e); }
process.exitCode = fails ? 1 : 0;

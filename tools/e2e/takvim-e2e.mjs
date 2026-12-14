// Notita takvim / hatırlatıcı / geçmişte bugün / rutin / Google Takvim uçtan uca testi.
// Node 22+, paket yok. Çalıştır: node tools/e2e/takvim-e2e.mjs
// Ortam: E2E_SCRATCH (çıktı klasörü), E2E_FONTS=1 (Google Fonts'u gerçekten yükle), E2E_CLICK=1 (dokunma yerine el.click()),
//        E2E_ONLY=1,4,8 (yalnız bu senaryolar).
import { spawn, execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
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
  calAdd: '#calendar-add', calDate: '#calendar-date', calItems: '#calendar-items', calNotes: '#calendar-notes',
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
  async settle(ms = 60) {
    await this.ev(`new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, ${ms}))))`);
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
    if (!section.querySelector('li')) out.push('boş bölüm görünüyor: ' + (section.querySelector('h2')?.textContent ?? section.id));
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
    '#due-reminders .compact-body', '.event-row .compact-body', '.reminder-snooze', '.bottom-nav button', '#anniversaries .compact-body', '.today-section .eyebrow',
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
    await tab.send('Network.setBlockedURLs', { urls: useFonts ? ['https://accounts.google.com/*']
      : ['https://fonts.googleapis.com/*', 'https://fonts.gstatic.com/*', 'https://accounts.google.com/*'] });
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
const dotsOf = (tab, day) => tab.ev(`[...document.querySelectorAll(${JSON.stringify(S.cell(day) + ' .calendar-dot')})].map(d => d.className.replace('calendar-dot ', ''))`);
const noteById = (dump, id) => dump.stores.notes.rows.find(n => n.id === id);

// ---------------------------------------------------------------- ana akış
await mkdir(shotsDir, { recursive: true });
if (!binaries.length) throw Error('Chrome / Edge bulunamadı');
await prepareOld();
const { server, origin } = await startServer();
console.error('Sunucu', origin, '| eski sürüm', oldDir);

// 1 ---------------------------------------------------------------- v3 -> v4 yükseltme
await scenario(1, 'v3→v4 yükseltme (gerçek v3 verisi)', async t => {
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
    t.eq(dump.version, 4, 'yeni uygulama IndexedDB sürümü');
    t.eq([dump.stores.notes.rows.length, dump.stores.routines.rows.length, dump.stores.checks.rows.length, dump.stores.groups.rows.length],
      [5, 1, 3, 2], 'yükseltme sonrası kayıt sayıları');
    for (const idx of ['createdAt', 'doneAt', 'remindAt']) t.ok(dump.stores.notes.indexes.includes(idx), `notes.${idx} indeksi yok`);
    t.ok('gcal' in dump.stores && dump.stores.gcal.keyPath === 'key', 'gcal deposu (keyPath key) yok');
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
    // Arayüz: arşivde 5 kart, takvimde done not oluşturma gününde, tarihli not kendi gününde
    await tab.tap(S.archiveTab);
    t.eq(await tab.count('#notes .card'), 5, 'arşivde kart sayısı');
    await tab.tap(S.calTab);
    await tab.until(`document.querySelectorAll('#calendar-grid .calendar-cell').length === 42`);
    await tab.tap(S.cell('2026-12-09'));
    t.ok((await tab.texts(S.calNotes + ' .card-title')).includes('Tarihli eski not'), 'tarihli eski not 9 Aralık gününde görünmeli');
    await tab.tap(S.calPrev);
    await tab.tap(S.cell('2026-11-10'));
    t.ok((await tab.texts(S.calNotes + ' .card-title')).includes('Eski izlendi film'), 'doneAt’i olmayan eski izlendi notu oluşturma gününde (10 Kasım) görünmeli');
    await tab.tap(S.todayTab);
    await tab.until(`!document.getElementById('today').hidden`);
    t.ok((await tab.texts('#today-routines .routine-label')).includes('Yürüyüş'), 'rutin Bugün’de görünmeli');
    t.info('v3: 5 not/1 rutin/3 tik/2 grup korundu; sürüm 3→4');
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
    await tab.tap(S.calMonth);
    t.eq(await monthLabel(tab), 'Aralık 2026', 'başlığa dokununca bugüne dönüş');
    t.eq(await tab.ev(`document.querySelector('#calendar-grid [aria-pressed="true"]').dataset.day`), today, 'dönüşte bugün seçili');
    // noktalar
    t.eq(await dotsOf(tab, '2026-12-05'), ['dot-notes', 'dot-checks', 'dot-reminders'], '5 Aralık noktaları (not, rutin, hatırlatıcı)');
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
    t.ok(items.some(x => x.includes('14:00') && x.includes('Randevu')), '5 Aralık hatırlatıcı satırı (saat · başlık): ' + JSON.stringify(items));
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
    t.ok((await tab.texts(S.calNotes + ' .card-title')).includes('Tarihli not'), '9 Aralık: Tarihli not');
    // kart dokununca ayrıntı
    await tab.tap(S.calNotes + ' .card');
    await tab.until(`!document.getElementById('detail').hidden`);
    t.eq(await tab.q('#title', 'value'), 'Tarihli not', 'karta dokununca ayrıntı');
    await tab.ev('history.back()');
    await tab.until(`document.getElementById('detail').hidden && !document.getElementById('home').hidden`);
    t.eq(await tab.ev(`document.getElementById('home').dataset.tab`), 'calendar', 'geri dönünce takvim sekmesi');
    // kaydırma (swipe)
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
    await tab.until(`[...document.querySelectorAll('#calendar-notes .card-title')].some(e => e.textContent === 'Takvimden eklenen not')`, 8000, 'yeni not günün listesinde');
    let dump = await tab.dump();
    const added = dump.stores.notes.rows.find(n => n.title === 'Takvimden eklenen not');
    t.eq(added?.date, '2026-12-03', 'kayıtın date alanı');
    t.ok(added?.createdAt === new Date(epoch).toISOString(), 'createdAt bugünün saatinde kalmalı (gün date alanıyla taşınır): ' + added?.createdAt);
    t.ok((await dotsOf(tab, '2026-12-03')).includes('dot-notes'), '3 Aralık hücresinde not noktası');
    // bugüne ekleme: date boş
    await tab.tap(S.calMonth);
    await tab.tap(S.calAdd);
    await tab.type('#capture-text', 'Bugüne eklenen not');
    await tab.tap('#send');
    await tab.until(`[...document.querySelectorAll('#calendar-notes .card-title')].some(e => e.textContent === 'Bugüne eklenen not')`, 8000, 'bugünün listesinde');
    dump = await tab.dump();
    t.eq(dump.stores.notes.rows.find(n => n.title === 'Bugüne eklenen not')?.date ?? null, null, 'bugün için date boş kalmalı');
    // Açık form gece yarısında seçili günle birlikte ilerler.
    await tab.tap(S.calAdd);
    await tab.type('#capture-text', 'Gece yarısından sonra');
    await tab.ev("window.__advanceDay(); document.dispatchEvent(new Event('visibilitychange'))");
    await tab.tap('#send');
    await tab.until("document.querySelector('#calendar-date').dateTime === '2026-12-14' && [...document.querySelectorAll('#calendar-notes .card-title')].some(e => e.textContent === 'Gece yarısından sonra')");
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
    const setReminder = async (id, date, time) => {
      await tab.tap(S.archiveTab);
      await tab.tap(`#notes .card[data-id="${id}"]`);
      await tab.until(`!document.getElementById('detail').hidden`);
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
    t.ok((await dotsOf(tab, '2026-12-14')).includes('dot-reminders'), 'yarının hücresinde hatırlatıcı noktası');
    await tab.tap(S.cell('2026-12-14'));
    t.ok((await tab.texts(S.calItems + ' li')).some(x => x.includes('09:00') && x.includes('Bugünkü not')), 'yarının listesinde hatırlatıcı satırı');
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
    await tab.ev("import('./js/routines.js?v=12').then(() => true)");
    t.eq(await tab.ev('history.state.notitaTab'), 'archive', 'geç yükleme Arşiv rotasını korur');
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
    await tab.tap('#menu-toggle');
    await tab.tap('#theme-toggle');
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

// 8 ---------------------------------------------------------------- Google Takvim (sahte)
function googleItems(url) {
  const page2 = url.searchParams.get('pageToken') === 'page-2';
  const first = [
    { summary: 'Tüm gün tatil', start: { date: today }, end: { date: '2026-12-14' } },
    { summary: 'Toplantı <b>kalın</b>', start: { dateTime: '2026-12-13T15:30:00+03:00' }, end: { dateTime: '2026-12-13T16:30:00+03:00' } },
    { summary: 'İptal edilen', status: 'cancelled', start: { date: today }, end: { date: '2026-12-14' } },
  ];
  const second = [
    { summary: 'Konferans', start: { date: '2026-12-16' }, end: { date: '2026-12-19' } },
    { summary: 'Gece nöbeti', start: { dateTime: '2026-12-20T22:00:00+03:00' }, end: { dateTime: '2026-12-21T02:00:00+03:00' } },
  ];
  return page2 ? { items: second } : { items: first, nextPageToken: 'page-2' };
}
const fakeGis = `(() => {
  const state = window.__gis = { inits: [], requests: [], revoked: [] };
  window.google = { accounts: { oauth2: {
    initTokenClient(cfg) {
      state.inits.push({ client_id: cfg.client_id, scope: cfg.scope });
      return { requestAccessToken(opts) {
        state.requests.push(opts ?? {});
        setTimeout(() => cfg.callback({ access_token: 'fake-token-123', expires_in: 3600, scope: cfg.scope, token_type: 'Bearer' }), 0);
      } };
    },
    revoke(token, done) { state.revoked.push(token); if (done) done({ successful: true }); },
  } } };
})()`;
await scenario(8, 'Google Takvim (sahte GIS + googleapis)', async t => {
  const hits = [];
  const handler = async (p, tab) => {
    const { request } = p;
    const url = new URL(request.url);
    const cors = [{ name: 'Access-Control-Allow-Origin', value: origin }, { name: 'Access-Control-Allow-Headers', value: 'authorization' },
      { name: 'Access-Control-Allow-Methods', value: 'GET' }];
    if (request.method === 'OPTIONS') {
      hits.push({ method: 'OPTIONS', url: request.request?.url ?? request.url, preflight: true });
      await tab.send('Fetch.fulfillRequest', { requestId: p.requestId, responseCode: 204, responseHeaders: cors });
      return;
    }
    hits.push({ method: request.method, url: request.url, auth: request.headers.Authorization ?? request.headers.authorization, body: request.postData ?? null });
    await tab.send('Fetch.fulfillRequest', { requestId: p.requestId, responseCode: 200,
      responseHeaders: [...cors, { name: 'Content-Type', value: 'application/json' }],
      body: Buffer.from(JSON.stringify(googleItems(url))).toString('base64') });
  };
  await withTab({ origin, fetchHandler: handler, fetchPatterns: [{ urlPattern: '*googleapis.com/calendar/*' }] }, async tab => {
    await tab.send('Page.addScriptToEvaluateOnNewDocument', { source: fakeGis });
    await tab.seed(mainSeed({ extras: true }));
    await tab.openApp();
    t.eq(hits.length, 0, 'bağlanmadan önce googleapis isteği olmamalı');
    t.eq(await tab.ev(`localStorage.getItem('notita.gcal')`), null, 'bağlanmadan bayrak yok');
    await tab.tap('#menu-toggle');
    t.eq(await tab.ev(`document.getElementById('gcal-menu').getAttribute('aria-pressed')`), 'false', 'menü bağlı değil');
    await tab.tap('#gcal-menu');
    await tab.until(`document.querySelectorAll('#today-events .event-row').length === 2`, 10000, 'Bugün etkinlikleri');
    const ev = await tab.texts('#today-events .event-row');
    t.eq(ev, ['Tüm gün tatil', '15:30 · Toplantı <b>kalın</b>'], 'Bugün etkinlikleri (tüm gün, saatli, HTML metin olarak, iptal yok)');
    t.eq(await tab.count('#today-events b'), 0, 'etkinlik başlığında HTML enjeksiyonu yok');
    t.ok(await tab.visible(S.todayEvents), 'today-events görünür');
    t.eq(await tab.ev(`[...document.querySelectorAll('#today > *')].slice(0, 3).map(e => e.id || e.className)`),
      ['due-reminders', 'today-events', 'day-header'], 'Bugün sırası: hatırlatıcılar, Google etkinlikleri, gün başlığı');
    await tab.ev(`document.getElementById('today').scrollTop = 0`);
    await tab.shot('takvim-google-bugun.png');
    await tab.audit('takvim-google-bugun');
    t.eq(await tab.ev(`document.getElementById('gcal-menu').getAttribute('aria-pressed')`), 'true', 'menü bağlı görünümü');
    // GIS çağrıları
    const gis = await tab.ev('window.__gis');
    t.eq(gis.inits.map(i => [i.client_id, i.scope]), [['680474357315-tc6glk62rcpg0662397lnbjjmuccsa35.apps.googleusercontent.com',
      'https://www.googleapis.com/auth/calendar.events.readonly']], 'istemci kimliği ve kapsam');
    t.eq(gis.requests.map(r => r.prompt), ['consent'], 'ilk bağlanmada prompt');
    // googleapis istekleri
    const calls = hits.filter(h => !h.preflight);
    t.ok(calls.length >= 2, 'en az 2 sayfa GET beklenir: ' + calls.length);
    t.ok(calls.every(h => h.method === 'GET' && h.body === null), 'yalnız gövdesiz GET istekleri: ' + JSON.stringify(calls.map(h => h.method)));
    t.ok(hits.every(h => h.method === 'GET' || h.preflight), 'GET dışı yalnız CORS ön kontrolü (OPTIONS) olabilir');
    const u = new URL(calls[0].url);
    t.eq(u.pathname, '/calendar/v3/calendars/primary/events', 'uç nokta');
    t.eq([u.searchParams.get('singleEvents'), u.searchParams.get('orderBy'), u.searchParams.get('maxResults')], ['true', 'startTime', '2500'], 'sorgu parametreleri');
    t.ok(u.searchParams.get('timeMin') && u.searchParams.get('timeMax') && u.searchParams.get('timeMin') < u.searchParams.get('timeMax'), 'timeMin/timeMax');
    t.eq(u.searchParams.get('timeMin'), '2026-11-29T21:00:00.000Z', 'timeMin = ızgara başı (30 Kasım 00:00 yerel)');
    t.ok(calls.some(h => new URL(h.url).searchParams.get('pageToken') === 'page-2'), 'nextPageToken ile ikinci sayfa istendi');
    t.ok(calls.every(h => h.auth === 'Bearer fake-token-123'), 'Authorization başlığı Bearer');
    t.ok(!tab.requests.some(r => /accounts\.google\.com/.test(r.url)), 'sahte yüklüyken gerçek GIS betiği istenmemeli');
    // depolama: token yok
    const storage = await tab.ev(`(() => ({ local: Object.fromEntries(Object.entries(localStorage)), session: Object.fromEntries(Object.entries(sessionStorage)) }))()`);
    t.ok(!JSON.stringify(storage).includes('fake-token'), 'localStorage/sessionStorage’da token olmamalı: ' + JSON.stringify(storage));
    t.eq(storage.local['notita.gcal'], '1', 'localStorage’da yalnız bağlı bayrağı');
    const idb = await tab.dump();
    t.ok(!JSON.stringify(idb).includes('fake-token'), 'IndexedDB’de token olmamalı');
    t.ok(idb.stores.gcal.rows.some(r => r.key === 'primary:2026-12' && r.events.length === 5 - 0), 'gcal önbelleği: primary:2026-12 kaydı (5 ham etkinlik): ' + JSON.stringify(idb.stores.gcal.rows.map(r => [r.key, r.events.length])));
    // SW önbelleği
    await tab.until(`navigator.serviceWorker.ready.then(r => !!r.active)`, 10000, 'service worker');
    const cached = await tab.ev(`(async () => { const out = []; for (const k of await caches.keys()) for (const r of await (await caches.open(k)).keys()) out.push(r.url); return out; })()`);
    t.ok(cached.length > 0, 'SW önbelleği dolu olmalı');
    t.ok(!cached.some(x => /google|gstatic/.test(x)), 'SW önbelleğinde google/googleapis/gstatic yok');
    // Takvim sekmesi
    await tab.tap(S.calTab);
    await tab.until(`document.querySelectorAll('#calendar-grid .calendar-cell').length === 42`);
    for (const d of ['2026-12-13', '2026-12-16', '2026-12-17', '2026-12-18', '2026-12-20', '2026-12-21']) {
      t.ok((await dotsOf(tab, d)).includes('dot-event'), `${d} etkinlik noktası`);
    }
    t.ok(!(await dotsOf(tab, '2026-12-19')).includes('dot-event'), '19 Aralık (çok günlü tüm gün etkinliğin bitiş günü hariç) nokta yok');
    await tab.tap(S.cell('2026-12-17'));
    t.eq(await tab.texts(S.calItems + ' .event-row'), ['Konferans'], 'çok günlü etkinlik ortadaki günde');
    await tab.tap(S.cell('2026-12-21'));
    t.eq(await tab.texts(S.calItems + ' .event-row'), ['22:00 · Gece nöbeti'], 'gece yarısını aşan saatli etkinlik ikinci günde');
    await tab.tap(S.cell(today));
    t.eq(await tab.texts(S.calItems + ' .event-row'), ['Tüm gün tatil', '15:30 · Toplantı <b>kalın</b>'], 'bugünün gün listesindeki etkinlikler');
    await tab.ev(`document.getElementById('calendar').scrollTop = 0`);
    await tab.shot('takvim-google.png');
    await tab.audit('takvim-google');
    // yeniden yükle: önbellek hemen, token yok, istek yok
    const before = hits.length;
    await tab.openApp();                 // history durumu takvim sekmesini geri yükler
    await tab.tap(S.todayTab);
    await tab.until(`document.querySelectorAll('#today-events .event-row').length === 2`, 8000, 'önbellekten etkinlikler');
    t.eq(hits.length, before, 'yeniden açılışta (token yok) ağ isteği olmamalı, önbellek gösterilir');
    await tab.tap(S.calTab); // kullanıcı hareketiyle sessiz yenileme
    await tab.until(`window.__gis.requests.length === 1`, 5000, 'sessiz yenileme');
    t.eq(await tab.ev('window.__gis.requests[0].prompt'), '', 'sessiz yenilemede prompt boş');
    await tab.until(`document.getElementById('gcal-refresh').hidden`, 5000, 'token alınınca yenile ikonu gizli');
    // koparma
    await tab.tap('#menu-toggle');
    await tab.tap('#gcal-menu');
    await tab.until(`localStorage.getItem('notita.gcal') === null`, 5000, 'bayrak silinmeli');
    t.ok(tab.dialogs.some(d => d.type === 'confirm'), 'koparmadan önce onay soruldu: ' + JSON.stringify(tab.dialogs));
    await tab.until(`document.querySelectorAll('#calendar-grid .dot-event').length === 0`, 5000, 'etkinlik noktaları kaybolmalı');
    t.eq(await tab.count(S.calItems + ' .event-row'), 0, 'gün listesinde etkinlik kalmadı');
    t.eq(await tab.ev('window.__gis.revoked'), ['fake-token-123'], 'revoke çağrıldı');
    t.eq((await tab.dump()).stores.gcal.rows.length, 0, 'gcal önbelleği silindi');
    await tab.tap(S.todayTab);
    t.ok(!(await tab.visible(S.todayEvents)), 'Bugün etkinlikleri kayboldu');
    t.ok(hits.every(h => h.method === 'GET' || h.preflight), 'tüm oturumda yalnız GET');
    t.info(`googleapis: ${calls.length} GET (+${hits.filter(h => h.preflight).length} ön kontrol)`);
  });
});

// 9 ---------------------------------------------------------------- Hata denetimi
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

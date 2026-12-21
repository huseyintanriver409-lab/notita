// Node 22+, no dependencies. Run with the existing localhost server.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { parseArgs } from 'node:util';

const { values: { label, quick } } = parseArgs({ options: {
  label: { type: 'string', default: 'before' }, quick: { type: 'boolean' },
} });
if (!/^[a-z0-9][a-z0-9_-]{0,63}$/i.test(label)) throw Error('Invalid --label');
const origin = 'http://localhost:8080';
const out = fileURLToPath(new URL('./out/', import.meta.url));
const shots = path.join(out, 'shots', label);
await mkdir(shots, { recursive: true });
const binaries = [String.raw`C:\Program Files\Google\Chrome\Application\chrome.exe`,
  String.raw`C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe`].filter(existsSync);
const net = { latency: 150, downloadThroughput: 1600000 / 8, uploadThroughput: 750000 / 8,
  connectionType: 'cellular4g', offline: false };
const epoch = Date.UTC(2026, 11, 13, 9);
const ua = 'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';
const metrics = ['coldFCP','coldLCP','DCL','load','script','task','longTasks','list','nodes',
  'warmFCP','warmLCP','offlineOK','offlineFCP','searchAvg','searchMax','searchSettleAvg','searchSettleMax','filter','capture','today','idb'];
const timeout = 120000;

async function connect(url) {
  const ws = new WebSocket(url);
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => { ws.close(); reject(Error('WebSocket timeout')); }, 10000);
    ws.onopen = () => { clearTimeout(timer); resolve(); };
    ws.onerror = () => { clearTimeout(timer); reject(Error('WebSocket failed')); };
  });
  let serial = 0;
  const pending = new Map();
  ws.onmessage = ({ data }) => {
    const { id, error, result } = JSON.parse(data);
    pending.get(id)?.(error && Error(error.message), result);
  };
  ws.onclose = () => { for (const done of pending.values()) done(Error('Chrome disconnected')); };
  function send(method, params = {}) {
    return new Promise((resolve, reject) => {
      const id = ++serial;
      const done = (error, result) => {
        clearTimeout(timer);
        pending.delete(id);
        if (error) reject(Error(method + ': ' + error.message)); else resolve(result);
      };
      const timer = setTimeout(() => done(Error(method + ' timeout')), timeout);
      pending.set(id, done);
      try { ws.send(JSON.stringify({ id, method, params })); } catch (e) { done(e); }
    });
  }
  return { send, close: () => ws.close() };
}

async function browser(binary, profile, work) {
  const proc = spawn(binary, ['--headless=new','--remote-debugging-port=0',
    '--user-data-dir=' + profile,'--no-first-run','--no-default-browser-check',
    '--disable-background-networking','--disable-component-update',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost','--no-proxy-server','about:blank'],
    { windowsHide: true, stdio: ['ignore','ignore','pipe'] });
  let stderr = '', failure, cdp;
  proc.stderr.on('data', chunk => { stderr = (stderr + chunk).slice(-1600); });
  const closed = new Promise(resolve => {
    proc.on('error', e => { failure = e; resolve(); });
    proc.on('exit', resolve);
  });
  try {
    let port;
    for (let i = 0; i < 150; i++) {
      if (failure || proc.exitCode !== null) throw failure ?? Error('Chrome exit ' + proc.exitCode + ' ' + stderr);
      try { port = Number((await readFile(path.join(profile,'DevToolsActivePort'),'utf8')).split('\n')[0]); }
      catch (e) { if (!['ENOENT','EBUSY'].includes(e.code)) throw e; }
      if (port) break;
      await delay(100);
    }
    if (!port) throw Error('DevToolsActivePort unavailable ' + stderr);
    const targets = async () => (await fetch('http://127.0.0.1:' + port + '/json/list',
      { signal: AbortSignal.timeout(5000) })).json();
    cdp = await connect((await targets()).find(t => t.type === 'page').webSocketDebuggerUrl);
    await cdp.send('Network.enable');
    await work(cdp.send, targets);
  } catch (error) {
    throw Error([error.message, stderr.trim()].filter(Boolean).join('\n'));
  } finally {
    if (cdp) {
      await Promise.race([cdp.send('Browser.close').catch(() => {}), delay(2000)]);
      cdp.close();
    }
    if (proc.pid && proc.exitCode === null) {
      await Promise.race([closed, delay(750)]);
      if (proc.exitCode === null) proc.kill();
    }
    await closed;
    // Crash reporting helpers can inherit stderr and outlive the browser.
    proc.stderr.destroy();
  }
}

// Executed inside a same-origin staging document, before any app or SW load.
async function seed(n, base) {
  const db = await import('/js/db.js');
  const { kinds, mediaKinds, groupColors } = await import('/js/model.js');
  let state = 173;
  const random = limit => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return Math.floor(state / 4294967296 * limit);
  };
  const iso = offset => new Date(base + offset * 86400000).toISOString();
  const stamp = { createdAt: iso(-100), updatedAt: iso(-1) };
  const groups = Array.from({ length: n ? 20 : 0 }, (_, i) => ({ ...stamp, id: 'g'+i, scope: 'notes',
    name: ['Keşif','Çalışma','Öğrenme','Günlük'][i%4]+' '+(i+1), color: groupColors[i%groupColors.length] }));
  const routines = groups.slice(0,10).map((_, i) => ({ ...stamp, id: 'r'+i,
    name: ['Yürüyüş','Okuma','Çizim'][i%3]+' '+(i+1), days: [0,1,2,3,4,5,6] }));
  const checks = routines.flatMap(r => Array.from({ length: 90 }, (_, j) =>
    ({ routineId: r.id, date: iso(-j).slice(0,10) })).filter(() => random(8) !== 0));
  const notes = Array.from({ length: n }, (_, i) => {
    const kind = kinds[random(kinds.length)], media = mediaKinds.includes(kind);
    const title = ['Çınar altında','İstanbul gezisi','Öğle planı','Kütüphane','Göl kıyısı'][random(5)]+' · '+(i+1);
    const createdAt = new Date(base - 60000 - random(7776000000)).toISOString();
    const url = kind === 'link' ? 'https://example.org/okuma/'+i : null;
    const done = media && random(2) === 1;
    return { id: 'n'+i, title, kind, createdAt, updatedAt: createdAt, url, source: url ? 'web' : null,
      text: title+'\n'+'Hafta sonu için düşünceler ve küçük ayrıntılar. '.repeat(1+random(4))+
        ['#gezi','#kültür','#çalışma'][random(3)], groupId: random(6) ? groups[random(20)].id : null,
      status: media ? (done ? 'done' : 'todo') : null, rating: done ? 1+random(5) : null,
      review: done ? 'Özgün ve sürükleyici.' : '', date: random(12) ? null : iso(random(40)-20).slice(0,10) };
  });
  await db.mergeArchive({ notes, groups, routines, checks });
}

function instrument(base) {
  const NativeDate = Date;
  // Freeze app calendar only. performance.now(), navigation and frame clocks remain native.
  window.Date = class extends NativeDate {
    constructor(...args) { super(...(args.length ? args : [base])); }
    static now() { return base; }
  };
  history.replaceState({ notitaTab: 'archive' }, '');
  const b = window.bench = { longTasks: 0 };
  new PerformanceObserver(list => {
    for (const e of list.getEntries()) { b.lcp = e.startTime; b.lcpEl = e.element ? e.element.tagName + '.' + e.element.className + (e.element.closest('[id]') ? '#' + e.element.closest('[id]').id : '') + ' ' + Math.round(e.size) : 'none'; }
  }).observe({ type: 'largest-contentful-paint', buffered: true });
  new PerformanceObserver(list => {
    for (const e of list.getEntries()) b.longTasks += e.duration;
  }).observe({ type: 'longtask', buffered: true });
  const observer = new MutationObserver(() => {
    const feed = document.getElementById('feed');
    if (!feed || feed.hidden) return;
    if (document.querySelector('#notes .card, #empty[aria-label]:not([hidden])')) {
      b.list = performance.now();
      observer.disconnect();
    }
  });
  observer.observe(document, { childList: true, attributes: true, subtree: true });
  b.paint = () => new Promise(resolve => requestAnimationFrame(() => setTimeout(resolve, 0)));
}

// Executed inside the page before each search keystroke. Records result-list DOM churn after the input event.
function watchSettle() {
  const list = document.querySelector('#notes');
  const search = document.querySelector('#search');
  window.searchSettle?.observer.disconnect();
  const state = window.searchSettle = { t0: 0, last: 0, ver: 0, paintedVer: -1, painted: 0 };
  const mark = () => {
    const ver = ++state.ver;
    state.last = performance.now();
    requestAnimationFrame(() => setTimeout(() => {
      if (ver === state.ver) { state.paintedVer = ver; state.painted = performance.now(); }
    }, 0));
  };
  state.observer = new MutationObserver(() => mark());
  state.observer.observe(list, { childList: true, subtree: true, characterData: true });
  search.addEventListener('input', () => { state.t0 = performance.now(); mark(); }, { once: true, capture: true });
}

// Waits for ~400 ms without list DOM changes (max 3 s); returns input -> first painted frame after the last change.
const settleOf = `(async()=>{const s=window.searchSettle,end=performance.now()+3000;
  for(;;){
    if(s.paintedVer===s.ver&&performance.now()-s.last>=400)break;
    if(performance.now()>end){if(s.paintedVer===s.ver)break;throw Error('Search did not settle')}
    await new Promise(r=>setTimeout(r,50));
  }
  s.observer.disconnect();
  return s.painted-s.t0;
})()`;

async function measure(send, targets, n, rate, repeat, row) {
  const ev = async expression => {
    const { result, exceptionDetails } = await send('Runtime.evaluate',
      { expression, awaitPromise: true, returnByValue: true });
    if (exceptionDetails) throw Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value;
  };
  const until = async expression => {
    const end = Date.now()+timeout;
    do { if (await ev(expression)) return; await delay(80); } while (Date.now()<end);
    throw Error('waiting for '+expression);
  };
  const safely = async (name, fn) => {
    try { await fn(); } catch (e) { row.errors[name] = e.message; }
  };
  await send('Page.enable');
  await send('Network.setBlockedURLs', { urls: ['https://*','http://fonts.*'] });
  await send('Emulation.setDeviceMetricsOverride',{ width:412,height:915,deviceScaleFactor:2.6,mobile:true });
  await send('Emulation.setTimezoneOverride',{ timezoneId:'Europe/Istanbul' });
  await send('Network.setUserAgentOverride',{ userAgent:ua,platform:'Android' });
  await send('Page.navigate',{ url:origin+'/css/style.css' });
  await until('location.pathname === "/css/style.css" && document.readyState === "complete"');
  await ev('('+seed+')('+n+','+epoch+')');
  await send('Network.clearBrowserCache');
  await send('Page.addScriptToEvaluateOnNewDocument',{ source:'('+instrument+')('+epoch+')' });
  await send('Network.emulateNetworkConditions',net);
  await send('Emulation.setCPUThrottlingRate',{ rate });
  await send('Performance.enable');
  const counters = async () => Object.fromEntries((await send('Performance.getMetrics')).metrics.map(m=>[m.name,m.value]));
  const open = async phase => {
    const previous = await ev('performance.timeOrigin');
    const start = await counters();
    const nav = await send('Page.navigate',{ url:origin+'/' });
    if (nav.errorText) throw Error(nav.errorText);
    await until('performance.timeOrigin !== '+previous+' && document.readyState === "complete" && window.bench?.list && document.querySelector("#feed")?.getAttribute("aria-busy") === "false"');
    // Allow final archive paint and buffered observer delivery; use same horizon each run.
    await ev('bench.paint().then(bench.paint)');
    const end = await counters();
    const data = await ev(`(() => {
      const nav = performance.getEntriesByType('navigation')[0];
      if (!!document.querySelector('#notes .card') !== `+Boolean(n)+`) throw Error('Unexpected archive state');
      return { fcp:performance.getEntriesByName('first-contentful-paint')[0]?.startTime,
        lcp:bench.lcp, lcpEl:bench.lcpEl, list:bench.list, longTasks:bench.longTasks,
        dcl:nav.domContentLoadedEventEnd, load:nav.loadEventEnd,
        sw:nav.workerStart > 0, online:navigator.onLine };
    })()`);
    if (phase === 'offline') {
      if (!data.sw || data.online) throw Error('Offline SW navigation unconfirmed');
      row.offlineOK = true;
    }
    if (phase === 'recover') return;
    if (phase !== 'cold' && !data.sw) throw Error('Navigation bypassed SW');
    row[phase+'FCP'] = data.fcp ?? 'ERR';
    if (phase !== 'offline') row[phase+'LCP'] = data.lcp ?? 'ERR';
    if (phase === 'cold') row.lcpEl = data.lcpEl;
    if (phase === 'cold') {
      if (data.sw) throw Error('Unexpected warm navigation');
      Object.assign(row,{ list:data.list, longTasks:data.longTasks, DCL:data.dcl, load:data.load,
        script:1000*(end.ScriptDuration-start.ScriptDuration), task:1000*(end.TaskDuration-start.TaskDuration) });
      row.nodes = await ev('(()=>{const w=document.createTreeWalker(document,NodeFilter.SHOW_ALL);let n=1;while(w.nextNode()) n++;return n})()');
    }
  };
  await open('cold');
  await safely('serviceWorker', async () => {
    await until('!!navigator.serviceWorker.controller');
    const worker = (await targets()).find(t=>t.type==='service_worker' && t.url===origin+'/sw.js');
    if (!worker) throw Error('Missing service worker target');
    const workerCDP = await connect(worker.webSocketDebuggerUrl);
    try {
      const offline = { ...net,offline:true,downloadThroughput:0,uploadThroughput:0 };
      await workerCDP.send('Network.enable');
      // The network-first worker issues its own fetch outside the page target.
      await workerCDP.send('Network.emulateNetworkConditions',net);
      await safely('warm', () => open('warm'));
      await safely('offline', async () => {
        await workerCDP.send('Network.emulateNetworkConditions',offline);
        await send('Network.emulateNetworkConditions',offline);
        await open('offline');
      });
    } finally {
      try { await workerCDP.send('Network.emulateNetworkConditions',net); }
      finally { workerCDP.close(); await send('Network.emulateNetworkConditions',net); }
    }
  });
  if (!(await ev('!!window.bench && !!document.querySelector("#feed")'))) await open('recover');
  const shot = async name => {
    if (repeat!==0) return;
    await safely('shot-'+name, async () => {
      await ev('document.fonts.ready.then(bench.paint)');
      const { data } = await send('Page.captureScreenshot',{ format:'png' });
      await writeFile(path.join(shots,n+'-'+rate+'x-'+name+'.png'),Buffer.from(data,'base64'));
    });
  };
  const click = selector => ev('document.querySelector('+JSON.stringify(selector)+').click()');
  const timedClick = selector => ev(`(async()=>{const el=document.querySelector(`+JSON.stringify(selector)+`);
    const t=performance.now();el.click();await bench.paint();return performance.now()-t})()`);
  await shot('archive');
  await safely('idb', async () => {
    row.idb = await ev(`(async()=>{const {listNotes}=await import('/js/db.js?v=21');
      const t=performance.now();const notes=await listNotes();if(notes.length!==`+n+`) throw Error('Seed count');
      return performance.now()-t})()`);
  });
  await safely('today', async () => {
    row.today = await timedClick('#today-tab');
    await until('!document.querySelector("#today").hidden');
    await shot('today');
    await click('#archive-tab');
  });
  await safely('search', async () => {
    await click('#search-toggle');
    const samples = [], settles = [];
    for (const char of 'çın') {
      await ev('('+watchSettle+')()');
      await ev(`document.querySelector('#search').addEventListener('input',()=>{
        const t=performance.now();window.searchSample=bench.paint().then(()=>performance.now()-t)
      },{once:true,capture:true});window.searchSample=null`);
      await send('Input.insertText',{ text:char });
      const v = await ev('window.searchSample');
      if (!Number.isFinite(v)) throw Error('Missing input event');
      samples.push(v);
      const settled = await ev(settleOf);
      if (!Number.isFinite(settled)) throw Error('Search settle unmeasured');
      settles.push(settled);
    }
    row.searchAvg = samples.reduce((a,b)=>a+b,0)/samples.length;
    row.searchMax = Math.max(...samples);
    row.searchSettleAvg = settles.reduce((a,b)=>a+b,0)/settles.length;
    row.searchSettleMax = Math.max(...settles);
    await shot('search');
    await click('#search-toggle');
  });
  await safely('filter',async () => {
    const selector = n ? '#filters [data-group="g0"], #group-filters [data-group="g0"]' : '#filters [data-kind="not"]';
    row.filter = await timedClick(selector);
    await click(n ? selector : '#filters [data-kind="all"]');
  });
  await safely('capture',async () => {
    await click('#capture-toggle');
    await send('Input.insertText',{text:'Ölçüm için yeni kayıt'});
    row.capture = await ev(`new Promise((resolve,reject)=>{
      const list=document.querySelector('#notes'), send=document.querySelector('#send');
      if(send.disabled) throw Error('Capture disabled');
      const observer=new MutationObserver(()=>{
        if(list.lastElementChild?.querySelector('.card-title')?.textContent!=='Ölçüm için yeni kayıt') return;
        observer.disconnect();clearTimeout(timer);resolve(performance.now()-t);
      });
      observer.observe(list,{childList:true,subtree:true});
      const timer=setTimeout(()=>{observer.disconnect();reject(Error('Missing captured card'))},60000);
      const t=performance.now();send.click();
    })`);
  });
}

const runs = [];
let binary = binaries[0], launchError;
for (const n of [0,2000,5000]) for (const rate of [1,4]) for (let repeat=0;repeat<(quick?1:3);repeat++) {
  const row = { n,rate,repeat,errors:{}, ...Object.fromEntries(metrics.map(k=>[k,'ERR'])) };
  runs.push(row);
  if (launchError) { row.errors.launch = launchError; continue; }
  let started = false;
  for (const candidate of [...new Set([binary,...binaries])].filter(Boolean)) {
    const profile = await mkdtemp(path.join(out,'.profile-'));
    try {
      await browser(candidate,profile,async (send,targets) => {
        started = true;
        binary = candidate;
        await measure(send,targets,n,rate,repeat,row);
      });
      break;
    } catch (e) {
      row.errors[started?'scenario':path.basename(candidate)] = e.message;
      if (started) break;
    } finally {
      if (path.dirname(profile)!==path.normalize(out).replace(/[\\/]$/,'') || !path.basename(profile).startsWith('.profile-'))
        throw Error('Unexpected profile location');
      await rm(profile,{recursive:true,force:true,maxRetries:10,retryDelay:300});
    }
  }
  if (!started) launchError = row.errors.launch = Object.values(row.errors).join(' | ') || 'Chrome / Edge unavailable';
  console.error(n+' notes, CPU '+rate+'x, run '+(repeat+1), JSON.stringify(row.errors));
}
const columns = [...new Set(runs.map(r=>r.n+'/'+r.rate+'x'))];
const summary = Object.fromEntries(metrics.map(key=>[key,columns.map(col=>{
  const values = runs.filter(r=>r.n+'/'+r.rate+'x'===col).map(r=>r[key]);
  if (values.includes('ERR')) return 'ERR';
  if (key==='offlineOK') return values.every(Boolean);
  return +values.sort((a,b)=>a-b)[Math.floor(values.length/2)].toFixed(1);
})]));
await writeFile(path.join(out,label+'.json'),JSON.stringify({label,quick:!!quick,binary,epoch,net,columns,summary,runs},null,2)+'\n');
console.log('| Metrik | '+columns.join(' | ')+' |\n|'+columns.map(()=> '---').concat('---').join('|')+'|');
for (const [metric,cells] of Object.entries(summary)) console.log('| '+[metric,...cells].join(' | ')+' |');
if (runs.some(r=>Object.keys(r.errors).length || metrics.some(k=>r[k]==='ERR'))) process.exitCode=1;


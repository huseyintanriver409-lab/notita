/* Açılış: not satırları takvim karelerine, kareler kitaplara dönüşür, sonra alt menüdeki simgelere dağılır.
   Oynayıp oynamayacağına index.html başındaki betik karar verir (data-intro); dokununca ya da tuşa basınca geçilir. */
const root = document.documentElement;
const intro = document.getElementById('intro');
const io = 'cubic-bezier(.7,0,.2,1)';
const out = 'cubic-bezier(.16,1,.3,1)';
const heights = [92, 112, 84, 104, 120, 96, 110, 88, 106];
const widths = [16, 20, 14, 22, 16, 18, 14, 22, 16];
const spines = ['--forest', '--gold', '--orange', '--accent', '--text', '--highlight', '--orange', '--forest', '--gold'];
// Her satırın üç parçası, vardığı 21 piksellik simgenin ortasına göre yer bulur.
const targets = [
  ['#archive-tab', [[-8, -6, 16, 3], [-8, -1, 16, 3], [-8, 4, 11, 3]]],
  ['#calendar-tab', [[-8, -7, 16, 5], [-8, 0, 7, 7], [1, 0, 7, 7]]],
  ['#library-tab', [[-8, -8, 4, 16], [-3, -8, 4, 16], [3, -8, 4, 16]]],
];
const px = ([left, top, width, height]) => ({ left: left + 'px', top: top + 'px', width: width + 'px', height: height + 'px' });

function appReady(limit) {
  const today = document.getElementById('today');
  return new Promise((resolve) => {
    const done = () => { observer.disconnect(); clearTimeout(timer); requestAnimationFrame(resolve); };
    const observer = new MutationObserver(done);
    const timer = setTimeout(done, limit);
    if (today.getAttribute('aria-busy') === 'false') done();
    else observer.observe(today, { attributeFilter: ['aria-busy'] });
  });
}

function play() {
  const running = [];
  const go = (element, frames, delay, duration, easing = 'linear', fill = 'forwards') => {
    if (element) running.push(element.animate(frames, { delay, duration, easing, fill }));
  };
  // Tasarım 390x800 ekranda çizildi; başka boyutta ortalanır.
  const x0 = innerWidth / 2 - 195;
  const y0 = innerHeight / 2 - 400;
  const at = ([x, y, w, h]) => px([x0 + x, y0 + y, w, h]);
  const [back, shelf, ...bars] = intro.children;
  let spineX = 102;
  bars.forEach((bar, k) => {
    const row = Math.floor(k / 3);
    const col = k % 3;
    const line = [120 + col * 50, 358 + row * 28, row === 2 && col === 2 ? 0 : 51, 11];
    const ink = `var(${row ? '--text' : '--accent'})`;
    go(bar, [{ ...at([line[0], line[1], 0, 11]), background: ink }, { ...at(line), background: ink }], row * 90 + col * 70, 90 + col * 30, col === 2 ? 'ease-out' : 'linear', 'both');
    go(bar, [{ ...at([134 + col * 43, 340 + row * 43, 34, 34]), background: `var(${k === 4 ? '--accent' : '--border'})`, borderRadius: '5px' }], 520 + (row + col) * 22, 340, io);
    go(bar, [{ ...at([spineX, 452 - heights[k], widths[k], heights[k]]), background: `var(${spines[k]})`, borderRadius: '2px' }], 980 + k * 18, 340, io);
    spineX += widths[k] + 4;
    if (k === 8) go(bar, [{ transform: 'none' }, { transform: 'translate(9px, 2px) rotate(11deg)' }], 1400, 260, 'cubic-bezier(.4,0,.5,1.5)');
    const icon = document.querySelector(targets[row][0] + ' svg').getBoundingClientRect();
    const [x, y, w, h] = targets[row][1][col];
    const landed = icon.width
      ? { ...px([icon.x + icon.width / 2 + x, icon.y + icon.height / 2 + y, w, h]), background: 'var(--muted)', borderRadius: '1px', transform: 'none' }
      : { opacity: 0 };
    go(bar, [landed], 1660 + row * 50 + col * 15, 380, io);
    go(bar, [{ opacity: 0 }], 2110, 140);
  });
  // Raf çizgisi yerine inene kadar menünün kendi çizgisi görünmez.
  const bottomNav = document.querySelector('.bottom-nav');
  const nav = bottomNav.getBoundingClientRect();
  go(bottomNav, [{ borderTopColor: 'transparent' }, { borderTopColor: 'transparent' }], 0, 2080, 'linear', 'backwards');
  go(shelf, [{ ...at([82, 453, 246, 1]), transform: 'scaleX(0)' }, { ...at([82, 453, 246, 1]), transform: 'none' }], 1040, 360, out, 'both');
  if (nav.width) go(shelf, [px([nav.x, nav.y, nav.width, 1])], 1660, 420, io);
  go(shelf, [{ opacity: 0 }], 2080, 60);
  go(back, [{ opacity: 1 }, { opacity: 0 }], 1760, 300, 'ease-out');
  // Uygulamanın kendi parçaları yerine yerleşir.
  const rise = [{ opacity: 0, transform: 'translateY(14px)' }, { opacity: 1, transform: 'none' }];
  ['day-name', 'day-date', 'day-line'].forEach((id, i) => go(document.getElementById(id), rise, 1800 + i * 60, 420, out, 'backwards'));
  go(document.getElementById('capture-toggle'), [{ transform: 'scale(0)' }, { transform: 'none' }], 1860, 420, out, 'backwards');
  for (const [tab] of targets) go(document.querySelector(tab + ' svg'), [{ opacity: 0 }, { opacity: 1 }], 2080, 140, 'linear', 'backwards');
  return running;
}

async function start() {
  let running = [];
  let ended = false;
  const end = () => {
    if (ended) return;
    ended = true;
    document.removeEventListener('keydown', skip);
    document.removeEventListener('notita-intro-skip', skip);
    running.forEach((animation) => animation.cancel());
    intro.remove();
    delete root.dataset.intro;
  };
  const skip = () => {
    if (ended) return;
    intro.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 140, fill: 'forwards' });
    setTimeout(end, 140);
  };
  intro.addEventListener('pointerdown', skip);
  document.addEventListener('keydown', skip);
  document.addEventListener('notita-intro-skip', skip);
  // İlk çizim bitince başlar ki açılış işi hareketi takmasın; uygulama gecikirse beklemez.
  await appReady(500);
  if (ended) return;
  setTimeout(end, 4000);
  try {
    running = play();
    await Promise.all(running.map((animation) => animation.finished));
  } catch {
    // Geçilen açılışın hareketleri iptal edilir.
  }
  end();
}

if (intro && root.dataset.intro) start();
else intro?.remove();

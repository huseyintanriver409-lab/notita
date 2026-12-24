// Arkadaşlar: neyin paylaşıldığı, eser eşleştirme ve rastgele seçme havuzu (saf mantık).
import { coverQueries, fold } from './covers.js?v=50';
import { builtins, customKinds, kindIcon, kindLabel, libraryKinds, normalizeKind, statusLabels, verbs } from './kinds.js?v=50';
import { noteScore } from './model.js?v=50';

const keys = new Map();

// Sunucu kaydın gerçek kimliğini görmez; gizleme bu özetle yapılır.
export async function workKey(id) {
  if (!keys.has(id)) {
    const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode('notita:' + id)));
    keys.set(id, [...bytes.slice(0, 8)].map(byte => byte.toString(16).padStart(2, '0')).join(''));
  }
  return keys.get(id);
}

// Yalnız Kütüphane'nin bildiği türler. isMedia yetmez: tanımı henüz gelmemiş bir not grubunu da eser sayar.
const isShareable = (note, kinds) => kinds.has(note.kind) && note.inbox !== true && cleanTitle(note.title) !== '';
// Sunucu denetim karakterini geri çevirir; içe aktarılan adlarda satır sonu olabilir.
const cleanTitle = title => (typeof title === 'string' ? title.replace(/\p{Cc}+/gu, ' ').trim() : '');

// Kütüphanem, en yeni önce. Yalnız bu cihazda kullanılır.
export async function ownWorks(notes) {
  const kinds = new Set(libraryKinds());
  const works = await Promise.all(notes.filter(note => isShareable(note, kinds)).map(async note => ({
    k: await workKey(note.id), title: cleanTitle(note.title), kind: note.kind,
    status: note.status === 'done' ? 'done' : 'todo', score: noteScore(note), note,
  })));
  return works.reverse();
}

// Sunucuya giden her şey burada, alan alan yazılır. Yeni bir kayıt alanı kendiliğinden gitmez.
export function snapshot(works, { reviews = false, hidden = [] } = {}) {
  const skip = new Set(hidden);
  const shown = works.filter(work => !skip.has(work.k)).slice(0, 5000);
  const used = new Set(shown.map(work => work.kind));
  const body = {
    works: shown.map(({ k, title, kind, status, score, note }) => ({
      k, title: [...title].slice(0, 300).join(''), kind, status, score,
      ...(reviews && note.review?.trim() && { review: [...note.review.trim()].slice(0, 5000).join('') }),
    })),
    kinds: customKinds().filter(row => used.has(row.id)).map(kindFields),
  };
  // Sunucu 1 MB alır; sığmazsa eserler kalır, eleştiriler gitmez.
  return reviews && new TextEncoder().encode(JSON.stringify(body)).length > 1_000_000 ? snapshot(works, { hidden }) : body;
}

const kindFields = ({ id, name, icon, verb }) => ({ id, name, icon, verb });

// Bir türün adı, simgesi ve durum sözleri; karşı tarafın kendi türü bende yoksa onun tanımından.
export function kindInfo(id, defs = []) {
  const found = !builtins.includes(id) && defs.find(row => row.id === id);
  const row = found && normalizeKind({ ...found, area: 'library' });
  return row ? { id, name: row.name, icon: row.icon, labels: verbs[row.verb], custom: { name: row.name, icon: row.icon, verb: row.verb } }
    : { id, name: kindLabel(id), icon: kindIcon(id), labels: statusLabels(id), custom: null };
}

// Yerleşik ve hazır türlerin kimliği herkeste aynıdır; kişinin kendi türü adıyla karşılaştırılır.
const kindKey = (id, defs) => id.startsWith('k-') ? 'ad:' + fold(kindInfo(id, defs).name) : id;

function parse(title) {
  const { names: [base = '', ...others], year } = coverQueries(title);
  return { full: fold(title), base: fold(base), others: others.map(fold).filter(Boolean), year };
}

// Yanlış birleştirmek birleştirmemekten kötüdür. Parantezdeki ad yalnız öbürünün asıl adıyla eşleşir
// ("Dark (2. sezon)" ile "Elite (2. sezon)" aynı değildir); sayılı parantez (sezon, cilt) birebir tutmalıdır.
export function sameWork(a, b) {
  if (!a.base || !b.base) return false;
  if (a.full === b.full) return true;
  if (a.year && b.year && a.year !== b.year) return false;
  const numbered = list => list.filter(name => /\d/.test(name)).sort().join('|');
  if (numbered(a.others) !== numbered(b.others)) return false;
  return a.base === b.base || a.others.includes(b.base) || b.others.includes(a.base);
}

export const itemKey = (kind, title) => kind + '|' + fold(title);

// Bir kişinin kütüphanesinde ad araması. works: { k, title, kind, status, score }.
export function makeIndex(works, defs = []) {
  const byName = new Map();
  const byKey = new Map();
  for (const work of works) {
    const parsed = parse(work.title);
    const entry = { work, parsed };
    byKey.set(work.k, work);
    for (const name of new Set([parsed.base, ...parsed.others])) {
      const key = kindKey(work.kind, defs) + '|' + name;
      byName.set(key, [...(byName.get(key) ?? []), entry]);
    }
  }
  return {
    get: k => byKey.get(k) ?? null,
    // Birden çok aday kalırsa ve biri tam aynı adı taşımıyorsa eşleşme yok sayılır.
    find(title, kind, itemDefs = defs) {
      const wanted = parse(title);
      const entries = new Set([wanted.base, ...wanted.others]
        .flatMap(name => byName.get(kindKey(kind, itemDefs) + '|' + name) ?? []));
      const same = [...entries].filter(entry => sameWork(wanted, entry.parsed));
      if (same.length === 1) return same[0].work;
      const exact = same.filter(entry => entry.parsed.full === wanted.full);
      return exact.length === 1 ? exact[0].work : null;
    },
  };
}

// Ortak listede hiçbirimizin bitirmediği eserler. people: eşleşen eserler (yoksa null).
export const unfinished = rows => rows.filter(row => !row.people.some(person => person.work?.status === 'done'));

// Üyelerin puan ortalaması, en çok bir ondalıkla (77.75 → 77.8). En az iki puan yoksa ortalama da yoktur.
export function averageScore(people) {
  const scores = people.flatMap(person => person.work?.score ?? []);
  return scores.length > 1 ? Math.round(scores.reduce((sum, score) => sum + score, 0) * 10 / scores.length) / 10 : null;
}

// Aynı turda aynı eser iki kez çıkmaz; hepsi çıkınca null döner.
export function pickRandom(rows, seen, random = Math.random) {
  const left = rows.filter(row => !seen.has(row.id));
  if (!left.length) return null;
  const row = left[Math.min(left.length - 1, Math.floor(random() * left.length))];
  seen.add(row.id);
  return row;
}

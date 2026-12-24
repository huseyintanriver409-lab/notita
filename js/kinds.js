import { symbolNames } from './icons.js?v=50';

export const builtins = ['not', 'link', 'tarif', 'film', 'dizi', 'anime', 'kitap'];
const names = ['Not', 'Link', 'Tarif', 'Film', 'Dizi', 'Anime', 'Kitap'];
export const verbs = {
  izle: ['İzlenecek', 'İzlendi'], oku: ['Okunacak', 'Okundu'],
  dinle: ['Dinlenecek', 'Dinlendi'], oyna: ['Oynanacak', 'Oynandı'], gez: ['Gezilecek', 'Gezildi'],
};
export const catalog = [
  ['tiyatro','Tiyatro','izle'], ['opera','Opera','izle'], ['muzikal','Müzikal','izle'],
  ['konser','Konser','dinle'], ['sergi','Sergi','gez'], ['belgesel','Belgesel','izle'],
  ['oyun','Oyun','oyna'], ['album','Albüm','dinle'], ['podcast','Podcast','dinle'], ['manga','Manga','oku'],
].map(([id,name,verb]) => ({ id, name, verb, icon: id }));

const defaults = new Map([...catalog, ...builtins.map((id,i) => ({
  id, name: names[i], icon: id, verb: id === 'kitap' ? 'oku' : 'izle',
}))].map(row => [row.id,row]));
let registry = new Map();
export function validId(id) { return typeof id === 'string' && /^[a-z0-9-]{1,64}$/.test(id) && id !== 'all'; }
export function isMedia(id) { return validId(id) && !['not','link','tarif'].includes(id) && registry.get(id)?.area !== 'notes'; }
export function setKinds(list) { registry = new Map(list.map(row => [row.id,row])); }
// Kullanıcının kaldırdığı hazır türler. Kaydı olan tür uygulama tarafından yine gösterilir (app.js).
let removed = new Set();
const noteBuiltins = ['not', 'link', 'tarif'];
export const removable = id => builtins.includes(id) && id !== 'not';
export function setRemoved(list) { removed = new Set(list.filter(removable)); }
const kept = notes => builtins.filter(id => noteBuiltins.includes(id) === notes && !removed.has(id));
export const removedKinds = notes => builtins.filter(id => noteBuiltins.includes(id) === notes && removed.has(id));
export function customKinds() { return [...registry.values()].sort((a,b) => String(a.createdAt ?? '').localeCompare(String(b.createdAt ?? '')) || a.id.localeCompare(b.id)); }
export function libraryKinds() { return [...kept(false), ...customKinds().filter(row => row.area !== 'notes').map(row => row.id)]; }
export function noteKinds() { return [...kept(true), ...customKinds().filter(row => row.area === 'notes').map(row => row.id)]; }
export const normalizeArea = area => area === 'notes' ? 'notes' : 'library';
function lookup(id) { return registry.get(id) ?? defaults.get(id); }
export function kindLabel(id) { return id === 'all' ? 'Tümü' : lookup(id)?.name ?? 'Diğer'; }
export function kindIcon(id) { return id === 'all' ? 'all' : lookup(id)?.icon ?? 'tag'; }
export function statusLabels(id) { return verbs[lookup(id)?.verb] ?? verbs.izle; }
export function normalizeKind(row) {
  const name = typeof row?.name === 'string' && row.name.trim();
  if (!validId(row?.id) || builtins.includes(row.id) || !name || [...name].length > 24) return null;
  const fallback = defaults.get(row.id);
  return { id: row.id, name, icon: symbolNames.includes(row.icon) ? row.icon : fallback?.icon ?? 'tag',
    area: normalizeArea(row.area),
    verb: Object.hasOwn(verbs,row.verb) ? row.verb : fallback?.verb ?? 'izle',
    createdAt: row.createdAt, updatedAt: row.updatedAt };
}
const folded = name => name.normalize('NFC').toLocaleLowerCase('tr');
export function makeKind(input, existing, list = customKinds()) {
  const name = input.name.trim();
  if (!name || [...name].length > 24) throw new Error('1–24 karakterlik ad gir.');
  const same = row => folded(row.name) === folded(name);
  const area = normalizeArea(input.area ?? existing?.area);
  const preset = area === 'notes' ? undefined : catalog.find(same);
  if (names.some(n => same({name:n})) || list.some(row => row.id !== existing?.id && (same(row) || row.id === preset?.id))
      || (existing && preset && existing.id !== preset.id)) throw new Error(area === 'notes' ? 'Bu grup zaten var.' : 'Bu tür zaten var.');
  const now = new Date().toISOString();
  return normalizeKind({ ...preset, ...input, area, name, id: existing?.id ?? preset?.id ?? 'k-' + crypto.randomUUID(),
    createdAt: existing?.createdAt ?? now, updatedAt: now });
}

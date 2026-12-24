// Profil: ad ve küçük fotoğraf. Cihazda durur, Drive eşitlemesi açıksa kendi Drive'ındaki ayrı küçük dosyayla
// öteki cihazlara geçer (sync.js). Ad, arkadaş özelliği açıksa oradaki adla birdir.
const key = 'notita-profile';
const photoLimit = 60000;
const isPhoto = value => typeof value === 'string' && value.length <= photoLimit && /^data:image\/(?:webp|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/.test(value);

export const cleanName = value => [...String(value ?? '').replace(/\p{Cc}+/gu, ' ').replace(/\s+/g, ' ').trim()].slice(0, 40).join('');

function stored() {
  try { return JSON.parse(localStorage.getItem(key)) ?? {}; } catch { return {}; } // Bozuk kayıt boş profildir.
}

export function profile() {
  const saved = stored();
  return { name: cleanName(saved?.name), photo: isPhoto(saved?.photo) ? saved.photo : null, pending: saved?.pending === true };
}

// stamp: kullanıcının kendi değişikliği; eşitlemede en son değişen alan geçerlidir.
export function saveProfile(change, stamp = true) {
  const now = new Date().toISOString();
  const { nameAt, photoAt } = profileRecord();
  const next = { ...profile(), nameAt, photoAt, ...(stamp && 'name' in change && { nameAt: now }), ...(stamp && 'photo' in change && { photoAt: now }), ...change };
  localStorage.setItem(key, JSON.stringify(next));
  return next;
}

const isStamp = value => typeof value === 'string' && value.length <= 40 && Number.isFinite(Date.parse(value));
// Eşitlenen biçim. Tarihi olmayan alan, bu özellikten önce girilmiştir.
export function cleanRecord(value) {
  return { name: cleanName(value?.name), nameAt: isStamp(value?.nameAt) ? value.nameAt : null,
    photo: isPhoto(value?.photo) ? value.photo : null, photoAt: isStamp(value?.photoAt) ? value.photoAt : null };
}
export const profileRecord = () => cleanRecord(stored());

// Alan alan: son değişen geçerli; tarih eşitse Drive'daki dolu değer.
export function mergeProfile(local, remote) {
  if (!remote) return local;
  const pick = (field, at) => {
    const [mine, theirs] = [local[at] ?? '', remote[at] ?? ''];
    const own = mine > theirs || (mine === theirs && !remote[field]);
    return { [field]: (own ? local : remote)[field], [at]: (own ? local : remote)[at] };
  };
  return { ...pick('name', 'nameAt'), ...pick('photo', 'photoAt') };
}

// "Bugün saatli işin yok." → "Arda, bugün saatli işin yok."
export const greet = (line, name) => name ? `${name}, ${line.slice(0, 1).toLocaleLowerCase('tr')}${line.slice(1)}` : line;

// Ortadan kare kırpar ve küçültür.
export async function photoFromFile(file) {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const side = Math.min(image.naturalWidth, image.naturalHeight);
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = Math.min(192, side);
    canvas.getContext('2d').drawImage(image, (image.naturalWidth - side) / 2, (image.naturalHeight - side) / 2, side, side, 0, 0, canvas.width, canvas.height);
    for (const type of ['image/webp', 'image/jpeg']) {
      const data = canvas.toDataURL(type, 0.82);
      if (isPhoto(data)) return data;
    }
    throw new Error('Fotoğraf küçültülemedi');
  } finally { URL.revokeObjectURL(url); }
}

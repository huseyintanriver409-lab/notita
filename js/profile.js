// Profil: ad ve küçük fotoğraf. Yalnız bu cihazda durur; ad, arkadaş özelliği açıksa oradaki adla birdir.
const key = 'notita-profile';
const photoLimit = 60000;
const isPhoto = value => typeof value === 'string' && value.length <= photoLimit && /^data:image\/(?:webp|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/.test(value);

export const cleanName = value => [...String(value ?? '').replace(/\p{Cc}+/gu, ' ').replace(/\s+/g, ' ').trim()].slice(0, 40).join('');

export function profile() {
  let saved;
  try { saved = JSON.parse(localStorage.getItem(key)); } catch { /* Bozuk kayıt boş profildir. */ }
  return { name: cleanName(saved?.name), photo: isPhoto(saved?.photo) ? saved.photo : null, pending: saved?.pending === true };
}

export function saveProfile(change) {
  const next = { ...profile(), ...change };
  localStorage.setItem(key, JSON.stringify(next));
  return next;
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

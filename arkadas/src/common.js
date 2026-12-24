export function check(condition, status = 400, error = 'gecersiz') {
  if (!condition) throw Response.json({ error }, { status });
}
export const found = value => check(value, 404, 'yok');
export const room = value => check(value, 409, 'dolu');
export const ok = { ok: true };
export const uuid = () => crypto.randomUUID();
export const now = () => new Date().toISOString();
export const object = value => value && typeof value === 'object' && !Array.isArray(value);
export function name(value, max = 40) {
  check(typeof value === 'string' && !/\p{Cc}/u.test(value));
  const trimmed = value.trim();
  check(trimmed && [...trimmed].length <= max);
  return trimmed;
}
export function kind(value) {
  check(typeof value === 'string' && /^[a-z0-9-]{1,64}$/.test(value)
    && !['not', 'link', 'tarif', 'all'].includes(value));
  return value;
}
export function custom(value) {
  check(object(value) && typeof value.icon === 'string' && /^[a-z]{1,20}$/.test(value.icon)
    && ['izle', 'oku', 'dinle', 'oyna', 'gez'].includes(value.verb));
  return { name: name(value.name, 24), icon: value.icon, verb: value.verb };
}

export const current = '(SELECT id FROM sessions WHERE hash=?1)';
export const trusted = '(SELECT id FROM sessions WHERE hash=?1 AND trusted=1)';

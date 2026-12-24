// Google girişi (sunucu tarafı, yetki kodu + PKCE). Notita'nın kendi web istemcisi kullanılır:
// Drive'ın gizli uygulama klasörü istemciye bağlı olduğu için aynı dosya ancak böyle görünür.
export const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.appdata';

const base64url = buffer => btoa(String.fromCharCode(...new Uint8Array(buffer)))
  .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const challenge = async verifier =>
  base64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));

export async function authorizeUrl(env, state, verifier) {
  return 'https://accounts.google.com/o/oauth2/v2/auth?' + new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID, redirect_uri: env.GOOGLE_REDIRECT_URI, response_type: 'code',
    scope: `openid email ${DRIVE_SCOPE}`, state,
    code_challenge: await challenge(verifier), code_challenge_method: 'S256',
    // Yenileme anahtarı her girişte verilsin.
    access_type: 'offline', prompt: 'consent',
  });
}

// Google izni geri alınmış ya da süresi dolmuş: yeniden bağlanmak gerekir.
export class GoogleRevoked extends Error {}

async function token(env, fields) {
  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    body: new URLSearchParams({ client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET, ...fields }),
  });
  const data = await response.json().catch(() => ({}));
  if (response.ok) return data;
  if (data.error === 'invalid_grant') throw new GoogleRevoked('Google izni geçersiz');
  throw new Error(`Google girişi başarısız (${response.status} ${data.error ?? ''})`);
}

export async function exchangeCode(env, code, verifier) {
  const data = await token(env, {
    code, redirect_uri: env.GOOGLE_REDIRECT_URI, grant_type: 'authorization_code', code_verifier: verifier,
  });
  // Kimlik anahtarı doğrudan Google'dan (TLS) geldi; içeriğini okumak yeterli.
  const payload = (data.id_token ?? '').split('.')[1];
  const claims = payload ? JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/'))) : {};
  return {
    access: data.access_token, expiresIn: data.expires_in, refresh: data.refresh_token ?? '', scopes: (data.scope ?? '').split(' '), sub: String(claims.sub ?? ''),
    email: claims.email_verified === true ? String(claims.email ?? '') : '',
  };
}

// Boş liste kimseyi içeri almaz: adres herkese açık olduğu için unutulan ayar kapıyı açık bırakmamalı.
export function allowedEmail(env, email) {
  const list = (env.ALLOWED_EMAILS ?? '').split(',').map(item => item.trim().toLowerCase()).filter(Boolean);
  return Boolean(email) && list.includes(email.toLowerCase());
}

// Erişim anahtarı ~1 saat geçerli; aynı sunucu örneğinde yeniden kullanılır.
const cache = new Map();
export async function accessToken(env, refresh, withExpiry = false) {
  const saved = cache.get(refresh);
  if (saved && saved.expires > Date.now() + (withExpiry ? 300_000 : 0)) return withExpiry ? saved : saved.token;
  const data = await token(env, { refresh_token: refresh, grant_type: 'refresh_token' });
  const row = { token: data.access_token, expires: Date.now() + (data.expires_in - 60) * 1000 };
  cache.set(refresh, row);
  return withExpiry ? row : row.token;
}

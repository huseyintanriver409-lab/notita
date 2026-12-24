/* Notita Claude bağlayıcısı (uzak MCP sunucusu).
   Claude bu sunucuya OAuth ile bağlanır: /authorize izin ister, Google girişine gönderir, Google /callback'e döner ve
   Claude'a bu sunucunun kendi erişim anahtarı verilir. Google yenileme anahtarı o anahtara bağlı, şifreli saklanır.
   Notita verisi burada saklanmaz; her araç çağrısında Drive'dan okunur. */
import { AuthorizationError, authorizationErrorRedirect, OAuthProvider } from '@cloudflare/workers-oauth-provider';
import { accessToken, allowedEmail, authorizeUrl, DRIVE_SCOPE, exchangeCode } from './google.js';
import { mcpFetch } from './mcp.js';
import { siteFetch } from './web.js';

const privacy = 'https://huseyintanriver409-lab.github.io/notita/gizlilik.html';
// Herkes kendini "Claude" adıyla kaydedebilir; erişim yalnız Claude'un kendi adreslerine verilir.
const clientHosts = ['claude.ai', 'claude.com'];
const escape = value => String(value ?? '').replace(/[&<>"']/g, char => `&#${char.charCodeAt(0)};`);

function page(title, body, status = 200, headers = new Headers()) {
  headers.set('Content-Type', 'text/html; charset=utf-8');
  headers.set('X-Frame-Options', 'DENY');
  headers.set('Cache-Control', 'no-store');
  return new Response(`<!doctype html><html lang="tr"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escape(title)}</title><style>body{font:16px/1.5 system-ui,sans-serif;max-width:30rem;margin:3rem auto;padding:0 1rem;color:#030303;background:#ede3d0}
h1{font:400 2rem/1.2 Georgia,serif}a{color:#0c19fb}.muted{color:#6b6458;font-size:.9rem}
button{font:inherit;min-height:44px;padding:0 1.2rem;border-radius:99px;border:1px solid #c3b9a8;background:none;color:inherit;margin-right:.5rem;cursor:pointer}
.primary{background:#0c19fb;color:#fff;border-color:#0c19fb}
@media (prefers-color-scheme:dark){body{color:#ecede8;background:#111413}a{color:#929bff}.muted{color:#9aa39e}button{border-color:#2a302d}.primary{background:#929bff;color:#111413}}</style>
<h1>${escape(title)}</h1>${body}</html>`, { status, headers });
}

const apiHandler = {
  async fetch(request, env, context) {
    const { email, refresh } = context.props;
    // Listeden çıkarılan hesabın eski anahtarı da çalışmaz.
    if (!allowedEmail(env, email)) return new Response('Bu hesap izinli değil', { status: 403 });
    return mcpFetch(request, { token: () => accessToken(env, refresh), zone: env.TIME_ZONE || 'Europe/Istanbul' });
  },
};

async function authorizePage(request, oauth) {
  const grant = await oauth.parseAuthRequest(request);
  const client = await oauth.describeConsent(grant);
  const target = new URL(grant.redirectUri);
  if (target.protocol !== 'https:' || !clientHosts.includes(target.hostname)) {
    return page('Bu uygulama bağlanamaz', '<p>Notita yalnız Claude ile bağlanır.</p>', 403);
  }
  const consent = await oauth.beginConsent(grant);
  const publisher = client.clientDomain ? `<b>${escape(client.clientDomain)}</b> yayınlıyor.` : 'Uygulama kendini kaydetti; adı doğrulanmadı.';
  return page("Notita'ya erişim", `<p><b>${escape(client.clientName)}</b> Notita'daki notlarını, takvimini ve kütüphaneni okumak ve değiştirmek istiyor.</p>
<p class="muted">${publisher} Erişim <b>${escape(client.redirectHost)}</b> adresine gönderilecek. Bağlanmayı az önce kendin başlatmadıysan reddet.</p>
<p class="muted">İzin verince Google girişine geçeceksin. Notita yalnız kendi gizli Drive klasörünü görür. <a href="${privacy}">Gizlilik</a></p>
<form method="post" action="/authorize"><input type="hidden" name="handle" value="${escape(consent.handle)}">
<button class="primary" name="decision" value="approve">İzin ver</button><button name="decision" value="deny">Reddet</button></form>`, 200, consent.headers);
}

async function decide(request, env, oauth) {
  const form = await request.formData();
  const handle = String(form.get('handle') ?? '');
  if (form.get('decision') !== 'approve') {
    const denied = await oauth.denyConsent(request, handle);
    return new Response(null, { status: 302, headers: denied.headers });
  }
  const approved = await oauth.approveConsent(request, handle);
  const verifier = crypto.randomUUID() + crypto.randomUUID();
  const { state, headers } = await oauth.beginUpstream(approved.request, { data: { verifier }, headers: approved.headers });
  headers.set('Location', await authorizeUrl(env, state, verifier));
  return new Response(null, { status: 302, headers });
}

async function callback(request, url, env, oauth) {
  const { request: grant, data, headers } = await oauth.finishUpstream(request);
  const code = url.searchParams.get('code');
  if (!code) {
    headers.set('Location', authorizationErrorRedirect(grant, 'access_denied'));
    return new Response(null, { status: 302, headers });
  }
  const google = await exchangeCode(env, code, data.verifier);
  if (!allowedEmail(env, google.email)) {
    return page('Bu hesap izinli değil', `<p>${escape(google.email || 'Bu hesap')} bu bağlayıcıyı kullanamaz.</p>`, 403, headers);
  }
  if (!google.scopes.includes(DRIVE_SCOPE) || !google.refresh) {
    return page('Drive izni gerekli', "<p>Google girişinde Drive izni işaretlenmedi. Claude'a dönüp yeniden bağlan ve bu izni de ver.</p>", 400, headers);
  }
  const { redirectTo } = await oauth.completeAuthorization({
    request: grant, userId: google.sub || google.email, metadata: {}, scope: grant.scope,
    props: { email: google.email, refresh: google.refresh },
  });
  headers.set('Location', redirectTo);
  return new Response(null, { status: 302, headers });
}

const defaultHandler = {
  async fetch(request, env) {
    const url = new URL(request.url);
    const oauth = env.OAUTH_PROVIDER;
    const route = `${request.method} ${url.pathname}`;
    try {
      if (route === 'GET /') {
        return page('Notita bağlayıcısı', `<p>Bu adres Claude içindir. Claude → Ayarlar → Bağlayıcılar → Özel bağlayıcı ekle:</p><p><code>${escape(url.origin)}/mcp</code></p><p class="muted"><a href="${privacy}">Gizlilik</a></p>`);
      }
      if (!['GET /authorize', 'POST /authorize', 'GET /callback'].includes(route)) return new Response('Bulunamadı', { status: 404 });
      if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET || !env.ALLOWED_EMAILS) {
        return page('Kurulum bitmedi', '<p>Google istemcisi ya da izinli e-posta girilmemiş. Adımlar: mcp/KURULUM.md</p>', 503);
      }
      if (route === 'GET /authorize') return await authorizePage(request, oauth);
      return route === 'POST /authorize' ? await decide(request, env, oauth) : await callback(request, url, env, oauth);
    } catch (error) {
      if (error instanceof AuthorizationError) {
        if (error.redirectTo) return Response.redirect(error.redirectTo, 302);
        return page('Giriş tamamlanamadı', `<p>${escape(error.description || error.message)}</p><p class="muted">Claude'a dönüp bağlanmayı yeniden başlat.</p>`, 400);
      }
      console.error('giriş hatası', error?.name, error?.message);
      return page('Giriş tamamlanamadı', "<p>Google girişi sırasında bir hata oldu. Claude'a dönüp bağlanmayı yeniden başlat.</p>", 502);
    }
  },
};

// Sunucunun adresi ilk istekte belli olur.
let provider;
const make = origin => new OAuthProvider({
  apiRoute: '/mcp', apiHandler, defaultHandler,
  authorizeEndpoint: '/authorize', tokenEndpoint: '/oauth/token', clientRegistrationEndpoint: '/oauth/register',
  scopesSupported: ['notita'],
  resourceMetadata: { resource: `${origin}/mcp`, authorization_servers: [origin] },
  accessTokenTTL: 3600,
  // Claude kullandıkça bağlantı açık kalır; 90 gün kullanılmazsa yeniden bağlanılır.
  refreshTokenIdleTTL: 90 * 86400,
});

export default {
  fetch(request, env, context) {
    if (new URL(request.url).pathname.startsWith('/site/')) return siteFetch(request, env);
    provider ??= make(new URL(request.url).origin);
    return provider.fetch(request, env, context);
  },
};

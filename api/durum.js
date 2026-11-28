// Takip paneli API'si (/yonetim/durum). Salt okunur.
//
// Veri, sunucudaki toplayıcının (birlikte-durum.service) yazdığı anlık görüntüden okunur
// (DURUM_ANLIK, varsayılan /var/lib/birlikte-durum/anlik.json). Bu uygulama sistem komutu
// çalıştırmaz, sudo kullanmaz; dosyada gizli değer ya da kişisel veri yoktur.
//
// Erişim iki yoldan: panel şifresi (BIA_DURUM_PASSWORD; doğru girilince cihaza 90 gün geçerli,
// HttpOnly bir çerez bırakılır) ya da yönetim panelinin oturumu (Bearer). Şifre değişince eski
// çerezlerin hepsi geçersiz olur (çerez şifrenin parmak izini taşır).
//
//   GET  /api/durum                         → { durum, anlik, sunucuSaati }
//   POST { action: 'giris', sifre }         → { ok }  + Set-Cookie
//   POST { action: 'cikis' }                → { ok }  çerezi siler
import { readFile } from 'node:fs/promises';
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { degerlendir } from './_durum-kurallar.js';
import { clientIpFrom, rateLimitMessage, takeLoginAttempt } from './_bia-rate-limit.js';

export const CEREZ = 'bia_durum';
export const CEREZ_OMRU = 90 * 24 * 60 * 60;
const VARSAYILAN_YOL = '/var/lib/birlikte-durum/anlik.json';

function ayarlar() {
  return {
    jwt: process.env.BIA_JWT_SECRET || process.env.BIA_ADMIN_PASSWORD || '',
    sifre: process.env.BIA_DURUM_PASSWORD || '',
    yol: process.env.DURUM_ANLIK || VARSAYILAN_YOL
  };
}

function yanit(data, status = 200, ek = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...ek }
  });
}

const b64 = (x) => Buffer.from(typeof x === 'string' ? x : JSON.stringify(x)).toString('base64url');
function imzala(govde, gizli) { return createHmac('sha256', gizli).update(govde).digest('base64url'); }
function esit(a, b) { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && timingSafeEqual(x, y); }

function belgeCoz(belge, gizli) {
  const [h, g, imza] = String(belge || '').split('.');
  if (!h || !g || !imza || !gizli) return null;
  if (!esit(imza, imzala(`${h}.${g}`, gizli))) return null;
  try {
    const yuk = JSON.parse(Buffer.from(g, 'base64url').toString('utf8'));
    if (!yuk.exp || yuk.exp < Math.floor(Date.now() / 1000)) return null;
    return yuk;
  } catch { return null; }
}

const parmakIzi = (sifre) => createHash('sha256').update(`durum:${sifre}`).digest('hex').slice(0, 16);
const panelGizlisi = (jwt) => `${jwt}:durum:v1`;

/** Panel çerezi için imzalı belge. */
export function panelBelgesi(simdi = Date.now()) {
  const { jwt, sifre } = ayarlar();
  const s = Math.floor(simdi / 1000);
  const govde = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ rol: 'durum', iat: s, exp: s + CEREZ_OMRU, pv: parmakIzi(sifre) })}`;
  return `${govde}.${imzala(govde, panelGizlisi(jwt))}`;
}

function cerezOku(req, ad) {
  for (const parca of (req.headers.get('cookie') || '').split(';')) {
    const [k, ...v] = parca.trim().split('=');
    if (k === ad) return v.join('=');
  }
  return '';
}

/** Yetki: 'panel' | 'yonetici' | null */
function yetki(req) {
  const { jwt, sifre } = ayarlar();
  if (!jwt) return null;
  const baslik = req.headers.get('authorization') || '';
  if (baslik.startsWith('Bearer ')) {
    const yuk = belgeCoz(baslik.slice(7), jwt);
    if (yuk && yuk.role !== 'teacher' && yuk.role !== 'directory') return 'yonetici';
  }
  if (sifre) {
    const yuk = belgeCoz(cerezOku(req, CEREZ), panelGizlisi(jwt));
    if (yuk && yuk.rol === 'durum' && esit(yuk.pv || '', parmakIzi(sifre))) return 'panel';
  }
  return null;
}

const cerez = (deger, omur) => `${CEREZ}=${deger}; Path=/api/durum; Max-Age=${omur}; HttpOnly; Secure; SameSite=Strict`;

export default async function handler(req, context) {
  const { jwt, sifre, yol } = ayarlar();
  if (req.method === 'POST') {
    let body;
    try { body = await req.json(); } catch { return yanit({ error: 'İstek biçimi geçersiz.' }, 400); }
    if (body?.action === 'cikis') return yanit({ ok: true }, 200, { 'Set-Cookie': cerez('', 0) });
    if (body?.action !== 'giris') return yanit({ error: 'Bilinmeyen işlem.' }, 400);
    if (!jwt || sifre.length < 12) return yanit({ error: 'Panel şifresi sunucuda ayarlanmamış.' }, 503);
    const deneme = takeLoginAttempt('durum', clientIpFrom(context));
    if (!deneme.ok) return yanit({ error: rateLimitMessage(deneme.retryAfter) }, 429, { 'Retry-After': String(deneme.retryAfter) });
    const girilen = typeof body.sifre === 'string' ? body.sifre.slice(0, 200) : '';
    const dogru = girilen && timingSafeEqual(createHash('sha256').update(girilen).digest(), createHash('sha256').update(sifre).digest());
    if (!dogru) return yanit({ error: 'Şifre yanlış.' }, 401);
    deneme.refund();
    return yanit({ ok: true }, 200, { 'Set-Cookie': cerez(panelBelgesi(), CEREZ_OMRU) });
  }
  if (req.method !== 'GET') return yanit({ error: 'Yalnızca GET ve POST.' }, 405);

  if (!yetki(req)) return yanit({ error: 'Panel şifresi gerekli.', giris: true }, 401);
  const simdi = Date.now();
  let anlik = null;
  try {
    anlik = JSON.parse(await readFile(yol, 'utf8'));
  } catch (hata) {
    if (hata?.code !== 'ENOENT') console.error(`[durum] anlık görüntü okunamadı: ${String(hata?.message || hata).slice(0, 200)}`);
    return yanit({ error: 'Durum verisi henüz yok.', durum: degerlendir(null, simdi), sunucuSaati: simdi }, 503);
  }
  return yanit({ durum: degerlendir(anlik, simdi), anlik, sunucuSaati: simdi });
}

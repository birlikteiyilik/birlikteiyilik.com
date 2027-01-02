// Kandil tebrik listesi API'si (/yonetim/kandil). Yalnızca yönetici oturumuyla çalışır.
//
// Depo herkese açık olduğu için isimler ve telefonlar depoda değil, veritabanında durur:
//   kandil-liste.json → [ { kandil, kisiler: [{ no, ad, wa }], gonderilen: { [no]: tarih }, miracGonderilen?: { [no]: tarih }, guncellendi, guncelleyen } ]
// `wa` ülke koduyla tam numaradır (Türkiye: 90 + 10 hane), wa.me bağlantısında olduğu gibi.
//
//   GET                                                   → { liste, surum, kullanici }
//   POST { action: 'liste-kaydet', kandil, kisiler, surum } → { ok, surum }   (gönderildi işaretleri sıfırlanır)
//   POST { action: 'isaretle', no, gonderildi }            → { ok, surum, gonderilen }
import { loadArchive, saveArchive, storeConfigured } from './_bia-store.js';

export const KANDIL_ARSIVI = 'kandil-liste.json';
export const KISI_SINIRI = 1000;

const encoder = new TextEncoder();
const decoder = new TextDecoder();

class IstekHatasi extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

function bytesFromBase64Url(value) {
  const base64 = String(value).replace(/-/g, '+').replace(/_/g, '/');
  return Uint8Array.from(Buffer.from(base64 + '='.repeat((4 - (base64.length % 4)) % 4), 'base64'));
}

// bia-rehber.js ile aynı yönetici tanımı (HS256, BIA_JWT_SECRET; öğretmen ve kayıt rehberi hariç).
async function yonetici(req) {
  const secret = process.env.BIA_JWT_SECRET || process.env.BIA_ADMIN_PASSWORD || '';
  const header = req.headers.get('authorization') || '';
  if (!secret || !header.startsWith('Bearer ')) return null;
  try {
    const [h, body, sig] = header.slice(7).split('.');
    if (!h || !body || !sig) return null;
    const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
    if (!await crypto.subtle.verify('HMAC', key, bytesFromBase64Url(sig), encoder.encode(`${h}.${body}`))) return null;
    const payload = JSON.parse(decoder.decode(bytesFromBase64Url(body)));
    if (!payload.exp || payload.exp < Math.floor(Date.now() / 1000)) return null;
    if (payload.role === 'teacher' || payload.role === 'directory') return null;
    return payload;
  } catch {
    return null;
  }
}

function yanit(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }
  });
}

function kimin(user) {
  return String(user?.name || user?.id || 'Yönetici').slice(0, 80);
}

/** Kişi listesini denetler ve yalnızca bilinen alanları bırakır. */
export function kisileriDenetle(kisiler) {
  if (!Array.isArray(kisiler) || !kisiler.length) throw new IstekHatasi('Listede en az bir kişi olmalı.');
  if (kisiler.length > KISI_SINIRI) throw new IstekHatasi(`Listede en fazla ${KISI_SINIRI} kişi olabilir.`);
  const numaralar = new Set();
  return kisiler.map((kisi, i) => {
    if (!kisi || typeof kisi !== 'object') throw new IstekHatasi(`${i + 1}. kişi geçersiz.`);
    const no = Number(kisi.no);
    if (!Number.isInteger(no) || no < 1 || no > 100000 || numaralar.has(no)) throw new IstekHatasi(`${i + 1}. kişinin sıra numarası geçersiz ya da tekrar ediyor.`);
    numaralar.add(no);
    const ad = typeof kisi.ad === 'string' ? kisi.ad.replace(/\s+/g, ' ').trim() : '';
    if (!ad || ad.length > 120) throw new IstekHatasi(`${no} numaralı kişinin adı boş ya da çok uzun.`);
    const wa = typeof kisi.wa === 'string' ? kisi.wa : '';
    if (!/^[1-9][0-9]{7,14}$/.test(wa)) throw new IstekHatasi(`${ad} için telefon geçersiz.`);
    return { no, ad, wa };
  });
}

function kandilAdi(value) {
  const ad = typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
  if (!ad || ad.length > 80) throw new IstekHatasi('Kandil adı 1-80 karakter olmalı.');
  return ad;
}

async function listeyiKaydet(body, user) {
  const kisiler = kisileriDenetle(body.kisiler);
  const mevcut = await loadArchive(KANDIL_ARSIVI);
  if (Number(body.surum || 0) !== mevcut.version) {
    throw new IstekHatasi('Bu arada liste değişmiş. Sayfayı yenileyip yeniden deneyin.', 409);
  }
  const kayit = { kandil: kandilAdi(body.kandil), kisiler, gonderilen: {}, guncellendi: new Date().toISOString(), guncelleyen: kimin(user) };
  const surum = await saveArchive(KANDIL_ARSIVI, [kayit], mevcut.version);
  if (surum === null) throw new IstekHatasi('Bu arada liste değişmiş. Sayfayı yenileyip yeniden deneyin.', 409);
  return surum;
}

// Aynı kişi listesi kullanılır. Eski açık sekmeler Regaib işaretlerine erişmeye devam eder.
function kartListesi(liste, alan) {
  if (!liste) return null;
  const { miracGonderilen, ...kayit } = liste;
  if (alan === 'gonderilen') return kayit;
  return { ...kayit, kandil: 'Mirâc Kandili', gonderilen: miracGonderilen || {} };
}

async function isaretle(body, alan) {
  const no = Number(body.no);
  if (!Number.isInteger(no)) throw new IstekHatasi('Kişi numarası geçersiz.');
  // İki kişi aynı anda işaretlerse sürüm çakışır: güncel listeyle birkaç kez yeniden denenir.
  for (let deneme = 0; deneme < 4; deneme += 1) {
    const mevcut = await loadArchive(KANDIL_ARSIVI);
    const liste = mevcut.records[0];
    if (!liste) throw new IstekHatasi('Önce bir liste yükleyin.', 404);
    if (!liste.kisiler.some((kisi) => kisi.no === no)) throw new IstekHatasi('Bu kişi listede yok.', 404);
    const gonderilen = { ...(liste[alan] || {}) };
    if (body.gonderildi === false) delete gonderilen[no];
    else gonderilen[no] = new Date().toISOString();
    const surum = await saveArchive(KANDIL_ARSIVI, [{ ...liste, [alan]: gonderilen }], mevcut.version);
    if (surum !== null) return { surum, gonderilen };
  }
  throw new IstekHatasi('Liste şu an çok sık değişiyor, birazdan yeniden deneyin.', 409);
}

/**
 * @param {Request} req
 */
export default async function handler(req) {
  if (!['GET', 'POST'].includes(req.method)) return yanit({ error: 'Yalnızca GET ve POST.' }, 405);
  const user = await yonetici(req);
  if (!user) return yanit({ error: 'Yönetici oturumu gerekli. Yönetim paneline yeniden giriş yapın.' }, 401);
  if (!storeConfigured()) return yanit({ error: 'Veri deposu ayarlı değil.' }, 503);
  try {
    const alan = new URL(req.url).searchParams.get('kart') === 'mirac' ? 'miracGonderilen' : 'gonderilen';
    if (req.method === 'GET') {
      const mevcut = await loadArchive(KANDIL_ARSIVI);
      return yanit({ liste: kartListesi(mevcut.records[0] || null, alan), surum: mevcut.version, kullanici: kimin(user) });
    }
    let body;
    try { body = await req.json(); } catch { throw new IstekHatasi('İstek biçimi geçersiz.'); }
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new IstekHatasi('İstek biçimi geçersiz.');
    if (body.action === 'liste-kaydet') return yanit({ ok: true, surum: await listeyiKaydet(body, user) });
    if (body.action === 'isaretle') return yanit({ ok: true, ...await isaretle(body, alan) });
    throw new IstekHatasi('Bilinmeyen işlem.');
  } catch (error) {
    if (error instanceof IstekHatasi) return yanit({ error: error.message }, error.status);
    console.error(`[bia-kandil] ${String(error?.message || error).slice(0, 300)}`);
    return yanit({ error: 'Liste şu an kaydedilemedi. Biraz sonra yeniden deneyin.' }, 500);
  }
}

// Çevrimiçi /biri'nin yönetim API'si (/yonetim/biri). Yalnızca yönetici oturumuyla çalışır.
// Yapay zekâ yardımcıları bunu değil /api/biri-mcp ucunu kullanır (bkz. biri-mcp.js, _biri-depo.js).
//
//   GET  /api/bia-biri                     → belgeler (metinsiz), son işler, anahtarlar
//   GET  /api/bia-biri?belge=ID            → belgenin tamamı ve geçmiş özeti
//   GET  /api/bia-biri?belge=ID&surum=N    → geçmişteki N. sürüm
//   POST { action: 'anahtar-olustur', kisi, ad }   → { anahtar } (yalnızca bu yanıtta görünür)
//   POST { action: 'anahtar-iptal', id }
//   POST { action: 'belge-kaydet', id, baslik, ozet, metin, kilitli, surum }
//   POST { action: 'surume-don', id, surum }
//   POST { action: 'ice-aktar', belgeler }         → yalnızca olmayan belgeleri ekler
import { storeConfigured } from './_bia-store.js';
import {
  BiriHatasi, anahtarIptal, anahtarOlustur, anahtarlariGetir, belgeBul, belgeGecmisi, belgeOku, belgeYaz, belgeleriGetir,
  isleriGetir, surumeDon
} from './_biri-depo.js';

const encoder = new TextEncoder();
const decoder = new TextDecoder();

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

const kimin = (user) => String(user?.name || user?.id || 'Yönetici').slice(0, 80);
const metinsiz = ({ metin, ...belge }) => ({ ...belge, uzunluk: metin.length });

async function iceAktar(belgeler, kisi) {
  if (!Array.isArray(belgeler) || !belgeler.length || belgeler.length > 100) throw new BiriHatasi('Dosyada 1-100 belge olmalı.');
  const eklenen = [];
  const atlanan = [];
  for (const b of belgeler) {
    if (!b || typeof b !== 'object') throw new BiriHatasi('Dosyadaki bir belge geçersiz.');
    if (await belgeBul(b.id)) { atlanan.push(b.id); continue; }
    try {
      await belgeYaz({ id: b.id, baslik: b.baslik, ozet: b.ozet, metin: b.metin, kilitli: b.kilitli === true }, kisi, { yonetici: true });
    } catch (error) {
      if (error instanceof BiriHatasi) throw new BiriHatasi(`"${b.id}" eklenemedi: ${error.message} Önce eklenen: ${eklenen.length}.`, error.status);
      throw error;
    }
    eklenen.push(b.id);
  }
  return { eklenen, atlanan };
}

/**
 * @param {Request} req
 */
export default async function handler(req) {
  if (!['GET', 'POST'].includes(req.method)) return yanit({ error: 'Yalnızca GET ve POST.' }, 405);
  const user = await yonetici(req);
  if (!user) return yanit({ error: 'Yönetici oturumu gerekli. Yönetim paneline yeniden giriş yapın.' }, 401);
  if (!storeConfigured()) return yanit({ error: 'Veri deposu ayarlı değil.' }, 503);
  const kisi = kimin(user);
  try {
    if (req.method === 'GET') {
      const { searchParams } = new URL(req.url);
      const id = searchParams.get('belge');
      if (id) {
        const gecmis = await belgeGecmisi(id);
        if (searchParams.has('surum')) {
          const eski = gecmis.find((g) => g.surum === Number(searchParams.get('surum')));
          if (!eski) throw new BiriHatasi('Bu sürüm geçmişte yok.', 404);
          return yanit({ belge: eski });
        }
        return yanit({ belge: await belgeOku(id), gecmis: gecmis.map(metinsiz) });
      }
      const [belgeler, isler, anahtarlar] = await Promise.all([belgeleriGetir(), isleriGetir(), anahtarlariGetir()]);
      return yanit({ belgeler: belgeler.map(metinsiz), isler: isler.slice(0, 60), anahtarlar, kullanici: kisi });
    }

    let body;
    try { body = await req.json(); } catch { throw new BiriHatasi('İstek biçimi geçersiz.'); }
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new BiriHatasi('İstek biçimi geçersiz.');
    switch (body.action) {
      case 'anahtar-olustur': return yanit({ ok: true, ...await anahtarOlustur({ kisi: body.kisi, ad: body.ad }, kisi) });
      case 'anahtar-iptal': await anahtarIptal(body.id); return yanit({ ok: true });
      case 'belge-kaydet': {
        const { surum } = await belgeYaz({ id: body.id, baslik: body.baslik, ozet: body.ozet, metin: body.metin, kilitli: body.kilitli === true, surum: body.surum }, kisi, { yonetici: true });
        return yanit({ ok: true, surum });
      }
      case 'surume-don': return yanit({ ok: true, surum: (await surumeDon(body.id, body.surum, kisi)).surum });
      case 'ice-aktar': return yanit({ ok: true, ...await iceAktar(body.belgeler, kisi) });
      default: throw new BiriHatasi('Bilinmeyen işlem.');
    }
  } catch (error) {
    if (error instanceof BiriHatasi) return yanit({ error: error.message }, error.status);
    console.error(`[bia-biri] ${String(error?.message || error).replace(/\s+/g, ' ').slice(0, 300)}`);
    return yanit({ error: 'Ortak bilgi şu an yüklenemedi. Biraz sonra yeniden deneyin.' }, 503);
  }
}

// Çevrimiçi /biri: yapay zekâ yardımcılarının ortak çalışma bilgisi.
//
// Depo herkese açık olduğu için bilginin kendisi burada DEĞİL, veritabanındadır:
//   biri-belge:<id>.json   → [ { id, baslik, ozet, metin, kilitli, guncellendi, guncelleyen } ]
//   biri-gecmis:<id>.json  → önceki sürümler (son 30)
//   biri-isler.json        → iş günlüğü: kim, ne yaptı, ne yarım kaldı (son 400)
//   biri-anahtarlar.json   → bağlantı anahtarlarının SHA-256 özetleri (anahtarın kendisi saklanmaz)
//
// Belgenin sürümü arşiv satırının sürümüdür; iki kişi aynı anda yazarsa hiçbir değişiklik kaybolmaz.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { listArchiveVersions, loadArchive, saveArchive } from './_bia-store.js';

export const BELGE_ONEKI = 'biri-belge:';
export const GECMIS_ONEKI = 'biri-gecmis:';
export const ISLER_ARSIVI = 'biri-isler.json';
export const ANAHTAR_ARSIVI = 'biri-anahtarlar.json';
export const KURALLAR = 'kurallar';
export const BELGE_SINIRI = 80_000;
const GECMIS_SINIRI = 30;
const IS_SINIRI = 400;
const DENEME = 6;
const KULLANIM_ARALIGI = 10 * 60 * 1000;

export class BiriHatasi extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

/* ---------- Denetimler ---------- */

const KIMLIK = /^[a-z0-9]+(?:[-/][a-z0-9]+)*$/;

export function kimlikDenetle(id) {
  if (typeof id !== 'string' || id.length > 60 || !KIMLIK.test(id)) {
    throw new BiriHatasi('Belge adı yalnızca küçük harf (a-z), rakam, "-" ve "/" içerebilir. Örnek: sunucu, kisi/ugur');
  }
  return id;
}

export function metinDenetle(value, alan, max, { zorunlu = false } = {}) {
  if (value === undefined || value === null) value = '';
  if (typeof value !== 'string') throw new BiriHatasi(`${alan} metin olmalı.`);
  if (zorunlu && !value.trim()) throw new BiriHatasi(`${alan} boş olamaz.`);
  if (value.length > max) throw new BiriHatasi(`${alan} en fazla ${max} karakter olabilir (gelen: ${value.length}).`, 413);
  return value;
}

const GIZLI_KALIPLAR = [
  ['özel anahtar', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ['Google API anahtarı', /\bAIza[0-9A-Za-z_-]{35}/],
  ['GitHub jetonu', /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,})/],
  ['API anahtarı', /\bsk-[A-Za-z0-9_-]{20,}/],
  ['AWS anahtarı', /\bAKIA[0-9A-Z]{16}\b/],
  ['Slack jetonu', /\bxox[abprs]-[A-Za-z0-9-]{10,}/],
  ['oturum jetonu', /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\./],
  ['biri bağlantı anahtarı', /\bbiri_[A-Za-z0-9_-]{40,}/],
  ['LiveKit anahtarı', /\bAPI(?=[A-Za-z0-9]*\d)(?=[A-Za-z0-9]*[a-z])[A-Za-z0-9]{10,}\b/],
  ['parolalı bağlantı adresi', /\b[a-z][a-z0-9+]*:\/\/[^\s:/@]+:[^\s:/@]+@/i],
  ['parola ya da gizli değer', /(?:parola|şifre|sifre|password|passwd|secret|token|jeton)["'`* ]*[:=]["'`* ]*(?=[^\s"'`]*\d)(?=[^\s"'`]*[A-Za-z])[^\s"'`<>(){}[\],;$]{8,}/i]
];

/** Metinde gizli değere benzeyen bir şey varsa türünü döner (değeri asla döndürmez). */
export function gizliBul(metin) {
  for (const [ad, kalip] of GIZLI_KALIPLAR) if (kalip.test(metin)) return ad;
  return null;
}

function gizliReddet(...metinler) {
  for (const metin of metinler) {
    const tur = gizliBul(metin || '');
    if (tur) throw new BiriHatasi(`Kaydedilmedi: metinde gizli bir değer var gibi görünüyor (${tur}). Değeri yazma, yalnızca nerede durduğunu yaz.`);
  }
}

const simdi = () => new Date().toISOString();

/* ---------- Belgeler ---------- */

const belgeArsivi = (id) => `${BELGE_ONEKI}${id}.json`;
const gecmisArsivi = (id) => `${GECMIS_ONEKI}${id}.json`;

export async function belgeleriGetir() {
  const arsivler = (await listArchiveVersions()).filter((a) => a.name.startsWith(BELGE_ONEKI));
  const belgeler = await Promise.all(arsivler.map(async (a) => {
    const { records, version } = await loadArchive(a.name, a.stamp);
    return records[0] ? { ...records[0], surum: version } : null;
  }));
  return belgeler.filter(Boolean).sort((a, b) => a.id.localeCompare(b.id, 'tr'));
}

export async function belgeBul(id) {
  const { records, version } = await loadArchive(belgeArsivi(kimlikDenetle(id)));
  return records[0] ? { ...records[0], surum: version } : null;
}

export async function belgeOku(id) {
  const belge = await belgeBul(id);
  if (!belge) throw new BiriHatasi(`"${id}" adında bir belge yok. Belge listesi için biri_basla kullan.`, 404);
  return belge;
}

async function gecmiseEkle(belge) {
  const { surum, ...kayit } = belge;
  for (let i = 0; i < DENEME; i += 1) {
    const mevcut = await loadArchive(gecmisArsivi(belge.id));
    if (mevcut.records.some((r) => r.surum === surum)) return;
    const yeni = [{ ...kayit, surum }, ...mevcut.records].sort((a, b) => b.surum - a.surum).slice(0, GECMIS_SINIRI);
    if (await saveArchive(gecmisArsivi(belge.id), yeni, mevcut.version) !== null) return;
  }
  throw new BiriHatasi('Geçmiş yazılamadı, birazdan yeniden dene.', 409);
}

/**
 * Belgeyi güvenle değiştirir. `degistir(mevcut|null)` yeni alanları döner; araya başka bir yazma
 * girerse güncel belgeyle yeniden çağrılır. Eski sürüm, yenisi yazılmadan ÖNCE geçmişe eklenir.
 */
async function belgeDegistir(id, kisi, degistir, { yonetici = false } = {}) {
  kimlikDenetle(id);
  for (let i = 0; i < DENEME; i += 1) {
    const mevcut = await belgeBul(id);
    if (mevcut?.kilitli && !yonetici) {
      throw new BiriHatasi(`"${id}" kilitli. Bu belgeyi yalnızca yönetici, /yonetim/biri sayfasından değiştirebilir. Değişiklik gerekiyorsa kullanıcına söyle.`, 403);
    }
    const alanlar = degistir(mevcut);
    const yeni = {
      id,
      baslik: metinDenetle(alanlar.baslik ?? mevcut?.baslik, 'Başlık', 120, { zorunlu: true }).trim(),
      ozet: metinDenetle(alanlar.ozet ?? mevcut?.ozet, 'Özet', 300).trim(),
      metin: metinDenetle(alanlar.metin ?? mevcut?.metin, 'Belge metni', BELGE_SINIRI, { zorunlu: true }),
      kilitli: Boolean(alanlar.kilitli ?? mevcut?.kilitli ?? false),
      guncellendi: simdi(),
      guncelleyen: kisi
    };
    gizliReddet(yeni.baslik, yeni.ozet, yeni.metin);
    if (mevcut) await gecmiseEkle(mevcut);
    const surum = await saveArchive(belgeArsivi(id), [yeni], mevcut?.surum || 0);
    if (surum !== null) return { ...yeni, surum };
  }
  throw new BiriHatasi('Belge şu an çok sık değişiyor, birazdan yeniden dene.', 409);
}

export function belgeYaz({ id, baslik, ozet, metin, kilitli, surum }, kisi, secenek = {}) {
  return belgeDegistir(id, kisi, (mevcut) => {
    if (mevcut && Number(surum || 0) !== mevcut.surum) {
      throw new BiriHatasi(`"${id}" bu arada değişmiş ya da sürüm verilmemiş (güncel sürüm: ${mevcut.surum}, son yazan: ${mevcut.guncelleyen}). Önce yeniden oku, değişikliğini güncel metne işle.`, 409);
    }
    if (!mevcut && Number(surum || 0) !== 0) throw new BiriHatasi(`"${id}" adında bir belge yok.`, 404);
    return { baslik, ozet, metin, ...(secenek.yonetici ? { kilitli } : {}) };
  }, secenek);
}

/** Yalnızca olmayan belgeleri ekler; var olana dokunmaz. */
export async function belgeleriEkle(belgeler, kisi) {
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

export function belgeDuzenle({ id, eski, yeni }, kisi) {
  metinDenetle(eski, 'Eski metin', BELGE_SINIRI, { zorunlu: true });
  metinDenetle(yeni, 'Yeni metin', BELGE_SINIRI);
  return belgeDegistir(id, kisi, (mevcut) => {
    if (!mevcut) throw new BiriHatasi(`"${id}" adında bir belge yok.`, 404);
    const parcalar = mevcut.metin.split(eski);
    if (parcalar.length === 1) throw new BiriHatasi(`Eski metin "${id}" içinde bulunamadı. Belge değişmiş olabilir, yeniden oku.`, 409);
    if (parcalar.length > 2) throw new BiriHatasi(`Eski metin "${id}" içinde ${parcalar.length - 1} kez geçiyor. Tek bir yeri gösterecek kadar uzun yaz.`);
    return { metin: parcalar.join(yeni) };
  });
}

export async function belgeGecmisi(id) {
  return (await loadArchive(gecmisArsivi(kimlikDenetle(id)))).records;
}

export async function surumeDon(id, surum, kisi) {
  const eski = (await belgeGecmisi(id)).find((r) => r.surum === Number(surum));
  if (!eski) throw new BiriHatasi('Bu sürüm geçmişte yok.', 404);
  return belgeDegistir(id, kisi, () => ({ baslik: eski.baslik, ozet: eski.ozet, metin: eski.metin }), { yonetici: true });
}

export async function belgelerdeAra(sorgu, sinir = 40) {
  const aranan = metinDenetle(sorgu, 'Arama', 100, { zorunlu: true }).trim().toLocaleLowerCase('tr-TR');
  const sonuc = [];
  for (const belge of await belgeleriGetir()) {
    const satirlar = belge.metin.split('\n');
    for (let i = 0; i < satirlar.length; i += 1) {
      if (!satirlar[i].toLocaleLowerCase('tr-TR').includes(aranan)) continue;
      if (sonuc.length >= sinir) return { sonuc, devami: true };
      sonuc.push({ belge: belge.id, satir: i + 1, metin: satirlar[i].trim().slice(0, 400) });
    }
  }
  return { sonuc, devami: false };
}

/* ---------- İş günlüğü ---------- */

async function isleriDegistir(degistir) {
  for (let i = 0; i < DENEME; i += 1) {
    const mevcut = await loadArchive(ISLER_ARSIVI);
    const { isler, sonuc } = degistir(mevcut.records);
    if (await saveArchive(ISLER_ARSIVI, isler.slice(0, IS_SINIRI), mevcut.version) !== null) return sonuc;
  }
  throw new BiriHatasi('İş günlüğü şu an yazılamadı, birazdan yeniden dene.', 409);
}

export async function isleriGetir() {
  return (await loadArchive(ISLER_ARSIVI)).records;
}

export function isBaslat(konu, kisi) {
  const is = metinDenetle(konu, 'İş', 300, { zorunlu: true }).trim();
  gizliReddet(is);
  return isleriDegistir((isler) => {
    const kayit = { no: Math.max(0, ...isler.map((k) => k.no)) + 1, kisi, is, durum: 'suruyor', basladi: simdi(), guncellendi: simdi(), ozet: '', kalan: '' };
    return { isler: [kayit, ...isler], sonuc: kayit };
  });
}

export function isBitir({ no, is, ozet, kalan }, kisi) {
  const temizOzet = metinDenetle(ozet, 'Özet', 3000, { zorunlu: true }).trim();
  const temizKalan = metinDenetle(kalan, 'Kalan iş', 2000).trim();
  const temizIs = metinDenetle(is, 'İş', 300).trim();
  gizliReddet(temizOzet, temizKalan, temizIs);
  const durum = temizKalan ? 'yarim' : 'bitti';
  return isleriDegistir((isler) => {
    if (no === undefined || no === null) {
      const kayit = { no: Math.max(0, ...isler.map((k) => k.no)) + 1, kisi, is: temizIs || temizOzet.split('\n')[0].slice(0, 120), durum, basladi: simdi(), guncellendi: simdi(), ozet: temizOzet, kalan: temizKalan };
      return { isler: [kayit, ...isler], sonuc: kayit };
    }
    const sira = isler.findIndex((k) => k.no === Number(no));
    if (sira < 0) throw new BiriHatasi(`${no} numaralı iş yok.`, 404);
    const kayit = { ...isler[sira], ...(temizIs ? { is: temizIs } : {}), durum, ozet: temizOzet, kalan: temizKalan, guncellendi: simdi(), bitiren: kisi };
    return { isler: isler.map((k, i) => (i === sira ? kayit : k)), sonuc: kayit };
  });
}

/* ---------- Bağlantı anahtarları ---------- */

const ozetle = (anahtar) => createHash('sha256').update(anahtar).digest();

export async function anahtarlariGetir() {
  return (await loadArchive(ANAHTAR_ARSIVI)).records.map(({ ozet, ...kalan }) => kalan);
}

async function anahtarlariDegistir(degistir) {
  for (let i = 0; i < DENEME; i += 1) {
    const mevcut = await loadArchive(ANAHTAR_ARSIVI);
    const yeni = degistir(mevcut.records);
    if (yeni === null) return;
    if (await saveArchive(ANAHTAR_ARSIVI, yeni, mevcut.version) !== null) return;
  }
  throw new BiriHatasi('Anahtarlar şu an yazılamadı, birazdan yeniden dene.', 409);
}

/** Yeni anahtar üretir. Anahtarın kendisi yalnızca bu dönüşte vardır. */
export async function anahtarOlustur(olusturan) {
  const anahtar = `biri_${randomBytes(32).toString('base64url')}`;
  const kayit = { id: randomBytes(6).toString('hex'), ozet: ozetle(anahtar).toString('hex'), olusturuldu: simdi(), olusturan, kisiler: {} };
  await anahtarlariDegistir((liste) => {
    if (liste.length >= 5) throw new BiriHatasi('En fazla 5 anahtar olabilir. Kullanılmayanı iptal et.');
    return [...liste, kayit];
  });
  return anahtar;
}

export async function anahtarIptal(id) {
  await anahtarlariDegistir((liste) => {
    if (!liste.some((k) => k.id === id)) throw new BiriHatasi('Bu anahtar bulunamadı.', 404);
    return liste.filter((k) => k.id !== id);
  });
}

const HARFLER = { ç: 'c', ğ: 'g', ı: 'i', ö: 'o', ş: 's', ü: 'u' };
/** Bağlananın kendi bildirdiği kısa ad (X-Biri-Kisi). Yetki vermez, yalnızca kimin yazdığını gösterir. */
export function kisiAdi(deger) {
  return String(deger || '').toLocaleLowerCase('tr-TR').replace(/[çğıöşü]/g, (h) => HARFLER[h]).replace(/[^a-z0-9]+/g, '-').slice(0, 30).replace(/^-+|-+$/g, '') || 'adsiz';
}

export async function anahtarDogrula(anahtar, kisi) {
  if (typeof anahtar !== 'string' || !/^biri_[A-Za-z0-9_-]{43}$/.test(anahtar)) return null;
  const ozet = ozetle(anahtar);
  const { records } = await loadArchive(ANAHTAR_ARSIVI);
  const bulunan = records.find((k) => timingSafeEqual(Buffer.from(k.ozet, 'hex'), ozet));
  if (!bulunan) return null;
  const ad = kisiAdi(kisi);
  const son = bulunan.kisiler?.[ad];
  if (!son || Date.now() - Date.parse(son) > KULLANIM_ARALIGI) {
    // Son bağlantı bilgisi en iyi çabayla yazılır; yazılamazsa istek yine de sürer. En fazla 20 ad tutulur.
    await anahtarlariDegistir((liste) => (liste.some((k) => k.id === bulunan.id) ? liste.map((k) => (k.id === bulunan.id
      ? { ...k, kisiler: Object.fromEntries(Object.entries({ ...k.kisiler, [ad]: simdi() }).sort((a, b) => b[1].localeCompare(a[1])).slice(0, 20)) } : k)) : null)).catch(() => {});
  }
  return ad;
}

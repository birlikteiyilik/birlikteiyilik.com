// LiveKit Cloud: açık odaları sorar ve ücretsiz planın aylık katılımcı dakikasını kendisi sayar.
// LiveKit'in ücretsiz planında kullanım bilgisini veren bir API yok; bu yüzden toplayıcı yarım
// dakikada bir ListRooms çağırır ve her odadaki katılımcı sayısını geçen süreyle çarpıp toplar.
// Canlı ve test projeleri aynı ücretsiz kotayı paylaşır (5.000 dk/ay, her takvim ayının 1'inde sıfırlanır).
import { createHmac } from 'node:crypto';

export const AYLIK_SINIR_DK = 5000;
const EN_UZUN_ARALIK_SN = 90; // toplayıcı bir süre durduysa aradaki boşluk tahminle doldurulmaz

/** Ortam değerlerinden proje ayarı; eksikse null. */
export function projeAyari(ortam) {
  let url;
  try { url = new URL(ortam?.LIVEKIT_URL || ''); } catch { return null; }
  if (!/^wss?:$/.test(url.protocol) || !ortam.LIVEKIT_API_KEY || !ortam.LIVEKIT_API_SECRET) return null;
  return { sunucu: `https://${url.host}`, anahtar: ortam.LIVEKIT_API_KEY, gizli: ortam.LIVEKIT_API_SECRET };
}

/** Yalnızca oda listeleme yetkili, kısa ömürlü erişim belgesi (HS256). */
export function listeBelgesi(anahtar, gizli, simdi = Date.now(), omur = 60) {
  const s = Math.floor(simdi / 1000);
  const kodla = (d) => Buffer.from(JSON.stringify(d)).toString('base64url');
  const govde = `${kodla({ alg: 'HS256', typ: 'JWT' })}.${kodla({ iss: anahtar, nbf: s - 10, exp: s + omur, video: { roomList: true } })}`;
  return `${govde}.${createHmac('sha256', gizli).update(govde).digest('base64url')}`;
}

/** ListRooms yanıtı → [{ sid, kisi, baslangic }] (adlar ve meta veriler alınmaz). */
export function odalar(yanit) {
  const liste = Array.isArray(yanit?.rooms) ? yanit.rooms : [];
  return liste.map((o) => ({
    sid: String(o?.sid || '').slice(0, 40),
    kisi: Math.max(0, Number(o?.num_participants ?? o?.numParticipants ?? 0) || 0),
    baslangic: Math.round(Number(o?.creation_time ?? o?.creationTime ?? 0) * 1000) || null
  }));
}

export async function odalariGetir(ayar, istek = fetch, simdi = Date.now()) {
  const yanit = await istek(`${ayar.sunucu}/twirp/livekit.RoomService/ListRooms`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${listeBelgesi(ayar.anahtar, ayar.gizli, simdi)}`, 'Content-Type': 'application/json' },
    body: '{}',
    signal: AbortSignal.timeout(8000)
  });
  if (!yanit.ok) throw new Error(`LiveKit yanıtı ${yanit.status}`);
  return odalar(await yanit.json());
}

const ayAnahtari = (t) => new Date(t).toISOString().slice(0, 7); // UTC takvim ayı
const gunAnahtari = (t) => new Date(t).toISOString().slice(0, 10);
function ayBaslangici(t) { const d = new Date(t); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1); }
function aySonu(t) { const d = new Date(t); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1); }

export function bosSayac(simdi = Date.now()) {
  return { ay: ayAnahtari(simdi), saniye: 0, baslangic: simdi, sonOlcum: null, gunluk: {} };
}

/**
 * Sayaca bir ölçüm ekler. odaListesi: iki projenin odaları birlikte (kota ortak).
 * Ay değiştiyse sayaç sıfırlanır; geçen ayın toplamı `gecenAy` alanında kalır.
 */
export function olcumEkle(sayac, odaListesi, simdi = Date.now()) {
  let s = sayac && sayac.ay ? { ...sayac, gunluk: { ...sayac.gunluk } } : bosSayac(simdi);
  if (s.ay !== ayAnahtari(simdi)) {
    const gecenAy = { ay: s.ay, dakika: Math.round(s.saniye / 60) };
    // Toplayıcı ay dönümünde çalışıyorduysa yeni ay tam başından sayılmış olur.
    const kesintisiz = s.sonOlcum && simdi - s.sonOlcum <= EN_UZUN_ARALIK_SN * 1000;
    s = { ...bosSayac(simdi), baslangic: kesintisiz ? ayBaslangici(simdi) : simdi, gecenAy };
  }
  const aralik = s.sonOlcum ? Math.min(EN_UZUN_ARALIK_SN, Math.max(0, (simdi - s.sonOlcum) / 1000)) : 0;
  const gun = gunAnahtari(simdi);
  const g = { saniye: 0, odalar: [], ...(s.gunluk[gun] || {}) };
  g.odalar = [...g.odalar];
  for (const oda of odaListesi) {
    if (!oda.kisi) continue;
    s.saniye += oda.kisi * aralik;
    g.saniye += oda.kisi * aralik;
    if (oda.sid && !g.odalar.includes(oda.sid)) g.odalar.push(oda.sid);
  }
  s.gunluk[gun] = g;
  // 40 günden eski günlük kayıtlar atılır.
  for (const anahtar of Object.keys(s.gunluk)) if (anahtar < gunAnahtari(simdi - 40 * 86400e3)) delete s.gunluk[anahtar];
  s.sonOlcum = simdi;
  return s;
}

/** Panel için özet: bu ayki dakika, ay sonu tahmini, ölçüm başlangıcı. */
export function sayacOzeti(sayac, simdi = Date.now()) {
  if (!sayac?.ay) return null;
  const dakika = sayac.saniye / 60;
  const gecen = simdi - sayac.baslangic;
  let tahmin = null;
  if (gecen >= 6 * 3600e3) tahmin = Math.round(dakika + (dakika / gecen) * Math.max(0, aySonu(simdi) - simdi));
  const gunler = Object.entries(sayac.gunluk || {}).filter(([g]) => g.startsWith(sayac.ay))
    .sort(([a], [b]) => a.localeCompare(b)).map(([g, d]) => [g, Math.round(d.saniye / 60)]);
  return {
    ay: sayac.ay,
    dakika: Math.round(dakika),
    sinir: AYLIK_SINIR_DK,
    tahmin,
    olcumBaslangic: sayac.baslangic,
    tamAy: sayac.baslangic <= ayBaslangici(simdi),
    sifirlanma: aySonu(simdi),
    gunler,
    gecenAy: sayac.gecenAy || null
  };
}

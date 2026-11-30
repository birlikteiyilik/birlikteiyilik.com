// Takip paneli: kurallar (yolunda / dikkat / sorun / bağlantı), panel şifresi, yetki ve yollar.
import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import handler, { CEREZ } from '../../api/durum.js';
import { ESIK, degerlendir, saatTR, tarihTR } from '../../api/_durum-kurallar.js';
import { resetLoginAttempts } from '../../api/_bia-rate-limit.js';
import { startTestApp } from './_yardimci.mjs';

const SIMDI = Date.parse('2026-11-28T14:00:00Z');
const DK = 60e3, SAAT = 3600e3, GUN = 86400e3;

function site(ad, baslik, ek = {}) {
  return { ad, baslik, yerel: { ok: true, ms: 3 }, dis: { ok: true, durum: 200, ms: 40 }, kapaliSinds: null, son15: { istek: 50, hata: 0, bakim: 0, ortMs: 40 }, son24: { istek: 900, hata: 0, bakim: 0, ortMs: 42 }, kesintiler: [], acikOran24: 100, ...ek };
}
// simdi: örnek verideki bütün zamanların göreli olduğu an (API testleri gerçek saati kullanır).
function anlik(ek = {}, simdi = SIMDI) {
  return {
    surum: 1,
    uretildi: simdi - 5e3,
    sunucu: { islemci: 5, bellek: { toplam: 8e9, kullanilan: 1.4e9 }, disk: { toplam: 96e9, kullanilan: 5e9 }, acikSaniye: 3 * GUN },
    servisler: { caddy: { durum: 'active' }, postgresql: { durum: 'active' } },
    siteler: [site('site', 'Ana site'), site('lms', 'Akademi'), site('lmstest', 'Akademi test'), site('ekip', 'Ekip')],
    ziyaret: { anlik: 3, bugun: 120, olaylar: [] },
    livekit: { dakika: 900, sinir: 5000, tahmin: 2100, projeler: { canli: { ok: true, odalar: [] }, test: { ok: true, odalar: [] } } },
    yedek: { klasor: '2026-11-28', zaman: simdi - 10 * SAAT, boyut: 290000, sonuc: 'success' },
    yayinlar: [{ zaman: simdi - 2 * SAAT, uygulama: 'site', surum: '4570645', sonuc: 'basarili' }],
    olaylar: [],
    guvenlik: { guncelleme: 0, guvenlik: 0, yenidenBaslatma: false, bakimModu: false },
    sertifikalar: [{ alan: 'www.birlikteiyilik.com', bitis: simdi + 89 * GUN }],
    alanAdi: { ad: 'birlikteiyilik.com', bitis: simdi + 120 * GUN },
    hatirlatmalar: [],
    ...ek
  };
}

test('kurallar: her şey yolundaysa tek cümle', () => {
  const d = degerlendir(anlik(), SIMDI);
  assert.equal(d.seviye, 'yolunda');
  assert.equal(d.baslik, 'Her şey yolunda');
  assert.equal(d.aciklama, 'Dört site açık, sunucu rahat.');
  assert.deepEqual(d.maddeler, []);
});

test('kurallar: bir dakikadan uzun açılmayan site sorundur, diğerleri açık denir', () => {
  const a = anlik();
  a.siteler[2] = site('lmstest', 'Akademi test', { kapaliSinds: SIMDI - 2 * DK });
  const d = degerlendir(a, SIMDI);
  assert.equal(d.seviye, 'sorun');
  assert.equal(d.baslik, 'Akademi test açılmıyor');
  assert.match(d.aciklama, /^2 dakikadır yanıt vermiyor\..* Diğer siteler açık\.$/);
  // 30 saniyelik aksaklık henüz sorun değildir
  a.siteler[2] = site('lmstest', 'Akademi test', { kapaliSinds: SIMDI - 30e3 });
  assert.equal(degerlendir(a, SIMDI).seviye, 'yolunda');
});

test('kurallar: hata sayısına göre dikkat ya da sorun', () => {
  const a = anlik();
  a.siteler[0] = site('site', 'Ana site', { son15: { istek: 50, hata: 3 } });
  assert.equal(degerlendir(a, SIMDI).seviye, 'dikkat');
  a.siteler[0] = site('site', 'Ana site', { son15: { istek: 50, hata: ESIK.hata15Sorun + 1 } });
  const d = degerlendir(a, SIMDI);
  assert.equal(d.seviye, 'sorun');
  assert.equal(d.baslik, 'Ana site hata veriyor');
});

test('kurallar: dikkat isteyen konular başlığı değiştirmez, maddelerde durur', () => {
  const d = degerlendir(anlik({ alanAdi: { ad: 'birlikteiyilik.com', bitis: Date.parse('2027-01-01T00:00:00Z') } }), SIMDI);
  assert.equal(d.seviye, 'dikkat');
  assert.equal(d.baslik, 'Her şey yolunda');
  assert.equal(d.maddeler[0].konu, 'Alan adı 33 gün sonra bitiyor');
  assert.match(d.maddeler[0].metin, /Bitiş tarihi: 1 Ocak 2027\./);
});

test('kurallar: LiveKit tahmini, kota dolması ve ulaşılamama', () => {
  assert.equal(degerlendir(anlik({ livekit: { dakika: 2500, sinir: 5000, tahmin: 4200, projeler: {} } }), SIMDI).maddeler[0].konu, 'LiveKit dakikaları yetmeyebilir');
  const dolu = degerlendir(anlik({ livekit: { dakika: 5000, sinir: 5000, tahmin: 5600, projeler: {} } }), SIMDI);
  assert.equal(dolu.seviye, 'sorun');
  assert.equal(dolu.baslik, 'LiveKit dakikaları bitti');
  const ulasilamaz = degerlendir(anlik({ livekit: { dakika: 10, sinir: 5000, tahmin: null, projeler: { canli: { ok: false }, test: { ok: true } } } }), SIMDI);
  assert.equal(ulasilamaz.maddeler[0].metin, 'canlı proje için canlı ders bilgisi alınamadı.');
});

test('kurallar: yedek, yayın, servis, disk, bakım ve sertifika', () => {
  assert.equal(degerlendir(anlik({ yedek: { zaman: SIMDI - 2 * SAAT, sonuc: 'exit-code' } }), SIMDI).baslik, 'Gece yedeği alınamadı');
  assert.equal(degerlendir(anlik({ yedek: { zaman: SIMDI - 30 * SAAT, sonuc: 'success' } }), SIMDI).maddeler[0].konu, 'Yedek gecikti');
  const geri = degerlendir(anlik({ yayinlar: [{ zaman: SIMDI - SAAT, uygulama: 'ekip', sonuc: 'geri-alindi' }] }), SIMDI);
  assert.equal(geri.baslik, 'Ekip güncellemesi başarısız oldu');
  assert.match(geri.aciklama, /önceki sürümle çalışıyor/);
  // sonradan başarılı bir yayın geldiyse eski başarısızlık gösterilmez
  assert.equal(degerlendir(anlik({ yayinlar: [{ zaman: SIMDI - 10 * DK, uygulama: 'ekip', sonuc: 'basarili' }, { zaman: SIMDI - SAAT, uygulama: 'ekip', sonuc: 'geri-alindi' }] }), SIMDI).seviye, 'yolunda');
  assert.equal(degerlendir(anlik({ servisler: { caddy: { durum: 'failed' }, postgresql: { durum: 'active' } } }), SIMDI).baslik, 'Ön sunucu çalışmıyor');
  assert.equal(degerlendir(anlik({ sunucu: { islemci: 4, disk: { toplam: 100, kullanilan: 92 } } }), SIMDI).baslik, 'Disk dolmak üzere');
  assert.equal(degerlendir(anlik({ guvenlik: { bakimModu: true } }), SIMDI).maddeler[0].konu, 'Bakım modu açık');
  assert.equal(degerlendir(anlik({ sertifikalar: [{ alan: 'test.birlikteiyilik.com', bitis: SIMDI + 12 * GUN }] }), SIMDI).maddeler[0].konu, 'Sertifika yenilenmedi');
});

test('kurallar: veri eskiyse bağlantı koptu, veri yoksa bekleniyor', () => {
  const d = degerlendir(anlik({ uretildi: SIMDI - 5 * DK }), SIMDI);
  assert.equal(d.seviye, 'baglanti');
  assert.equal(d.baslik, 'Bağlantı koptu');
  assert.match(d.aciklama, /5 dakikadır veri gelmiyor\. Gösterilen bilgiler saat 16\.55 itibarıyla\./);
  assert.equal(d.oncekiSeviye, 'yolunda');
  assert.equal(degerlendir(null, SIMDI).seviye, 'veri-yok');
  assert.equal(saatTR(Date.parse('2026-11-28T00:30:00Z')), '03.30');
  assert.equal(tarihTR(Date.parse('2026-12-31T22:00:00Z')), '1 Ocak 2027');
});

/* ── API ── */
let klasor, dosya;
const SIFRE = 'deneme-panel-sifresi-uzun';
before(() => {
  klasor = mkdtempSync(path.join(tmpdir(), 'durum-'));
  dosya = path.join(klasor, 'anlik.json');
  process.env.BIA_JWT_SECRET = 'durum-test-jwt';
  process.env.BIA_DURUM_PASSWORD = SIFRE;
  process.env.DURUM_ANLIK = dosya;
});
after(() => { rmSync(klasor, { recursive: true, force: true }); delete process.env.DURUM_ANLIK; delete process.env.BIA_DURUM_PASSWORD; });
beforeEach(() => resetLoginAttempts());

const istek = (yontem, govde, basliklar = {}) => handler(new Request('https://www.birlikteiyilik.com/api/durum', {
  method: yontem, headers: { 'Content-Type': 'application/json', ...basliklar }, ...(govde ? { body: JSON.stringify(govde) } : {})
}), { clientIp: '203.0.113.9' });
function belge(yuk, gizli = 'durum-test-jwt') {
  const b = (x) => Buffer.from(JSON.stringify(x)).toString('base64url');
  const g = `${b({ alg: 'HS256', typ: 'JWT' })}.${b({ exp: Math.floor(Date.now() / 1000) + 3600, ...yuk })}`;
  return `${g}.${createHmac('sha256', gizli).update(g).digest('base64url')}`;
}
async function girisCerezi(sifre = SIFRE) {
  const r = await istek('POST', { action: 'giris', sifre });
  return { r, cerez: (r.headers.get('set-cookie') || '').split(';')[0] };
}

test('API: şifresiz istek 401, yanlış şifre 401, doğru şifre 90 günlük çerez', async () => {
  writeFileSync(dosya, JSON.stringify(anlik({}, Date.now())));
  const yok = await istek('GET');
  assert.equal(yok.status, 401);
  assert.equal((await yok.json()).giris, true);
  assert.equal((await istek('POST', { action: 'giris', sifre: 'yanlis' })).status, 401);
  const { r, cerez } = await girisCerezi();
  assert.equal(r.status, 200);
  const setCookie = r.headers.get('set-cookie');
  assert.match(setCookie, new RegExp(`^${CEREZ}=`));
  assert.match(setCookie, /HttpOnly/);
  assert.match(setCookie, /Secure/);
  assert.match(setCookie, /SameSite=Strict/);
  assert.match(setCookie, /Path=\/api\/durum/);
  assert.match(setCookie, /Max-Age=7776000/);
  const veri = await istek('GET', null, { Cookie: `diger=1; ${cerez}` });
  assert.equal(veri.status, 200);
  assert.equal(veri.headers.get('cache-control'), 'no-store');
  const govde = await veri.json();
  assert.equal(govde.durum.seviye, 'yolunda');
  assert.equal(govde.anlik.siteler.length, 4);
});

test('API: şifre değişince eski çerezler geçersiz olur; çıkış çerezi siler', async () => {
  writeFileSync(dosya, JSON.stringify(anlik({}, Date.now())));
  const { cerez } = await girisCerezi();
  process.env.BIA_DURUM_PASSWORD = 'yepyeni-bir-panel-sifresi';
  assert.equal((await istek('GET', null, { Cookie: cerez })).status, 401);
  process.env.BIA_DURUM_PASSWORD = SIFRE;
  assert.equal((await istek('GET', null, { Cookie: cerez })).status, 200);
  const cikis = await istek('POST', { action: 'cikis' });
  assert.match(cikis.headers.get('set-cookie'), /Max-Age=0/);
  // başka bir anahtarla imzalanmış ya da süresi geçmiş çerez kabul edilmez
  assert.equal((await istek('GET', null, { Cookie: `${CEREZ}=${belge({ rol: 'durum', pv: 'x' }, 'baska')}` })).status, 401);
});

test('API: yönetici oturumu da açar; öğretmen ve liste oturumu açmaz', async () => {
  writeFileSync(dosya, JSON.stringify(anlik({}, Date.now())));
  assert.equal((await istek('GET', null, { Authorization: `Bearer ${belge({ id: 'admin', role: 'admin' })}` })).status, 200);
  assert.equal((await istek('GET', null, { Authorization: `Bearer ${belge({ role: 'teacher', sub: 't1' })}` })).status, 401);
  assert.equal((await istek('GET', null, { Authorization: `Bearer ${belge({ role: 'directory' })}` })).status, 401);
  assert.equal((await istek('GET', null, { Authorization: `Bearer ${belge({ role: 'admin', exp: 1 })}` })).status, 401);
});

test('API: veri dosyası yoksa 503, şifre ayarlı değilse giriş kapalı, çok deneme 429', async () => {
  rmSync(dosya, { force: true });
  const r = await istek('GET', null, { Authorization: `Bearer ${belge({ role: 'admin' })}` });
  assert.equal(r.status, 503);
  assert.equal((await r.json()).durum.seviye, 'veri-yok');
  process.env.BIA_DURUM_PASSWORD = 'kisa';
  assert.equal((await istek('POST', { action: 'giris', sifre: 'kisa' })).status, 503);
  process.env.BIA_DURUM_PASSWORD = SIFRE;
  for (let i = 0; i < 10; i++) await istek('POST', { action: 'giris', sifre: `yanlis-${i}` });
  const kilit = await istek('POST', { action: 'giris', sifre: SIFRE });
  assert.equal(kilit.status, 429);
  assert.ok(Number(kilit.headers.get('retry-after')) > 0);
  assert.equal((await istek('PUT')).status, 405);
  assert.equal((await istek('POST', { action: 'sil' })).status, 400);
});

test('yollar: /api/durum uygulamaya bağlı, /yonetim/durum sayfası dizine girmez', async () => {
  const app = await startTestApp({ ping: async () => true, version: 'abc1234' });
  try {
    const api = await app.request('/api/durum');
    assert.equal(api.status, 401);
    assert.match(api.headers['content-type'], /application\/json/);
    const uzantili = await app.request('/api/durum.js');
    assert.equal(uzantili.status, 308);
    assert.equal(uzantili.headers.location, '/api/durum');
    const sayfa = await app.request('/yonetim/durum');
    assert.equal(sayfa.status, 200);
    assert.match(sayfa.headers['x-robots-tag'], /noindex/);
    assert.match(sayfa.headers['cache-control'], /no-store/);
    const html = sayfa.body.toString('utf8');
    assert.match(html, /\/api\/durum/);
    assert.match(html, /IP Geolocation by DB-IP/);
    const harita = await app.request('/yonetim/durum-harita.json');
    assert.equal(harita.status, 200);
  } finally {
    await app.close();
  }
});

// Takip paneli toplayıcısı: ayrıştırıcılar, durum çekirdeği, LiveKit sayacı ve mmdb okuyucusu.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import * as oku from '../durum/okuyucular.mjs';
import { Cekirdek, gunTR } from '../durum/cekirdek.mjs';
import { AYLIK_SINIR_DK, listeBelgesi, odalar, olcumEkle, projeAyari, sayacOzeti, odalariGetir } from '../durum/livekit.mjs';
import { MmdbOkuyucu } from '../durum/mmdb.mjs';

const DK = 60e3, SAAT = 3600e3;

function caddy({ ts = 1795867672.24, status = 200, host = 'www.birlikteiyilik.com', uri = '/', method = 'GET', ua = 'Mozilla/5.0 (iPhone)', dest, ip = '88.1.2.3', retryAfter, duration = 0.04 } = {}) {
  const headers = { 'User-Agent': [ua] };
  if (dest) headers['Sec-Fetch-Dest'] = [dest];
  const resp = { 'Content-Type': ['text/html'] };
  if (retryAfter) resp['Retry-After'] = ['3600'];
  return JSON.stringify({ level: 'info', ts, logger: 'http.log.access.log0', msg: 'handled request', request: { remote_ip: ip, client_ip: ip, proto: 'HTTP/2.0', method, host, uri, headers }, duration, size: 100, status, resp_headers: resp });
}

test('caddy satırı: uygulama, sayfa ve hata ayrımı', () => {
  const k = oku.caddySatiri(caddy({ dest: 'document' }));
  assert.equal(k.uygulama, 'site');
  assert.equal(k.sayfa, true);
  assert.equal(k.hata, false);
  assert.equal(k.ts, 1795867672240);
  assert.equal(oku.caddySatiri(caddy({ host: 'muallim.birlikteiyilik.com' })).uygulama, 'lms');
  assert.equal(oku.caddySatiri(caddy({ host: 'test.birlikteiyilik.com' })).uygulama, 'lmstest');
  assert.equal(oku.caddySatiri(caddy({ host: 'baska.example' })).uygulama, null);
  // varlık dosyaları ve API çağrıları sayfa sayılmaz
  assert.equal(oku.caddySatiri(caddy({ uri: '/css/site.css' })).sayfa, false);
  assert.equal(oku.caddySatiri(caddy({ uri: '/api/bia-news?type=x' })).sayfa, false);
  assert.equal(oku.caddySatiri(caddy({ uri: '/haberler', dest: 'empty' })).sayfa, false);
  // botlar ve toplayıcının kendi denemeleri sayfa sayılmaz
  assert.equal(oku.caddySatiri(caddy({ ua: 'Googlebot/2.1' })).sayfa, false);
  assert.equal(oku.caddySatiri(caddy({ ua: 'birlikte-durum/1' })).sayfa, false);
  assert.equal(oku.caddySatiri('bozuk satır'), null);
});

test('caddy satırı: bakım modunun 503\'ü gerçek hata sayılmaz', () => {
  const bakim = oku.caddySatiri(caddy({ status: 503, retryAfter: true }));
  assert.equal(bakim.bakim, true);
  assert.equal(bakim.hata, false);
  const hata = oku.caddySatiri(caddy({ status: 502 }));
  assert.equal(hata.hata, true);
  assert.equal(hata.bakim, false);
});

test('işlemci, bellek, disk ve açık kalma ayrıştırılır', () => {
  const a = oku.islemciSayaci('cpu  100 0 100 800 0 0 0 0\ncpu0 1 2 3');
  const b = oku.islemciSayaci('cpu  150 0 150 900 0 0 0 0');
  assert.equal(oku.islemciYuzdesi(a, b), 50);
  assert.equal(oku.islemciYuzdesi(null, b), null);
  const m = oku.bellek('MemTotal:       8000000 kB\nMemFree:  1 kB\nMemAvailable:   6000000 kB\nSwapTotal: 2000 kB\nSwapFree: 1000 kB\n');
  assert.deepEqual(m, { toplam: 8192000000, kullanilan: 2048000000, takasToplam: 2048000, takasKullanilan: 1024000 });
  assert.deepEqual(oku.disk({ bsize: 4096, blocks: 1000, bfree: 900, bavail: 850 }), { toplam: 4096 * 950, kullanilan: 4096 * 100 });
  assert.equal(oku.acikKalma('13800.55 27000.1\n'), 13800);
});

test('systemctl show çıktısı birim birim ayrıştırılır', () => {
  const metin = 'Id=birlikte@site.service\nActiveState=active\nSubState=running\nActiveEnterTimestamp=@1795867148\nNRestarts=0\nResult=success\n\nId=caddy.service\nActiveState=failed\nSubState=failed\nActiveEnterTimestamp=\nNRestarts=3\nResult=exit-code\n';
  const b = oku.systemctlShow(metin);
  assert.deepEqual(oku.servisOzeti(b['birlikte@site.service']), { durum: 'active', alt: 'running', baslangic: 1795867148000, yenidenBaslama: 0, sonuc: 'success' });
  assert.equal(oku.servisOzeti(b['caddy.service']).durum, 'failed');
  assert.equal(oku.servisOzeti(b['caddy.service']).baslangic, null);
  assert.equal(oku.servisOzeti(undefined).durum, 'bilinmiyor');
  // bazı alanlar unix biçimine uymaz
  assert.equal(oku.systemdZamani('Sun 2026-11-29 03:33:00 +03'), Date.parse('2026-11-29T00:33:00Z'));
  assert.equal(oku.systemdZamani(''), null);
});

test('curl çıktısı: durum, ilk bayt süresi ve bakım', () => {
  assert.deepEqual(oku.curlSonucu('HTTP/2 200\r\ncontent-type: text/html\r\n\r\n\n__SONUC__ 200 0.021345\n'), { durum: 200, ms: 21, bakim: false });
  assert.deepEqual(oku.curlSonucu('HTTP/2 503\r\nretry-after: 3600\r\n\r\n\n__SONUC__ 503 0.002\n'), { durum: 503, ms: 2, bakim: true });
  assert.deepEqual(oku.curlSonucu('HTTP/2 502\r\n\r\n\n__SONUC__ 502 0.010\n'), { durum: 502, ms: 10, bakim: false });
  assert.deepEqual(oku.curlSonucu('\n__SONUC__ 000 0.000\n'), { durum: 0, ms: null, bakim: false });
});

test('yayın günlükleri: dosya adı ve sonuç', () => {
  assert.deepEqual(oku.yayinDosyasi('20261128T115908Z-site-457064596fcda7efb45d7fc376a4ed1da9e6bfb6.log'),
    { zaman: Date.parse('2026-11-28T11:59:08Z'), uygulama: 'site', surum: '457064596fcda7efb45d7fc376a4ed1da9e6bfb6' });
  assert.equal(oku.yayinDosyasi('rastgele.log'), null);
  assert.equal(oku.yayinSonucu('yayında: site 4570645\n'), 'basarili');
  assert.equal(oku.yayinSonucu('sağlık kontrolü başarısız: site abc\nönceki sürüme dönüldü: def\n'), 'geri-alindi');
  assert.equal(oku.yayinSonucu('sağlık kontrolü başarısız: site abc\nönceki sürüm de sağlıksız!\n'), 'basarisiz');
  assert.equal(oku.yayinSonucu('', { yas: 30e3 }), 'suruyor');
  assert.equal(oku.yayinSonucu('', { yas: 10 * DK }), 'basarisiz');
});

test('apt-check, günlük hataları, RDAP ve ortam dosyası', () => {
  assert.deepEqual(oku.aptCheck('3;1'), { guncelleme: 3, guvenlik: 1 });
  assert.equal(oku.aptCheck(''), null);
  const simdi = Date.parse('2026-11-28T12:00:00Z');
  const us = (t) => String(t * 1000);
  const satirlar = [
    JSON.stringify({ __REALTIME_TIMESTAMP: us(simdi - 5 * DK), _SYSTEMD_UNIT: 'birlikte@lms.service' }),
    JSON.stringify({ __REALTIME_TIMESTAMP: us(simdi - 3 * SAAT), SYSLOG_IDENTIFIER: 'kernel' }),
    JSON.stringify({ __REALTIME_TIMESTAMP: us(simdi - 30 * SAAT), _SYSTEMD_UNIT: 'eski.service' })
  ].join('\n');
  assert.deepEqual(oku.gunlukHatalari(satirlar, simdi), { toplam24: 2, toplam15: 1, birimler: { 'birlikte@lms.service': 1, kernel: 1 } });
  assert.equal(oku.rdapBitis({ events: [{ eventAction: 'registration', eventDate: '2020-01-01T00:00:00Z' }, { eventAction: 'expiration', eventDate: '2027-01-01T10:00:00Z' }] }), Date.parse('2027-01-01T10:00:00Z'));
  assert.equal(oku.rdapBitis({}), null);
  assert.deepEqual(oku.ortamDosyasi('# yorum\nLIVEKIT_URL=wss://x.livekit.cloud\nLIVEKIT_API_KEY="abc"\n\nbozuk satir\n'), { LIVEKIT_URL: 'wss://x.livekit.cloud', LIVEKIT_API_KEY: 'abc' });
});

test('LiveKit: ayar, imzalı belge ve oda listesi', async () => {
  assert.equal(projeAyari({ LIVEKIT_URL: 'https://olmaz' }), null);
  const ayar = projeAyari({ LIVEKIT_URL: 'wss://biri.livekit.cloud', LIVEKIT_API_KEY: 'anahtar', LIVEKIT_API_SECRET: 'gizli' });
  assert.deepEqual(ayar, { sunucu: 'https://biri.livekit.cloud', anahtar: 'anahtar', gizli: 'gizli' });
  const belge = listeBelgesi('anahtar', 'gizli', 1_800_000_000_000);
  const [b, g, imza] = belge.split('.');
  assert.equal(imza, createHmac('sha256', 'gizli').update(`${b}.${g}`).digest('base64url'));
  const govde = JSON.parse(Buffer.from(g, 'base64url'));
  assert.equal(govde.iss, 'anahtar');
  assert.deepEqual(govde.video, { roomList: true });
  assert.equal(govde.exp - govde.nbf, 70);
  // int64 alanlar metin olarak da gelebilir; oda adı alınmaz
  assert.deepEqual(odalar({ rooms: [{ sid: 'RM_1', name: 'biri-s_gizli', num_participants: '4', creation_time: '1795867000' }, { sid: 'RM_2', num_participants: 0 }] }),
    [{ sid: 'RM_1', kisi: 4, baslangic: 1795867000000 }, { sid: 'RM_2', kisi: 0, baslangic: null }]);
  let istenen;
  const sonuc = await odalariGetir(ayar, async (url, secenek) => { istenen = { url, secenek }; return new Response(JSON.stringify({ rooms: [{ sid: 'RM_9', num_participants: 2 }] })); });
  assert.equal(istenen.url, 'https://biri.livekit.cloud/twirp/livekit.RoomService/ListRooms');
  assert.match(istenen.secenek.headers.Authorization, /^Bearer [\w-]+\.[\w-]+\.[\w-]+$/);
  assert.equal(sonuc[0].kisi, 2);
  await assert.rejects(odalariGetir(ayar, async () => new Response('x', { status: 401 })), /401/);
});

test('LiveKit sayacı: katılımcı dakikası, boşluk sınırı ve ay dönümü', () => {
  const t0 = Date.parse('2026-12-10T10:00:00Z');
  let s = olcumEkle(null, [{ sid: 'A', kisi: 5 }], t0);
  assert.equal(s.saniye, 0); // ilk ölçümde geçen süre bilinmez
  s = olcumEkle(s, [{ sid: 'A', kisi: 5 }, { sid: 'B', kisi: 0 }], t0 + 30e3);
  assert.equal(s.saniye, 150);
  s = olcumEkle(s, [{ sid: 'A', kisi: 4 }], t0 + 30e3 + 10 * DK); // 10 dk boşluk: en çok 90 sn sayılır
  assert.equal(s.saniye, 150 + 4 * 90);
  assert.deepEqual(s.gunluk['2026-12-10'].odalar, ['A']);
  const o = sayacOzeti(s, t0 + 7 * SAAT);
  assert.equal(o.sinir, AYLIK_SINIR_DK);
  assert.equal(o.dakika, 9);
  assert.ok(o.tahmin > o.dakika);
  assert.equal(o.tamAy, false);
  // ay dönümünde kesintisiz çalışıyorduysa yeni ay tam başından sayılır
  const sonGun = Date.parse('2026-12-31T23:59:50Z');
  let a = olcumEkle(olcumEkle(null, [], sonGun - 30e3), [{ sid: 'X', kisi: 1 }], sonGun);
  a = olcumEkle(a, [{ sid: 'X', kisi: 2 }], sonGun + 30e3);
  assert.equal(a.ay, '2027-01');
  assert.equal(a.baslangic, Date.parse('2027-01-01T00:00:00Z'));
  assert.equal(a.gecenAy.ay, '2026-12');
  assert.equal(sayacOzeti(a, sonGun + DK).tamAy, true);
});

test('çekirdek: dakikalık sayım, ziyaretçi ve harita olayları IP tutmadan', () => {
  const simdi = Date.parse('2026-11-28T12:00:00Z');
  const c = new Cekirdek(null, simdi);
  const ekle = (o) => c.istekEkle(oku.caddySatiri(caddy({ ts: (simdi - DK) / 1000, ...o })), (ip) => (ip === '88.1.2.3' ? { enlem: 41.0137, boylam: 28.9554 } : null));
  ekle({ dest: 'document' });
  ekle({ dest: 'document' }); // aynı kişi
  ekle({ dest: 'document', ip: '95.0.0.9' });
  ekle({ status: 502 });
  ekle({ status: 503, retryAfter: true });
  ekle({ uri: '/js/app.js' });
  const p = c.pencere(15 * DK, simdi).site;
  assert.deepEqual(p, { istek: 6, hata: 1, bakim: 1, ortMs: 40 });
  const z = c.ziyaretOzeti(simdi);
  assert.equal(z.anlik, 2);
  assert.equal(z.bugun, 2);
  assert.deepEqual(z.olaylar.map((o) => o.slice(1)), [[41, 29], [41, 29]]); // 0,1 dereceye yuvarlanır; konumu bilinmeyen haritaya gitmez
  assert.ok(!JSON.stringify(c.disaAktar()).includes('88.1.2.3'));
  assert.ok(!JSON.stringify(z).includes('88.1.2.3'));
});

test('çekirdek: bir dakikadan kısa aksaklık kesinti sayılmaz, uzun olan olay olur', () => {
  const t = Date.parse('2026-11-28T12:00:00Z');
  const c = new Cekirdek(null, t);
  c.saglikSonucu('lmstest', false, t);
  c.saglikSonucu('lmstest', true, t + 30e3);
  assert.equal(c.olaylar.length, 0);
  c.saglikSonucu('lmstest', false, t + 60e3);
  c.saglikSonucu('lmstest', false, t + 130e3);
  assert.equal(c.olaylar[0].metin, 'Akademi test yanıt vermiyor');
  const acikken = c.siteOzeti({ ad: 'lmstest', baslik: 'Akademi test' }, null, t + 150e3);
  assert.equal(acikken.kapaliSinds, t + 60e3);
  c.saglikSonucu('lmstest', true, t + 4 * DK);
  assert.equal(c.olaylar[0].metin, 'Akademi test yeniden açıldı');
  assert.equal(c.olaylar[0].ek, '3 dakika kapalı kaldı');
  const ozet = c.siteOzeti({ ad: 'lmstest', baslik: 'Akademi test' }, null, t + 5 * DK);
  assert.equal(ozet.kapaliSinds, null);
  assert.equal(ozet.kesintiler.length, 1);
  assert.ok(ozet.acikOran24 < 100 && ozet.acikOran24 > 99.7);
});

test('çekirdek: yayın, yedek ve bayrak olayları; kalıcılık', () => {
  const t = Date.now();
  const c = new Cekirdek(null, t);
  c.yayinlariIsle([
    { dosya: 'a', zaman: t - 2 * SAAT, uygulama: 'site', sonuc: 'basarili' },
    { dosya: 'b', zaman: t - SAAT, uygulama: 'ekip', sonuc: 'geri-alindi' },
    { dosya: 'c', zaman: t - 3 * 86400e3, uygulama: 'lms', sonuc: 'basarili' },
    { dosya: 'd', zaman: t, uygulama: 'lms', sonuc: 'suruyor' }
  ], true, t);
  assert.deepEqual(c.olaylar.map((o) => o.metin), ['Ekip güncellemesi başarısız oldu', 'Ana site güncellendi']);
  c.yayinlariIsle([{ dosya: 'a', zaman: t - 2 * SAAT, uygulama: 'site', sonuc: 'basarili' }], false, t);
  assert.equal(c.olaylar.length, 2); // aynı yayın iki kez yazılmaz
  c.yedekIsle({ klasor: gunTR(t), zaman: t - 60e3, boyut: 294912, sonuc: 'success' });
  assert.equal(c.olaylar[0].metin, 'Gece yedeği alındı');
  assert.equal(c.olaylar[0].ek, 'kontrol edildi · 295 KB');
  c.bayrak('bakim', false, 'Bakım modu açıldı', 'Bakım modu kapandı');
  c.bayrak('bakim', true, 'Bakım modu açıldı', 'Bakım modu kapandı');
  assert.equal(c.olaylar[0].metin, 'Bakım modu açıldı');
  const geri = new Cekirdek(JSON.parse(JSON.stringify(c.disaAktar())), t);
  assert.equal(geri.olaylar.length, c.olaylar.length);
  assert.equal(geri.sonYedek, gunTR(t));
  assert.ok(geri.gorulenYayinlar.has('b'));
});

test('çekirdek: yük geçmişi 10 dakikada bir, aradaki tepe korunur; disk eğilimi', () => {
  const t = Date.parse('2026-11-01T00:00:00Z');
  const c = new Cekirdek(null, t);
  c.sistemOrnegi(5, 20, 1000, t);
  c.sistemOrnegi(40, 20, 1000, t + DK);
  c.sistemOrnegi(6, 20, 1000, t + 10 * DK);
  assert.deepEqual(c.gecmis.map((g) => g[1]), [40, 6]);
  assert.equal(c.diskEgilimi(), null);
  for (let g = 1; g <= 10; g++) c.sistemOrnegi(5, 20, 1000 + g * 100, t + g * 86400e3);
  assert.equal(c.diskEgilimi(), 100);
});

/* ── mmdb: testte küçük bir veritabanı üretilir ── */
function kodla(deger) {
  const ctrl = (tur, boyut) => Buffer.from([(tur << 5) | boyut]);
  if (typeof deger === 'string') { const b = Buffer.from(deger); return Buffer.concat([ctrl(2, b.length), b]); }
  if (typeof deger === 'number' && !Number.isInteger(deger)) { const b = Buffer.alloc(8); b.writeDoubleBE(deger); return Buffer.concat([ctrl(3, 8), b]); }
  if (typeof deger === 'number') { const b = Buffer.alloc(4); b.writeUInt32BE(deger); return Buffer.concat([ctrl(6, 4), b]); }
  const parcalar = [ctrl(7, Object.keys(deger).length)];
  for (const [a, d] of Object.entries(deger)) parcalar.push(kodla(a), kodla(d));
  return Buffer.concat(parcalar);
}
function mmdbUret(aglar, ipSurumu = 4) {
  // aglar: [[bitDizisi, veri]]; ikili ağaç kurulur, 24 bitlik kayıtlar.
  const dugumler = [[null, null]];
  const veri = []; const veriKonum = [];
  let veriBoyutu = 0;
  aglar.forEach(([bitler, kayit], i) => { const b = kodla(kayit); veri.push(b); veriKonum[i] = veriBoyutu; veriBoyutu += b.length; });
  aglar.forEach(([bitler], i) => {
    let d = 0;
    for (let j = 0; j < bitler.length - 1; j++) {
      const yon = bitler[j];
      if (dugumler[d][yon] === null || typeof dugumler[d][yon] === 'object') { dugumler.push([null, null]); dugumler[d][yon] = dugumler.length - 1; }
      d = dugumler[d][yon];
    }
    dugumler[d][bitler.at(-1)] = { veri: i };
  });
  const n = dugumler.length;
  const agac = Buffer.alloc(n * 6);
  dugumler.forEach(([sol, sag], i) => {
    const deger = (x) => (x === null ? n : typeof x === 'object' ? n + 16 + veriKonum[x.veri] : x);
    agac.writeUIntBE(deger(sol), i * 6, 3); agac.writeUIntBE(deger(sag), i * 6 + 3, 3);
  });
  const meta = Buffer.concat([Buffer.from([0xab, 0xcd, 0xef]), Buffer.from('MaxMind.com'), kodla({ node_count: n, record_size: 24, ip_version: ipSurumu, database_type: 'deneme' })]);
  return Buffer.concat([agac, Buffer.alloc(16), ...veri, meta]);
}
const bitler = (ip, uzunluk) => ip.split('.').map(Number).flatMap((b) => [7, 6, 5, 4, 3, 2, 1, 0].map((k) => (b >> k) & 1)).slice(0, uzunluk);

test('mmdb okuyucusu: IPv4 ağlarında konum bulur', () => {
  const db = mmdbUret([
    [bitler('88.0.0.0', 8), { location: { latitude: 41.0137, longitude: 28.9554 }, country: { iso_code: 'TR' } }],
    [bitler('95.0.0.0', 8), { location: { latitude: 39.92, longitude: 32.85 }, country: { iso_code: 'TR' } }]
  ]);
  const okuyucu = new MmdbOkuyucu((konum, uzunluk) => db.subarray(konum, konum + uzunluk), db.length);
  assert.deepEqual(okuyucu.konum('88.1.2.3'), { enlem: 41.0137, boylam: 28.9554, ulke: 'TR' });
  assert.deepEqual(okuyucu.konum('95.200.1.1'), { enlem: 39.92, boylam: 32.85, ulke: 'TR' });
  assert.equal(okuyucu.konum('10.0.0.1'), null);
  assert.equal(okuyucu.konum('olmaz'), null);
  assert.equal(okuyucu.konum('2001:db8::1'), null); // IPv4 veritabanında IPv6 aranmaz
});

test('mmdb okuyucusu: IPv6 veritabanında IPv4 adresleri ::/96 altından bulunur', () => {
  const v6 = (ip4, uzunluk) => [...Array(96).fill(0), ...bitler(ip4, uzunluk - 96)];
  const db = mmdbUret([[v6('88.0.0.0', 104), { location: { latitude: 38.42, longitude: 27.14 } }]], 6);
  const okuyucu = new MmdbOkuyucu((konum, uzunluk) => db.subarray(konum, konum + uzunluk), db.length);
  assert.deepEqual(okuyucu.konum('88.10.20.30'), { enlem: 38.42, boylam: 27.14, ulke: null });
  assert.deepEqual(okuyucu.konum('::ffff:88.10.20.30'), { enlem: 38.42, boylam: 27.14, ulke: null });
});

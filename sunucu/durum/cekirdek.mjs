// Takip paneli toplayıcısının durumu: dakikalık istek kovaları, ziyaretçi sayımı, kesintiler,
// olay günlüğü, yük geçmişi ve LiveKit sayacı. Dosya ya da ağ işi yapmaz; toplayici.mjs veriyi
// buraya verir, buradan anlık görüntüyü alır. Kalıcı kısmı disaAktar()/iceAl() ile saklanır.
import { createHmac, randomBytes } from 'node:crypto';
import { bosSayac, olcumEkle, sayacOzeti } from './livekit.mjs';

export const SITELER = [
  { ad: 'site', baslik: 'Ana site', port: 3001, adres: 'https://www.birlikteiyilik.com/' },
  { ad: 'lms', baslik: 'Akademi', port: 3002, adres: 'https://akademi.birlikteiyilik.com/' },
  { ad: 'lmstest', baslik: 'Akademi test', port: 3003, adres: 'https://test.birlikteiyilik.com/' },
  { ad: 'ekip', baslik: 'Ekip', port: 3004, adres: 'https://ekip.birlikteiyilik.com/' }
];
const BASLIK = Object.fromEntries(SITELER.map((s) => [s.ad, s.baslik]));
const DK = 60e3, SAAT = 3600e3, GUN = 86400e3;
const KESINTI_ESIGI = DK; // bir dakikadan kısa aksaklık kesinti sayılmaz
const ANLIK_PENCERE = 5 * DK; // "şu an sitelerde": son 5 dakikada sayfa açan kişi
const HARITA_PENCERE = 2 * DK; // haritaya gönderilen son ziyaretler

/** İstanbul saatine göre gün (UTC+3, yaz saati yok). */
export const gunTR = (t) => new Date(t + 3 * SAAT).toISOString().slice(0, 10);
const yuvarla = (n, adim) => Math.round(n / adim) * adim;
function boyutMetni(b) {
  if (b >= 1e9) return `${(b / 1e9).toFixed(1).replace('.', ',')} GB`;
  if (b >= 1e6) return `${(b / 1e6).toFixed(1).replace('.', ',')} MB`;
  return `${Math.max(1, Math.round(b / 1e3))} KB`;
}

export class Cekirdek {
  constructor(kayit = null, simdi = Date.now()) {
    this.dakikalar = new Map(); // dakika (epoch/60000) → { uygulama: [istek, hata, toplamSüreMs, bakım] }
    this.ziyaretler = []; // [{ t, oz, enlem, boylam }] yalnız bellekte, IP tutulmaz
    this.gun = { ad: gunTR(simdi), tuz: randomBytes(16).toString('hex'), ozetler: new Set() };
    this.kesinti = {}; // uygulama → { bas, bildirildi }
    this.kesintiler = []; // [{ uygulama, bas, son }]
    this.olaylar = []; // [{ t, tur, metin, ek }]
    this.gecmis = []; // [[t, islemci, bellekYuzde]] 10 dakikada bir
    this.diskGecmis = []; // [[gün, kullanılanBayt]]
    this.livekit = bosSayac(simdi);
    this.gorulenYayinlar = new Set();
    this.sonYedek = null;
    this.bayraklar = {};
    this.caddyKonum = null; // { ino, konum }: erişim günlüğünde kalınan yer
    if (kayit) this.iceAl(kayit, simdi);
  }

  olay(tur, metin, ek = '', t = Date.now()) {
    this.olaylar.unshift({ t, tur, metin, ek });
    this.olaylar = this.olaylar.slice(0, 120);
  }

  /* ── Caddy erişim günlüğü ── */
  istekEkle(k, konumBul = null) {
    if (!k || !k.uygulama) return;
    const dakika = Math.floor(k.ts / DK);
    let kova = this.dakikalar.get(dakika);
    if (!kova) { kova = {}; this.dakikalar.set(dakika, kova); }
    const s = kova[k.uygulama] || (kova[k.uygulama] = [0, 0, 0, 0]);
    s[0] += 1; if (k.hata) s[1] += 1; s[2] += k.sure; if (k.bakim) s[3] += 1;
    if (!k.sayfa || !k.ip) return;
    if (gunTR(k.ts) !== this.gun.ad) this.gunDegisti(k.ts);
    const oz = createHmac('sha256', this.gun.tuz).update(k.ip).digest('hex').slice(0, 16);
    if (gunTR(k.ts) === this.gun.ad) this.gun.ozetler.add(oz);
    let konum = null;
    try { konum = konumBul ? konumBul(k.ip) : null; } catch { konum = null; }
    this.ziyaretler.push({ t: k.ts, oz, enlem: konum ? yuvarla(konum.enlem, 0.1) : null, boylam: konum ? yuvarla(konum.boylam, 0.1) : null });
  }

  gunDegisti(t) {
    const dun = this.gun.ad;
    const ders = this.livekit.gunluk?.[dun];
    if (ders && ders.odalar?.length) {
      this.olay('ders', `${ders.odalar.length} canlı ders yapıldı`, `toplam ${Math.round(ders.saniye / 60)} dakika`, t);
    }
    this.gun = { ad: gunTR(t), tuz: randomBytes(16).toString('hex'), ozetler: new Set() };
  }

  /** Belirli bir pencerede uygulama başına { istek, hata, bakim, ortMs }. */
  pencere(sure, simdi = Date.now()) {
    const bas = Math.floor((simdi - sure) / DK);
    const sonuc = {};
    for (const [dakika, kova] of this.dakikalar) {
      if (dakika < bas) continue;
      for (const [uyg, [n, e, ms, b]] of Object.entries(kova)) {
        const s = sonuc[uyg] || (sonuc[uyg] = { istek: 0, hata: 0, bakim: 0, sure: 0 });
        s.istek += n; s.hata += e; s.bakim += b; s.sure += ms;
      }
    }
    for (const s of Object.values(sonuc)) { s.ortMs = s.istek ? Math.round(s.sure / s.istek) : null; delete s.sure; }
    return sonuc;
  }

  /* ── sağlık ve kesinti takibi ── */
  saglikSonucu(uygulama, calisiyor, simdi = Date.now()) {
    const k = this.kesinti[uygulama];
    if (!calisiyor) {
      if (!k) this.kesinti[uygulama] = { bas: simdi, bildirildi: false };
      else if (!k.bildirildi && simdi - k.bas >= KESINTI_ESIGI) {
        k.bildirildi = true;
        this.olay('sorun', `${BASLIK[uygulama]} yanıt vermiyor`, '', k.bas);
      }
      return;
    }
    if (!k) return;
    if (k.bildirildi) {
      const dk = Math.max(1, Math.round((simdi - k.bas) / DK));
      this.kesintiler.push({ uygulama, bas: k.bas, son: simdi });
      this.olay('duzeldi', `${BASLIK[uygulama]} yeniden açıldı`, `${dk} dakika kapalı kaldı`, simdi);
    }
    delete this.kesinti[uygulama];
  }

  /* ── yayınlar ── */
  yayinlariIsle(liste, ilkTarama = false, simdi = Date.now()) {
    // liste: [{ dosya, zaman, uygulama, surum, sonuc }]
    for (const y of [...liste].sort((a, b) => a.zaman - b.zaman)) {
      if (y.sonuc === 'suruyor' || this.gorulenYayinlar.has(y.dosya)) continue;
      this.gorulenYayinlar.add(y.dosya);
      if (ilkTarama && simdi - y.zaman > GUN) continue;
      const ad = BASLIK[y.uygulama] || y.uygulama;
      if (y.sonuc === 'basarili') this.olay('yayin', `${ad} güncellendi`, 'sorunsuz yayına girdi', y.zaman);
      else if (y.sonuc === 'geri-alindi') this.olay('sorun', `${ad} güncellemesi başarısız oldu`, 'önceki sürüme dönüldü', y.zaman);
      else this.olay('sorun', `${ad} güncellemesi başarısız oldu`, '', y.zaman);
    }
  }

  /* ── yedek ── */
  yedekIsle(yedek) {
    if (!yedek?.klasor || yedek.klasor === this.sonYedek) return;
    const ilk = this.sonYedek === null;
    this.sonYedek = yedek.klasor;
    if (ilk && Date.now() - (yedek.zaman || 0) > GUN) return;
    if (yedek.sonuc === 'success') this.olay('yedek', 'Gece yedeği alındı', `kontrol edildi · ${boyutMetni(yedek.boyut || 0)}`, yedek.zaman);
    else this.olay('sorun', 'Gece yedeği alınamadı', '', yedek.zaman || Date.now());
  }

  bayrak(ad, deger, acikMetin, kapaliMetin, simdi = Date.now()) {
    const once = this.bayraklar[ad];
    this.bayraklar[ad] = deger;
    if (once === undefined || once === deger) return;
    if (deger && acikMetin) this.olay('bilgi', acikMetin, '', simdi);
    if (!deger && kapaliMetin) this.olay('bilgi', kapaliMetin, '', simdi);
  }

  /* ── sistem geçmişi ── */
  sistemOrnegi(islemci, bellekYuzde, diskKullanilan, simdi = Date.now()) {
    const son = this.gecmis.at(-1);
    if (!son || simdi - son[0] >= 10 * DK - 5000) {
      this.gecmis.push([simdi, islemci ?? null, bellekYuzde ?? null]);
      this.gecmis = this.gecmis.filter(([t]) => t >= simdi - GUN - 10 * DK);
    } else if (islemci != null && son[1] != null) {
      son[1] = Math.max(son[1], islemci); // aralıktaki en yüksek değer tutulur (kısa tepeler kaybolmasın)
    }
    const gun = gunTR(simdi);
    if (diskKullanilan != null) {
      if (this.diskGecmis.at(-1)?.[0] === gun) this.diskGecmis.at(-1)[1] = diskKullanilan;
      else this.diskGecmis.push([gun, diskKullanilan]);
      this.diskGecmis = this.diskGecmis.slice(-90);
    }
  }

  /** Disk büyümesi: son 30 günde bayt/gün (en az 7 günlük veri gerekir). */
  diskEgilimi() {
    const d = this.diskGecmis.slice(-31);
    if (d.length < 8) return null;
    return (d.at(-1)[1] - d[0][1]) / (d.length - 1);
  }

  /* ── LiveKit ── */
  livekitOlcumu(odaListesi, simdi = Date.now()) {
    this.livekit = olcumEkle(this.livekit, odaListesi, simdi);
  }

  /* ── temizlik ── */
  temizle(simdi = Date.now()) {
    const enEski = Math.floor((simdi - GUN - SAAT) / DK);
    for (const dakika of this.dakikalar.keys()) if (dakika < enEski) this.dakikalar.delete(dakika);
    this.ziyaretler = this.ziyaretler.filter((z) => z.t >= simdi - ANLIK_PENCERE);
    this.kesintiler = this.kesintiler.filter((k) => k.son >= simdi - GUN);
    this.olaylar = this.olaylar.filter((o) => o.t >= simdi - 7 * GUN);
    if (gunTR(simdi) !== this.gun.ad) this.gunDegisti(simdi);
  }

  /* ── anlık görüntü parçaları ── */
  ziyaretOzeti(simdi = Date.now()) {
    const son = this.ziyaretler.filter((z) => z.t >= simdi - ANLIK_PENCERE);
    return {
      anlik: new Set(son.map((z) => z.oz)).size,
      bugun: this.gun.ozetler.size,
      olaylar: son.filter((z) => z.t >= simdi - HARITA_PENCERE && z.enlem != null)
        .slice(-80).map((z) => [z.t, z.enlem, z.boylam])
    };
  }

  siteOzeti(site, olcum, simdi = Date.now()) {
    const p15 = this.pencere(15 * DK, simdi)[site.ad] || { istek: 0, hata: 0, bakim: 0, ortMs: null };
    const p24 = this.pencere(GUN, simdi)[site.ad] || { istek: 0, hata: 0, bakim: 0, ortMs: null };
    const kesik = this.kesintiler.filter((k) => k.uygulama === site.ad).map((k) => [k.bas, k.son]);
    const k = this.kesinti[site.ad];
    if (k?.bildirildi) kesik.push([k.bas, null]);
    const kapali = kesik.reduce((t, [b, s]) => t + ((s ?? simdi) - Math.max(b, simdi - GUN)), 0);
    return {
      ad: site.ad,
      baslik: site.baslik,
      yerel: olcum?.yerel || null,
      dis: olcum?.dis || null,
      kapaliSinds: k ? k.bas : null,
      son15: p15,
      son24: p24,
      kesintiler: kesik,
      acikOran24: Math.round(Math.max(0, 100 - (kapali / GUN) * 100) * 10) / 10
    };
  }

  livekitOzeti(simdi = Date.now()) { return sayacOzeti(this.livekit, simdi); }

  /* ── kalıcılık ── */
  disaAktar() {
    return {
      surum: 1,
      dakikalar: Object.fromEntries(this.dakikalar),
      gun: { ad: this.gun.ad, tuz: this.gun.tuz, ozetler: [...this.gun.ozetler] },
      kesinti: this.kesinti,
      kesintiler: this.kesintiler,
      olaylar: this.olaylar,
      gecmis: this.gecmis,
      diskGecmis: this.diskGecmis,
      livekit: this.livekit,
      gorulenYayinlar: [...this.gorulenYayinlar].slice(-200),
      sonYedek: this.sonYedek,
      bayraklar: this.bayraklar,
      caddyKonum: this.caddyKonum
    };
  }

  iceAl(k, simdi = Date.now()) {
    if (!k || k.surum !== 1) return;
    this.dakikalar = new Map(Object.entries(k.dakikalar || {}).map(([d, v]) => [Number(d), v]));
    if (k.gun?.ad === gunTR(simdi)) this.gun = { ad: k.gun.ad, tuz: k.gun.tuz, ozetler: new Set(k.gun.ozetler || []) };
    this.kesinti = k.kesinti || {};
    this.kesintiler = k.kesintiler || [];
    this.olaylar = k.olaylar || [];
    this.gecmis = k.gecmis || [];
    this.diskGecmis = k.diskGecmis || [];
    this.livekit = k.livekit?.ay ? k.livekit : bosSayac(simdi);
    this.gorulenYayinlar = new Set(k.gorulenYayinlar || []);
    this.sonYedek = k.sonYedek ?? null;
    this.bayraklar = k.bayraklar || {};
    this.caddyKonum = k.caddyKonum || null;
    this.temizle(simdi);
  }
}

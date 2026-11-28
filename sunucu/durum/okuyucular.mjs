// Takip paneli toplayıcısı: sistem çıktılarını ayrıştıran saf işlevler (girdi metin, çıktı nesne).
// Hiçbiri dosya okumaz ya da komut çalıştırmaz; böylece testlerde örnek çıktılarla denenebilir.

/** Caddy alan adını uygulama adına çevirir. Bilinmeyen alan adı için null. */
export const ALAN_UYGULAMA = {
  'www.birlikteiyilik.com': 'site',
  'birlikteiyilik.com': 'site',
  'admin.birlikteiyilik.com': 'lms',
  'akademi.birlikteiyilik.com': 'lms',
  'talebe.birlikteiyilik.com': 'lms',
  'muallim.birlikteiyilik.com': 'lms',
  'test.birlikteiyilik.com': 'lmstest',
  'ekip.birlikteiyilik.com': 'ekip'
};

/** /proc/stat ilk satırı → { toplam, bos } (jiffy). */
export function islemciSayaci(procStat) {
  const satir = String(procStat).split('\n').find((s) => s.startsWith('cpu '));
  if (!satir) return null;
  const d = satir.trim().split(/\s+/).slice(1).map(Number);
  if (d.length < 4 || d.some((n) => !Number.isFinite(n))) return null;
  const [user, nice, system, idle, iowait = 0, irq = 0, softirq = 0, steal = 0] = d;
  return { toplam: user + nice + system + idle + iowait + irq + softirq + steal, bos: idle + iowait };
}

/** İki sayaç arasındaki işlemci kullanımı (yüzde, bir ondalık). */
export function islemciYuzdesi(once, sonra) {
  if (!once || !sonra) return null;
  const toplam = sonra.toplam - once.toplam;
  if (toplam <= 0) return null;
  const yuzde = (1 - (sonra.bos - once.bos) / toplam) * 100;
  return Math.round(Math.min(100, Math.max(0, yuzde)) * 10) / 10;
}

/** /proc/meminfo → { toplam, kullanilan } (bayt). Kullanılan = toplam − MemAvailable. */
export function bellek(meminfo) {
  const kb = {};
  for (const satir of String(meminfo).split('\n')) {
    const m = /^(\w+):\s+(\d+)\s*kB/.exec(satir);
    if (m) kb[m[1]] = Number(m[2]);
  }
  if (!kb.MemTotal || kb.MemAvailable === undefined) return null;
  const takasToplam = (kb.SwapTotal || 0) * 1024;
  return {
    toplam: kb.MemTotal * 1024,
    kullanilan: (kb.MemTotal - kb.MemAvailable) * 1024,
    takasToplam,
    takasKullanilan: takasToplam - (kb.SwapFree || 0) * 1024
  };
}

/** fs.statfsSync çıktısı → { toplam, kullanilan } (bayt; kök kullanıcıya ayrılan pay hariç tutulur). */
export function disk(statfs) {
  if (!statfs || !statfs.blocks) return null;
  const kullanilan = (statfs.blocks - statfs.bfree) * statfs.bsize;
  const bos = statfs.bavail * statfs.bsize;
  return { toplam: kullanilan + bos, kullanilan };
}

/** /proc/uptime → saniye. */
export function acikKalma(uptime) {
  const n = Number(String(uptime).trim().split(/\s+/)[0]);
  return Number.isFinite(n) ? Math.floor(n) : null;
}

const ZAMAN = /^@(\d+(?:\.\d+)?)$/;
/** `systemctl show --timestamp=unix` çıktısı (birden çok birim, boş satırla ayrılır) → { Id: { Alan: değer } }. */
export function systemctlShow(metin) {
  const birimler = {};
  for (const blok of String(metin).split(/\n\s*\n/)) {
    const alanlar = {};
    for (const satir of blok.split('\n')) {
      const i = satir.indexOf('=');
      if (i > 0) alanlar[satir.slice(0, i)] = satir.slice(i + 1);
    }
    if (alanlar.Id) birimler[alanlar.Id] = alanlar;
  }
  return birimler;
}

const BICIMLI = /(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2}) ([+-]\d{2})(\d{2})?\b/;
/**
 * systemd zaman alanı → epoch milisaniye ya da null. "@1795867672" (--timestamp=unix) ya da
 * "Sun 2026-11-29 03:33:00 +03" (bazı alanlar, ör. NextElapseUSecRealtime, unix biçimine uymaz).
 */
export function systemdZamani(deger) {
  const metin = String(deger || '').trim();
  const m = ZAMAN.exec(metin);
  if (m) return Math.round(Number(m[1]) * 1000);
  const b = BICIMLI.exec(metin);
  if (!b) return null;
  const t = Date.parse(`${b[1]}T${b[2]}${b[3]}:${b[4] || '00'}`);
  return Number.isFinite(t) ? t : null;
}

/** `curl -s -o /dev/null -D - -w '\n__SONUC__ %{http_code} %{time_starttransfer}'` çıktısı → { durum, ms, bakim }. */
export function curlSonucu(cikti) {
  const metin = String(cikti);
  const m = /__SONUC__ (\d{3}) ([\d.]+)/.exec(metin);
  if (!m) return { durum: 0, ms: null, bakim: false };
  const durum = Number(m[1]);
  return { durum, ms: durum ? Math.round(Number(m[2]) * 1000) : null, bakim: durum === 503 && /^retry-after:/im.test(metin) };
}

/** Bir systemd biriminin özeti. */
export function servisOzeti(alanlar) {
  if (!alanlar) return { durum: 'bilinmiyor' };
  return {
    durum: alanlar.ActiveState || 'bilinmiyor',
    alt: alanlar.SubState || null,
    baslangic: systemdZamani(alanlar.ActiveEnterTimestamp),
    yenidenBaslama: Number(alanlar.NRestarts || 0),
    sonuc: alanlar.Result || null
  };
}

const YAYIN_ADI = /^(\d{8}T\d{6}Z)-(site|lms|lmstest|ekip)-([0-9a-f]{7,40})\.log$/;
/** Yayın günlüğü dosya adı → { zaman, uygulama, surum } ya da null. */
export function yayinDosyasi(ad) {
  const m = YAYIN_ADI.exec(ad);
  if (!m) return null;
  const z = m[1];
  const zaman = Date.parse(`${z.slice(0, 4)}-${z.slice(4, 6)}-${z.slice(6, 8)}T${z.slice(9, 11)}:${z.slice(11, 13)}:${z.slice(13, 15)}Z`);
  return Number.isFinite(zaman) ? { zaman, uygulama: m[2], surum: m[3] } : null;
}

/** Yayın günlüğü içeriği → 'basarili' | 'geri-alindi' | 'basarisiz' | 'suruyor'. */
export function yayinSonucu(icerik, { yas = Infinity } = {}) {
  const m = String(icerik);
  if (/önceki (sürüme|kopyaya) dönüldü/.test(m)) return 'geri-alindi';
  if (/^yayında: /m.test(m)) return 'basarili';
  if (/başarısız|sağlıksız|izin verilmeyen|bulunamadı|yok$/m.test(m)) return 'basarisiz';
  return yas < 3 * 60 * 1000 ? 'suruyor' : 'basarisiz';
}

const BOT = /bot|crawl|spider|slurp|facebookexternalhit|preview|monitor|uptime|curl|wget|python|go-http|java\/|okhttp|headless|scrapy|axios|node-fetch|birlikte-durum/i;
const UZANTI = /\.[a-z0-9]{1,5}$/i;

function baslik(basliklar, ad) {
  const deger = basliklar?.[ad];
  return Array.isArray(deger) ? String(deger[0] ?? '') : String(deger ?? '');
}

/**
 * Caddy JSON erişim satırı → sade kayıt ya da null.
 * bakim: bakım modunun 503'ü (Retry-After taşır; gerçek hata sayılmaz).
 * sayfa: bir kişinin açtığı sayfa (varlık dosyası, API ve bot değil).
 */
export function caddySatiri(satir) {
  let kayit;
  try { kayit = JSON.parse(satir); } catch { return null; }
  const istek = kayit?.request;
  if (!istek || typeof kayit.ts !== 'number' || typeof kayit.status !== 'number') return null;
  const alan = String(istek.host || '').toLowerCase().replace(/:\d+$/, '');
  const uygulama = ALAN_UYGULAMA[alan] || null;
  const durum = kayit.status;
  const bakim = durum === 503 && Boolean(baslik(kayit.resp_headers, 'Retry-After'));
  const ua = baslik(istek.headers, 'User-Agent');
  const bot = !ua || BOT.test(ua);
  const yol = String(istek.uri || '/').split('?')[0];
  const hedef = baslik(istek.headers, 'Sec-Fetch-Dest');
  const belge = hedef ? hedef === 'document' : (!UZANTI.test(yol) || /\.html?$/i.test(yol)) && !yol.startsWith('/api/') && !yol.startsWith('/__');
  return {
    ts: Math.round(kayit.ts * 1000),
    uygulama,
    durum,
    sure: Math.max(0, Number(kayit.duration) || 0) * 1000,
    hata: durum >= 500 && !bakim,
    bakim,
    ip: String(istek.client_ip || istek.remote_ip || ''),
    bot,
    sayfa: !bot && istek.method === 'GET' && durum < 400 && belge
  };
}

/** /usr/lib/update-notifier/apt-check çıktısı ("12;3") → { guncelleme, guvenlik }. */
export function aptCheck(cikti) {
  const m = /(\d+);(\d+)/.exec(String(cikti));
  return m ? { guncelleme: Number(m[1]), guvenlik: Number(m[2]) } : null;
}

/** `journalctl -o json` satırları → { toplam24, toplam15, birimler: { ad: sayı } }. */
export function gunlukHatalari(metin, simdi = Date.now()) {
  const sonuc = { toplam24: 0, toplam15: 0, birimler: {} };
  for (const satir of String(metin).split('\n')) {
    if (!satir.trim()) continue;
    let k; try { k = JSON.parse(satir); } catch { continue; }
    const zaman = Number(k.__REALTIME_TIMESTAMP) / 1000;
    if (!Number.isFinite(zaman) || zaman < simdi - 24 * 3600e3) continue;
    const ad = String(k._SYSTEMD_UNIT || k.SYSLOG_IDENTIFIER || 'diğer').slice(0, 60);
    sonuc.toplam24 += 1;
    if (zaman >= simdi - 15 * 60e3) sonuc.toplam15 += 1;
    sonuc.birimler[ad] = (sonuc.birimler[ad] || 0) + 1;
  }
  return sonuc;
}

/** RDAP alan adı yanıtı → bitiş tarihi (epoch ms) ya da null. */
export function rdapBitis(yanit) {
  const olay = Array.isArray(yanit?.events) ? yanit.events.find((e) => e?.eventAction === 'expiration') : null;
  const t = olay ? Date.parse(olay.eventDate) : NaN;
  return Number.isFinite(t) ? t : null;
}

/** KEY=VALUE ortam dosyası → nesne (yorumlar ve boş satırlar atlanır, tırnaklar soyulur). */
export function ortamDosyasi(metin) {
  const sonuc = {};
  for (const satir of String(metin).split('\n')) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(satir);
    if (!m) continue;
    let deger = m[2];
    if ((deger.startsWith('"') && deger.endsWith('"')) || (deger.startsWith("'") && deger.endsWith("'"))) deger = deger.slice(1, -1);
    sonuc[m[1]] = deger;
  }
  return sonuc;
}

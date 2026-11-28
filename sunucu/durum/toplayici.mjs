#!/usr/bin/env node
// Birlikte İyilik takip paneli toplayıcısı. Sunucuda root olarak, kısıtlı bir systemd servisi
// (birlikte-durum.service) içinde sürekli çalışır. Sistem bilgisini, günlük özetlerini ve dış
// servis bilgilerini toplayıp salt okunur bir JSON anlık görüntüsüne yazar; web uygulaması
// yalnızca bu dosyayı okur. Hiçbir gizli değer ya da kişisel veri dosyaya yazılmaz.
//
// Kurulum ve güncelleme: sunucu-kurulum/04-durum.sh (bu klasör /usr/local/lib/birlikte-durum'a kopyalanır).
// Ayarlar (isteğe bağlı): /etc/birlikte/durum.json  { "alanAdi": "...", "hatirlatmalar": [{ "tarih": "2026-12-05", "metin": "..." }] }
import { execFile } from 'node:child_process';
import { X509Certificate } from 'node:crypto';
import { closeSync, existsSync, fstatSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, renameSync, statSync, statfsSync, writeFileSync } from 'node:fs';
import { cpus, hostname, loadavg } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { Cekirdek, SITELER } from './cekirdek.mjs';
import { mmdbAc } from './mmdb.mjs';
import { odalariGetir, projeAyari } from './livekit.mjs';
import * as oku from './okuyucular.mjs';

const calistir = promisify(execFile);
const K = {
  veri: process.env.DURUM_VERI || '/var/lib/birlikte-durum',
  caddy: process.env.DURUM_CADDY_GUNLUK || '/var/log/caddy/erisim.log',
  yayin: '/var/log/birlikte-yayin',
  yedek: '/var/backups/birlikte',
  ortam: '/etc/birlikte',
  sertifika: '/var/lib/caddy/.local/share/caddy/certificates',
  bakim: '/etc/caddy/bakim-acik',
  ayar: '/etc/birlikte/durum.json'
};
const ANLIK = path.join(K.veri, 'anlik.json');
const IC = path.join(K.veri, 'ic');
const KAYIT = path.join(IC, 'durum.json');
const GEOIP = path.join(IC, 'sehir.mmdb');
const UA = 'birlikte-durum/1';

const log = (m) => console.error(`[durum] ${String(m).replace(/\s+/g, ' ').slice(0, 300)}`);
function guvenli(ad, is) { return Promise.resolve().then(is).catch((h) => { hatalar[ad] = String(h?.message || h).slice(0, 160); return null; }); }
const hatalar = {};

mkdirSync(IC, { recursive: true, mode: 0o700 });
let kayit = null;
try { kayit = JSON.parse(readFileSync(KAYIT, 'utf8')); } catch { kayit = null; }
const c = new Cekirdek(kayit);
const ilkCalisma = !kayit;

/* ── şehir veritabanı (isteğe bağlı) ── */
let geo = null, geoZaman = 0;
const geoOnbellek = new Map();
function geoYukle() {
  try {
    const m = statSync(GEOIP).mtimeMs;
    if (geo && m === geoZaman) return;
    geo?.kapat?.(); geo = mmdbAc(GEOIP); geoZaman = m; geoOnbellek.clear();
  } catch { geo = null; }
}
function konumBul(ip) {
  if (!geo) return null;
  if (geoOnbellek.has(ip)) return geoOnbellek.get(ip);
  const k = geo.konum(ip);
  if (geoOnbellek.size > 5000) geoOnbellek.clear();
  geoOnbellek.set(ip, k);
  return k;
}

/* ── Caddy erişim günlüğünü kaldığı yerden okur ── */
function caddyOku() {
  let fd;
  try { fd = openSync(K.caddy, 'r'); } catch (h) { hatalar.caddy = 'erişim günlüğü okunamadı'; return; }
  try {
    const st = fstatSync(fd);
    let konum = 0;
    if (c.caddyKonum && c.caddyKonum.ino === st.ino && c.caddyKonum.konum <= st.size) konum = c.caddyKonum.konum;
    let artik = '';
    const tampon = Buffer.alloc(1 << 20);
    while (konum < st.size) {
      const n = readSync(fd, tampon, 0, Math.min(tampon.length, st.size - konum), konum);
      if (n <= 0) break;
      const metin = artik + tampon.subarray(0, n).toString('utf8');
      const satirlar = metin.split('\n');
      artik = satirlar.pop();
      for (const s of satirlar) c.istekEkle(oku.caddySatiri(s), konumBul);
      konum += n;
    }
    // Yarım kalan son satır bir sonraki turda baştan okunur.
    c.caddyKonum = { ino: st.ino, konum: konum - Buffer.byteLength(artik) };
    delete hatalar.caddy;
  } finally { closeSync(fd); }
}

/* ── sistem ── */
let oncekiSayac = null, islemci = null;
function sistem() {
  const sayac = oku.islemciSayaci(readFileSync('/proc/stat', 'utf8'));
  islemci = oku.islemciYuzdesi(oncekiSayac, sayac) ?? islemci;
  oncekiSayac = sayac;
  const bellek = oku.bellek(readFileSync('/proc/meminfo', 'utf8'));
  const disk = oku.disk(statfsSync('/'));
  const acik = oku.acikKalma(readFileSync('/proc/uptime', 'utf8'));
  c.sistemOrnegi(islemci, bellek ? Math.round(bellek.kullanilan / bellek.toplam * 1000) / 10 : null, disk?.kullanilan ?? null);
  return { ad: hostname(), cekirdek: cpus().length, yuk: loadavg().map((n) => Math.round(n * 100) / 100), islemci, bellek, disk, acikSaniye: acik };
}

/* ── sağlık: yerel port ve dışarıdan HTTPS ── */
async function zamanla(url, secenek) {
  const bas = performance.now();
  try {
    const yanit = await fetch(url, { ...secenek, redirect: 'manual', signal: AbortSignal.timeout(secenek.zaman || 8000) });
    const govde = await yanit.text().catch(() => '');
    return { durum: yanit.status, ms: Math.round(performance.now() - bas), bakim: yanit.status === 503 && yanit.headers.has('retry-after'), govde };
  } catch (h) {
    return { durum: 0, ms: null, hata: h?.name === 'TimeoutError' ? 'zaman aşımı' : 'bağlanılamadı' };
  }
}
const olcumler = {};
async function yerelSaglik() {
  await Promise.all(SITELER.map(async (s) => {
    const r = await zamanla(`http://127.0.0.1:${s.port}/__saglik`, { zaman: 3000 });
    let surum = null; try { surum = JSON.parse(r.govde || '{}').surum?.slice(0, 12) || null; } catch { /* yok */ }
    (olcumler[s.ad] ||= {}).yerel = { ok: r.durum === 200, ms: r.ms, surum, t: Date.now() };
  }));
}
// Dışarıdan erişim curl ile ölçülür: Node her ölçümde güvenli bağlantıyı yeniden kurduğu için
// süreyi olduğundan uzun gösteriyordu. Ölçülen, ilk baytın gelme süresidir (Caddy + uygulama).
async function disErisim() {
  // Sırayla: aynı anda dört TLS el sıkışması ölçümü birbirine karıştırmasın.
  for (const s of SITELER) await (async () => {
    const r = await calistir('curl', ['-s', '-o', '/dev/null', '-D', '-', '--max-time', '8', '-A', UA, '-w', '\n__SONUC__ %{http_code} %{time_starttransfer}\n', s.adres], { timeout: 12000 })
      .then(({ stdout }) => oku.curlSonucu(stdout))
      .catch((h) => ({ ...oku.curlSonucu(h.stdout || ''), hata: h.killed || /timed out|28/.test(String(h.code)) ? 'zaman aşımı' : 'bağlanılamadı' }));
    (olcumler[s.ad] ||= {}).dis = { ok: r.durum > 0 && r.durum < 500, durum: r.durum, ms: r.ms, bakim: r.bakim, hata: r.durum ? null : (r.hata || 'bağlanılamadı'), t: Date.now() };
  })();
}
function kesintileriGuncelle() {
  for (const s of SITELER) {
    const o = olcumler[s.ad] || {};
    const yerelOk = o.yerel ? o.yerel.ok : true;
    const disOk = o.dis ? (o.dis.ok || o.dis.bakim) : true;
    c.saglikSonucu(s.ad, yerelOk && disOk);
  }
}

/* ── systemd ── */
const BIRIMLER = ['birlikte@site', 'birlikte@lms', 'birlikte@lmstest', 'birlikte@ekip', 'caddy', 'postgresql', 'birlikte-yedek.timer'];
let servisler = {};
async function servisleriOku() {
  const { stdout } = await calistir('systemctl', ['show', '--timestamp=unix', '-p', 'Id,ActiveState,SubState,ActiveEnterTimestamp,NRestarts,Result', ...BIRIMLER.map((b) => (b.includes('.') ? b : `${b}.service`))], { timeout: 10000 });
  const ham = oku.systemctlShow(stdout);
  servisler = Object.fromEntries(BIRIMLER.map((b) => [b, oku.servisOzeti(ham[b.includes('.') ? b : `${b}.service`])]));
}

/* ── yedek ── */
let yedek = null;
async function yedegiOku() {
  const { stdout } = await calistir('systemctl', ['show', '--timestamp=unix', '-p', 'Result,ExecMainExitTimestamp', 'birlikte-yedek.service'], { timeout: 10000 });
  const s = Object.values(oku.systemctlShow(`Id=x\n${stdout}`))[0] || {};
  const { stdout: zamanlayici } = await calistir('systemctl', ['show', '--timestamp=unix', '-p', 'NextElapseUSecRealtime', 'birlikte-yedek.timer'], { timeout: 10000 });
  const sonraki = oku.systemdZamani(/NextElapseUSecRealtime=(.*)/.exec(zamanlayici)?.[1]);
  const klasorler = existsSync(K.yedek) ? readdirSync(K.yedek).filter((a) => /^\d{4}-\d{2}-\d{2}$/.test(a)).sort() : [];
  const son = klasorler.at(-1);
  let boyut = 0, saglam = false, zaman = oku.systemdZamani(s.ExecMainExitTimestamp);
  if (son) {
    const kok = path.join(K.yedek, son);
    for (const d of readdirSync(kok)) { const st = statSync(path.join(kok, d)); boyut += st.size; if (d === 'SHA256SUMS') { saglam = true; zaman ||= st.mtimeMs; } }
  }
  yedek = { klasor: son || null, zaman, boyut, sonuc: s.Result === 'success' && saglam ? 'success' : (s.Result || 'yok'), adet: klasorler.length, sonraki };
  c.yedekIsle(yedek);
}

/* ── yayınlar ── */
let yayinlar = [];
function yayinlariOku() {
  if (!existsSync(K.yayin)) return;
  const liste = [];
  for (const dosya of readdirSync(K.yayin)) {
    const b = oku.yayinDosyasi(dosya); if (!b) continue;
    const yol = path.join(K.yayin, dosya);
    const st = statSync(yol);
    let icerik = ''; try { icerik = readFileSync(yol, 'utf8').slice(0, 20000); } catch { /* okunamadı */ }
    liste.push({ dosya, ...b, surum: b.surum.slice(0, 7), sonuc: oku.yayinSonucu(icerik, { yas: Date.now() - st.mtimeMs }) });
  }
  liste.sort((a, b) => b.zaman - a.zaman);
  c.yayinlariIsle(liste, ilkCalisma);
  yayinlar = liste.slice(0, 12).map(({ dosya, ...y }) => y);
}

/* ── günlük hataları, güncellemeler, sertifikalar, alan adı ── */
let gunluk = null, guncelleme = null, sertifikalar = [], alanAdi = null;
async function gunluguOku() {
  const { stdout } = await calistir('journalctl', ['-p', 'err', '--since', '-24h', '-o', 'json', '--output-fields=_SYSTEMD_UNIT,SYSLOG_IDENTIFIER', '--no-pager'], { timeout: 20000, maxBuffer: 32 << 20 });
  gunluk = oku.gunlukHatalari(stdout);
}
async function guncellemeleriOku() {
  const r = await calistir('/usr/lib/update-notifier/apt-check', [], { timeout: 60000 }).catch((h) => h);
  guncelleme = oku.aptCheck(`${r.stdout || ''}${r.stderr || ''}`);
}
function sertifikalariOku() {
  const sonuc = [];
  if (!existsSync(K.sertifika)) return;
  for (const saglayici of readdirSync(K.sertifika)) {
    for (const alan of readdirSync(path.join(K.sertifika, saglayici))) {
      const yol = path.join(K.sertifika, saglayici, alan, `${alan}.crt`);
      try { sonuc.push({ alan, bitis: Date.parse(new X509Certificate(readFileSync(yol)).validTo) }); } catch { /* yok */ }
    }
  }
  sertifikalar = sonuc.sort((a, b) => a.bitis - b.bitis);
}
function ayarlar() {
  try { return JSON.parse(readFileSync(K.ayar, 'utf8')); } catch { return {}; }
}
async function alanAdiniOku() {
  const ad = ayarlar().alanAdi || 'birlikteiyilik.com';
  const yanit = await fetch(`https://rdap.verisign.com/com/v1/domain/${encodeURIComponent(ad)}`, { headers: { 'User-Agent': UA, Accept: 'application/rdap+json' }, signal: AbortSignal.timeout(10000) });
  if (!yanit.ok) throw new Error(`RDAP ${yanit.status}`);
  const bitis = oku.rdapBitis(await yanit.json());
  if (bitis) alanAdi = { ad, bitis, kaynak: 'rdap', okundu: Date.now() };
}

/* ── LiveKit ── */
let livekitOdalar = {};
async function livekitOku() {
  const projeler = { canli: 'lms.env', test: 'lmstest.env' };
  const tumu = [];
  for (const [ad, dosya] of Object.entries(projeler)) {
    try {
      const ayar = projeAyari(oku.ortamDosyasi(readFileSync(path.join(K.ortam, dosya), 'utf8')));
      if (!ayar) throw new Error('ayar eksik');
      const liste = await odalariGetir(ayar);
      livekitOdalar[ad] = { ok: true, odalar: liste.filter((o) => o.kisi > 0).map(({ kisi, baslangic }) => ({ kisi, baslangic })), t: Date.now() };
      tumu.push(...liste);
      delete hatalar[`livekit-${ad}`];
    } catch (h) {
      livekitOdalar[ad] = { ok: false, odalar: [], t: Date.now() };
      hatalar[`livekit-${ad}`] = String(h?.message || h).slice(0, 120);
    }
  }
  c.livekitOlcumu(tumu);
}

/* ── anlık görüntüyü yaz ── */
let sistemBilgisi = null;
function yaz() {
  const simdi = Date.now();
  const ayar = ayarlar();
  const anlik = {
    surum: 1,
    uretildi: simdi,
    sunucu: { ...sistemBilgisi, gecmis: c.gecmis, diskEgilimi: c.diskEgilimi() },
    servisler,
    siteler: SITELER.map((s) => c.siteOzeti(s, olcumler[s.ad], simdi)),
    ziyaret: c.ziyaretOzeti(simdi),
    livekit: { ...c.livekitOzeti(simdi), projeler: livekitOdalar },
    yedek,
    yayinlar,
    olaylar: c.olaylar.slice(0, 40),
    gunluk,
    guvenlik: { ...guncelleme, yenidenBaslatma: existsSync('/var/run/reboot-required'), bakimModu: existsSync(K.bakim) },
    sertifikalar,
    alanAdi: alanAdi || (ayar.alanAdiBitis ? { ad: ayar.alanAdi || 'birlikteiyilik.com', bitis: Date.parse(ayar.alanAdiBitis), kaynak: 'ayar' } : null),
    hatirlatmalar: Array.isArray(ayar.hatirlatmalar) ? ayar.hatirlatmalar.slice(0, 20).map((h) => ({ tarih: String(h.tarih || '').slice(0, 10), metin: String(h.metin || '').slice(0, 140) })) : [],
    sehirVerisi: Boolean(geo),
    hatalar: { ...hatalar }
  };
  const gecici = `${ANLIK}.${process.pid}.tmp`;
  writeFileSync(gecici, JSON.stringify(anlik), { mode: 0o640 });
  renameSync(gecici, ANLIK);
}
function kaydet() {
  const gecici = `${KAYIT}.tmp`;
  writeFileSync(gecici, JSON.stringify(c.disaAktar()), { mode: 0o600 });
  renameSync(gecici, KAYIT);
}

/* ── zamanlama ── */
function her(saniye, is, ilk = true) {
  let calisiyor = false;
  const tur = async () => { if (calisiyor) return; calisiyor = true; try { await is(); } finally { calisiyor = false; } };
  if (ilk) tur();
  return setInterval(tur, saniye * 1000);
}

geoYukle();
await guvenli('sistem', () => { sistemBilgisi = sistem(); });
await Promise.all([
  guvenli('caddy', caddyOku), guvenli('saglik', yerelSaglik), guvenli('dis', disErisim), guvenli('servis', servisleriOku),
  guvenli('yedek', yedegiOku), guvenli('yayin', yayinlariOku), guvenli('livekit', livekitOku), guvenli('gunluk', gunluguOku),
  guvenli('guncelleme', guncellemeleriOku), guvenli('sertifika', sertifikalariOku), guvenli('alanadi', alanAdiniOku)
]);
kesintileriGuncelle();
c.bayrak('bakim', existsSync(K.bakim), 'Bakım modu açıldı', 'Bakım modu kapandı');
yaz(); kaydet();
log(`başladı; ${ilkCalisma ? 'ilk çalışma' : 'önceki durum yüklendi'}; şehir verisi ${geo ? 'var' : 'yok'}`);

her(10, async () => {
  await guvenli('sistem', () => { sistemBilgisi = sistem(); });
  await guvenli('caddy', caddyOku);
  await guvenli('saglik', yerelSaglik);
  kesintileriGuncelle();
  c.temizle();
  guvenli('yaz', yaz);
}, false);
her(30, () => Promise.all([guvenli('livekit', livekitOku), guvenli('servis', servisleriOku)]), false);
her(60, async () => {
  await Promise.all([guvenli('dis', disErisim), guvenli('yedek', yedegiOku), guvenli('yayin', yayinlariOku)]);
  c.bayrak('bakim', existsSync(K.bakim), 'Bakım modu açıldı', 'Bakım modu kapandı');
  c.bayrak('yenidenBaslatma', existsSync('/var/run/reboot-required'), 'Güncelleme sonrası yeniden başlatma bekleniyor', null);
  geoYukle();
  guvenli('kaydet', kaydet);
}, false);
her(300, () => guvenli('gunluk', gunluguOku), false);
her(1800, () => Promise.all([guvenli('guncelleme', guncellemeleriOku), guvenli('sertifika', sertifikalariOku)]), false);
her(6 * 3600, () => guvenli('alanadi', alanAdiniOku), false);

for (const sinyal of ['SIGTERM', 'SIGINT']) {
  process.once(sinyal, () => { try { kaydet(); } catch (h) { log(`kaydedilemedi: ${h.message}`); } process.exit(0); });
}
process.on('unhandledRejection', (h) => log(`yakalanmamış hata: ${h?.message || h}`));

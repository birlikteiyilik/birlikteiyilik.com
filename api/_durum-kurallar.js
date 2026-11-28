// Takip paneli kuralları: toplayıcının anlık görüntüsünden "her şey yolunda mı?" sorusunun
// cevabını çıkarır. Üç seviye vardır: yolunda, dikkat (sarı), sorun (kırmızı). Veri eskidiyse
// "baglanti" döner; panel eski bilgiyi güncelmiş gibi göstermez.
//
// Eşikler Uğur'la kararlaştırıldı (28 Kasım 2026). Değiştirmek için yalnızca ESIK'e dokunun.

export const ESIK = {
  kesintiMs: 60e3,          // bir site bu süreden uzun açılmıyorsa sorun
  hata15Sorun: 10,          // 15 dakikada bundan fazla 5xx → sorun; 1-10 arası → dikkat
  alanAdiGun: 45,           // alan adının bitmesine bundan az gün → dikkat
  sertifikaGun: 20,         // Caddy 30 gün kala kendisi yeniler; 20 günün altı yenilenemediğini gösterir
  sertifikaSorunGun: 7,
  livekitTahminOran: 0.8,   // ay sonu tahmini sınırın %80'ini geçerse dikkat
  diskDikkat: 80, diskSorun: 90,
  yedekSaat: 26,            // son yedek bundan eskiyse dikkat (yedek her gece 03.30'da)
  islemciYogun: 80, bellekYogun: 85,
  yayinSaat: 24,            // başarısız yayın bu süre boyunca (ya da sonraki başarılı yayına kadar) gösterilir
  eskimeMs: 120e3           // anlık görüntü bundan eskiyse bağlantı koptu
};

const SAYI = ['Hiç', 'Bir', 'İki', 'Üç', 'Dört'];
const iki = (n) => String(n).padStart(2, '0');
/** İstanbul saatiyle "16.12" (UTC+3, yaz saati yok). */
export function saatTR(t) { const d = new Date(t + 3 * 3600e3); return `${iki(d.getUTCHours())}.${iki(d.getUTCMinutes())}`; }
/** İstanbul saatiyle "1 Ocak 2027". */
export function tarihTR(t) {
  const AY = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'];
  const d = new Date(t + 3 * 3600e3); return `${d.getUTCDate()} ${AY[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}
const gunKaldi = (t, simdi) => Math.floor((t - simdi) / 86400e3);
const yuzde = (k, t) => (t ? Math.round((k / t) * 1000) / 10 : null);

/** Sunucunun yükü: { islemci, bellek, disk } yüzdeleri ve tek kelimelik yargı. */
export function sunucuYargisi(sunucu) {
  const islemci = sunucu?.islemci ?? null;
  const bellek = sunucu?.bellek ? yuzde(sunucu.bellek.kullanilan, sunucu.bellek.toplam) : null;
  const disk = sunucu?.disk ? yuzde(sunucu.disk.kullanilan, sunucu.disk.toplam) : null;
  const yogun = (islemci ?? 0) >= ESIK.islemciYogun || (bellek ?? 0) >= ESIK.bellekYogun || (disk ?? 0) >= ESIK.diskDikkat;
  return { islemci, bellek, disk, yargi: yogun ? 'yoğun' : 'rahat' };
}

/**
 * @param {object|null} a toplayıcının anlık görüntüsü
 * @returns {{ seviye: 'yolunda'|'dikkat'|'sorun'|'baglanti'|'veri-yok', baslik: string, aciklama: string, maddeler: Array<{seviye,konu,metin,kaynak}> }}
 */
export function degerlendir(a, simdi = Date.now()) {
  if (!a || typeof a !== 'object' || !a.uretildi) {
    return { seviye: 'veri-yok', baslik: 'Veri bekleniyor', aciklama: 'Sunucudaki toplayıcı henüz veri yazmadı.', maddeler: [] };
  }
  const maddeler = [];
  const ekle = (seviye, konu, metin, kaynak) => maddeler.push({ seviye, konu, metin, kaynak });

  /* siteler */
  const siteler = Array.isArray(a.siteler) ? a.siteler : [];
  let kapaliSite = 0;
  for (const s of siteler) {
    const hata = s.son15?.hata || 0;
    if (s.kapaliSinds && simdi - s.kapaliSinds >= ESIK.kesintiMs) {
      kapaliSite += 1;
      const dk = Math.max(1, Math.round((simdi - s.kapaliSinds) / 60e3));
      ekle('sorun', `${s.baslik} açılmıyor`, `${dk} dakikadır yanıt vermiyor. Sunucu servisi kendiliğinden yeniden başlatmayı dener.`, `site:${s.ad}`);
    } else if (hata > ESIK.hata15Sorun) {
      ekle('sorun', `${s.baslik} hata veriyor`, `Son 15 dakikada ${hata} istek hatayla döndü.`, `site:${s.ad}`);
    } else if (hata > 0) {
      ekle('dikkat', `${s.baslik} ara sıra hata veriyor`, `Son 15 dakikada ${hata} istek hatayla döndü.`, `site:${s.ad}`);
    }
  }

  /* temel servisler */
  const sv = a.servisler || {};
  if (sv.caddy && sv.caddy.durum !== 'active') ekle('sorun', 'Ön sunucu çalışmıyor', 'Sitelere dışarıdan erişilemiyor olabilir.', 'servis:caddy');
  if (sv.postgresql && sv.postgresql.durum !== 'active') ekle('sorun', 'Veritabanı çalışmıyor', 'Ana site ve Ekip veri kaydedemez.', 'servis:postgresql');

  /* yayınlar: her uygulamanın en son yayını başarısızsa */
  const sonYayin = {};
  for (const y of a.yayinlar || []) if (y.sonuc !== 'suruyor' && !sonYayin[y.uygulama]) sonYayin[y.uygulama] = y;
  const ADLAR = Object.fromEntries(siteler.map((s) => [s.ad, s.baslik]));
  for (const y of Object.values(sonYayin)) {
    if (!['basarisiz', 'geri-alindi'].includes(y.sonuc) || simdi - y.zaman > ESIK.yayinSaat * 3600e3) continue;
    ekle('sorun', `${ADLAR[y.uygulama] || y.uygulama} güncellemesi başarısız oldu`,
      y.sonuc === 'geri-alindi' ? `Saat ${saatTR(y.zaman)} yayını sağlık denetiminden geçemedi; site önceki sürümle çalışıyor.` : `Saat ${saatTR(y.zaman)} yayını tamamlanamadı.`, `yayin:${y.uygulama}`);
  }

  /* yedek */
  if (a.yedek) {
    if (a.yedek.sonuc && a.yedek.sonuc !== 'success') ekle('sorun', 'Gece yedeği alınamadı', 'Son yedekleme başarısız oldu ya da yarım kaldı.', 'yedek');
    else if (a.yedek.zaman && simdi - a.yedek.zaman > ESIK.yedekSaat * 3600e3) {
      ekle('dikkat', 'Yedek gecikti', `Son yedek ${Math.round((simdi - a.yedek.zaman) / 3600e3)} saat önce alındı.`, 'yedek');
    }
  }

  /* LiveKit */
  const lk = a.livekit;
  if (lk?.sinir) {
    if (lk.dakika >= lk.sinir) ekle('sorun', 'LiveKit dakikaları bitti', 'Ay sonuna kadar yeni canlı ders bağlantısı kurulamaz.', 'livekit');
    else if (lk.tahmin && lk.tahmin >= lk.sinir * ESIK.livekitTahminOran) {
      ekle('dikkat', 'LiveKit dakikaları yetmeyebilir', `Bu hızla ay sonunda yaklaşık ${lk.tahmin.toLocaleString('tr-TR')} dakikaya varır; sınır ${lk.sinir.toLocaleString('tr-TR')}.`, 'livekit');
    }
  }
  const projeler = lk?.projeler || {};
  const ulasilamayan = Object.entries(projeler).filter(([, p]) => p && p.ok === false).map(([ad]) => (ad === 'canli' ? 'canlı' : ad));
  if (ulasilamayan.length) ekle('dikkat', "LiveKit'e ulaşılamıyor", `${ulasilamayan.join(' ve ')} proje için canlı ders bilgisi alınamadı.`, 'livekit');

  /* sunucu */
  const yuk = sunucuYargisi(a.sunucu);
  if ((yuk.disk ?? 0) >= ESIK.diskSorun) ekle('sorun', 'Disk dolmak üzere', `Disk %${yuk.disk} dolu.`, 'sunucu');
  else if ((yuk.disk ?? 0) >= ESIK.diskDikkat) ekle('dikkat', 'Disk doluyor', `Disk %${yuk.disk} dolu.`, 'sunucu');
  if ((yuk.islemci ?? 0) >= ESIK.islemciYogun) ekle('dikkat', 'Sunucu yoğun', `İşlemci %${Math.round(yuk.islemci)} kullanımda.`, 'sunucu');
  if ((yuk.bellek ?? 0) >= ESIK.bellekYogun) ekle('dikkat', 'Bellek doluyor', `Bellek %${Math.round(yuk.bellek)} kullanımda.`, 'sunucu');
  if (a.guvenlik?.yenidenBaslatma) ekle('dikkat', 'Yeniden başlatma bekleniyor', 'Güvenlik güncellemesi sonrası; gece 04.30\'da kendiliğinden yapılır.', 'sunucu');
  if (a.guvenlik?.bakimModu) ekle('dikkat', 'Bakım modu açık', 'Ziyaretçiler bakım sayfasını görüyor.', 'bakim');

  /* alan adı ve sertifikalar */
  if (a.alanAdi?.bitis) {
    const gun = gunKaldi(a.alanAdi.bitis, simdi);
    if (gun < 0) ekle('sorun', 'Alan adının süresi doldu', `Bitiş tarihi: ${tarihTR(a.alanAdi.bitis)}. Natro'dan hemen yenilenmeli.`, 'alanadi');
    else if (gun < ESIK.alanAdiGun) ekle('dikkat', `Alan adı ${gun} gün sonra bitiyor`, `Bitiş tarihi: ${tarihTR(a.alanAdi.bitis)}. Natro'dan yenilenmeli.`, 'alanadi');
  }
  const ilkSertifika = (a.sertifikalar || []).filter((s) => s.bitis).sort((x, y) => x.bitis - y.bitis)[0];
  if (ilkSertifika) {
    const gun = gunKaldi(ilkSertifika.bitis, simdi);
    if (gun < ESIK.sertifikaSorunGun) ekle('sorun', 'Güvenlik sertifikası bitiyor', `${ilkSertifika.alan} için ${Math.max(0, gun)} gün kaldı ve yenilenemedi.`, 'sertifika');
    else if (gun < ESIK.sertifikaGun) ekle('dikkat', 'Sertifika yenilenmedi', `${ilkSertifika.alan} için ${gun} gün kaldı; normalde 30 gün kala yenilenir.`, 'sertifika');
  }

  maddeler.sort((x, y) => (x.seviye === y.seviye ? 0 : x.seviye === 'sorun' ? -1 : 1));
  const sorunlar = maddeler.filter((m) => m.seviye === 'sorun');
  const acik = siteler.length - kapaliSite;
  const ozet = `${SAYI[acik] || acik} site açık, sunucu ${yuk.yargi}.`;

  let sonuc;
  if (sorunlar.length) {
    const ilk = sorunlar[0];
    let aciklama = ilk.metin;
    if (ilk.kaynak?.startsWith('site:') && kapaliSite <= 1 && acik > 0) aciklama += ` Diğer siteler açık.`;
    if (sorunlar.length > 1) aciklama += ` Ayrıca ${sorunlar.length - 1} sorun daha var.`;
    sonuc = { seviye: 'sorun', baslik: ilk.konu, aciklama, maddeler };
  } else {
    sonuc = { seviye: maddeler.length ? 'dikkat' : 'yolunda', baslik: 'Her şey yolunda', aciklama: ozet, maddeler };
  }
  if (simdi - a.uretildi > ESIK.eskimeMs) {
    const dk = Math.max(1, Math.round((simdi - a.uretildi) / 60e3));
    return { ...sonuc, seviye: 'baglanti', baslik: 'Bağlantı koptu', aciklama: `Sunucudan ${dk} dakikadır veri gelmiyor. Gösterilen bilgiler saat ${saatTR(a.uretildi)} itibarıyla.`, oncekiSeviye: sonuc.seviye };
  }
  return sonuc;
}

/* Canlı dersin ses düzeni: iki ses seviyesi ve mikrofon izin kuralları.

   Mikrofon yalnız kişinin kendi düğmesiyle ve hocanın kurallarıyla (tek öğrenci, herkesi sustur, söz ver) değişir;
   anlatımın çalması mikrofonu kendiliğinden kapatıp açmaz.

   Seviyeler cihaz başınadır (localStorage). iPad/iPhone Safari <audio>.volume değerini yok sayar; orada
   kaydırıcı kapalı gösterilir ve cihazın ses tuşları kullanılır (hacimDestegi). */
(function () {
  'use strict';
  var DO = (typeof window !== 'undefined' && window.DO) || null;

  /* ---------- Saf kurallar (Node testlerinde de çalışır) ---------- */
  var KIMLIK = /^[A-Za-z0-9_-]{1,128}$/, EN_COK = 32;
  function varsayilan() { return {tum: false, izin: {}, mik: {}, kam: {}}; }
  function harita(x, tur) {
    var sonuc = {};
    if (!x || typeof x !== 'object' || Array.isArray(x)) return sonuc;
    Object.keys(x).slice(0, EN_COK).forEach(function (id) {
      if (!KIMLIK.test(id) || id === '__proto__') return;
      var v = x[id];
      if (tur === 'sayi' ? Number.isSafeInteger(v) && v > 0 : v === true) sonuc[id] = v;
    });
    return sonuc;
  }
  // Ağdan gelen durumu güvenli biçime çevirir; bozuk alanlar atılır.
  function temizle(x) {
    if (!x || typeof x !== 'object' || Array.isArray(x)) return varsayilan();
    return {tum: x.tum === true, izin: harita(x.izin, 'sayi'), mik: harita(x.mik, 'dogru'), kam: harita(x.kam, 'dogru')};
  }
  function kopya(d) { return temizle(d); }
  function micKilitli(d, id) { d = d || varsayilan(); return !!(d.mik[id] || d.tum && !d.izin[id]); }
  function kamKilitli(d, id) { d = d || varsayilan(); return !!d.kam[id]; }
  function herkesiSustur(d) { var n = kopya(d); n.tum = true; n.izin = {}; return n; }
  function herkesinSesiniAc(d) { var n = kopya(d); n.tum = false; n.izin = {}; n.mik = {}; return n; }
  // Tek öğrenci: kilitle ya da kilidi aç. Kilit kapanırken söz kaydı tutulur; öğrenci bundan "söz verildi" anlar.
  function mikDegistir(d, id, kapali) {
    var n = kopya(d);
    if (!KIMLIK.test(id)) return n;
    if (kapali) { n.mik[id] = true; delete n.izin[id]; }
    else { delete n.mik[id]; if (n.tum || micKilitli(d, id)) n.izin[id] = (n.izin[id] || 0) + 1; }
    return n;
  }
  function sozVer(d, id) {
    var n = kopya(d);
    if (!KIMLIK.test(id)) return n;
    delete n.mik[id]; n.izin[id] = (n.izin[id] || 0) + 1;
    return n;
  }
  function kamDegistir(d, id, kapali) {
    var n = kopya(d);
    if (!KIMLIK.test(id)) return n;
    if (kapali) n.kam[id] = true; else delete n.kam[id];
    return n;
  }
  var kural = {varsayilan: varsayilan, temizle: temizle, micKilitli: micKilitli, kamKilitli: kamKilitli,
    herkesiSustur: herkesiSustur, herkesinSesiniAc: herkesinSesiniAc, mikDegistir: mikDegistir, sozVer: sozVer, kamDegistir: kamDegistir};

  /* ---------- Ses oturumu (WebKit Audio Session API) ----------
     iPadOS/iOS Safari'de sayfanın ses oturumu türü 'auto' iken sistem, o anki sese göre kategori seçer (yalnız oynatma, çağrı, ortam).
     Derste anlatım/efekt çalınca ya da mikrofon susturulup açılınca bu seçim değişirse, sesli görüşmenin yankı engelleyicisi
     (voice processing) uzak uçtaki sesi referans olarak kaybedebilir; hocanın sesi öğrencinin mikrofonundan geri döner.
     Görüşme bağlıyken tür 'play-and-record' (çağrı) olarak sabitlenir, ayrılınca eski türüne ('auto') döner.
     Destek yoksa (Chrome, Firefox, eski Safari: navigator.audioSession yok) hiçbir şey yapılmaz. */
  var CAGRI_TURU = 'play-and-record';
  function oturum(nav) {
    var onceki = null, acik = false;
    function api() { try { var s = nav && nav.audioSession; return s && typeof s === 'object' && 'type' in s ? s : null; } catch (e) { return null; } }
    return {
      destek: function () { return !!api(); },
      // Bağlantı sırasında ve ekran öne dönünce çağrılır: tür başka bir şeye geçmişse yeniden sabitler. Sabitlendiyse true.
      ac: function () {
        var s = api(); if (!s) return false;
        try {
          if (!acik) { onceki = s.type; acik = true; }
          if (s.type !== CAGRI_TURU) s.type = CAGRI_TURU;
          return s.type === CAGRI_TURU;
        } catch (e) { return false; }
      },
      // Görüşme bitince eski türe döner. Tür bu arada başka biri tarafından değiştirildiyse ona dokunulmaz.
      birak: function () {
        if (!acik) return false;
        acik = false;
        var s = api(), hedef = onceki && onceki !== CAGRI_TURU ? onceki : 'auto'; onceki = null;
        if (!s) return false;
        try { if (s.type === CAGRI_TURU) s.type = hedef; } catch (e) { return false; }
        return true;
      },
      acik: function () { return acik; }
    };
  }

  /* ---------- Yankı engelleme kipi (Media Capture: echoCancellation true | false | 'all' | 'remote-only') ----------
     true: tarayıcının varsayılanı; çoğu cihazda yalnız WebRTC'den gelen uzak sesi hoparlör sinyali sayar.
     'all': cihazın çaldığı BÜTÜN sesi (WebRTC, <audio> öğeleri, Web Audio) hoparlör sinyali sayıp mikrofondan çıkarır.
     Destek çalışma anında izin verilen yeteneklerden anlaşılır (track.getCapabilities().echoCancellation dizisi 'all' içerir).
     Desteklenmiyorsa true kalır. 'all' hiçbir zaman {exact: ...} ile istenmez; reddedilirse mevcut iz olduğu gibi çalışır.
     Not: getSettings().echoCancellation 'all' uygulanınca bile true döner (Chrome); asıl kip getConstraints()'te görünür. */
  var YANKI_TUM = 'all';
  // Yeteneklerden kipi seçer: 'all' destekleniyorsa 'all', yetenek bilgisi varsa true, bilgi yoksa ya da hata varsa mevcut kip (yoksa true).
  function yankiKipiSec(yetenek, mevcut) {
    var onceki = mevcut === undefined || mevcut === null ? true : mevcut;
    try {
      var liste = yetenek && yetenek.echoCancellation;
      if (!Array.isArray(liste)) return onceki;
      return liste.indexOf(YANKI_TUM) >= 0 ? YANKI_TUM : true;
    } catch (e) { return onceki; }
  }
  function okuSessiz(fn) { try { return fn(); } catch (e) { return undefined; } }
  // Bir MediaStreamTrack'in şu an geçerli yankı kipi: uygulanmış 'all' kısıtı varsa 'all', yoksa ayar değeri.
  function yankiEtkin(ham) {
    if (!ham) return null;
    var kisit = okuSessiz(function () { return ham.getConstraints(); }), ayar = okuSessiz(function () { return ham.getSettings(); });
    if (kisit && kisit.echoCancellation === YANKI_TUM) return YANKI_TUM;
    return ayar && ayar.echoCancellation !== undefined ? ayar.echoCancellation : null;
  }
  /* Kip seçimi (A/B): ?yanki=standart yankı engellemeyi Chrome'un kendi AEC3'üne (true) bırakır, ?yanki=tam 'all' kipini dener,
     ?yanki=varsayilan seçimi siler. Seçim sekme boyunca sessionStorage'da kalır. Parametresiz ve kayıtsız varsayılan 'standart'tır:
     Chrome'da 'all' Windows'ta sistem geri döngüsünü, Android'de cihazın donanım yankı engelleyicisini referans alabilir ve hocanın
     sesi öğrenciden geri dönebilir (docs/CANLI-DERS.md). Dönüş: 'standart' | 'tam' | null (seçim yok = varsayılan). */
  var YANKI_ANAHTAR = 'biri:yanki';
  function yankiSecimOku(arama, depo) {
    var istek = null;
    try { var m = /[?&]yanki=([^&#]*)/.exec(typeof arama === 'string' ? arama : ''); if (m) istek = decodeURIComponent(m[1]).toLowerCase(); } catch (e) { istek = null; }
    if (istek === 'standart' || istek === 'tam') { try { if (depo) depo.setItem(YANKI_ANAHTAR, istek); } catch (e) { /* depo yok: seçim bu sayfa için geçerli */ } return istek; }
    if (istek === 'varsayilan' || istek === 'sifirla') { try { if (depo) depo.removeItem(YANKI_ANAHTAR); } catch (e) { /* silinemedi */ } return null; }
    try { var kayitli = depo ? depo.getItem(YANKI_ANAHTAR) : null; return kayitli === 'standart' || kayitli === 'tam' ? kayitli : null; } catch (e) { return null; }
  }
  /* Yayındaki mikrofon izine (ham MediaStreamTrack) seçilen kipi uygular; diğer kısıtlar (gürültü, kazanç, ses yalıtımı) korunur,
     cihaz seçimine dokunulmaz. Tekrar çağrılması zararsızdır. Asla atmaz.
     secim 'tam' ise en güçlü kip ('all') denenir; aksi hâlde (standart) 'all' hiç istenmez ve önceki bir 'all' kısıtı true'ya geri alınır.
     Sonuç: {kip: geçerli kip, uygulandi: 'all' şu an geçerli mi, destek: 'all' desteklendi mi} */
  async function yankiUygula(ham, secim) {
    var bos = {kip: yankiEtkin(ham), uygulandi: false, destek: false};
    if (!ham || ham.readyState === 'ended' || typeof ham.applyConstraints !== 'function') return bos;
    var mevcut = yankiEtkin(ham);
    var kip = yankiKipiSec(okuSessiz(function () { return ham.getCapabilities(); }), mevcut);
    if (secim !== 'tam') {
      if (mevcut !== YANKI_TUM) return {kip: mevcut, uygulandi: false, destek: kip === YANKI_TUM};
      var eski = okuSessiz(function () { return Object.assign({}, ham.getConstraints()); }) || {};
      delete eski.deviceId; delete eski.groupId;
      try { await ham.applyConstraints(Object.assign({}, eski, {echoCancellation: true})); } catch (e) { /* geri alınamadı: iz önceki kısıtlarıyla çalışır */ }
      return {kip: yankiEtkin(ham), uygulandi: false, destek: true};
    }
    if (kip !== YANKI_TUM) return bos;
    if (mevcut === YANKI_TUM) return {kip: YANKI_TUM, uygulandi: true, destek: true};
    var kisit = okuSessiz(function () { return Object.assign({}, ham.getConstraints()); }) || {};
    delete kisit.deviceId; delete kisit.groupId;
    kisit.noiseSuppression = true; kisit.autoGainControl = true;
    try { await ham.applyConstraints(Object.assign({}, kisit, {echoCancellation: YANKI_TUM})); }
    catch (e) { return {kip: yankiEtkin(ham), uygulandi: false, destek: true}; }      // reddedildi: iz önceki kısıtlarıyla çalışır
    var ayar = okuSessiz(function () { return ham.getSettings(); });
    if (ayar && ayar.echoCancellation === false) {                                   // 'all' yankı engellemeyi kapattıysa geri al
      try { await ham.applyConstraints(Object.assign({}, kisit, {echoCancellation: true})); } catch (e) { /* önceki kısıtlar zaten yok */ }
      return {kip: yankiEtkin(ham), uygulandi: false, destek: true};
    }
    return {kip: yankiEtkin(ham), uygulandi: yankiEtkin(ham) === YANKI_TUM, destek: true};
  }
  var yanki = {kipiSec: yankiKipiSec, etkin: yankiEtkin, uygula: yankiUygula, secimOku: yankiSecimOku, tum: YANKI_TUM};

  /* ---------- Ses düzeni (A/B): ?ses=yeni | ?ses=eski ----------
     yeni (varsayılan): Chromium'da mikrofon kısıtına voiceIsolation:false açıkça yazılır ve LiveKit'in kendi AudioContext'i bağlantıdan hemen sonra
       bırakılır (görüşme boyunca çalışan boş bir Web Audio çıkışı kalmaz); room.startAudio() yalnız oynatma gerçekten engelliyse çağrılır.
     eski: önceki davranış (voiceIsolation:true, LiveKit bağlamı açık, bağlanınca startAudio).
     Seçim sekme boyunca sessionStorage'da kalır; ?ses=varsayilan seçimi siler.
     Chromium kaynak notu: voiceIsolation kısıtı yalnız ChromeOS ve CHROME_WIDE_ECHO_CANCELLATION (Windows, macOS, Linux) derlemelerinde desteklenir,
     Android'de desteklenmez (ideal kısıt olarak sessizce yok sayılır). Destekleyen sistemde ses servisinde ek bir ses işleme adımı çalıştırır. */
  var DUZEN_ANAHTAR = 'biri:ses-duzeni';
  function duzenSecimOku(arama, depo) {
    var istek = null;
    try { var m = /[?&]ses=([^&#]*)/.exec(typeof arama === 'string' ? arama : ''); if (m) istek = decodeURIComponent(m[1]).toLowerCase(); } catch (e) { istek = null; }
    if (istek === 'eski' || istek === 'yeni') { try { if (depo) depo.setItem(DUZEN_ANAHTAR, istek); } catch (e) { /* depo yok: seçim bu sayfa için geçerli */ } return istek; }
    if (istek === 'varsayilan' || istek === 'sifirla') { try { if (depo) depo.removeItem(DUZEN_ANAHTAR); } catch (e) { /* silinemedi */ } return 'yeni'; }
    try { return depo && depo.getItem(DUZEN_ANAHTAR) === 'eski' ? 'eski' : 'yeni'; } catch (e) { return 'yeni'; }
  }
  // Chromium tabanlı motor mu? (HeadlessChrome da sayılır.) iOS'taki bütün tarayıcılar (CriOS dahil) WebKit'tir; Firefox ve Safari Chromium değildir.
  function chromiumMu(ua) {
    ua = typeof ua === 'string' ? ua : '';
    return /(?:Chrome|Chromium)\/\d/.test(ua) && !/\b(?:iPhone|iPad|iPod|CriOS|FxiOS|EdgiOS)\b/.test(ua);
  }
  // LiveKit audioCaptureDefaults: LiveKit voiceIsolation:true verir; birleştirme yalnız tanımsız alanları doldurduğu için false açıkça yazılmalıdır.
  function yakalamaVarsayilan(ua, duzen) {
    return {echoCancellation: true, noiseSuppression: true, autoGainControl: true, voiceIsolation: !(duzen !== 'eski' && chromiumMu(ua))};
  }
  var duzen = {secimOku: duzenSecimOku, chromiumMu: chromiumMu, yakalama: yakalamaVarsayilan, anahtar: DUZEN_ANAHTAR};

  if (typeof module === 'object' && module.exports) module.exports = {kural: kural, oturum: oturum, yanki: yanki, duzen: duzen};
  if (!DO) return;

  /* ---------- Ses seviyeleri ---------- */
  var ANAHTAR = {ders: 'biri:ses:ders', konusma: 'biri:ses:konusma'};
  var S = DO.Ses = {dersSesi: 1, konusmaSesi: 1, kural: kural, oturum: oturum, yanki: yanki, duzen: duzen};
  var kayitlar = [], zamanlayici = null, hacimVar = null;
  var engeller = [], engelKatman = null;

  function sinirla(v) { v = Number(v); return isFinite(v) ? Math.min(1, Math.max(0, v)) : 1; }
  function oku(anahtar) {
    try { var v = window.localStorage.getItem(anahtar); return v == null ? 1 : sinirla(JSON.parse(v)); } catch (e) { return 1; }
  }
  function yaz(anahtar, v) { try { window.localStorage.setItem(anahtar, JSON.stringify(v)); } catch (e) { /* kayıt kapalı: seviye bu sayfada sürer */ } }
  S.yukle = function () { S.dersSesi = oku(ANAHTAR.ders); S.konusmaSesi = oku(ANAHTAR.konusma); };
  S.yukle();

  // iOS ve iPadOS Safari <audio>.volume yazmayı yok sayar (hep 1 okunur); orada seviye cihaz tuşlarındadır.
  S.hacimDestegi = function () {
    if (hacimVar !== null) return hacimVar;
    try { var a = new window.Audio(); a.volume = 0.5; hacimVar = a.volume === 0.5; } catch (e) { hacimVar = false; }
    return hacimVar;
  };
  S.hacimDestegiSifirla = function () { hacimVar = null; };

  function yerelHacim(a) {
    for (var o = Object.getPrototypeOf(a); o; o = Object.getPrototypeOf(o)) {
      var d = Object.getOwnPropertyDescriptor(o, 'volume');
      if (d && d.set) return d;
    }
    return null;
  }
  function uygula(a) {
    var k = a.__sesKayit; if (!k) return;
    try { k.yaz(k.mantik * S.dersSesi); } catch (e) { /* öğe kapandı */ }
  }
  /* Kod ses öğesinin volume değerini 0..1 olarak yazmaya devam eder (efekt tutamaçları gibi);
     cihaza giden değer bununla "Ders sesi" çarpımıdır. */
  function sarmala(a) {
    var yerel = yerelHacim(a), mantik = typeof a.volume === 'number' ? a.volume : 1, depo = {v: mantik};
    var k = a.__sesKayit = {mantik: mantik, yaz: function (v) { if (yerel) yerel.set.call(a, v); else depo.v = v; }};
    try {
      Object.defineProperty(a, 'volume', {configurable: true, enumerable: true,
        get: function () { return k.mantik; }, set: function (v) { k.mantik = sinirla(v); uygula(a); }});
    } catch (e) { delete a.__sesKayit; return; }
    uygula(a);
  }
  var OLAYLAR = ['play', 'playing', 'pause', 'ended', 'emptied', 'volumechange', 'error'];
  S.kaydet = function (a, secenek) {
    if (!a || a.__sesKaydedildi) return a;
    a.__sesKaydedildi = true;
    if (S.hacimDestegi()) sarmala(a);
    kayitlar.push(typeof WeakRef === 'function' ? new WeakRef(a) : {deref: function () { return a; }, guclu: true});
    if (a.addEventListener) OLAYLAR.forEach(function (ad) { a.addEventListener(ad, S.degerlendir); });
    if (!zamanlayici && typeof setInterval === 'function') zamanlayici = setInterval(S.degerlendir, 250);
    return a;
  };
  // Ses öğesi bir şey çalmaya başlayınca ya da bitince, bekleyen "sesi aç" engelleri gözden geçirilir.
  S.degerlendir = function () { if (engeller.length) S.engelDegerlendir(); };
  function hepsineUygula() {
    kayitlar.forEach(function (r) { var a = r.deref && r.deref(); if (a && a.__sesKayit) uygula(a); });
    S.degerlendir();
  }
  S.dersSesiYaz = function (v) { S.dersSesi = sinirla(v); yaz(ANAHTAR.ders, S.dersSesi); hepsineUygula(); return S.dersSesi; };
  S.konusmaSesiYaz = function (v) { S.konusmaSesi = sinirla(v); yaz(ANAHTAR.konusma, S.konusmaSesi); return S.konusmaSesi; };

  /* ---------- "Sesi aç": tarayıcı sesi başlatmaya izin vermeyince ----------
     iPad Safari ile Android'de ilk dokunuştan önce (ya da ders arada değişince) <audio>.play() NotAllowedError ile reddedilir.
     Sesin kaynağı (anlatım, kâri parçası) reddi buraya bildirir; sahnenin üstünde büyük bir "Sesi aç" düğmesi çıkar.
     Tek dokunuş, bekleyen her sesi dokunuşun içinde yeniden başlatır ve LiveKit sesini de açar (DO.Gorusme.sesiAc).
     Ses bilerek kapalıysa (ayar, sesin hocanın cihazında olması, Ders sesi 0) düğme hiç çıkmaz.
     sec: {id, sahne, bende(): ses bu cihazda istenir mi, gecerli(): bu çalma hâlâ güncel mi, tekrar(): play()'i yeniden dener} */
  function engelGecerli(e) {
    try { return S.dersSesi > 0 && (!e.bende || !!e.bende()) && (!e.gecerli || !!e.gecerli()); } catch (x) { return false; }
  }
  function engelOlustur() {
    var ana = DO.el('span', {class: 'ses-ac-ana', text: '🔊 Sesi aç'});
    var alt = DO.el('small', {text: DO.Oynatici && DO.Oynatici.rol === 'ogretmen' ? 'Sesi duymak için dokunun' : 'Sesi duymak için dokun'});
    var dugme = DO.el('button', {type: 'button', class: 'ses-ac-dug', 'aria-label': 'Sesi aç', onclick: function () { S.sesiAc(); }}, [ana, alt]);
    return DO.el('div', {class: 'ses-ac', role: 'group', 'aria-label': 'Ders sesi kapalı'}, [dugme]);
  }
  function engelCiz() {
    var e = engeller[engeller.length - 1];
    if (!e) { if (engelKatman && engelKatman.remove) engelKatman.remove(); return; }
    if (!DO.el) return;
    if (!engelKatman) engelKatman = engelOlustur();
    var ev = e.sahne || (typeof document !== 'undefined' ? document.body : null);
    if (ev && !(ev.contains && ev.contains(engelKatman))) ev.appendChild(engelKatman);
  }
  // Reddi bildirir. true: "Sesi aç" gösterilir. false: bilerek sessiz ya da düğmenin çözemeyeceği hata (kesilen çalma, desteklenmeyen dosya).
  S.engelBildir = function (hata, sec) {
    var ad = hata && hata.name;
    if (!sec || !sec.id || ad === 'AbortError' || ad === 'NotSupportedError' || !engelGecerli(sec)) return false;
    engeller = engeller.filter(function (e) { return e.id !== sec.id; });
    engeller.push(sec); engelCiz();
    return true;
  };
  S.engelKalk = function (id) {
    var once = engeller.length;
    engeller = engeller.filter(function (e) { return e.id !== id; });
    if (engeller.length !== once || !engeller.length) engelCiz();
  };
  S.engelDegerlendir = function () {
    var once = engeller.length;
    engeller = engeller.filter(engelGecerli);
    if (engeller.length !== once) engelCiz();
    return engeller.length;
  };
  S.engelVar = function () { return engeller.length > 0; };
  S.sesiAc = function () {
    var liste = engeller; engeller = []; engelCiz();     // düğme hemen kapanır; yine reddedilirse sahibi geri getirir
    // Yalnız hâlâ güncel olan çalmalar yeniden denenir: bu arada durağa gelinip durdurulan anlatım kendiliğinden başlamaz.
    var isler = liste.filter(engelGecerli).map(function (e) {
      try { return Promise.resolve(e.tekrar ? e.tekrar() : null).catch(function () {}); } catch (x) { return Promise.resolve(); }
    });
    try { if (DO.Gorusme && DO.Gorusme.sesiAc) isler.push(Promise.resolve(DO.Gorusme.sesiAc()).catch(function () {})); } catch (x) { /* görüşme yok */ }
    return Promise.all(isler).then(function () { return S.engelDegerlendir(); });
  };

  /* Sayfaya doğrudan konmuş ses ve video öğeleri (video blokları) de izlenir; LiveKit öğeleri hariç. */
  if (typeof document !== 'undefined' && document.addEventListener) {
    ['play', 'playing'].forEach(function (ad) {
      document.addEventListener(ad, function (e) {
        var a = e.target;
        if (!a || !/^(AUDIO|VIDEO)$/.test(a.tagName || '') || a.srcObject || a.__sesKaydedildi) return;
        if (a.closest && a.closest('.gorusme')) return;
        S.kaydet(a, {tur: 'sayfa'}); S.degerlendir();
      }, true);
    });
  }
})();

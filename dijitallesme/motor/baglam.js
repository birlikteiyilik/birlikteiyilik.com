/* Sayfanın kendi Web Audio bağlamı (ses efektleri, müzik yatağı) için ortak yönetici.

   Neden var: Android Chrome ve iOS'ta çalışan bir AudioContext, sesli görüşme sürerken cihazı "medya" ses moduna
   çekebilir; bu da donanım/platform yankı engelleyicisini zayıflatır ve hocanın sesi öğrencinin mikrofonundan geri döner.
   Bağlam bu yüzden ilk efekt çalınana kadar hiç kurulmaz, efektin sesi bitince kısa süre sonra suspend() edilir,
   yeni efekt gelince resume() edilir. Boşta çalışan bağlam bırakılmaz. Müzik yatağı gibi sürekli çalan kaynaklar
   tut()/birak() ile bağlamı canlı tutar. */
(function () {
  'use strict';
  var BOSTA_MS = 1500;        // son sesin bitiminden sonra bağlam bu kadar daha çalışır (kuyruk, yumuşak sönüm), sonra suspend

  /* olustur(): yeni bir AudioContext döndürür (hata atabilir). secenek (testler için): zamanla, iptal, saat, bosMs. */
  function yonetici(olustur, secenek) {
    secenek = secenek || {};
    var zamanla = secenek.zamanla || function (fn, ms) { return setTimeout(fn, ms); };
    var iptal = secenek.iptal || function (id) { clearTimeout(id); };
    var saat = secenek.saat || function () { return Date.now(); };
    var bosMs = typeof secenek.bosMs === 'number' ? secenek.bosMs : BOSTA_MS;
    var ctx = null, zamanlayici = 0, tutan = 0, bitis = 0;

    function sessiz(sonuc) { if (sonuc && typeof sonuc.catch === 'function') sonuc.catch(function () { /* bağlam kapandı ya da izin yok */ }); }
    function planla() {
      if (zamanlayici) { iptal(zamanlayici); zamanlayici = 0; }
      if (!ctx || tutan > 0) return;
      zamanlayici = zamanla(function () {
        zamanlayici = 0;
        if (!ctx || tutan > 0) return;
        var kalan = bitis + bosMs - saat();
        if (kalan > 0) { planla(); return; }          // bu arada daha uzun bir ses planlandıysa bekle
        try { if (ctx.state === 'running') sessiz(ctx.suspend()); } catch (e) { /* bağlam zaten kapalı */ }
      }, Math.max(0, bitis + bosMs - saat()));
    }
    function uyandir() {
      try { if (ctx && ctx.state === 'suspended') sessiz(ctx.resume()); } catch (e) { /* tarayıcı izin vermedi: ses çalmaz, uygulama bozulmaz */ }
    }
    return {
      // Bir ses çalınacağı zaman çağrılır; ekMs: sesin bu andan sonra süreceği süre. Bağlamı (gerekirse kurup) uyandırır.
      al: function (ekMs) {
        if (!ctx) { try { ctx = olustur(); } catch (e) { ctx = null; } }
        if (!ctx) return null;
        bitis = Math.max(bitis, saat() + (ekMs > 0 ? ekMs : 0));
        uyandir(); planla();
        return ctx;
      },
      // Sürekli çalan kaynak (müzik yatağı) için: birak() gelene kadar bağlam suspend edilmez.
      tut: function () { tutan++; if (zamanlayici) { iptal(zamanlayici); zamanlayici = 0; } uyandir(); },
      birak: function () { tutan = Math.max(0, tutan - 1); if (!tutan) { bitis = Math.max(bitis, saat()); planla(); } },
      durum: function () { return ctx ? ctx.state : 'yok'; },
      bekleyen: function () { return !!zamanlayici; }
    };
  }

  /* Sayfanın tek efekt bağlamı: efektler, müzik yatağı ve tanı hep aynı yöneticiyi kullanır (bir sayfada birden çok bağlam çalışmaz). */
  var tek = null;
  function varsayilan() {
    if (!tek) tek = yonetici(function () { return new (window.AudioContext || window.webkitAudioContext)(); });
    return tek;
  }

  var kamu = {yonetici: yonetici, varsayilan: varsayilan, bostaMs: BOSTA_MS};
  if (typeof module === 'object' && module.exports) module.exports = kamu;
  if (typeof window !== 'undefined') { var DO = window.DO = window.DO || {}; DO.Baglam = kamu; }
})();

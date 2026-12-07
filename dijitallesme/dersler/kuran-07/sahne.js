/* Kur'ân Yolu harf dersi sahnesi: "Yaşayan Minyatür". Her dersin dünyası ve nesneleri kendinedir.
   Harf bir nesneye benzetilir, nesne solda durur, harf levhaya yazılır; noktalar nesnenin üstünde de görünür.
   Her olay anlatıcının cümlesine bağlıdır (AN). Durakta t durur, a yürür. İnsan figürü yoktur. Harfler yazıdır. */
(function () {
  'use strict';
  var DO = window.DO;
  var CFG = {"id":"kuran-07","nesneler":["degnek","kasik","canak"],"harfler":[{"m":"ل","nesne":"degnek","nokta":null},{"m":"م","nesne":"kasik","nokta":null},{"m":"ن","nesne":"canak","nokta":["ic",1]}]};
  DO.KodDersSahne[CFG.id] = function (api) {
    var T = api.tuval, svg = api.svg, E2 = api.ciz.ogeler;
    var AN = {"w0":0.4,"w0_son":1.56,"w1":2.12,"w1_son":3.22,"hat1":16.26,"hat1_son":18.0,"hat2":18.56,"hat2_son":20.48,"d_hatirla":21.17,"onc1":21.62,"onc1_son":23.78,"onc2":24.06,"onc2_son":26.7,"d_onceden":27.23,"bu":27.8,"bu_son":29.3,"soz":29.86,"soz_son":32.24,"h0":32.8,"h0_son":33.54,"h0_1":34.1,"h0_1_son":36.1,"ad0":36.66,"ad0_son":37.46,"k_lam1":37.9,"k_lam1_son":38.86,"k_lam2":39.56,"k_lam2_son":40.52,"sen0":41.14,"sen0_son":41.74,"h1":44.5,"h1_son":45.08,"h1_1":45.64,"h1_1_son":48.6,"ad1":49.16,"ad1_son":49.96,"k_mim1":50.4,"k_mim1_son":51.29,"k_mim2":51.99,"k_mim2_son":52.88,"sen1":53.5,"sen1_son":54.1,"h2":56.86,"h2_son":57.72,"h2_1":58.28,"h2_1_son":60.78,"ad2":61.34,"ad2_son":62.14,"k_nun1":62.58,"k_nun1_son":63.48,"k_nun2":64.18,"k_nun2_son":65.08,"sen2":65.7,"sen2_son":66.3,"ayr":69.06,"ayr_son":70.88,"d_ayrim":71.57,"g_esles0":72.14,"g_esles0_son":74.5,"d_esles":75.19,"g_av0":75.76,"g_av0_son":76.66,"g_av1":77.22,"g_av1_son":80.22,"d_av":80.91,"g_dizi0":81.48,"g_dizi0_son":83.56,"d_dizi":84.25,"g_birlikte0":84.82,"g_birlikte0_son":86.78,"g_birlikte1":87.34,"g_birlikte1_son":89.44,"d_birlikte":90.13,"g_kulak0":90.7,"g_kulak0_son":91.56,"g_kulak1":92.12,"g_kulak1_son":94.68,"d_kulak":95.37,"g_tek0":95.94,"g_tek0_son":97.46,"g_tek1":98.02,"g_tek1_son":100.64,"d_tek":101.33,"son1":108.83,"son1_son":110.29,"son3":110.85,"son3_son":111.73,"oz0":112.29,"oz0_son":117.11,"ev":117.67,"ev_son":119.59,"gel":120.15,"gel_son":122.15,"emanet":122.71,"emanet_son":124.23};
    var GORSELLER = ['dunya', 'on', 'levha'].concat(CFG.nesneler);
    var liste = {};
    GORSELLER.forEach(function (a) { liste[a] = api.yol('gorsel/' + a + '.webp'); });
    var hazir = T.yukle(liste, api.yukleniyor);
    var PG = 1696, PH = 954, AR = "'Amiri', serif", KOBALT = '#17307f', ALTIN = '#d9a93f';
    var H = CFG.harfler, N = H.length, HX = 1130, HY = 380, LY = 350, OX = 400, OY = 470;   // HY yan levhanın, LY ortadaki levhanın ortası
    var XS = N === 3 ? [1100, 800, 500] : [1190, 930, 670, 410];

    function ic(t, a, d) { return Math.min(1, Math.max(0, (t - a) / (d || 1))); }
    function yum(x) { return 0.5 - 0.5 * Math.cos(Math.PI * x); }
    function cik(x) { var u = 1 - x; return 1 - u * u * u; }
    function tw(t, a, d, e) { return (e || cik)(ic(t, a, d)); }
    function kr(a, b, k) { return a + (b - a) * k; }
    function plaka(ad, o) { return T.ciz(ad, Object.assign({ g: PG, h: PH }, o || {})); }
    function harf(m, boy) {
      var e = E2('text', { 'text-anchor': 'middle', direction: 'rtl', 'font-family': AR, 'font-size': boy, fill: KOBALT, opacity: 0 }, svg);
      e.textContent = m; e.setAttribute('lang', 'ar');
      if (api.ciz.harfOrtala) api.ciz.harfOrtala(e);   // (0, 0) harfin mürekkep ortası: harf levhanın tam ortasına konur
      return e;
    }
    function yer(e, x, y, o, s) {
      e.setAttribute('transform', 'translate(' + x.toFixed(1) + ' ' + y.toFixed(1) + ')' + (s ? ' scale(' + s.toFixed(3) + ')' : ''));
      e.setAttribute('opacity', Math.max(0, Math.min(1, o)).toFixed(3));
    }
    var buyuk = H.map(function (h) { return harf(h.m, 230); });
    var dizi = H.map(function (h) { return harf(h.m, N === 3 ? 190 : 150); });
    var altin = [0, 1, 2].map(function () { return E2('path', { d: 'M0 -17 L19 0 L0 17 L-19 0Z', fill: '#f3d584', stroke: ALTIN, 'stroke-width': 2, opacity: 0 }, svg); });

    function basi(i) { return AN['h' + i]; }
    function sonu(i) { return i + 1 < N ? basi(i + 1) : AN.ayr; }
    function kutu(ad) {
      var b = T.boyut(ad), s = Math.min(400 / b.g, 460 / b.h);
      return { g: b.g * s, h: b.h * s };
    }
    function ciz(t, a) {
      var acik = api.acikDurak();
      T.bas(a, { x: 800, y: 450, z: 1.08 - 0.08 * tw(t, 0, 12, yum) });
      plaka('dunya', { d: 0.4, parilti: 0.6 });
      var yan = tw(t, AN.ad0 - 0.9, 0.8) * (1 - tw(t, AN.ayr - 0.25, 0.7));
      // nesneler: harf bölümünde solda; aynı nesne iki harf boyunca kalır
      var nesneO = tw(t, basi(0) - 0.3, 0.7) * (1 - tw(t, AN.ayr - 0.25, 0.6));
      var i = -1, k;
      for (k = 0; k < N; k++) if (t >= basi(k) - 0.3 && t < sonu(k)) i = k;
      if (i >= 0 && nesneO > 0.002) {
        var ad = H[i].nesne, ilk = i, b = kutu(ad);
        while (ilk > 0 && H[ilk - 1].nesne === ad) ilk--;
        var gir = ilk === 0 ? 1 : tw(t, basi(ilk) - 0.3, 0.7);
        // nesne resmin içinde kaybolmasın: arkasında krem bir ışık
        var ho = nesneO * gir;
        T.iz(OX, OY, 310, 310, 0, 0.99, 0.94, 0.8, 0.82 * ho); T.izBitir();
        T.ciz(ad, { x: OX, y: OY + Math.sin(a * 1.1) * 6, g: b.g, h: b.h, d: 0.3, r: Math.sin(a * 0.8) * 1.2, o: nesneO * gir, parilti: 0.5 });
      }
      plaka('on', { d: 1.05, ruzgar: 0.35, y: 455 });
      if (yan > 0.002) T.ciz('levha', { x: HX, y: HY, g: 780, d: 0, o: Math.min(1, yan * 1.5), parilti: 0.5 });
      var orta = Math.max(tw(t, AN.hat1 - 0.5, 0.7) * (1 - tw(t, AN.bu - 0.2, 0.7)), tw(t, AN.ayr - 0.25, 0.7) * (1 - tw(t, AN.ev - 0.2, 0.9)));
      if (acik === 'esles') orta = 0;   // eşleştirme kendi kâğıdında açılır
      var oy = kr(980, LY, orta);
      if (orta > 0.002) T.ciz('levha', { x: 800, y: oy, g: 1180, d: 0, o: Math.min(1, orta * 1.5), parilti: 0.5 });
      T.izBitir();
      // levhadaki harf ve nesnenin noktaları
      H.forEach(function (h, n) {
        var o = n === i ? tw(t, AN['ad' + n] - 0.2, 0.7) * (1 - tw(t, sonu(n) - 0.15, 0.3)) * yan : 0;
        yer(buyuk[n], HX, HY, o);
      });
      var nok = i >= 0 ? H[i].nokta : null;
      altin.forEach(function (e, j) {
        if (!nok || j >= nok[1]) { e.setAttribute('opacity', 0); return; }
        var b = kutu(H[i].nesne), x = OX + (j - (nok[1] - 1) / 2) * 56, y = OY;
        if (nok[0] === 'ust') y = OY - b.h / 2 - 34; else if (nok[0] === 'yan') x = OX + b.g / 2 + 34;
        if (nok[1] === 3 && j === 2) { x = OX; y -= 44; } else if (nok[1] === 3) x = OX + (j - 0.5) * 56;
        yer(e, x, y + Math.sin(a * 1.6 + j) * 4, tw(t, basi(i) + 0.2 + j * 0.2, 0.4) * nesneO);
      });
      var dO = tw(t, AN.ayr - 0.25, 0.7) * (1 - tw(t, AN.ev - 0.2, 0.9)) * (acik && acik !== 'ayrim' ? 0 : 1);
      dizi.forEach(function (e, n) {
        e.setAttribute('fill', t >= AN.son3 ? '#2f7d4f' : KOBALT);
        yer(e, XS[n], oy, dO);
      });
    }
    // okuma durağının harf satırı da ortadaki levhanın ortasına oturur
    return { hazir: hazir, ciz: ciz, okumaY: LY };
  };
})();

#!/usr/bin/env node
// Akademinin (Biri-LMS) Firebase verisini yedekler ve geri yükler. Dış paket kullanmaz; Google'ın
// REST uçlarını uygulamanın hizmet hesabıyla (FIREBASE_SERVICE_ACCOUNT_JSON) çağırır.
//
// Yedekte: bütün Firestore belgeleri (alt koleksiyonlar dahil, Firestore'un kendi değer biçimiyle)
// ve Firebase giriş hesapları (şifreler yalnızca özet olarak; özet ayarı da yedeğe yazılır ki
// hesaplar başka bir projeye bile şifreleri bozulmadan taşınabilsin).
//
//   node firebase-yedek.mjs disa-aktar <ortam-dosyası>             > yedek.ndjson
//   node firebase-yedek.mjs denetle <yedek.ndjson | ->
//   node firebase-yedek.mjs geri-yukle <ortam-dosyası> <yedek.ndjson> [--evet]
//
// geri-yukle --evet olmadan hiçbir şey yazmaz, yalnızca ne yazılacağını söyler.
// Sunucuda gece yedeği (birlikte-yedek) bunu uygulamanın kendi kullanıcısıyla çalıştırır (root değil).
import { createSign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

export const SURUM = 1;
const FIRESTORE = 'https://firestore.googleapis.com/v1';
const KIMLIK = 'https://identitytoolkit.googleapis.com';

/** KEY="değer" ortam dosyası → nesne (birlikte-ortam-yaz'ın kaçışlarını çözer). */
export function ortamOku(metin) {
  const sonuc = {};
  for (const satir of String(metin).split('\n')) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(satir);
    if (!m) continue;
    let d = m[2];
    if (d.length >= 2 && d.startsWith('"') && d.endsWith('"')) d = d.slice(1, -1).replace(/\\(["\\])/g, '$1');
    else if (d.length >= 2 && d.startsWith("'") && d.endsWith("'")) d = d.slice(1, -1);
    sonuc[m[1]] = d;
  }
  return sonuc;
}

export function hizmetHesabi(ortam) {
  let hesap;
  try { hesap = JSON.parse(ortam.FIREBASE_SERVICE_ACCOUNT_JSON || ''); } catch { throw new Error('FIREBASE_SERVICE_ACCOUNT_JSON okunamadı'); }
  if (!hesap.project_id || !hesap.client_email || !hesap.private_key) throw new Error('hizmet hesabı eksik');
  return { proje: hesap.project_id, eposta: hesap.client_email, anahtar: hesap.private_key, belgeAdresi: hesap.token_uri || 'https://oauth2.googleapis.com/token' };
}

/** Hizmet hesabıyla kısa ömürlü erişim belgesi alır. */
export async function erisimBelgesi(hesap, istek = fetch, simdi = Date.now()) {
  const s = Math.floor(simdi / 1000);
  const b64 = (x) => Buffer.from(JSON.stringify(x)).toString('base64url');
  const govde = `${b64({ alg: 'RS256', typ: 'JWT' })}.${b64({ iss: hesap.eposta, scope: 'https://www.googleapis.com/auth/cloud-platform', aud: hesap.belgeAdresi, iat: s, exp: s + 3600 })}`;
  const imza = createSign('RSA-SHA256').update(govde).sign(hesap.anahtar, 'base64url');
  const yanit = await istek(hesap.belgeAdresi, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: `grant_type=${encodeURIComponent('urn:ietf:params:oauth:grant-type:jwt-bearer')}&assertion=${govde}.${imza}`
  });
  const j = await yanit.json().catch(() => ({}));
  if (!yanit.ok || !j.access_token) throw new Error(`erişim belgesi alınamadı (${yanit.status})`);
  return j.access_token;
}

/** Yeniden denemeli JSON isteği (429 ve 5xx için üç deneme). */
function istemci(belge, istek = fetch, bekle = (ms) => new Promise((r) => setTimeout(r, ms))) {
  return async function cagir(url, { method = 'GET', govde } = {}) {
    for (let deneme = 1; ; deneme++) {
      const yanit = await istek(url, {
        method,
        headers: { Authorization: `Bearer ${belge}`, 'Content-Type': 'application/json' },
        ...(govde !== undefined ? { body: JSON.stringify(govde) } : {}),
        signal: AbortSignal.timeout(60000)
      });
      if (yanit.ok) return yanit.json();
      if ((yanit.status === 429 || yanit.status >= 500) && deneme < 3) { await bekle(1000 * deneme * deneme); continue; }
      const metin = await yanit.text().catch(() => '');
      throw new Error(`${method} ${url.replace(/\?.*/, '')} → ${yanit.status} ${metin.slice(0, 160)}`);
    }
  };
}

const kokAdi = (proje) => `projects/${proje}/databases/(default)/documents`;

/**
 * Bütün belgeleri ve giriş hesaplarını satır satır üretir (her satır bir JSON nesnesi).
 * @param {{proje:string}} hesap  @param {(url, secenek)=>Promise<object>} cagir
 */
export async function* disaAktar(hesap, cagir, simdi = Date.now()) {
  let ozetAyari = null;
  try { ozetAyari = (await cagir(`${KIMLIK}/admin/v2/projects/${hesap.proje}/config`))?.signIn?.hashConfig || null; } catch { ozetAyari = null; }
  yield { tur: 'baslik', surum: SURUM, proje: hesap.proje, zaman: new Date(simdi).toISOString(), ozetAyari };
  let belge = 0, hesapSayisi = 0;
  async function* altKoleksiyonlar(ust) {
    let sayfa = '';
    do {
      const r = await cagir(`${FIRESTORE}/${ust}:listCollectionIds`, { method: 'POST', govde: { pageSize: 300, ...(sayfa ? { pageToken: sayfa } : {}) } });
      for (const id of r.collectionIds || []) yield id;
      sayfa = r.nextPageToken || '';
    } while (sayfa);
  }
  async function* koleksiyon(ust, id) {
    let sayfa = '';
    do {
      const r = await cagir(`${FIRESTORE}/${ust}/${encodeURIComponent(id)}?pageSize=300&showMissing=true${sayfa ? `&pageToken=${encodeURIComponent(sayfa)}` : ''}`);
      for (const d of r.documents || []) {
        if (d.createTime) { belge += 1; yield { tur: 'belge', ad: d.name, alanlar: d.fields || {}, olusturma: d.createTime, guncelleme: d.updateTime }; }
        for await (const alt of altKoleksiyonlar(d.name)) yield* koleksiyon(d.name, alt);
      }
      sayfa = r.nextPageToken || '';
    } while (sayfa);
  }
  const kok = kokAdi(hesap.proje);
  for await (const id of altKoleksiyonlar(kok)) yield* koleksiyon(kok, id);
  let sayfa = '';
  do {
    const r = await cagir(`${KIMLIK}/v1/projects/${hesap.proje}/accounts:batchGet?maxResults=1000${sayfa ? `&nextPageToken=${encodeURIComponent(sayfa)}` : ''}`);
    for (const k of r.users || []) { hesapSayisi += 1; yield { tur: 'hesap', veri: k }; }
    sayfa = r.nextPageToken || '';
  } while (sayfa);
  yield { tur: 'son', belge, hesap: hesapSayisi };
}

/** Yedek satırlarını denetler: başlık, son satır ve sayılar tutmalı. */
export function denetle(satirlar) {
  let baslik = null, son = null, belge = 0, hesap = 0;
  const koleksiyonlar = {};
  for (const s of satirlar) {
    if (s.tur === 'baslik') baslik = s;
    else if (s.tur === 'belge') {
      belge += 1;
      const yol = s.ad.split('/documents/')[1] || '';
      const parca = yol.split('/');
      const anahtar = parca.filter((_, i) => i % 2 === 0).join('/');
      koleksiyonlar[anahtar] = (koleksiyonlar[anahtar] || 0) + 1;
    } else if (s.tur === 'hesap') hesap += 1;
    else if (s.tur === 'son') son = s;
  }
  const hatalar = [];
  if (!baslik || baslik.surum !== SURUM) hatalar.push('başlık yok ya da sürüm farklı');
  if (!son) hatalar.push('yedek yarım kalmış (son satır yok)');
  else if (son.belge !== belge || son.hesap !== hesap) hatalar.push(`sayılar tutmuyor (belge ${belge}/${son.belge}, hesap ${hesap}/${son.hesap})`);
  return { gecerli: hatalar.length === 0, hatalar, proje: baslik?.proje || null, zaman: baslik?.zaman || null, belge, hesap, koleksiyonlar, ozetAyari: Boolean(baslik?.ozetAyari) };
}

/** Yedekteki giriş hesabını batchCreate biçimine çevirir. */
export function hesapKaydi(k) {
  const u = { localId: k.localId };
  for (const a of ['email', 'emailVerified', 'displayName', 'photoUrl', 'disabled', 'passwordHash', 'salt', 'createdAt', 'lastLoginAt', 'phoneNumber', 'customAttributes']) {
    if (k[a] !== undefined) u[a] = k[a];
  }
  const saglayicilar = (k.providerUserInfo || []).filter((p) => p.providerId && p.providerId !== 'password')
    .map((p) => ({ providerId: p.providerId, rawId: p.rawId || p.federatedId, email: p.email, displayName: p.displayName, photoUrl: p.photoUrl }));
  if (saglayicilar.length) u.providerUserInfo = saglayicilar;
  return u;
}

/**
 * Yedeği bir projeye geri yazar. evet=false iken hiçbir istek atmaz; yazılacakları sayar.
 * Belgeler olduğu gibi yazılır (aynı adlı belge yedekteki hâliyle değiştirilir); hedef proje
 * yedeğin projesinden farklıysa belge adları hedef projeye çevrilir. Var olan hesaplar atlanır.
 */
export async function geriYukle(satirlar, hedefProje, cagir, { evet = false, yaz = () => {} } = {}) {
  const d = denetle(satirlar);
  if (!d.gecerli) throw new Error(`yedek geçersiz: ${d.hatalar.join('; ')}`);
  const baslik = satirlar.find((s) => s.tur === 'baslik');
  const belgeler = satirlar.filter((s) => s.tur === 'belge');
  const hesaplar = satirlar.filter((s) => s.tur === 'hesap').map((s) => hesapKaydi(s.veri));
  const eskiKok = kokAdi(d.proje), yeniKok = kokAdi(hedefProje);
  yaz(`${d.proje} yedeği (${d.zaman}) → ${hedefProje}: ${belgeler.length} belge, ${hesaplar.length} giriş hesabı`);
  if (!evet) { yaz('Deneme: hiçbir şey yazılmadı. Yazmak için --evet ekleyin.'); return { yazilanBelge: 0, yazilanHesap: 0 }; }
  let yazilanBelge = 0;
  for (let i = 0; i < belgeler.length; i += 200) {
    const parca = belgeler.slice(i, i + 200);
    const r = await cagir(`${FIRESTORE}/${yeniKok}:batchWrite`, {
      method: 'POST',
      govde: { writes: parca.map((b) => ({ update: { name: b.ad.replace(eskiKok, yeniKok), fields: b.alanlar } })) }
    });
    const hatali = (r.status || []).filter((s) => s && s.code);
    if (hatali.length) throw new Error(`${hatali.length} belge yazılamadı: ${hatali[0].message || hatali[0].code}`);
    yazilanBelge += parca.length;
    yaz(`belgeler: ${yazilanBelge}/${belgeler.length}`);
  }
  let yazilanHesap = 0;
  if (hesaplar.length) {
    const ayar = baslik.ozetAyari || {};
    const sifreli = hesaplar.some((h) => h.passwordHash);
    if (sifreli && !ayar.algorithm) throw new Error('yedekte şifre özeti ayarı yok; şifreli hesaplar geri yüklenemez');
    for (let i = 0; i < hesaplar.length; i += 1000) {
      const parca = hesaplar.slice(i, i + 1000);
      const r = await cagir(`${KIMLIK}/v1/projects/${hedefProje}/accounts:batchCreate`, {
        method: 'POST',
        govde: {
          users: parca,
          ...(sifreli ? { hashAlgorithm: ayar.algorithm, signerKey: ayar.signerKey, saltSeparator: ayar.saltSeparator, rounds: ayar.rounds, memoryCost: ayar.memoryCost } : {}),
          allowOverwrite: false,
          sanityCheck: true
        }
      });
      const hatalar = r.error || [];
      yazilanHesap += parca.length - hatalar.length;
      for (const h of hatalar) yaz(`hesap atlandı (${h.index}): ${h.message}`);
    }
    yaz(`giriş hesapları: ${yazilanHesap}/${hesaplar.length} yazıldı`);
  }
  return { yazilanBelge, yazilanHesap };
}

async function satirlariOku(kaynak) {
  const akis = kaynak === '-' ? process.stdin : (await import('node:fs')).createReadStream(kaynak);
  const satirlar = [];
  for await (const satir of createInterface({ input: akis, crlfDelay: Infinity })) if (satir.trim()) satirlar.push(JSON.parse(satir));
  return satirlar;
}

async function ana(arguman) {
  const [komut, ...geri] = arguman;
  if (komut === 'disa-aktar') {
    const hesap = hizmetHesabi(ortamOku(readFileSync(geri[0], 'utf8')));
    const cagir = istemci(await erisimBelgesi(hesap));
    for await (const satir of disaAktar(hesap, cagir)) {
      if (!process.stdout.write(`${JSON.stringify(satir)}\n`)) await new Promise((r) => process.stdout.once('drain', r));
    }
    return;
  }
  if (komut === 'denetle') {
    const d = denetle(await satirlariOku(geri[0] || '-'));
    console.log(`${d.gecerli ? 'geçerli' : 'GEÇERSİZ'} · ${d.proje} · ${d.zaman} · ${d.belge} belge · ${d.hesap} giriş hesabı${d.hatalar.length ? ` · ${d.hatalar.join('; ')}` : ''}`);
    for (const [k, n] of Object.entries(d.koleksiyonlar).sort()) console.log(`  ${k}: ${n}`);
    if (!d.gecerli) process.exitCode = 1;
    return;
  }
  if (komut === 'geri-yukle') {
    const hesap = hizmetHesabi(ortamOku(readFileSync(geri[0], 'utf8')));
    const satirlar = await satirlariOku(geri[1]);
    const evet = geri.includes('--evet');
    const cagir = evet ? istemci(await erisimBelgesi(hesap)) : async () => { throw new Error('deneme kipinde istek atılmaz'); };
    await geriYukle(satirlar, hesap.proje, cagir, { evet, yaz: (m) => console.log(m) });
    return;
  }
  console.error('kullanım: firebase-yedek.mjs disa-aktar <ortam> | denetle <dosya|-> | geri-yukle <ortam> <dosya> [--evet]');
  process.exitCode = 2;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  ana(process.argv.slice(2)).catch((h) => { console.error(`[firebase-yedek] ${String(h?.message || h).slice(0, 300)}`); process.exit(1); });
}

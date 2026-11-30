// Akademi (Firebase) yedeği: dışa aktarma, denetim, geri yükleme ve imzalı erişim isteği.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createVerify, generateKeyPairSync } from 'node:crypto';
import { denetle, disaAktar, erisimBelgesi, geriYukle, hesapKaydi, hizmetHesabi, ortamOku } from '../yedek/firebase-yedek.mjs';

const KOK = 'projects/biri-lms/databases/(default)/documents';

/** Bellekte küçük bir Firestore ağacı + giriş hesapları; REST çağrılarını taklit eder. */
function sahteFirebase() {
  const belgeler = {
    [`${KOK}/users/u1`]: { alanlar: { ad: { stringValue: 'A' } } },
    [`${KOK}/users/u2`]: { alanlar: { ad: { stringValue: 'B' } } },
    [`${KOK}/users/u1/history/h1`]: { alanlar: { puan: { integerValue: '7' } } },
    [`${KOK}/sessions/s1/questions/q1`]: { alanlar: { soru: { stringValue: 'S' } } }, // s1 belgesi yok, yalnızca alt koleksiyonu var
    [`${KOK}/system/ayar`]: { alanlar: {} }
  };
  const cagrilar = [];
  const altlar = (ust) => [...new Set(Object.keys(belgeler).filter((ad) => ad.startsWith(`${ust}/`)).map((ad) => ad.slice(ust.length + 1).split('/')[0]))];
  async function cagir(url, secenek = {}) {
    cagrilar.push({ url, ...secenek });
    const yol = decodeURIComponent(url.replace(/^https:\/\/[^/]+\/v1\//, '').replace(/\?.*$/, ''));
    if (url.includes('/admin/v2/projects/')) return { signIn: { hashConfig: { algorithm: 'SCRYPT', signerKey: 'a2V5', saltSeparator: 'Bw==', rounds: 8, memoryCost: 14 } } };
    if (url.includes('accounts:batchGet')) {
      return url.includes('nextPageToken')
        ? { users: [{ localId: 'u2', email: 'b@ornek.org', providerUserInfo: [{ providerId: 'google.com', federatedId: 'g-2', email: 'b@ornek.org' }] }] }
        : { users: [{ localId: 'u1', email: 'a@ornek.org', passwordHash: 'aGFzaA==', salt: 'c2FsdA==', providerUserInfo: [{ providerId: 'password', email: 'a@ornek.org' }] }], nextPageToken: 'p2' };
    }
    if (yol.endsWith(':listCollectionIds')) return { collectionIds: altlar(yol.replace(/:listCollectionIds$/, '')) };
    if (yol.endsWith(':batchWrite')) return { writeResults: secenek.govde.writes.map(() => ({})), status: secenek.govde.writes.map(() => ({})) };
    if (yol.includes(':batchCreate')) return { error: [] };
    // koleksiyon listesi: doğrudan çocuk belgeler; alt koleksiyonu olan ama kendisi olmayan belge "eksik" döner
    const adlar = new Set();
    for (const ad of Object.keys(belgeler)) {
      if (!ad.startsWith(`${yol}/`)) continue;
      adlar.add(`${yol}/${ad.slice(yol.length + 1).split('/')[0]}`);
    }
    return { documents: [...adlar].sort().map((ad) => (belgeler[ad] ? { name: ad, fields: belgeler[ad].alanlar, createTime: '2026-11-01T00:00:00Z', updateTime: '2026-11-02T00:00:00Z' } : { name: ad })) };
  }
  return { cagir, cagrilar };
}

async function topla(uretec) { const satirlar = []; for await (const s of uretec) satirlar.push(s); return satirlar; }

test('ortam dosyası: birlikte-ortam-yaz kaçışları çözülür, hizmet hesabı okunur', () => {
  const json = JSON.stringify({ project_id: 'biri-lms', client_email: 'x@biri-lms.iam.gserviceaccount.com', private_key: '-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----\n' });
  const satir = `FIREBASE_SERVICE_ACCOUNT_JSON="${json.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
  const ortam = ortamOku(`PORT=3002\n${satir}\n`);
  assert.equal(ortam.PORT, '3002');
  const hesap = hizmetHesabi(ortam);
  assert.equal(hesap.proje, 'biri-lms');
  assert.match(hesap.anahtar, /\nabc\n/);
  assert.throws(() => hizmetHesabi({}), /okunamadı/);
});

test('erişim belgesi: RS256 ile imzalanmış istek gönderilir', async () => {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const hesap = { proje: 'p', eposta: 'x@p.iam', anahtar: privateKey.export({ type: 'pkcs8', format: 'pem' }), belgeAdresi: 'https://oauth2.googleapis.com/token' };
  let gonderilen;
  const belge = await erisimBelgesi(hesap, async (url, secenek) => { gonderilen = secenek.body; return new Response(JSON.stringify({ access_token: 'tamam' })); });
  assert.equal(belge, 'tamam');
  const jwt = new URLSearchParams(gonderilen).get('assertion');
  const [b, g, imza] = jwt.split('.');
  assert.ok(createVerify('RSA-SHA256').update(`${b}.${g}`).verify(publicKey, Buffer.from(imza, 'base64url')));
  assert.equal(JSON.parse(Buffer.from(g, 'base64url')).iss, 'x@p.iam');
  await assert.rejects(erisimBelgesi(hesap, async () => new Response('{}', { status: 400 })), /alınamadı/);
});

test('dışa aktarma: alt koleksiyonlar, eksik belge kabukları ve giriş hesapları', async () => {
  const { cagir } = sahteFirebase();
  const satirlar = await topla(disaAktar({ proje: 'biri-lms' }, cagir, Date.parse('2026-11-30T00:30:00Z')));
  assert.equal(satirlar[0].tur, 'baslik');
  assert.equal(satirlar[0].ozetAyari.algorithm, 'SCRYPT');
  const adlar = satirlar.filter((s) => s.tur === 'belge').map((s) => s.ad.replace(`${KOK}/`, ''));
  assert.deepEqual(adlar.sort(), ['sessions/s1/questions/q1', 'system/ayar', 'users/u1', 'users/u1/history/h1', 'users/u2']);
  assert.equal(satirlar.filter((s) => s.tur === 'hesap').length, 2);
  assert.deepEqual(satirlar.at(-1), { tur: 'son', belge: 5, hesap: 2 });
  const d = denetle(satirlar);
  assert.equal(d.gecerli, true);
  assert.deepEqual(d.koleksiyonlar, { 'sessions/questions': 1, system: 1, users: 2, 'users/history': 1 });
});

test('denetim: yarım kalmış ya da sayısı tutmayan yedek geçersizdir', async () => {
  const { cagir } = sahteFirebase();
  const satirlar = await topla(disaAktar({ proje: 'biri-lms' }, cagir));
  assert.equal(denetle(satirlar.slice(0, -1)).gecerli, false);
  assert.match(denetle(satirlar.slice(0, -1)).hatalar[0], /yarım/);
  const eksik = satirlar.filter((s, i) => !(s.tur === 'belge' && i === 2));
  assert.match(denetle(eksik).hatalar[0], /sayılar tutmuyor/);
});

test('geri yükleme: deneme kipinde hiçbir istek atılmaz', async () => {
  const kaynak = sahteFirebase();
  const satirlar = await topla(disaAktar({ proje: 'biri-lms' }, kaynak.cagir));
  const mesajlar = [];
  const sonuc = await geriYukle(satirlar, 'biri-lms', async () => { throw new Error('istek atılmamalıydı'); }, { yaz: (m) => mesajlar.push(m) });
  assert.deepEqual(sonuc, { yazilanBelge: 0, yazilanHesap: 0 });
  assert.match(mesajlar[0], /5 belge, 2 giriş hesabı/);
  assert.match(mesajlar[1], /hiçbir şey yazılmadı/);
  await assert.rejects(geriYukle(satirlar.slice(0, -1), 'biri-lms', async () => ({})), /yedek geçersiz/);
});

test('geri yükleme: belgeler hedef projeye çevrilip yazılır, hesaplar şifre ayarıyla oluşturulur', async () => {
  const kaynak = sahteFirebase();
  const satirlar = await topla(disaAktar({ proje: 'biri-lms' }, kaynak.cagir));
  const hedef = sahteFirebase();
  const sonuc = await geriYukle(satirlar, 'yeni-proje', hedef.cagir, { evet: true });
  assert.deepEqual(sonuc, { yazilanBelge: 5, yazilanHesap: 2 });
  const yazma = hedef.cagrilar.find((c) => c.url.endsWith(':batchWrite'));
  assert.match(yazma.url, /projects\/yeni-proje\/databases/);
  assert.ok(yazma.govde.writes.every((w) => w.update.name.startsWith('projects/yeni-proje/databases/(default)/documents/')));
  const olustur = hedef.cagrilar.find((c) => c.url.includes(':batchCreate'));
  assert.match(olustur.url, /projects\/yeni-proje\/accounts:batchCreate/);
  assert.equal(olustur.govde.hashAlgorithm, 'SCRYPT');
  assert.equal(olustur.govde.allowOverwrite, false);
  assert.equal(olustur.govde.users[0].passwordHash, 'aGFzaA==');
});

test('hesap kaydı: şifre sağlayıcısı atılır, diğer sağlayıcılar korunur', () => {
  assert.deepEqual(hesapKaydi({ localId: 'u2', email: 'b@ornek.org', providerUserInfo: [{ providerId: 'password' }, { providerId: 'google.com', federatedId: 'g-2', email: 'b@ornek.org' }], bilinmeyen: 1 }),
    { localId: 'u2', email: 'b@ornek.org', providerUserInfo: [{ providerId: 'google.com', rawId: 'g-2', email: 'b@ornek.org', displayName: undefined, photoUrl: undefined }] });
});

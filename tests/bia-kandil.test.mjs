import test, { before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import handler, { KANDIL_ARSIVI } from '../api/bia-kandil.js';
import { createTestStore } from './_pglite-store.mjs';
import { loadArchive } from '../api/_bia-store.js';

// Kandil tebrik listesi API'si: yalnızca yönetici okur ve yazar; isimler ve telefonlar veritabanında durur.
// Gerçek işleyici, bellekte gerçek PostgreSQL (PGlite). Ağa çıkılmaz. Örnek kişiler uydurmadır.
process.env.BIA_JWT_SECRET = 'kandil-test-jwt-secret';
let store;

before(async () => { store = await createTestStore(); });
after(async () => { await store.close(); });
beforeEach(async () => { await store.reset(); });

async function token(role = 'admin', { exp = Math.floor(Date.now() / 1000) + 3600, secret = process.env.BIA_JWT_SECRET } = {}) {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify({ name: 'Test yönetici', role, exp })).toString('base64url');
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const signature = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${header}.${payload}`));
  return `${header}.${payload}.${Buffer.from(signature).toString('base64url')}`;
}

async function istek({ method = 'GET', body, yetki, mirac = false } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (yetki !== null) headers.Authorization = `Bearer ${yetki || await token()}`;
  const response = await handler(new Request('https://www.birlikteiyilik.com/api/bia-kandil' + (mirac ? '?kart=mirac' : ''), {
    method, headers, body: body === undefined ? undefined : JSON.stringify(body)
  }));
  return { status: response.status, headers: response.headers, body: await response.json() };
}

const kisiler = () => [
  { no: 1, ad: '  Örnek   Kişi ', wa: '905550000001' },
  { no: 2, ad: 'Deneme Yurtdışı', wa: '12025550123' }
];

test('oturumsuz, öğretmen, kayıt rehberi ve süresi dolmuş oturum reddedilir', async () => {
  assert.equal((await istek({ yetki: null })).status, 401);
  assert.equal((await istek({ yetki: await token('teacher') })).status, 401);
  assert.equal((await istek({ yetki: await token('directory') })).status, 401);
  assert.equal((await istek({ yetki: await token('admin', { exp: 10 }) })).status, 401);
  assert.equal((await istek({ yetki: await token('admin', { secret: 'baska' }) })).status, 401);
});

test('liste kaydedilir, temizlenir ve yalnızca yöneticiye döner', async () => {
  const bos = await istek();
  assert.equal(bos.status, 200);
  assert.equal(bos.body.liste, null);
  assert.equal(bos.headers.get('cache-control'), 'no-store');
  const kayit = await istek({ method: 'POST', body: { action: 'liste-kaydet', kandil: 'Regaib Kandili', kisiler: kisiler(), surum: bos.body.surum } });
  assert.equal(kayit.status, 200);
  const okunan = await istek();
  assert.equal(okunan.body.liste.kandil, 'Regaib Kandili');
  assert.deepEqual(okunan.body.liste.kisiler, [{ no: 1, ad: 'Örnek Kişi', wa: '905550000001' }, { no: 2, ad: 'Deneme Yurtdışı', wa: '12025550123' }]);
  assert.deepEqual(okunan.body.liste.gonderilen, {});
  assert.equal(okunan.body.liste.guncelleyen, 'Test yönetici');
});

test('eski sürümle kaydetme çakışma verir', async () => {
  await istek({ method: 'POST', body: { action: 'liste-kaydet', kandil: 'Regaib Kandili', kisiler: kisiler(), surum: 0 } });
  const eski = await istek({ method: 'POST', body: { action: 'liste-kaydet', kandil: 'Regaib Kandili', kisiler: kisiler(), surum: 0 } });
  assert.equal(eski.status, 409);
});

test('geçersiz kişi listeleri kaydedilmez', async () => {
  const dene = async (k) => (await istek({ method: 'POST', body: { action: 'liste-kaydet', kandil: 'Regaib Kandili', kisiler: k, surum: 0 } })).status;
  assert.equal(await dene([]), 400);
  assert.equal(await dene([{ no: 1, ad: 'A B', wa: '0555' }]), 400);
  assert.equal(await dene([{ no: 1, ad: '', wa: '905550000001' }]), 400);
  assert.equal(await dene([{ no: 1, ad: 'A B', wa: '905550000001' }, { no: 1, ad: 'C D', wa: '905550000002' }]), 400);
  assert.equal(await dene([{ no: 1, ad: 'A B', wa: '+90 555 000 00 01' }]), 400);
  assert.equal((await loadArchive(KANDIL_ARSIVI)).records.length, 0);
});

test('gönderildi işareti konur, geri alınır; listede olmayan kişi reddedilir', async () => {
  assert.equal((await istek({ method: 'POST', body: { action: 'isaretle', no: 1 } })).status, 404);
  await istek({ method: 'POST', body: { action: 'liste-kaydet', kandil: 'Regaib Kandili', kisiler: kisiler(), surum: 0 } });
  const isaret = await istek({ method: 'POST', body: { action: 'isaretle', no: 2, gonderildi: true } });
  assert.equal(isaret.status, 200);
  assert.ok(isaret.body.gonderilen['2']);
  assert.ok((await istek()).body.liste.gonderilen['2']);
  const geri = await istek({ method: 'POST', body: { action: 'isaretle', no: 2, gonderildi: false } });
  assert.deepEqual(geri.body.gonderilen, {});
  assert.equal((await istek({ method: 'POST', body: { action: 'isaretle', no: 99 } })).status, 404);
});

test('yeni liste kaydedilince eski işaretler sıfırlanır', async () => {
  await istek({ method: 'POST', body: { action: 'liste-kaydet', kandil: 'Regaib Kandili', kisiler: kisiler(), surum: 0 } });
  const r = await istek({ method: 'POST', body: { action: 'isaretle', no: 1 } });
  await istek({ method: 'POST', body: { action: 'liste-kaydet', kandil: 'Miraç Kandili', kisiler: kisiler(), surum: r.body.surum } });
  const okunan = await istek();
  assert.equal(okunan.body.liste.kandil, 'Miraç Kandili');
  assert.deepEqual(okunan.body.liste.gonderilen, {});
});

test('sayfa depoda isim ya da telefon taşımaz ve API ile konuşur', async () => {
  const sayfa = await readFile(new URL('../yonetim/kandil.html', import.meta.url), 'utf8');
  assert.match(sayfa, /\/api\/bia-kandil/);
  assert.match(sayfa, /noindex/);
  assert.doesNotMatch(sayfa, /9055\d{8}|05\d{2} ?\d{3} ?\d{2} ?\d{2}/);
});

test('Mirâc aynı kişileri kullanır, Regaib işaretlerini değiştirmez', async () => {
  assert.equal((await istek({ mirac: true, yetki: null })).status, 401);
  assert.equal((await istek({ mirac: true })).body.liste, null);
  await istek({ method: 'POST', body: { action: 'liste-kaydet', kandil: 'Regaib Kandili', kisiler: kisiler(), surum: 0 } });
  await istek({ method: 'POST', body: { action: 'isaretle', no: 1 } });
  const eski = (await istek()).body;
  const oku = async () => (await istek({ mirac: true })).body;
  const yeni = await oku();
  assert.equal(yeni.surum, eski.surum);
  assert.equal(yeni.liste.kandil, 'Mirâc Kandili');
  assert.deepEqual(yeni.liste.kisiler, eski.liste.kisiler);
  assert.deepEqual(yeni.liste.gonderilen, {});
  const isaret = gonderildi => istek({ mirac: true, method: 'POST', body: { action: 'isaretle', no: 2, gonderildi } });
  assert.equal((await isaret(true)).status, 200);
  assert.deepEqual(Object.keys((await oku()).liste.gonderilen), ['2']);
  assert.deepEqual((await istek()).body.liste.gonderilen, eski.liste.gonderilen);
  await isaret(false);
  assert.deepEqual((await oku()).liste.gonderilen, {});
  assert.deepEqual((await istek()).body.liste.gonderilen, eski.liste.gonderilen);
});

test('Mirâc sayfası isim alanı boş tam boy şablonu ve yerel yazı tipini kullanır', async () => {
  const sayfa = await readFile(new URL('../yonetim/kandil.html', import.meta.url), 'utf8');
  assert.ok(sayfa.includes('/api/bia-kandil?kart=mirac'));
  assert.ok(sayfa.includes('mirac.png') && sayfa.includes('marcellus.ttf'));
  assert.doesNotMatch(sayfa, /Regaib|Üç Ayların İlk Kandili/);
  const png = await readFile(new URL('../yonetim/kandil-gorsel/mirac.png', import.meta.url));
  assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [1600, 1600]);
});

test('küçük önizleme tam boy PNG’den ayrı ve hafif kalır', async () => {
  const pul = await readFile(new URL('../yonetim/kandil-gorsel/mirac-288.webp', import.meta.url));
  assert.equal(pul.toString('ascii', 8, 12), 'WEBP');
  assert.ok(pul.length < 32 * 1024);
  const sayfa = await readFile(new URL('../yonetim/kandil.html', import.meta.url), 'utf8');
  assert.match(sayfa, /mirac-288\.webp/);
  assert.match(sayfa, /const SIZE = 1600/);
});

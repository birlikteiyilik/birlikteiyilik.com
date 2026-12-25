import test, { before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import yonetim from '../api/bia-biri.js';
import mcp, { ARACLAR, SURUMLER } from '../api/biri-mcp.js';
import { ANAHTAR_ARSIVI, BELGE_ONEKI, gizliBul } from '../api/_biri-depo.js';
import { resetLoginAttempts } from '../api/_bia-rate-limit.js';
import { createTestStore } from './_pglite-store.mjs';

// Çevrimiçi /biri: iki kişinin yapay zekâsı aynı bilgiyi okur ve yazar. Gerçek işleyiciler,
// bellekte gerçek PostgreSQL (PGlite). Ağa çıkılmaz; örnek kişi ve belgeler uydurmadır.
process.env.BIA_JWT_SECRET = 'biri-test-jwt-secret';
let store;
before(async () => { store = await createTestStore(); });
after(async () => { await store.close(); });
beforeEach(async () => { await store.reset(); resetLoginAttempts(); });

async function token(role = 'admin', { exp = Math.floor(Date.now() / 1000) + 3600, secret = process.env.BIA_JWT_SECRET } = {}) {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify({ name: 'Test yönetici', role, exp })).toString('base64url');
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const signature = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${header}.${payload}`));
  return `${header}.${payload}.${Buffer.from(signature).toString('base64url')}`;
}
async function panel(body, { yetki, sorgu = '' } = {}) {
  const headers = yetki === null ? {} : { Authorization: `Bearer ${yetki || await token()}` };
  const r = await yonetim(new Request(`https://www.birlikteiyilik.com/api/bia-biri${sorgu}`, { method: body ? 'POST' : 'GET', headers, body: body ? JSON.stringify(body) : undefined }));
  return { status: r.status, headers: r.headers, body: await r.json() };
}
async function rpc(kimlik, govde, { headers = {}, method = 'POST' } = {}) {
  const [anahtar, kisi] = (kimlik || '').split('|');
  const r = await mcp(new Request('https://www.birlikteiyilik.com/api/biri-mcp', { method, headers: { ...(anahtar ? { Authorization: `Bearer ${anahtar}` } : {}), ...(kisi ? { 'X-Biri-Kisi': kisi } : {}), ...headers }, body: method === 'POST' ? (typeof govde === 'string' ? govde : JSON.stringify(govde)) : undefined }), { clientIp: '10.0.0.1' });
  const metin = await r.text();
  return { status: r.status, headers: r.headers, body: metin ? JSON.parse(metin) : null };
}
async function arac(anahtar, name, args = {}) {
  const { status, body } = await rpc(anahtar, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } });
  assert.equal(status, 200);
  return { hata: body.result.isError === true, metin: body.result.content[0].text };
}
// Herkes aynı kurulum metnini kullanır; kişiyi X-Biri-Kisi başlığı ayırır. Testte ikisi "anahtar|kişi" olarak taşınır.
const anahtarAl = async () => /biri_[A-Za-z0-9_-]{43}/.exec((await panel({ action: 'kurulum-olustur' })).body.metin)[0];
let ortak;
beforeEach(() => { ortak = null; });
const bagla = async (kisi) => { ortak ||= await anahtarAl(); return `${ortak}|${kisi}`; };

test('yönetim ucu yalnızca yöneticiye açıktır', async () => {
  for (const yetki of [null, await token('teacher'), await token('directory'), await token('admin', { exp: 10 }), await token('admin', { secret: 'baska' })]) {
    assert.equal((await panel(null, { yetki })).status, 401);
    assert.equal((await panel({ action: 'kurulum-olustur' }, { yetki })).status, 401);
  }
  assert.equal((await panel()).headers.get('cache-control'), 'no-store');
});

test('MCP ucu anahtarsız, yanlış ve iptal edilmiş anahtarla açılmaz; deneme sınırı vardır', async () => {
  const anahtar = await anahtarAl();
  assert.match(anahtar, /^biri_[A-Za-z0-9_-]{43}$/);
  const ping = { jsonrpc: '2.0', id: 1, method: 'ping' };
  assert.equal((await rpc(anahtar, ping)).status, 200);
  assert.equal((await rpc(null, ping)).status, 401);
  assert.equal((await rpc(`biri_${'a'.repeat(43)}`, ping)).status, 401);
  assert.equal((await rpc(await token(), ping)).status, 401, 'yönetici oturumu bu uçta geçmez');
  assert.equal((await panel(null, { yetki: anahtar })).status, 401, 'bağlantı anahtarı yönetime giremez');
  const { id } = (await panel()).body.anahtarlar[0];
  await panel({ action: 'anahtar-iptal', id });
  assert.equal((await rpc(anahtar, ping)).status, 401);
  for (let i = 0; i < 10; i += 1) await rpc(null, ping);
  assert.equal((await rpc(null, ping)).status, 429);
});

test('anahtar düz hâliyle saklanmaz ve listede görünmez', async () => {
  const anahtar = await anahtarAl();
  assert.ok(!JSON.stringify(await store.row(ANAHTAR_ARSIVI)).includes(anahtar));
  const liste = JSON.stringify((await panel()).body);
  assert.ok(!liste.includes(anahtar));
  assert.ok(!/"ozet":"[0-9a-f]{64}"/.test(liste));
});

test('MCP el sıkışması: sürüm anlaşması, yönerge, araç listesi, bildirim ve hatalar', async () => {
  const a = await bagla('ayse');
  const init = (v) => rpc(a, { jsonrpc: '2.0', id: 0, method: 'initialize', params: { protocolVersion: v, capabilities: {}, clientInfo: { name: 't', version: '1' } } });
  assert.equal((await init('2025-06-18')).body.result.protocolVersion, '2025-06-18');
  const bilinmeyen = (await init('2099-01-01')).body.result;
  assert.equal(bilinmeyen.protocolVersion, SURUMLER[0]);
  assert.match(bilinmeyen.instructions, /biri_basla/);
  assert.deepEqual((await rpc(a, { jsonrpc: '2.0', id: 1, method: 'tools/list' })).body.result.tools.map((t) => t.name), ARACLAR.map((t) => t.name));
  const bildirim = await rpc(a, { jsonrpc: '2.0', method: 'notifications/initialized' });
  assert.equal(bildirim.status, 202);
  assert.equal(bildirim.body, null);
  assert.equal((await rpc(a, { jsonrpc: '2.0', id: 2, method: 'yok' })).body.error.code, -32601);
  assert.equal((await rpc(a, '{bozuk')).status, 400);
  assert.equal((await rpc(a, null, { method: 'GET' })).status, 405);
  assert.equal((await rpc(a, { jsonrpc: '2.0', id: 3, method: 'ping' }, { headers: { Origin: 'https://baska.example' } })).status, 403);
  assert.match((await rpc(a, { jsonrpc: '2.0', id: 4, method: 'prompts/get', params: { name: 'biri', arguments: { is: 'Deneme işi' } } })).body.result.messages[0].content.text, /Deneme işi/);
});

test('iki kişi aynı bilgiyi görür: biri yazar, öteki okur; işler herkese görünür', async () => {
  const ayse = await bagla('ayse');
  const can = await bagla('can');
  await panel({ action: 'ice-aktar', belgeler: [{ id: 'kurallar', baslik: 'Kurallar', ozet: '', metin: 'Canlıya onaysız çıkma.', kilitli: true }, { id: 'sunucu', baslik: 'Sunucu', ozet: 'Sunucu işleri', metin: '# Sunucu\n\nEski satır.\n\n## Yedek\n\nGecelik.\n\n## Yayın\n\nActions.' }] });
  const basla = await arac(ayse, 'biri_basla', { is: 'Yedeği düzenle' });
  assert.match(basla.metin, /Canlıya onaysız çıkma\./);
  assert.match(basla.metin, /#1 numarasıyla/);
  assert.match(basla.metin, /- sunucu: Sunucu işleri/);
  assert.match((await arac(can, 'biri_basla')).metin, /#1 Yedeği düzenle · ayse/, 'Can süren işi görür');
  assert.equal((await arac(ayse, 'biri_duzenle', { belge: 'sunucu', eski: 'Eski satır.', yeni: 'Yeni satır (25 Aralık).' })).hata, false);
  assert.match((await arac(can, 'biri_oku', { belge: 'sunucu' })).metin, /Yeni satır \(25 Aralık\)/);
  assert.match((await arac(can, 'biri_ara', { sorgu: 'yeni SATIR' })).metin, /^sunucu:3:/);
  const bolum = (await arac(can, 'biri_oku', { belge: 'sunucu', bolum: 'yedek' })).metin;
  assert.match(bolum, /Gecelik/);
  assert.doesNotMatch(bolum, /Actions/);
  await arac(ayse, 'biri_bitir', { is_no: 1, ozet: 'Yedek düzenlendi.', kalan: 'Dışarı kopya.' });
  const son = (await arac(can, 'biri_basla')).metin;
  assert.match(son, /## Yarım kalanlar\n\n- #1 Yedeği düzenle · ayse[\s\S]*Kalan: Dışarı kopya\./);
  assert.match(son, /## Şu an süren işler\n\nYok\./);
});

test('kilitli belgeyi yapay zekâ değiştiremez, yönetici değiştirir', async () => {
  const a = await bagla('ayse');
  await panel({ action: 'ice-aktar', belgeler: [{ id: 'kurallar', baslik: 'Kurallar', metin: 'Onay Uğur\'dadır.', kilitli: true }] });
  for (const [ad, girdi] of [['biri_duzenle', { belge: 'kurallar', eski: 'Uğur', yeni: 'herkes' }], ['biri_yaz', { belge: 'kurallar', baslik: 'K', ozet: '', metin: 'x', surum: 1 }]]) {
    const r = await arac(a, ad, girdi);
    assert.equal(r.hata, true);
    assert.match(r.metin, /kilitli/);
  }
  assert.equal((await panel({ action: 'belge-kaydet', id: 'kurallar', baslik: 'Kurallar', ozet: '', metin: 'Yeni kural.', kilitli: true, surum: 1 })).body.surum, 2);
  await arac(a, 'biri_yaz', { belge: 'yeni', baslik: 'Y', ozet: '', metin: 'z' });
  assert.equal((await panel(null, { sorgu: '?belge=yeni' })).body.belge.kilitli, false);
});

test('gizli değer kaydedilmez, hata değeri tekrar etmez; sıradan metin geçer', async () => {
  const a = await bagla('ayse');
  const ornekler = [`ghp_${'a1'.repeat(18)}`, `AIza${'b'.repeat(35)}`, '-----BEGIN PRIVATE KEY-----', 'parola: Deneme1234', 'Şifre = `abc12345`', 'postgresql://kisi:gizli@sunucu/db', 'APIab12CDef34gh', a.split('|')[0]];
  for (const gizli of ornekler) {
    const r = await arac(a, 'biri_yaz', { belge: 'not', baslik: 'Not', ozet: '', metin: `Bilgi ${gizli} son` });
    assert.equal(r.hata, true, 'yakalanmadı');
    assert.ok(!r.metin.includes(gizli));
    assert.equal((await arac(a, 'biri_bitir', { ozet: gizli })).hata, true);
  }
  assert.equal(await store.row(`${BELGE_ONEKI}not.json`), null);
  for (const temiz of ['Parola kasada durur.', 'jeton=Google Auth, profil=Firestore', 'postgresql:///site?host=/var/run/postgresql', 'LIVEKIT_API_SECRET sunucuda', 'APIs ve API_ROUTES']) assert.equal(gizliBul(temiz), null, temiz);
});

test('aynı anda yazılan değişikliklerin hiçbiri kaybolmaz; eski sürümler geçmişte durur', async () => {
  const a = await bagla('ayse');
  const b = await bagla('can');
  await arac(a, 'biri_yaz', { belge: 'ortak', baslik: 'Ortak', ozet: '', metin: 'bir\niki\nüç' });
  const r = await Promise.all([arac(a, 'biri_duzenle', { belge: 'ortak', eski: 'bir', yeni: 'BİR' }), arac(b, 'biri_duzenle', { belge: 'ortak', eski: 'iki', yeni: 'İKİ' }), arac(a, 'biri_duzenle', { belge: 'ortak', eski: 'üç', yeni: 'ÜÇ' })]);
  assert.deepEqual(r.map((x) => x.hata), [false, false, false]);
  assert.match((await arac(a, 'biri_oku', { belge: 'ortak' })).metin, /BİR\nİKİ\nÜÇ/);
  assert.match((await arac(a, 'biri_gecmis', { belge: 'ortak', surum: 1 })).metin, /bir\niki\nüç/);
  const nolar = await Promise.all([arac(a, 'biri_basla', { is: 'A' }), arac(b, 'biri_basla', { is: 'B' })]);
  assert.deepEqual(nolar.map((x) => /#(\d+) numarasıyla/.exec(x.metin)[1]).sort(), ['1', '2']);
  const eskiSurumle = await arac(b, 'biri_yaz', { belge: 'ortak', baslik: 'Ortak', ozet: '', metin: 'ezdim', surum: 1 });
  assert.match(eskiSurumle.metin, /bu arada değişmiş/);
  assert.equal((await panel({ action: 'surume-don', id: 'ortak', surum: 1 })).status, 200);
  assert.match((await arac(a, 'biri_oku', { belge: 'ortak' })).metin, /bir\niki\nüç/);
});

test('girdi hataları anlaşılır döner; belirsiz düzenleme yapılmaz', async () => {
  const a = await bagla('ayse');
  await arac(a, 'biri_yaz', { belge: 'b', baslik: 'B', ozet: '', metin: 'x x $& son' });
  assert.match((await arac(a, 'biri_duzenle', { belge: 'b', eski: 'x', yeni: 'y' })).metin, /2 kez geçiyor/);
  assert.match((await arac(a, 'biri_duzenle', { belge: 'b', eski: 'yok', yeni: 'y' })).metin, /bulunamadı/);
  assert.equal((await arac(a, 'biri_duzenle', { belge: 'b', eski: 'son', yeni: '$& $1' })).hata, false);
  assert.match((await arac(a, 'biri_oku', { belge: 'b' })).metin, /x x \$& \$& \$1/);
  assert.match((await arac(a, 'biri_oku', {})).metin, /"belge" alanı gerekli/);
  assert.match((await arac(a, 'biri_oku', { belge: 'b', fazla: 1 })).metin, /Bilinmeyen alan/);
  assert.match((await arac(a, 'biri_oku', { belge: '../../x' })).metin, /Belge adı/);
  assert.match((await arac(a, 'biri_bitir', { is_no: 99, ozet: 'x' })).metin, /99 numaralı iş yok/);
});

test('uzun belge parça parça ve eksiksiz okunur', async () => {
  const a = await bagla('ayse');
  const metin = Array.from({ length: 6000 }, (_, i) => `satır ${i}`).join('\n');
  await arac(a, 'biri_yaz', { belge: 'uzun', baslik: 'Uzun', ozet: '', metin });
  let toplam = ''; let baslangic = 0;
  for (let i = 0; i < 10; i += 1) {
    const r = (await arac(a, 'biri_oku', { belge: 'uzun', baslangic })).metin;
    const devam = /\n\n\[Devamı var: \d+ karakter\. baslangic: (\d+) ile yeniden oku\.\]$/.exec(r);
    toplam += r.slice(r.indexOf(']\n\n') + 3, devam ? devam.index : undefined);
    if (!devam) break;
    baslangic = Number(devam[1]);
  }
  assert.equal(toplam, metin);
});

test('yönetim sayfası bilgi ya da anahtar taşımaz', async () => {
  const sayfa = await readFile(new URL('../yonetim/biri.html', import.meta.url), 'utf8');
  assert.match(sayfa, /noindex/);
  assert.match(sayfa, /\/api\/bia-biri/);
  assert.equal(gizliBul(sayfa), null);
  assert.doesNotMatch(sayfa, /\b\d{1,3}(?:\.\d{1,3}){3}\b/, 'sunucu adresi olmamalı');
  assert.match(await readFile(new URL('../yonetim/panel.html', import.meta.url), 'utf8'), /href="\/yonetim\/biri"/);
});

test('kurulum metni tek başına yeter; kişi adı temizlenir ve yönetimde görünür', async () => {
  const { metin } = (await panel({ action: 'kurulum-olustur' })).body;
  const anahtar = /biri_[A-Za-z0-9_-]{43}/.exec(metin)[0];
  assert.match(metin, /https:\/\/www\.birlikteiyilik\.com\/api\/biri-mcp/);
  assert.match(metin, /claude mcp add/);
  assert.match(metin, /config\.toml/);
  assert.match((await arac(`${anahtar}|Ugur Celik!`, 'biri_basla')).metin, /^Bağlanan: ugur-celik\./);
  assert.match((await arac(anahtar, 'biri_basla')).metin, /^Bağlanan: adsiz\./);
  assert.deepEqual(Object.keys((await panel()).body.anahtarlar[0].kisiler).sort(), ['adsiz', 'ugur-celik']);
});

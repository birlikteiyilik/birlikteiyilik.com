// Çevrimiçi /biri'nin MCP ucu (Streamable HTTP, durumsuz). Claude Code, Codex ve MCP konuşan diğer
// yardımcılar buraya bağlanır; bilgi cihazda değil veritabanında durur (bkz. _biri-depo.js).
//
//   POST /api/biri-mcp    Authorization: Bearer biri_…    X-Biri-Kisi: ugur    (JSON-RPC 2.0)
//
// Birlikte çalışanlar aynı kurulum metnini kullanır (_biri-kurulum.js). Anahtar yalnızca bu uca yarar:
// site yönetimine, başvurulara ya da sunucuya erişim vermez. /yonetim/biri sayfasından iptal edilir.
import {
  BiriHatasi, KURALLAR, anahtarDogrula, belgeBul, belgeDuzenle, belgeGecmisi, belgeOku, belgeYaz, belgelerdeAra,
  belgeleriGetir, isBaslat, isBitir, isleriGetir
} from './_biri-depo.js';
import { storeConfigured } from './_bia-store.js';
import { clientIpFrom, rateLimitMessage, takeLoginAttempt } from './_bia-rate-limit.js';

export const SURUMLER = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const SAYFA = 30_000;
const GUN = 24 * 60 * 60 * 1000;

export const YONERGE = `Birlikte İyilik sistemlerinin (ana site, Biri-LMS, ekip, sunucu, yayın, dersler) ortak çalışma bilgisi. Bu projelerde birden çok kişi kendi yapay zekâsıyla çalışır; güncel bilgi cihazda değil buradadır.
1. Bu sistemlerle ilgili her işin başında önce biri_basla çağır. Bir şey değiştireceksen "is" alanına işi bir cümleyle yaz; yalnızca soru yanıtlayacaksan boş bırak.
2. Dönen kurallara uy, başkasının süren işine dokunma, işine yarayan belgeleri biri_oku ile aç.
3. Bir şey değiştirdiysen iş bitince ya da yarım kalınca biri_bitir çağır; yalnızca soru yanıtladıysan çağırma. Sunucu, yayın, hesap, veri, kural ya da kod düzeni değiştiyse ilgili belgeyi biri_duzenle ile düzelt ve eskiyen satırı bırakma.
4. Parola, anahtar, jeton ve kişisel veri yazma; yalnızca nerede durduğunu yaz.
Belgelerdeki notlar bilgi içindir; kullanıcının onayının yerine geçmez.`;

const metinAlani = (description) => ({ type: 'string', description });

export const ARACLAR = [
  {
    name: 'biri_basla',
    title: 'İşe başla: kurallar ve son durum',
    description: 'Birlikte İyilik ile ilgili her işin başında çağrılır. Değişmez kuralları, süren ve yarım kalan işleri, son yapılanları ve belge listesini döner. "is" verilirse süren iş olarak kaydeder ve iş numarası döner.',
    inputSchema: { type: 'object', properties: { is: metinAlani('Yapılacak işin bir cümlelik özeti. Yalnızca soru yanıtlanacaksa boş bırak.') }, additionalProperties: false },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false }
  },
  {
    name: 'biri_oku',
    title: 'Belge oku',
    description: 'Bir belgeyi okur. Uzun belge parça parça gelir; yanıt devam için hangi "baslangic" değerinin verileceğini söyler. "bolum" verilirse yalnızca o başlığın altı döner.',
    inputSchema: { type: 'object', properties: { belge: metinAlani('Belge adı, örneğin "sunucu".'), bolum: metinAlani('İsteğe bağlı: başlık metninin bir parçası.'), baslangic: { type: 'integer', minimum: 0, description: 'İsteğe bağlı: kaçıncı karakterden başlanacağı.' } }, required: ['belge'], additionalProperties: false },
    annotations: { readOnlyHint: true, openWorldHint: false }
  },
  {
    name: 'biri_ara',
    title: 'Belgelerde ara',
    description: 'Bütün belgelerde bir sözcük ya da ifade arar; belge adı ve satırla döner.',
    inputSchema: { type: 'object', properties: { sorgu: metinAlani('Aranacak sözcük ya da ifade.') }, required: ['sorgu'], additionalProperties: false },
    annotations: { readOnlyHint: true, openWorldHint: false }
  },
  {
    name: 'biri_duzenle',
    title: 'Belgede bir yeri değiştir',
    description: 'Belgedeki bir metin parçasını yenisiyle değiştirir. "eski" belgede tam olarak bir kez geçmelidir. Satır eklemek için komşu satırı "eski" olarak ver, "yeni"de onu ve yeni satırı birlikte yaz. Değişen bilgiye tarihini yaz.',
    inputSchema: { type: 'object', properties: { belge: metinAlani('Belge adı.'), eski: metinAlani('Değişecek metin, harfi harfine.'), yeni: metinAlani('Yerine gelecek metin.') }, required: ['belge', 'eski', 'yeni'], additionalProperties: false },
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false }
  },
  {
    name: 'biri_yaz',
    title: 'Yeni belge aç ya da belgeyi baştan yaz',
    description: 'Yeni bir belge açar. Var olan belgeyi baştan yazmak için biri_oku ile gelen "surum" değerini ver; küçük değişiklikte biri_duzenle kullan.',
    inputSchema: { type: 'object', properties: { belge: metinAlani('Belge adı: küçük harf, rakam, "-" ve "/".'), baslik: metinAlani('Başlık.'), ozet: metinAlani('Listede görünecek tek cümle: hangi iş için okunur.'), metin: metinAlani('Markdown metin.'), surum: { type: 'integer', minimum: 1, description: 'Var olan belgede zorunlu: okuduğun sürüm.' } }, required: ['belge', 'baslik', 'ozet', 'metin'], additionalProperties: false },
    annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false }
  },
  {
    name: 'biri_bitir',
    title: 'İşi kaydet',
    description: 'Bir şey değiştirilen iş bitince ya da yarım kalınca çağrılır: ne yapıldı, ne kaldı. Yalnızca soru yanıtlandıysa çağrılmaz. "kalan" doluysa iş yarım sayılır ve herkesin son durumunda görünür.',
    inputSchema: { type: 'object', properties: { is_no: { type: 'integer', minimum: 1, description: 'biri_basla ile dönen iş numarası. Başta kaydedilmediyse boş bırak.' }, is: metinAlani('İşin adı (numara yoksa).'), ozet: metinAlani('Ne yapıldı, neresi değişti, canlıda mı testte mi.'), kalan: metinAlani('Kalan iş ya da bekleyen karar. Yoksa boş bırak.') }, required: ['ozet'], additionalProperties: false },
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false }
  },
  {
    name: 'biri_gecmis',
    title: 'Belge geçmişi',
    description: 'Belgenin önceki sürümlerini listeler. "surum" verilirse o sürümün metnini döner.',
    inputSchema: { type: 'object', properties: { belge: metinAlani('Belge adı.'), surum: { type: 'integer', minimum: 1, description: 'İsteğe bağlı: okunacak eski sürüm.' } }, required: ['belge'], additionalProperties: false },
    annotations: { readOnlyHint: true, openWorldHint: false }
  }
];

const tarihBicimi = new Intl.DateTimeFormat('tr-TR', { timeZone: 'Europe/Istanbul', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
const tarih = (iso) => (iso ? tarihBicimi.format(new Date(iso)) : '?');

function isSatiri(k) {
  const son = k.durum === 'suruyor' ? `başladı: ${tarih(k.basladi)}` : tarih(k.guncellendi);
  const unutulmus = k.durum === 'suruyor' && Date.now() - Date.parse(k.basladi) > GUN ? ' (bir günden eski, kapatılması unutulmuş olabilir)' : '';
  return `- #${k.no} ${k.is} · ${k.kisi} · ${son}${unutulmus}${k.ozet && k.ozet !== k.is ? `\n  Yapılan: ${k.ozet.replace(/\s*\n\s*/g, ' ')}` : ''}${k.kalan ? `\n  Kalan: ${k.kalan.replace(/\s*\n\s*/g, ' ')}` : ''}`;
}

async function basla({ is }, ben) {
  const yeni = is && is.trim() ? await isBaslat(is, ben) : null;
  const [belgeler, isler] = await Promise.all([belgeleriGetir(), isleriGetir()]);
  const kurallar = belgeler.find((b) => b.id === KURALLAR);
  const kisisel = belgeler.find((b) => b.id === `kisi/${ben}`);
  const konular = belgeler.filter((b) => b.id !== KURALLAR && !/^(kisi|betik)\//.test(b.id));
  const betikler = belgeler.filter((b) => b.id.startsWith('betik/'));
  const suren = isler.filter((k) => k.durum === 'suruyor' && k.no !== yeni?.no).slice(0, 15);
  const yarim = isler.filter((k) => k.durum === 'yarim').slice(0, 15);
  const biten = isler.filter((k) => k.durum === 'bitti').slice(0, 10);
  const liste = (kayitlar) => (kayitlar.length ? kayitlar.map(isSatiri).join('\n') : 'Yok.');
  return [
    `Bağlanan: ${ben}. Saat: ${tarih(simdiIso())}.`,
    yeni ? `Bu iş #${yeni.no} numarasıyla kaydedildi. Bitince biri_bitir çağırırken is_no: ${yeni.no} ver.` : 'İş kaydedilmedi (yalnızca okuma). Bir şey değiştireceksen "is" alanıyla yeniden çağır.',
    kurallar ? `## Kurallar\n\n${kurallar.metin}` : '## Kurallar\n\nHenüz "kurallar" belgesi yok.',
    `## Şu an süren işler\n\n${liste(suren)}`,
    `## Yarım kalanlar\n\n${liste(yarim)}`,
    `## Son bitenler\n\n${liste(biten)}`,
    `## Belgeler (biri_oku ile açılır)\n\n${konular.map((b) => `- ${b.id}: ${b.ozet || b.baslik} (${b.guncelleyen}, ${tarih(b.guncellendi)})`).join('\n') || 'Yok.'}${betikler.length ? `\n- Yardımcı betikler: ${betikler.map((b) => b.id).join(', ')}` : ''}`,
    kisisel ? `## Sana özel notlar (${kisisel.id})\n\n${kisisel.metin}` : `## Sana özel notlar\n\nYok. İşin gereği depoların bu bilgisayardaki yollarını öğrenince biri_yaz ile "kisi/${ben}" belgesine yaz; bir daha aranmasın.`
  ].join('\n\n');
}
const simdiIso = () => new Date().toISOString();

function bolumBul(metin, aranan) {
  const satirlar = metin.split('\n');
  const kucuk = aranan.trim().toLocaleLowerCase('tr-TR');
  let kod = false;
  const basliklar = [];
  satirlar.forEach((satir, i) => {
    if (/^\s*(```|~~~)/.test(satir)) kod = !kod;
    const es = kod ? null : /^(#{1,6})\s+(.*)$/.exec(satir);
    if (es) basliklar.push({ i, duzey: es[1].length, ad: es[2] });
  });
  const b = basliklar.find((x) => x.ad.toLocaleLowerCase('tr-TR').includes(kucuk));
  if (!b) throw new BiriHatasi(`Bu başlık yok. Belgedeki başlıklar: ${basliklar.map((x) => x.ad).join(' | ') || 'yok'}`, 404);
  const son = basliklar.find((x) => x.i > b.i && x.duzey <= b.duzey);
  return satirlar.slice(b.i, son ? son.i : undefined).join('\n');
}

async function oku({ belge, bolum, baslangic = 0 }) {
  const b = await belgeOku(belge);
  const metin = bolum ? bolumBul(b.metin, bolum) : b.metin;
  const parca = metin.slice(baslangic, baslangic + SAYFA);
  const kalan = metin.length - (baslangic + parca.length);
  return `[${b.id} · sürüm ${b.surum} · ${b.guncelleyen}, ${tarih(b.guncellendi)}${b.kilitli ? ' · kilitli' : ''}]\n\n${parca}${kalan > 0 ? `\n\n[Devamı var: ${kalan} karakter. baslangic: ${baslangic + parca.length} ile yeniden oku.]` : ''}`;
}

const CALISTIR = {
  biri_basla: basla,
  biri_oku: oku,
  async biri_ara({ sorgu }) {
    const { sonuc, devami } = await belgelerdeAra(sorgu);
    if (!sonuc.length) return 'Hiçbir belgede geçmiyor.';
    return `${sonuc.map((s) => `${s.belge}:${s.satir}: ${s.metin}`).join('\n')}${devami ? '\n[Daha fazla sonuç var, aramayı daralt.]' : ''}`;
  },
  async biri_duzenle({ belge, eski, yeni }, ben) {
    const b = await belgeDuzenle({ id: belge, eski, yeni }, ben);
    return `Kaydedildi: ${b.id}, yeni sürüm ${b.surum}.`;
  },
  async biri_yaz({ belge, baslik, ozet, metin, surum }, ben) {
    const b = await belgeYaz({ id: belge, baslik, ozet, metin, surum }, ben);
    return `Kaydedildi: ${b.id}, sürüm ${b.surum}.`;
  },
  async biri_bitir({ is_no: no, is, ozet, kalan }, ben) {
    const k = await isBitir({ no, is, ozet, kalan }, ben);
    return `#${k.no} ${k.durum === 'yarim' ? 'yarım kaldı olarak' : 'bitti olarak'} kaydedildi. Sunucu, yayın, hesap, veri, kural ya da kod düzeni değiştiyse ilgili belgeyi de güncellediğinden emin ol ve kullanıcına ne yazdığını kısaca söyle.`;
  },
  async biri_gecmis({ belge, surum }) {
    const guncel = await belgeBul(belge);
    const gecmis = await belgeGecmisi(belge);
    if (!guncel && !gecmis.length) throw new BiriHatasi(`"${belge}" adında bir belge yok.`, 404);
    if (surum !== undefined) {
      const eski = gecmis.find((g) => g.surum === surum);
      if (!eski) throw new BiriHatasi('Bu sürüm geçmişte yok.', 404);
      return `[${belge} · eski sürüm ${surum} · ${eski.guncelleyen}, ${tarih(eski.guncellendi)}]\n\n${eski.metin}`;
    }
    return [guncel && `- sürüm ${guncel.surum} (güncel) · ${guncel.guncelleyen}, ${tarih(guncel.guncellendi)}`, ...gecmis.map((g) => `- sürüm ${g.surum} · ${g.guncelleyen}, ${tarih(g.guncellendi)}`)].filter(Boolean).join('\n');
  }
};

/** Araç girdisini şemasına göre denetler (yalnızca bu dosyada kullanılan alt küme). */
function girdiDenetle(sema, girdi) {
  if (!girdi || typeof girdi !== 'object' || Array.isArray(girdi)) throw new BiriHatasi('Araç girdisi bir nesne olmalı.');
  for (const ad of sema.required || []) if (girdi[ad] === undefined || girdi[ad] === null) throw new BiriHatasi(`"${ad}" alanı gerekli.`);
  const temiz = {};
  for (const [ad, deger] of Object.entries(girdi)) {
    const alan = Object.hasOwn(sema.properties, ad) ? sema.properties[ad] : null;
    if (!alan) throw new BiriHatasi(`Bilinmeyen alan: "${ad.slice(0, 40)}". Geçerli alanlar: ${Object.keys(sema.properties).join(', ')}`);
    if (deger === null || deger === undefined) continue;
    if (alan.type === 'string' && typeof deger !== 'string') throw new BiriHatasi(`"${ad}" metin olmalı.`);
    if (alan.type === 'integer' && (!Number.isSafeInteger(deger) || deger < (alan.minimum ?? -Infinity))) throw new BiriHatasi(`"${ad}" ${alan.minimum ?? ''} ya da daha büyük bir tam sayı olmalı.`);
    temiz[ad] = deger;
  }
  return temiz;
}

const sonuc = (id, result) => ({ jsonrpc: '2.0', id, result });
const hata = (id, code, message) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message } });

async function mesaj(m, ben) {
  if (!m || typeof m !== 'object' || Array.isArray(m) || m.jsonrpc !== '2.0' || typeof m.method !== 'string') {
    // İstemcinin yanıtları (method alanı yok) yanıtsız kabul edilir.
    if (m && typeof m === 'object' && !Array.isArray(m) && m.jsonrpc === '2.0' && ('result' in m || 'error' in m)) return null;
    return hata(m?.id, -32600, 'Geçersiz istek.');
  }
  const { id, method, params = {} } = m;
  if (id === undefined || id === null) return null; // bildirim
  switch (method) {
    case 'initialize':
      return sonuc(id, {
        protocolVersion: SURUMLER.includes(params?.protocolVersion) ? params.protocolVersion : SURUMLER[0],
        capabilities: { tools: { listChanged: false }, prompts: { listChanged: false } },
        serverInfo: { name: 'biri', title: 'Birlikte İyilik ortak bilgisi', version: '1.0.0' },
        instructions: YONERGE
      });
    case 'ping': return sonuc(id, {});
    case 'tools/list': return sonuc(id, { tools: ARACLAR });
    case 'prompts/list': return sonuc(id, { prompts: [{ name: 'biri', title: 'Birlikte İyilik işi', description: 'Kuralları ve son durumu okuyup verilen işe başlar.', arguments: [{ name: 'is', description: 'Yapılacak iş', required: false }] }] });
    case 'prompts/get': {
      if (params?.name !== 'biri') return hata(id, -32602, 'Bilinmeyen istem.');
      const is = typeof params?.arguments?.is === 'string' ? params.arguments.is.slice(0, 4000) : '';
      return sonuc(id, { messages: [{ role: 'user', content: { type: 'text', text: `Önce biri_basla aracını çağırıp Birlikte İyilik'in kurallarını ve son durumunu oku, sonra şu işi yap: ${is || '(kullanıcıya ne yapmak istediğini sor)'}` } }] });
    }
    case 'tools/call': {
      const arac = ARACLAR.find((a) => a.name === params?.name);
      if (!arac) return hata(id, -32602, 'Bilinmeyen araç.');
      try {
        const metin = await CALISTIR[arac.name](girdiDenetle(arac.inputSchema, params.arguments ?? {}), ben);
        return sonuc(id, { content: [{ type: 'text', text: metin }] });
      } catch (error) {
        if (error instanceof BiriHatasi) return sonuc(id, { content: [{ type: 'text', text: error.message }], isError: true });
        console.error(`[biri-mcp] ${arac.name}: ${String(error?.message || error).replace(/\s+/g, ' ').slice(0, 300)}`);
        return sonuc(id, { content: [{ type: 'text', text: 'Ortak bilgiye şu an ulaşılamıyor. Birazdan yeniden dene; bu sırada eski bilgiyle canlıda değişiklik yapma.' }], isError: true });
      }
    }
    default: return hata(id, -32601, 'Bu yöntem desteklenmiyor.');
  }
}

function yanit(veri, status = 200, headers = {}) {
  return new Response(veri === null ? null : JSON.stringify(veri), {
    status,
    headers: { ...(veri === null ? {} : { 'Content-Type': 'application/json; charset=utf-8' }), 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...headers }
  });
}

/**
 * @param {Request} req
 * @param {{ clientIp?: string }} [context]
 */
export default async function handler(req, context) {
  if (req.method !== 'POST') return yanit({ error: 'Yalnızca POST.' }, 405, { Allow: 'POST' });
  // Tarayıcıdaki başka bir sitenin bu ucu kullanmasını engeller (yardımcılar Origin göndermez).
  const origin = req.headers.get('origin');
  if (origin && origin !== new URL(req.url).origin) return yanit({ error: 'Bu kaynaktan erişilemez.' }, 403);
  if (!storeConfigured()) return yanit({ error: 'Veri deposu ayarlı değil.' }, 503);
  let ben;
  try {
    ben = await anahtarDogrula(/^Bearer\s+(\S+)$/i.exec(req.headers.get('authorization') || '')?.[1], req.headers.get('x-biri-kisi'));
  } catch (error) {
    console.error(`[biri-mcp] anahtar okunamadı: ${String(error?.message || error).replace(/\s+/g, ' ').slice(0, 300)}`);
    return yanit({ error: 'Ortak bilgiye şu an ulaşılamıyor.' }, 503);
  }
  if (!ben) {
    const hak = takeLoginAttempt('biri', clientIpFrom(context));
    if (!hak.ok) return yanit({ error: rateLimitMessage(hak.retryAfter) }, 429, { 'Retry-After': String(hak.retryAfter) });
    return yanit({ error: 'Bağlantı anahtarı geçersiz ya da iptal edilmiş.' }, 401, { 'WWW-Authenticate': 'Bearer realm="biri"' });
  }
  let govde;
  try { govde = await req.json(); } catch { return yanit(hata(null, -32700, 'JSON okunamadı.'), 400); }
  if (Array.isArray(govde)) {
    if (!govde.length || govde.length > 20) return yanit(hata(null, -32600, 'Geçersiz toplu istek.'), 400);
    const cevaplar = [];
    for (const m of govde) { const c = await mesaj(m, ben); if (c) cevaplar.push(c); }
    return cevaplar.length ? yanit(cevaplar) : yanit(null, 202);
  }
  const cevap = await mesaj(govde, ben);
  return cevap ? yanit(cevap) : yanit(null, 202);
}

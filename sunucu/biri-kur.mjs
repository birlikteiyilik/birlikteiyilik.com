// Çevrimiçi /biri'yi sunucuda ilk kez kurar: belgeleri veritabanına ekler (var olana dokunmaz),
// yeni bir bağlantı anahtarı üretir ve kurulum metnini standart çıktıya yazar. Çıktı gizlidir.
//
//   node sunucu/biri-kur.mjs < biri-aktarim.json > kurulum-metni.txt      (DATABASE_URL gerekir)
import { closeStore } from '../api/_bia-store.js';
import { anahtarOlustur, belgeleriEkle } from '../api/_biri-depo.js';
import { kurulumMetni } from '../api/_biri-kurulum.js';

const ADRES = process.env.BIRI_ADRES || 'https://www.birlikteiyilik.com/api/biri-mcp';
try {
  const parcalar = [];
  for await (const parca of process.stdin) parcalar.push(parca);
  const { eklenen, atlanan } = await belgeleriEkle(JSON.parse(Buffer.concat(parcalar).toString('utf8')).belgeler, 'Kurulum');
  console.error(`${eklenen.length} belge eklendi, ${atlanan.length} belge zaten vardı.`);
  process.stdout.write(`${kurulumMetni({ adres: ADRES, anahtar: await anahtarOlustur('Kurulum') })}\n`);
} catch (error) {
  console.error(`kurulamadı: ${String(error?.message || error).replace(/\s+/g, ' ').slice(0, 300)}`);
  process.exitCode = 1;
} finally {
  await closeStore();
}

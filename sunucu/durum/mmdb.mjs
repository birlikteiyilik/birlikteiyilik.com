// MaxMind DB (.mmdb) biçiminde IP → konum okuyucusu. Dış paket kullanmaz; dosyayı belleğe
// almadan, her sorguda gereken baytları konumlu okumayla alır. Biçim belgesi:
// https://maxmind.github.io/MaxMind-DB/  (DB-IP "IP to City Lite" dosyası bu biçimdedir.)
import { closeSync, fstatSync, openSync, readSync } from 'node:fs';
import { isIPv4, isIPv6 } from 'node:net';

const ISARET = Buffer.from([0xab, 0xcd, 0xef, ...Buffer.from('MaxMind.com')]);

class Okuyucu {
  constructor(oku) { this.oku = oku; }
  bayt(konum, uzunluk) { return this.oku(konum, uzunluk); }
}

function uint(b) { let n = 0; for (const x of b) n = n * 256 + x; return n; }

/** Veri bölümündeki bir değeri çözer. kok: işaretçilerin göreli olduğu taban. */
function coz(okuyucu, konum, kok) {
  const kontrol = okuyucu.bayt(konum, 1)[0]; konum += 1;
  let tur = kontrol >> 5;
  if (tur === 1) { // işaretçi
    const ss = (kontrol >> 3) & 3, vvv = kontrol & 7;
    const b = okuyucu.bayt(konum, ss + 1);
    let isaret;
    if (ss === 0) isaret = (vvv << 8) | b[0];
    else if (ss === 1) isaret = ((vvv << 16) | (b[0] << 8) | b[1]) + 2048;
    else if (ss === 2) isaret = vvv * 16777216 + uint(b.subarray(0, 3)) + 526336;
    else isaret = uint(b.subarray(0, 4));
    return { deger: coz(okuyucu, kok + isaret, kok).deger, sonraki: konum + ss + 1 };
  }
  if (tur === 0) { tur = 7 + okuyucu.bayt(konum, 1)[0]; konum += 1; }
  let boyut = kontrol & 0x1f;
  if (boyut === 29) { boyut = 29 + okuyucu.bayt(konum, 1)[0]; konum += 1; }
  else if (boyut === 30) { boyut = 285 + uint(okuyucu.bayt(konum, 2)); konum += 2; }
  else if (boyut === 31) { boyut = 65821 + uint(okuyucu.bayt(konum, 3)); konum += 3; }
  switch (tur) {
    case 2: return { deger: okuyucu.bayt(konum, boyut).toString('utf8'), sonraki: konum + boyut };
    case 3: return { deger: okuyucu.bayt(konum, 8).readDoubleBE(0), sonraki: konum + 8 };
    case 4: return { deger: Buffer.from(okuyucu.bayt(konum, boyut)), sonraki: konum + boyut };
    case 5: case 6: case 9: case 10: return { deger: boyut ? uint(okuyucu.bayt(konum, boyut)) : 0, sonraki: konum + boyut };
    case 8: { const b = okuyucu.bayt(konum, boyut); let n = boyut ? uint(b) : 0; if (boyut === 4 && n >= 2 ** 31) n -= 2 ** 32; return { deger: n, sonraki: konum + boyut }; }
    case 7: {
      const nesne = {};
      for (let i = 0; i < boyut; i++) {
        const anahtar = coz(okuyucu, konum, kok); konum = anahtar.sonraki;
        const deger = coz(okuyucu, konum, kok); konum = deger.sonraki;
        nesne[anahtar.deger] = deger.deger;
      }
      return { deger: nesne, sonraki: konum };
    }
    case 11: {
      const dizi = [];
      for (let i = 0; i < boyut; i++) { const d = coz(okuyucu, konum, kok); dizi.push(d.deger); konum = d.sonraki; }
      return { deger: dizi, sonraki: konum };
    }
    case 14: return { deger: boyut !== 0, sonraki: konum };
    case 15: return { deger: okuyucu.bayt(konum, 4).readFloatBE(0), sonraki: konum + 4 };
    default: throw new Error(`mmdb: desteklenmeyen veri türü ${tur}`);
  }
}

function ipBitleri(ip) {
  if (isIPv4(ip)) return { bayt: Buffer.from(ip.split('.').map(Number)), v4: true };
  if (!isIPv6(ip)) return null;
  const eslenmis = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  if (eslenmis) return ipBitleri(eslenmis[1]);
  let metin = ip, ek = null;
  const sonV4 = /(\d+\.\d+\.\d+\.\d+)$/.exec(metin);
  if (sonV4) { ek = sonV4[1].split('.').map(Number); metin = `${metin.slice(0, -sonV4[1].length)}0:0`; }
  const [sol, sag] = metin.split('::');
  const solParca = sol ? sol.split(':') : [];
  const sagParca = sag === undefined ? [] : (sag ? sag.split(':') : []);
  const eksik = sag === undefined ? 0 : 8 - solParca.length - sagParca.length;
  const gruplar = [...solParca, ...Array(Math.max(0, eksik)).fill('0'), ...sagParca];
  if (gruplar.length !== 8) return null;
  const bayt = Buffer.alloc(16);
  gruplar.forEach((g, i) => bayt.writeUInt16BE(parseInt(g, 16) || 0, i * 2));
  if (ek) ek.forEach((n, i) => { bayt[12 + i] = n; });
  return { bayt, v4: false };
}

export class MmdbOkuyucu {
  /** @param {(konum:number, uzunluk:number)=>Buffer} oku  @param {number} boyut dosya boyutu */
  constructor(oku, boyut) {
    this.okuyucu = new Okuyucu(oku);
    const kuyruk = Math.min(boyut, 128 * 1024);
    const son = oku(boyut - kuyruk, kuyruk);
    const i = son.lastIndexOf(ISARET);
    if (i < 0) throw new Error('mmdb: üst veri bulunamadı');
    const metaKonum = boyut - kuyruk + i + ISARET.length;
    this.meta = coz(this.okuyucu, metaKonum, metaKonum).deger;
    this.dugum = this.meta.node_count;
    this.kayit = this.meta.record_size;
    if (![24, 28, 32].includes(this.kayit)) throw new Error('mmdb: kayıt boyutu desteklenmiyor');
    this.dugumBayt = this.kayit / 4;
    this.agacBoyutu = this.dugumBayt * this.dugum;
    this.veriKok = this.agacBoyutu + 16;
    this.v4Kok = 0;
    if (this.meta.ip_version === 6) {
      let d = 0;
      for (let b = 0; b < 96 && d < this.dugum; b++) d = this.kayitOku(d, 0);
      this.v4Kok = d;
    }
  }

  kayitOku(dugum, yon) {
    const b = this.okuyucu.bayt(dugum * this.dugumBayt, this.dugumBayt);
    if (this.kayit === 24) return yon ? uint(b.subarray(3, 6)) : uint(b.subarray(0, 3));
    if (this.kayit === 28) return yon ? (b[3] & 0x0f) * 16777216 + uint(b.subarray(4, 7)) : ((b[3] & 0xf0) >> 4) * 16777216 + uint(b.subarray(0, 3));
    return yon ? uint(b.subarray(4, 8)) : uint(b.subarray(0, 4));
  }

  /** IP için kaydı döner (bulunamazsa null). */
  bul(ip) {
    const bit = ipBitleri(String(ip).trim());
    if (!bit) return null;
    if (bit.v4 && this.meta.ip_version === 4) { /* doğrudan */ } else if (!bit.v4 && this.meta.ip_version === 4) return null;
    let dugum = bit.v4 ? this.v4Kok : 0;
    const uzunluk = bit.bayt.length * 8;
    for (let i = 0; i < uzunluk && dugum < this.dugum; i++) {
      const yon = (bit.bayt[i >> 3] >> (7 - (i & 7))) & 1;
      dugum = this.kayitOku(dugum, yon);
    }
    if (dugum === this.dugum || dugum < this.dugum) return null;
    const konum = dugum - this.dugum + this.agacBoyutu;
    return coz(this.okuyucu, konum, this.veriKok).deger;
  }

  /** IP için yaklaşık konum: { enlem, boylam, ulke } ya da null. */
  konum(ip) {
    const k = this.bul(ip);
    const l = k?.location;
    if (!l || typeof l.latitude !== 'number' || typeof l.longitude !== 'number') return null;
    return { enlem: l.latitude, boylam: l.longitude, ulke: k.country?.iso_code || null };
  }
}

/** Dosyadan açar. Dönen nesnenin kapat() işlevi tutamacı bırakır. */
export function mmdbAc(yol) {
  const fd = openSync(yol, 'r');
  const boyut = fstatSync(fd).size;
  const oku = (konum, uzunluk) => { const b = Buffer.alloc(uzunluk); readSync(fd, b, 0, uzunluk, konum); return b; };
  try {
    const okuyucu = new MmdbOkuyucu(oku, boyut);
    okuyucu.kapat = () => closeSync(fd);
    return okuyucu;
  } catch (hata) {
    closeSync(fd);
    throw hata;
  }
}

// Çevrimiçi /biri kurulum metni: herkes aynı metni kendi yapay zekâsına yapıştırır, bağlantıyı o kurar.
// Metin bağlantı anahtarını taşır; yalnızca birlikte çalışanlar bilir. Sızarsa /yonetim/biri sayfasından yenilenir.
export function kurulumMetni({ adres, anahtar }) {
  return `Birlikte İyilik projelerinde birlikte çalıştığımız kişilerle ortak, çevrimiçi bir bilgi kaynağı kullanıyoruz: "biri" adlı MCP sunucusu. Bunu bu bilgisayara sen kur, adımları bana yaptırma.

Adres: ${adres}
Anahtar: ${anahtar}
Anahtar gizlidir. Yalnızca aşağıdaki bağlantı ayarına yaz; koda, depoya, belgeye ya da cevabına yazma.

1. KISAAD bul: benim adım, küçük harf ve Türkçe karaktersiz (örnek: ugur). git config user.name ya da bilgisayardaki kullanıcı adından anla. Emin değilsen yalnızca bunu sor.
2. Bağlantıyı ekle. "biri" adlı eski bir MCP bağlantısı varsa önce onu kaldır.
   - Claude Code: claude mcp add --scope user --transport http biri ${adres} --header "Authorization: Bearer ANAHTAR" --header "X-Biri-Kisi: KISAAD"
   - Codex: ~/.codex/config.toml dosyasının sonuna ekle:
     [mcp_servers.biri]
     url = "${adres}"
     http_headers = { Authorization = "Bearer ANAHTAR", X-Biri-Kisi = "KISAAD" }
   - Başka bir araçsan: aynı adresi ve iki başlığı kendi MCP ayarına "HTTP" türünde ekle.
3. Eski yerel bilgi karışmasın: skill klasöründe "biri" ya da "lms" adlı skill varsa silme, ev klasöründe "biri-eski" klasörüne taşı ve bana söyle.
4. Bağlantıyı dene: Claude Code'da "claude mcp list" çıktısında biri bağlı görünmeli; Codex'te "codex mcp list" içinde yer almalı.
5. Bana tek cümleyle sonucu ve yeni bir sohbet açmam gerektiğini söyle. Yeni sohbette Birlikte İyilik ile ilgili bir iş istediğimde bilgiyi oradan kendin okuyacak, iş bitince oraya yazacaksın.`;
}

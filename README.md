# Control

Windows bilgisayarınızdaki Codex hesaplarının kalan kotalarını telefonunuzdan takip edin. Aktif hesabın beş saatlik veya haftalık kotası dolduğunda bot Telegram üzerinden haber verir ve kullanılabilir bir hesap önerir. Hangi hesaba geçeceğinizi siz seçersiniz.

**Hesap geçişi ChatGPT uygulamasını yeniden başlatabilir.** Devam eden işler kesilebilir. Bot yarım kalan görevi başka hesapta otomatik sürdürmez. Önce açık işlerinizi kaydedin ve ilk geçişi bilgisayar başındayken deneyin.

## Gereksinimler

- Windows 10 veya 11, PowerShell ve açık bir Windows kullanıcı oturumu
- [Node.js](https://nodejs.org/) 22.12 veya daha yeni bir LTS sürümü ve npm
- Windows'ta kurulu ChatGPT masaüstü uygulaması, açık bir Codex oturumu ve ayrı çalışabilen `codex.exe`
- Kendi Telegram hesabınız ve yalnızca bu uygulama için oluşturduğunuz bir bot

Bu bağımsız bir topluluk projesidir. Telegram bot tokenı gerekir. OpenAI API anahtarı kullanılmaz. Bilgisayarın açık, uyanık ve internete bağlı kalması gerekir.

## Kurulum

### 1. Dosyaları hazırlayın

GitHub'dan **Code → Download ZIP** ile indirin ve arşivi kendi kullanıcı dizininizde yazılabilir bir klasöre çıkarın. `package.json` dosyasının olduğu klasörde PowerShell açın.

```powershell
node --version
npm.cmd --version
codex.exe --version
npm.cmd ci
npm.cmd run build
Copy-Item .env.example .env
```

`.env` dosyasını yalnızca ilk kurulumda oluşturun. `codex.exe` bulunamazsa aşağıdaki sorun giderme bölümüne bakın. Windows'ta `npm.cmd` kullanmak, PowerShell betik izinlerini değiştirme ihtiyacını önler.

### 2. Telegram botunu oluşturun

1. Telegram'da [@BotFather](https://t.me/BotFather) sohbetini açın ve `/newbot` yazın.
2. Bot için bir ad ve sonu `bot` ile biten bir kullanıcı adı seçin.
3. BotFather'ın verdiği tokenı saklayın. PowerShell'de `notepad .env` çalıştırın.
4. `TELEGRAM_BOT_TOKEN=` satırında eşittir işaretinin hemen sonuna tokenı yapıştırın. Kaydedip kapatın.

### 3. Özel sohbet kimliğinizi bulun

Ana bot henüz çalışmıyorken şu komutu çalıştırın.

```powershell
npm.cmd run chat-id
```

Terminalde kendi botunuzun kullanıcı adı ve rastgele bir mesaj görünür. İki dakika içinde bu mesajı **kendi botunuza özel sohbetten** gönderin. Terminalin gösterdiği `TELEGRAM_CHAT_ID=...` satırını `.env` dosyasındaki boş satırın yerine yazın. Yalnızca kendi sayısal kimliğinizi kullanın. Kimliğinizi başka bir bota göndermeniz gerekmez.

| Ayar | Açıklama |
| --- | --- |
| `TELEGRAM_BOT_TOKEN` | BotFather'ın verdiği gizli token |
| `TELEGRAM_CHAT_ID` | Komut gönderebilecek tek özel Telegram sohbeti |
| `CODEX_BIN` | İsteğe bağlı, gerçek `codex.exe` dosyasının tam yolu |
| `CODEX_PROJECT_HOME` | İsteğe bağlı, ana Codex profil klasörü. Varsayılan kullanıcı dizini altındaki `.codex` |
| `MONITOR_SECONDS` | Kota kontrol aralığı. Varsayılan 20 saniye, geçerli aralık 10–3600 |

### 4. Botu başlatın

```powershell
npm.cmd start
```

Sonraki açılışlarda **Botu-Ac.cmd** dosyasına çift tıklayabilirsiniz. Terminali açık bırakın. Telegram'da `/baslat` ve ardından `/hesaplar` gönderin. İlk kurulumda listenin boş olması beklenir.

### 5. İlk hesabınızı ekleyin

1. ChatGPT güvenlik ayarlarından cihaz koduyla girişi etkinleştirin. Yönetilen çalışma alanlarında izin gerekebilir. [Codex giriş rehberi](https://developers.openai.com/codex/auth/)
2. `/hesapekle ad@example.com` yazın. Örnekteki adresi kendi adresinizle değiştirin. Önce masaüstünde açık olan hesabınızı ekleyin.
3. Botun özel sohbete gönderdiği tek kullanımlık kodu telefonunuzda yalnızca [OpenAI cihaz giriş sayfasına](https://auth.openai.com/codex/device) girin. E-posta adresini kontrol edip onaylayın.
4. `/hesaplar` ve `/limit` ile sonucu kontrol edin. Diğer hesapları aynı yolla ekleyin.

Her ekleme ayrı bir yerel profil oluşturur. E-posta eşleşmeden liste güncellenmez. Masaüstünde farklı hesaba geçmek için `/hesap` menüsünden seçim yapın. Ana profil için ayrıca telefon onayı gerekir. Yanlış hesabı onaylarsanız ana oturum değişebilir. Bot bunu bildirir, otomatik olarak geri almaz.

## Telegram komutları

| Komut | İşlev |
| --- | --- |
| `/baslat`, `/başlat`, `/start` | Kota bildirimlerini açar |
| `/durum`, `/limit` | Aktif hesabı ve kalan kotaları gösterir |
| `/hesaplar` | Hesap numaralarını ve e-posta adreslerini listeler |
| `/hesapekle ad@example.com` | Yeni hesap ekler |
| `/hesapdegistir 2 yeni@example.com` | 2 numaralı kaydı doğrulama sonrasında değiştirir. Önce silmek gerekmez |
| `/hesapsil 2` | Onaydan sonra hesabı takipten çıkarır. Aboneliği iptal etmez ve oturum dosyalarını silmez |
| `/hesap`, `/hesap 2` | Seçim menüsünü açar veya geçişi başlatır |
| `/iptal` | Bekleyen girişi veya silme isteğini iptal eder |
| `/yenile` | Ana ChatGPT uygulamasını yeniden başlatmayı dener |
| `/yenile_onay` | Botun uyarısından sonra iki dakika içinde aynı donmuş veya gizli işlemi zorla kapatmayı onaylar. Kaydedilmemiş işler kaybolabilir |
| `/durdur`, `/kapat` | Kota takibini durdurur. Bot komutları dinler. Tamamen çıkmak için terminalde Ctrl+C kullanın |

## Sorun giderme

- **Codex bulunamadı.** `Get-Command codex.exe` ile yolu kontrol edin. Gerekirse Codex CLI'yi kurun ve `CODEX_BIN` değerine gerçek çalıştırılabilir dosyanın tam yolunu yazın. Bir `.cmd` dosyası kullanmayın.
- **Bot yanıt vermiyor.** Terminali, interneti ve özel sohbet kimliğini kontrol edin. Aynı tokenla ikinci bir bot çalıştırmayın. Ayarları değiştirince botu yeniden başlatın. Yerel 47621 numaralı port tek kopya kontrolü içindir. İnternete açmayın.
- **Hesap geçişi bekliyor.** Cihaz kodu için en fazla 10 dakika beklenir. Yeni istek öncesinde `/iptal` yazabilirsiniz. Yeni pencere en az 20 saniye izlenir. Başarılı açılıştan sonra 60 saniye hesap seçimi bekletilir.
- **Masaüstü doğrulanamadı.** Yeniden başlatma Windows'taki `OpenAI.Codex` paketini, `ChatGPT.exe` işlemini ve Codex alt işlemini arar. Uygulama sürümü ya da kurulum türü değişirse denetim başarısız olabilir. Bot pencere içindeki hesap etiketini okuyamaz. Windows izinleri veya giriş onayları elle müdahale gerektirebilir.

## Gizlilik ve geliştirme

Tokenı, cihaz kodlarını ve oturumları paylaşmayın. Telegram bot sohbetinde hesap adresleri, kota bilgileri ve kısa süreli giriş kodları görünür. Bot kod mesajını sonradan silmeyi dener. Yalnızca kendi başlattığınız girişleri onaylayın.

`.env`, `data/`, `codex-homes/`, `logs/` ve `profiles/` özel kalmalıdır. `data/accounts.json` e-posta adresleri ve yerel yollar içerir. `codex-homes/` oturum bilgileri barındırabilir. GitHub'a yüklemeden önce `git status --short` çıktısını kontrol edin. Web üzerinden dosya seçerken veya ZIP oluştururken `.gitignore` tek başına koruma sağlamaz.

Testler için `npm.cmd test`, derleme için `npm.cmd run build` çalıştırın. Testler gerçek Telegram tokenı veya hesap girişi gerektirmez.

[MIT lisansı](LICENSE)

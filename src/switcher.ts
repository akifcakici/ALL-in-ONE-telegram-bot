import type { Profile } from './desktop-watch.js';
import type { Registry } from './registry.js';
import { randomBytes } from 'node:crypto';
import { settings } from './config/settings.js';

import { focusMain, restartMain, desktopAction } from './desktop-launch.js';
import { log } from './utils/logger.js';
import { deviceLogin, deviceUrl } from './platforms/codex/device-login.js';
import { readAccount } from './platforms/codex/account.js';

type Api = <T>(method: string, params: object) => Promise<T>;
export function telegramCommand(text: string) {
  const cmd = text
    .trim()
    .split(/[\s@]/)[0]
    .toLocaleLowerCase('tr-TR')
    .replaceAll('ş', 's')
    .replaceAll('ı', 'i')
    .replaceAll('ğ', 'g');
  if (cmd === '/start') return '/baslat';
  if (cmd === '/kapat' || cmd === '/duraklat') return '/durdur';
  return cmd;
}
export function canReplay(text: string, age: number) {
  if (age > 900) return false;
  const cmd = telegramCommand(text);
  return (
    ['/baslat', '/durum', '/limit', '/durdur'].includes(cmd) ||
    (cmd === '/hesap' && text.trim().split(/\s+/).length === 1)
  );
}
export function manualTarget(text: string, accounts: { id: number }[] = settings.accounts.chatgpt) {
  const [, ...args] = text.trim().split(/\s+/);
  if (!args.length) return undefined;
  return args.length === 1 ? (accounts.find((p) => String(p.id) === args[0])?.id ?? null) : null;
}
export function permitted(
  chat: { id: number; type: string } | undefined,
  sender: number | undefined,
  ids: string[],
) {
  return chat?.type === 'private' && chat.id === sender && ids.includes(String(sender));
}

export class Switcher {
  private menus = new Map<string, { nonce: string; expires: number }>();
  private pending?: { id: string; controller: AbortController };
  private restarting = false;
  private cooldownUntil = 0;
  private followup?: { key: string; id: string; email: string; until: number; misses: number };
  private probing = false;
  private waitMessage() {
    const seconds = Math.ceil((this.cooldownUntil - Date.now()) / 1000);
    if (seconds > 0)
      return (
        'Son açılış kontrol ediliyor. ' +
        seconds +
        ' saniye sonra tekrar dene. Donma olursa /yenile yaz.'
      );
  }
  async monitor(check = () => desktopAction('inspect')) {
    const state = this.followup;
    if (!state || this.busy || this.probing || state.until < Date.now()) return;
    this.probing = true;
    try {
      const status = await check();
      if (this.busy || this.followup !== state) return;
      const hung = status === state.key + ' matched=True visible=True responding=False';
      if (!hung && status !== 'closed') {
        state.misses = 0;
        return;
      }
      if (++state.misses < 2) return;
      if (hung)
        this.tray = {
          id: state.id,
          email: state.email,
          key: 'hung:' + state.key,
          until: Date.now() + 120000,
        };
      await this.api('sendMessage', {
        chat_id: state.id,
        text: hung
          ? 'ChatGPT iki kontrolde de yanıt vermedi. Zorla kapatıp yeniden açmak kaydedilmemiş işleri silebilir. Onaylıyorsan 2 dakika içinde /yenile_onay yaz.'
          : 'ChatGPT ana işlemi kapandı. Telefonundan /yenile ile tekrar açabilirsin.',
      });
      if (this.followup === state) this.followup = undefined;
    } finally {
      this.probing = false;
    }
  }
  private tray?: { id: string; email: string; key: string; until: number };
  get busy() {
    return !!this.pending || this.restarting;
  }
  cancel(id?: string) {
    if (id && !this.pending && this.deletion.delete(id)) return true;
    if (this.restarting || !this.pending || (id && this.pending.id !== id)) return false;
    this.pending.controller.abort();
    return true;
  }
  constructor(
    private api: Api,
    private read = readAccount,
    private focus = focusMain,
    private profiles: Profile[] = settings.accounts.chatgpt,
    private login = deviceLogin,
    private restart = restartMain,
  ) {}
  async refreshDesktop(id: string, force = false) {
    if (this.busy) return 'Bir hesap işlemi devam ediyor.';
    this.restarting = true;
    try {
      if (!force && this.waitMessage() && this.followup) {
        const status = await desktopAction('inspect');
        if (status.endsWith('visible=True responding=True'))
          return (
            'Pencere yanıt veriyor. Yeniden başlatmak için ' +
            Math.ceil(Math.max(0, this.cooldownUntil - Date.now()) / 1000) +
            ' saniye bekle.'
          );
      }
      const email = (await this.read(settings.codex.projectHome, true)).email;
      if (!this.profiles.some((p) => p.email.toLowerCase() === email.toLowerCase()))
        return 'Ana hesap tanınmadı. Pencereye dokunulmadı.';
      const approval = this.tray;
      if (
        force &&
        (!approval || approval.id !== id || approval.email !== email || approval.until < Date.now())
      )
        return 'Geçerli bir bekleyen kapatma yok. /yenile ile tekrar dene.';
      return await this.reopen(id, email, force ? approval!.key : undefined);
    } catch {
      return 'Ana hesap okunamadı. Pencereye dokunulmadı.';
    } finally {
      this.restarting = false;
    }
  }
  private async reopen(id: string, email: string, key?: string) {
    this.restarting = true;
    this.followup = undefined;
    this.tray = undefined;
    try {
      await this.api('sendMessage', {
        chat_id: id,
        text:
          'Ana profil → ' +
          email +
          '\nChatGPT yeniden başlatılıyor. Açık görevler kesilebilir. Pencerenin en az 20 saniye yanıt vermesi bekleniyor.',
      });
      const result = await this.restart(key);
      log.info({ stage: result.split(':')[0] }, 'Masaüstü kontrol sonucu');
      if (/^(tray|hung):\d+-\d+$/.test(result)) {
        this.tray = { id, email, key: result, until: Date.now() + 120000 };
        return (
          (result.startsWith('hung:')
            ? 'ChatGPT yanıt vermiyor.'
            : 'Pencere kapandı ama ChatGPT arka planda çalışıyor.') +
          ' Zorla kapatıp yeniden açmak kaydedilmemiş işleri silebilir. Onaylıyorsan 2 dakika içinde /yenile_onay yaz.'
        );
      }
      if (result === 'changed')
        return 'Uygulama durumu değişti. Zorla kapatmadım. Gerekirse /yenile yaz.';
      if (result === 'blocked')
        return 'ChatGPT kapanmadı. Bir pencere onay bekliyor olabilir. Zorla kapatmadım.';
      if (!/^opened:\d+-\d+$/.test(result))
        return 'Yeni ana pencere doğrulanamadı. Geçiş tamamlanmadı. /yenile ile tekrar dene.';
      this.cooldownUntil = Date.now() + 60000;
      this.followup = { id, email, key: result.slice(7), until: Date.now() + 180000, misses: 0 };
      const actual = await this.read(settings.codex.projectHome, true);
      if (actual.email.toLowerCase() !== email.toLowerCase())
        return 'Pencere açıldı fakat profil farklı → ' + actual.email;
      return (
        'ChatGPT 20 saniye boyunca yanıt verdi. Ana profilde doğrulandı → ' +
        actual.email +
        '\nYeni hesap seçimi 60 saniye sonra açılacak. Penceredeki hesap etiketi okunamadı.'
      );
    } catch {
      return 'Masaüstü yeniden başlatılamadı veya doğrulanamadı. /yenile ile tekrar dene.';
    } finally {
      this.restarting = false;
    }
  }
  private deletion = new Map<string, { token: string; account: number; email: string; until: number }>();
  private changed() {
    this.menus.clear();
    this.deletion.clear();
    this.tray = undefined;
  }
  async manage(reg: Registry, id: string, cmd: string, args: string[]) {
    if (cmd === '/hesaplar') return reg.list() + '\n\n/hesapekle • /hesapdegistir • /hesapsil';
    if (this.busy) return 'Bir hesap işlemi devam ediyor. Bekleyen girişi /iptal ile durdurabilirsin.';
    const target = reg.profiles.find((p) => String(p.id) === args[0]);
    if (cmd === '/hesapsil') {
      if (args.length !== 1 || !target) return 'Örnek → /hesapsil 2\n\n' + reg.list();
      const token = 'remove/' + randomBytes(12).toString('hex');
      this.deletion.set(id, {
        token,
        account: target.id,
        email: target.email,
        until: Date.now() + 120000,
      });
      await this.api('sendMessage', {
        chat_id: id,
        text:
          target.id +
          ' • ' +
          target.email +
          '\nTakip listesinden çıkarılsın mı? Dosyalar ve oturumlar korunur. Onay 2 dakika geçerli. Vazgeçmek için /iptal yaz.',
        reply_markup: { inline_keyboard: [[{ text: 'Takipten çıkar', callback_data: token }]] },
      });
      return;
    }
    const replace = cmd === '/hesapdegistir';
    if (replace && (!target || args.length !== 2))
      return 'Örnek → /hesapdegistir 2 yeni@example.com\n\n' + reg.list();
    if (!replace && (cmd !== '/hesapekle' || args.length !== 1))
      return 'Örnek → /hesapekle yeni@example.com';
    const email = args[replace ? 1 : 0].toLowerCase();
    const controller = new AbortController();
    this.pending = { id, controller };
    this.deletion.delete(id);
    try {
      return await reg.enroll(email, replace ? target!.id : undefined, async (home) => {
        const error = await this.phone(id, email, home, controller.signal, true);
        if (error) return error;
        const actual = await this.read(home, true);
        if (controller.signal.aborted) return 'İşlem iptal edildi.';
        if (actual.email.toLowerCase() !== email)
          return 'Onaylanan adres hedefle eşleşmedi. Liste değişmedi.';
        this.changed();
      });
    } catch {
      return 'Yeni profil doğrulanamadı veya kaydedilemedi. Liste değişmedi.';
    } finally {
      this.pending = undefined;
    }
  }
  confirmRemoval(reg: Registry, id: string, token: string) {
    const request = this.deletion.get(id);
    if (!request || request.token !== token || request.until <= Date.now())
      return 'Geçersiz veya süresi dolmuş istek. /hesapsil ile tekrar dene.';
    if (this.busy) return 'Önce bekleyen hesap işlemini tamamla.';
    this.deletion.delete(id);
    try {
      const result = reg.remove(request.account, request.email);
      this.changed();
      return result;
    } catch {
      return 'Liste kaydedilemedi. Hesap korunuyor.';
    }
  }
  private async phone(id: string, email: string, home: string, signal: AbortSignal, enroll: boolean) {
    const notice = enroll
      ? 'Adres doğrulanınca takip listesi güncellenir. Masaüstü oturumu değişmez.'
      : 'Onayladığın hesap ana profile kaydedilir. Hedef eşleşirse ChatGPT yeniden başlatılır ve açık işler kesilebilir.';
    let message_id: number | undefined;
    const outcome = await this.login(
      signal,
      async (code) => {
        const sent = await this.api<{ message_id: number }>('sendMessage', {
          chat_id: id,
          protect_content: true,
          link_preview_options: { is_disabled: true },
          text:
            'Hedef hesap ' +
            email +
            '\n\nTelefonunda Edge ile aç\n' +
            deviceUrl +
            '\n\n' +
            code +
            '\n\nKodu yalnızca bu OpenAI sayfasına gir. ' +
            notice +
            ' E-postayı kontrol et. En geç 10 dakika içinde onayla veya /iptal yaz.',
        });
        message_id = sent.message_id;
      },
      home,
    ).finally(async () => {
      if (!message_id) return;
      const key = { chat_id: id, message_id };
      await this.api('deleteMessage', key)
        .catch(() =>
          this.api('editMessageText', {
            ...key,
            text: 'Giriş isteği sona erdi.',
          }),
        )
        .catch(() => {});
    });
    if (outcome === 'cancelled') return 'Giriş iptal edildi.';
    if (outcome === 'timeout') return 'Giriş süresi doldu. /hesap ile yeniden dene.';
    if (outcome !== 'approved')
      return 'Giriş doğrulanamadı. ChatGPT güvenlik ayarlarından cihaz koduyla giriş iznini kontrol et.';
  }
  menu(chat_id: string, text: string) {
    if (!this.profiles.length)
      return this.api('sendMessage', { chat_id, text: 'Kayıtlı hesap yok. /hesapekle ile ekle.' });
    const nonce = randomBytes(8).toString('hex');
    this.menus.set(chat_id, { nonce, expires: Date.now() + 900000 });
    const inline_keyboard = this.profiles.map((p) => [
      {
        text: p.id + ' • ' + p.email,
        callback_data: nonce + '/' + p.id,
      },
    ]);
    return this.api('sendMessage', {
      chat_id,
      text:
        text +
        '\n\nTelefonunda giriş yapmak için hesaba dokun veya /hesap 2 yaz. Farklı bir hesap için bu özel sohbete tek kullanımlık cihaz kodu gelecek. İptal için /iptal yaz.',
      reply_markup: { inline_keyboard },
    });
  }
  choice(id: string, data?: string) {
    const menu = this.menus.get(id);
    if (!menu || menu.expires <= Date.now()) return;
    const account = this.profiles.find((p) => data === menu.nonce + '/' + p.id);
    if (account) this.menus.delete(id);
    return account?.id;
  }
  async select(target: number, id = '') {
    if (this.busy) return 'Bir hesap işlemi devam ediyor.';
    const wait = this.waitMessage();
    if (wait) return wait;
    const p = this.profiles.find((account) => account.id === target);
    if (!p) return 'Hesap profili bulunamadı.';
    const controller = new AbortController();
    this.pending = { id, controller };
    this.menus.delete(id);
    const home = settings.codex.projectHome;
    try {
      const current = await this.read(home, true);
      if (controller.signal.aborted) return 'İstek iptal edildi.';
      if (current.email.toLowerCase() === p.email.toLowerCase()) {
        const focused = await this.focus().catch(() => false);
        return (
          'Ana profilde kayıtlı → ' +
          p.email +
          (focused ? '' : '\nPencere öne getirilemedi.') +
          '\nEski hesap görünüyorsa /yenile yaz. Açık görevler kesilebilir.'
        );
      }
      const error = await this.phone(id, p.email, home, controller.signal, false);
      if (error) return error;
      const actual = await this.read(home, true);
      if (actual.email.toLowerCase() !== p.email.toLowerCase())
        return 'Hedef hesap doğrulanmadı. Ana profilde görünen hesap → ' + actual.email;
      return await this.reopen(id, p.email);
    } catch {
      return 'Ana Codex profili doğrulanamadı. /durum ile kontrol et.';
    } finally {
      this.pending = undefined;
    }
  }
}

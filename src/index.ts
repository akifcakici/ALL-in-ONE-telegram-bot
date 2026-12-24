import { execFileSync } from 'node:child_process';
import { settings } from './config/settings.js';
import { log } from './utils/logger.js';
import { DesktopWatch, readProfiles } from './desktop-watch.js';
import { Registry } from './registry.js';
import { createServer } from 'node:net';
import { canReplay, telegramCommand, manualTarget, permitted, Switcher } from './switcher.js';

const { botToken } = settings.telegram;
const chatIds = settings.telegram.chatIds.filter((id) => /^[1-9]\d*$/.test(id));
const lock = createServer((socket) => socket.end());
const stop = new AbortController();
let timer: NodeJS.Timeout | undefined;
let offset = 0;
const started = Math.floor(Date.now() / 1000);

async function api<T>(method: string, params: object): Promise<T> {
  const res = await fetch('https://api.telegram.org/bot' + botToken + '/' + method, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
    signal: AbortSignal.any([stop.signal, AbortSignal.timeout(method === 'getUpdates' ? 40000 : 12000)]),
  });
  if (!res.ok) throw new Error(method + ' HTTP ' + res.status);
  const data = (await res.json()) as { ok: boolean; result: T };
  if (!data.ok) throw new Error(method + ' başarısız');
  if (method === 'sendMessage') log.info('Telegram yanıtı teslim edildi');
  return data.result;
}
const send = (chat_id: string, text: string) => api('sendMessage', { chat_id, text });
const registry = new Registry();
const switcher = new Switcher(api, undefined, undefined, registry.profiles);
function select(id: string, target: number) {
  void switcher
    .select(target, id)
    .then((text) => send(id, text))
    .catch(() => log.warn('Seçim sonucu iletilemedi'));
}
const watch = new DesktopWatch(
  async (text) => {
    await Promise.all(chatIds.map((id) => switcher.menu(id, text)));
  },
  () => readProfiles(registry.profiles),
);
const commands = [
  { command: 'hesaplar', description: 'Kayıtlı hesapları ve numaralarını listele' },
  { command: 'hesapekle', description: 'Yeni hesap ekle • /hesapekle yeni@example.com' },
  { command: 'hesapdegistir', description: 'Hesabı değiştir • /hesapdegistir 2 yeni@example.com' },
  { command: 'hesapsil', description: 'Takipten çıkar • /hesapsil 2' },
  { command: 'yenile', description: 'Ana ChatGPT uygulamasını yeniden başlat. İşler kesilebilir.' },
  { command: 'iptal', description: 'Bekleyen telefon girişini iptal et' },
  { command: 'hesap', description: 'Ana Codex profilinde hesap seç' },
  { command: 'durum', description: 'Codex masaüstü ve kota takip durumu' },
  { command: 'limit', description: 'Kayıtlı hesapların canlı kotaları' },
  { command: 'baslat', description: 'Kota takibini başlat' },
  { command: 'durdur', description: 'Kota takibini durdur' },
  { command: 'kapat', description: 'Takibi durdur, komutları dinlemeye devam et' },
];
function close() {
  switcher.cancel();

  stop.abort();
  clearInterval(timer);
  lock.close();
}
type Message = {
  date: number;
  chat: { id: number; type: string };
  from?: { id: number };
  text?: string;
};
type Update = {
  update_id: number;
  message?: Message;
  callback_query?: { id: string; from: { id: number }; data?: string; message?: Message };
};

async function poll() {
  while (!stop.signal.aborted) {
    try {
      const updates = await api<Update[]>('getUpdates', {
        offset,
        timeout: 25,
        allowed_updates: ['message', 'callback_query'],
      });
      for (const u of updates) {
        offset = u.update_id + 1;
        const chat = (u.callback_query?.message ?? u.message)?.chat;
        if (!permitted(chat, (u.callback_query ?? u.message)?.from?.id, chatIds)) continue;
        const id = String(chat!.id);
        if (u.callback_query) {
          if (u.callback_query.data?.startsWith('remove/')) {
            await api('answerCallbackQuery', { callback_query_id: u.callback_query.id });
            await send(id, switcher.confirmRemoval(registry, id, u.callback_query.data));
            continue;
          }
          const target = switcher.choice(id, u.callback_query.data);
          await api('answerCallbackQuery', {
            callback_query_id: u.callback_query.id,
            text: target ? 'Hesap kontrol ediliyor…' : 'Yeni menü için /hesap yazın.',
          });
          if (target) select(id, target);
          continue;
        }
        if (!u.message?.text) continue;
        const text = u.message.text.trim();
        if (u.message.date < started && !canReplay(text, started - u.message.date)) continue;
        const cmd = telegramCommand(text);
        if (['/hesaplar', '/hesapekle', '/hesapdegistir', '/hesapsil'].includes(cmd)) {
          if (cmd !== '/hesaplar' && Date.now() / 1000 - u.message.date > 120) {
            await send(id, 'Eski hesap yönetimi isteği atlandı. Tekrar dene.');
            continue;
          }
          void switcher
            .manage(registry, id, cmd, text.split(/\s+/).slice(1))
            .then(async (result) => {
              if (result) await send(id, result);
            })
            .catch(() => log.warn('Hesap yönetimi yanıtı iletilemedi'));
          continue;
        }
        if (cmd === '/yenile' || cmd === '/yenile_onay') {
          if (Date.now() / 1000 - u.message.date > 60) {
            await send(id, 'Eski yeniden başlatma isteği atlandı. /yenile yaz.');
            continue;
          }
          void switcher
            .refreshDesktop(id, cmd === '/yenile_onay')
            .then((text) => send(id, text))
            .catch(() => log.warn('Yenileme sonucu iletilemedi'));
          continue;
        }
        if (cmd === '/iptal') {
          await send(id, switcher.cancel(id) ? 'İptal isteği alındı.' : 'Bekleyen işlem yok.');
          continue;
        }

        if (cmd === '/hesap') {
          const target = manualTarget(text, registry.profiles);
          if (target === null) {
            await send(id, 'Geçerli bir hesap numarası yaz. Örneğin /hesap 2. Liste için /hesap yaz.');
            continue;
          }
          if (target !== undefined) {
            select(id, target);
            continue;
          }
          await switcher.menu(id, await watch.refresh());
          continue;
        }
        if (cmd === '/durdur') {
          watch.enabled = false;
          await send(
            id,
            'Kota takibi durdu. Komutları dinliyorum. /baslat ile yeniden başlatabilirsin.' +
              (switcher.busy ? ' Bekleyen girişi durdurmak için /iptal yaz.' : ''),
          );
          continue;
        }
        if (cmd === '/baslat') {
          watch.enabled = true;
          await send(
            id,
            'Kota takibi açık. Telefonundan hesap seçmek için /hesap, kalan kotalar için /limit yaz.',
          );
          void watch.refresh().catch(() => log.warn('Kotalar yenilenemedi'));
          continue;
        }
        if (cmd === '/limit' || cmd === '/durum') await watch.refresh();
        await send(
          id,
          watch.status() + '\n\n/hesap • /hesaplar • /yenile • /limit • /baslat • /durdur • /kapat',
        );
      }
    } catch (err) {
      if (stop.signal.aborted) return;
      log.warn({ error: String(err) }, 'Telegram bağlantısı yeniden denenecek');
      await new Promise((resolve) => setTimeout(resolve, 5000));
    }
  }
}

async function start() {
  if (!botToken || !chatIds.length)
    throw new Error(
      'TELEGRAM_BOT_TOKEN veya TELEGRAM_CHAT_ID eksik. README.md kurulum adımlarına bakın.',
    );
  if (process.platform !== 'win32') throw new Error('Windows gereklidir.');
  try {
    execFileSync(settings.codex.binPath, ['--version'], {
      windowsHide: true,
      timeout: 10000,
      stdio: 'ignore',
    });
  } catch {
    throw new Error('codex.exe bulunamadı. .env dosyasında CODEX_BIN değerini kontrol edin.');
  }
  const tick = () => {
    void switcher.monitor().catch(() => log.warn('Pencere kontrolü tamamlanamadı'));
    if (watch.enabled && !switcher.busy)
      void watch.refresh().catch((err) => log.warn({ error: String(err) }, 'Kota kontrolü başarısız'));
  };
  timer = setInterval(tick, settings.codex.monitorMs);
  tick();
  await api('setMyCommands', { commands }).catch((err) =>
    log.warn({ error: String(err) }, 'Menü güncellenemedi'),
  );
  log.info('Codex masaüstü kota takibi açık');
  await poll();
}

process.once('SIGINT', close);
process.once('SIGTERM', close);
lock.on('error', (err) => {
  console.error('Bot başlatılamadı. Başka kopya açık olabilir.', err.message);
  process.exitCode = 1;
});
lock.listen({ host: '127.0.0.1', port: 47621 }, () => {
  void start().catch((err) => {
    console.error(String(err));
    close();
    process.exitCode = 1;
  });
});

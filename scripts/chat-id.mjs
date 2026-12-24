import { readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { parse } from 'dotenv';

async function main() {
  const token = parse(readFileSync('.env')).TELEGRAM_BOT_TOKEN?.trim();
  if (!token) throw Error();
  async function request(method, params = {}) {
    const response = await fetch('https://api.telegram.org/bot' + token + '/' + method, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
      signal: AbortSignal.timeout(20000),
    });
    const data = await response.json();
    if (!data.ok) throw Error();
    return data.result;
  }
  const bot = await request('getMe');
  const code = '/id_' + randomBytes(6).toString('hex');
  console.log(
    'Telegram’da @' +
      bot.username +
      ' ile özel sohbet açın. İki dakika içinde şu mesajı gönderin\n' +
      code,
  );
  const end = Date.now() + 120000;
  let offset = 0;
  while (Date.now() < end) {
    const updates = await request('getUpdates', { offset, timeout: 10, allowed_updates: ['message'] });
    for (const u of updates) {
      offset = u.update_id + 1;
      const m = u.message;
      if (m?.chat?.type === 'private' && m.chat.id === m.from?.id && m.text === code) {
        console.log('.env dosyasına şu satırı yazın\nTELEGRAM_CHAT_ID=' + m.chat.id);
        return;
      }
    }
  }
  throw Error();
}
main().catch(() => {
  console.error(
    'Kimlik bulunamadı. .env ve bot tokenını kontrol edin. Botun diğer kopyalarını kapatıp tekrar deneyin.',
  );
  process.exitCode = 1;
});

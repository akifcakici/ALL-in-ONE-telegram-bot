import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { parse } from 'dotenv';

// Only the local .env is used. Do not inherit an unrelated bot token.
const env = existsSync('.env') ? parse(readFileSync('.env')) : {};
const local = process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local');
const installed = join(local, 'Programs', 'OpenAI', 'Codex', 'bin', 'codex.exe');
const interval = Number(env.MONITOR_SECONDS || 20);
export const settings = {
  telegram: {
    botToken: env.TELEGRAM_BOT_TOKEN?.trim(),
    chatIds: [env.TELEGRAM_CHAT_ID?.trim() || ''],
  },
  codex: {
    binPath: env.CODEX_BIN || (existsSync(installed) ? installed : 'codex.exe'),
    projectHome: resolve(env.CODEX_PROJECT_HOME || join(homedir(), '.codex')),
    monitorMs: (Number.isInteger(interval) && interval >= 10 && interval <= 3600 ? interval : 20) * 1000,
  },
  accounts: {
    chatgpt: [] as Array<{ id: number; email: string; codexHome?: string }>,
  },
};

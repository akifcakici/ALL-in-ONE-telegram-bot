import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { settings } from '../../config/settings.js';
import { CodexRateLimits } from '../../types/index.js';
import { parseRawRateLimits } from './rollout-reader.js';

export interface AccountSnapshot {
  email: string;
  rateLimits?: CodexRateLimits;
}

// A standalone CLI cannot use the desktop parent's runtime provisioning channel.
// Retain the selected profile but do not inherit a parent thread or its tool bindings.
export function codexEnvironment(
  home: string,
  source: NodeJS.ProcessEnv = process.env,
): NodeJS.ProcessEnv {
  const env = Object.fromEntries(
    Object.entries(source).filter(([key]) => !/^(CODEX_|TELEGRAM_|DISCORD_|OPENAI_API_KEY$)/i.test(key)),
  );
  return { ...env, CODEX_HOME: home };
}

// Use the CLI's account API, never read or copy login files between profiles.
export function readAccount(home: string, identityOnly = false): Promise<AccountSnapshot> {
  return new Promise((resolve, reject) => {
    const child = spawn(settings.codex.binPath, ['app-server'], {
      env: codexEnvironment(home),
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'ignore'],
    });
    let email = '';
    let finished = false;
    const timer = setTimeout(() => finish(), 12_000);
    const lines = createInterface({ input: child.stdout });
    function finish(rateLimits?: CodexRateLimits) {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      lines.close();
      child.stdin.end();
      if (child.exitCode === null) child.kill();
      if (email) resolve({ email, rateLimits });
      else reject(new Error('Codex hesap kimliği doğrulanamadı'));
    }
    function request(id: number | undefined, method: string, params?: object) {
      child.stdin.write(JSON.stringify({ id, method, params }) + '\n');
    }
    child.once('error', () => finish());
    child.stdin.on('error', () => finish());
    child.once('close', () => finish());
    lines.on('line', (line) => {
      let msg;
      try {
        msg = JSON.parse(line);
      } catch {
        return;
      }
      if (msg.id === 1 && msg.result) {
        request(undefined, 'initialized');
        request(2, 'account/read', { refreshToken: false });
      } else if (msg.id === 2 && typeof msg.result?.account?.email === 'string') {
        email = msg.result.account.email.toLowerCase();
        if (identityOnly) finish();
        else request(3, 'account/rateLimits/read', {});
      } else if (msg.id === 3) {
        finish(parseRawRateLimits(msg.result?.rateLimitsByLimitId?.codex ?? msg.result?.rateLimits));
      } else if (msg.id === 1 || msg.id === 2) finish();
    });
    request(1, 'initialize', { clientInfo: { name: 'botai', version: '1.0.0' } });
  });
}

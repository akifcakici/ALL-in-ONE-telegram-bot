import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { settings } from '../../config/settings.js';
import { codexEnvironment } from './account.js';

export const deviceUrl = 'https://auth.openai.com/codex/device';
type Outcome = 'approved' | 'failed' | 'cancelled' | 'timeout';
export function deviceLogin(
  signal: AbortSignal,
  show: (code: string) => Promise<void>,
  home = settings.codex.projectHome,
): Promise<Outcome> {
  if (signal.aborted) return Promise.resolve('cancelled');
  return new Promise((resolve) => {
    const child = spawn(settings.codex.binPath, ['app-server'], {
      env: codexEnvironment(home),
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'ignore'],
    });
    const lines = createInterface({ input: child.stdout });
    let loginId: string | undefined;
    let stopping: Outcome | undefined;
    let done = false;
    let delivery: Promise<void> = Promise.resolve();
    let timer = setTimeout(() => cancel('failed'), 30000);
    function send(id: number | undefined, method: string, params?: object) {
      child.stdin.write(JSON.stringify({ id, method, params }) + '\n');
    }
    function finish(outcome: Outcome) {
      if (done) return;
      done = true;
      clearTimeout(timer);
      signal.removeEventListener('abort', abort);
      lines.close();
      child.stdin.end();
      if (child.exitCode === null) child.kill();
      void delivery.then(() => resolve(outcome));
    }
    function cancel(reason: Outcome) {
      if (done || stopping) return;
      if (!loginId) return finish(reason);
      stopping = reason;
      clearTimeout(timer);
      timer = setTimeout(() => finish('failed'), 5000);
      send(3, 'account/login/cancel', { loginId });
    }
    const abort = () => cancel('cancelled');
    signal.addEventListener('abort', abort, { once: true });
    child.once('error', () => finish('failed'));
    child.stdin.on('error', () => finish('failed'));
    child.once('close', () => finish('failed'));
    lines.on('line', (line) => {
      if (done) return;
      let m;
      try {
        m = JSON.parse(line);
      } catch {
        return;
      }
      if (m?.method === 'account/login/completed' && loginId && m.params?.loginId === loginId) {
        finish(m.params.success === true ? 'approved' : (stopping ?? 'failed'));
      } else if (!m?.method && m?.id === 3 && stopping) {
        finish(m.result?.status === 'canceled' ? stopping : 'failed');
      } else if (!m?.method && m?.id === 1 && m.result) {
        send(undefined, 'initialized');
        send(2, 'account/login/start', { type: 'chatgptDeviceCode' });
      } else if (!m?.method && m?.id === 2 && !loginId) {
        const r = m.result;
        if (typeof r?.loginId !== 'string' || !r.loginId) return finish('failed');
        loginId = r.loginId;
        if (
          r.type !== 'chatgptDeviceCode' ||
          r.verificationUrl !== deviceUrl ||
          typeof r.userCode !== 'string' ||
          !/^[a-zA-Z0-9-]{6,24}$/.test(r.userCode)
        )
          return cancel('failed');
        clearTimeout(timer);
        timer = setTimeout(() => cancel('timeout'), 600000);
        delivery = show(r.userCode).catch(() => cancel('failed'));
      } else if (m?.error && (m.id === 1 || m.id === 2)) finish('failed');
    });
    send(1, 'initialize', { clientInfo: { name: 'botai', version: '1.0.0' } });
  });
}

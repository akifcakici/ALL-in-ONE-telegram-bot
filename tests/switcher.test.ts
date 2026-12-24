import { expect, it, vi } from 'vitest';
import { Switcher, permitted, manualTarget, telegramCommand, canReplay } from '../src/switcher.js';
import { settings } from '../src/config/settings.js';

const api = vi.fn(async <T>(_method: string, _params: object) => ({ message_id: 123 }) as T);
it('accepts only a single registered account number or opens the menu', () => {
  const accounts = [{ id: 1 }, { id: 2 }, { id: 3 }];
  expect(manualTarget('/hesap ', accounts)).toBeUndefined();
  for (const arg of ['0', '4', '2 1', '2x', '2.0'])
    expect(manualTarget('/hesap ' + arg, accounts)).toBeNull();
  for (const { id } of accounts) expect(manualTarget('/hesap  ' + id, accounts)).toBe(id);
});
it('requires a private message from the authorized user', () => {
  expect(permitted({ id: 42, type: 'private' }, 42, ['42'])).toBe(true);
  expect(permitted({ id: 42, type: 'group' }, 42, ['42'])).toBe(false);
  expect(permitted({ id: 42, type: 'private' }, 43, ['42'])).toBe(false);
  expect(permitted({ id: 42, type: 'private' }, 42, ['43'])).toBe(false);
});
it('binds button to one chat and one selection', async () => {
  const s = new Switcher(api, undefined, undefined, [{ id: 1, email: 'a@example.com' }]);
  await s.menu('1', 'test');
  const data = (api.mock.calls.at(-1)![1] as any).reply_markup.inline_keyboard[0][0].callback_data;
  expect(s.choice('2', data)).toBeUndefined();
  expect(s.choice('1', data)).toBe(1);
  expect(s.choice('1', data)).toBeUndefined();
});
const p = { id: 1, email: 'a@example.com', codexHome: 'home' };
const read = async () => ({ email: p.email });
it('only reads and focuses the primary desktop profile', async () => {
  const focus = vi.fn(async () => true),
    check = vi.fn(read);
  const s = new Switcher(api, check, focus, [p]);
  expect(await s.select(1)).toContain('Ana profilde kayıtlı');
  expect(check).toHaveBeenCalledWith(settings.codex.projectHome, true);
  expect(focus).toHaveBeenCalledOnce();
});
it('does nothing on an unknown account or unreadable main profile', async () => {
  const focus = vi.fn(),
    check = vi.fn(async () => {
      throw Error();
    });
  const s = new Switcher(api, check, focus, [p]);
  await s.select(4);
  expect(check).not.toHaveBeenCalled();
  expect(await s.select(1)).toContain('doğrulanamadı');
  expect(focus).not.toHaveBeenCalled();
});
it('serializes selections and reports focus failure', async () => {
  const s = new Switcher(api, read, async () => false, [p]);
  const job = s.select(1);
  expect(await s.select(1)).toContain('devam ediyor');
  expect(await job).toContain('öne getirilemedi');
});
it('uses the main profile and never assumes the requested account was chosen', async () => {
  const login = vi.fn(async () => 'approved' as const);
  const focus = vi.fn();
  const s = new Switcher(api, async () => ({ email: 'other' }), focus, [p], login);
  expect(await s.select(1, '42')).toContain('doğrulanmadı');
  expect(login).toHaveBeenCalledWith(
    expect.anything(),
    expect.any(Function),
    settings.codex.projectHome,
  );
  expect(focus).not.toHaveBeenCalled();
});
it('checks the new identity after approval', async () => {
  const check = vi
    .fn()
    .mockResolvedValueOnce({ email: 'other' })
    .mockResolvedValue(await read());
  const s = new Switcher(
    api,
    check,
    async () => true,
    [p],
    async () => 'approved',
    async () => 'opened:42-123',
  );
  expect(await s.select(1, '42')).toContain('doğrulandı');
  expect(check).toHaveBeenCalledTimes(3);
});
it('only the requester can cancel', async () => {
  const s = new Switcher(
    api,
    async () => ({ email: 'other' }),
    async () => true,
    [p],
    async (signal) =>
      new Promise<'cancelled'>((resolve) =>
        signal.addEventListener('abort', () => resolve('cancelled')),
      ),
  );
  const job = s.select(1, '42');
  await new Promise((resolve) => setTimeout(resolve, 5));
  expect(s.cancel('41')).toBe(false);
  expect(s.cancel('42')).toBe(true);
  expect(await job).toContain('iptal');
});
it('keeps listening after kapat and recognizes Turkish start', () => {
  for (const cmd of ['/başlat', '/baslat', '/BAŞLAT', '/start', '/başlat@bot'])
    expect(telegramCommand(cmd)).toBe('/baslat');
  expect(telegramCommand('/kapat')).toBe('/durdur');
});
it('recovers recent status commands without initiating a delayed login', () => {
  for (const cmd of ['/kapat', '/başlat', '/hesap']) expect(canReplay(cmd, 300)).toBe(true);
  expect(canReplay('/hesap 1', 60)).toBe(false);
  expect(canReplay('/başlat', 1200)).toBe(false);
});
it('sends a protected phone code to the requesting chat and removes it on cancellation', async () => {
  const s = new Switcher(
    api,
    async () => ({ email: 'other' }),
    vi.fn(),
    [p],
    async (_, show) => {
      await show('TEST-ONLY');
      return 'cancelled';
    },
  );
  await s.select(1, '42');
  expect(api).toHaveBeenCalledWith(
    'sendMessage',
    expect.objectContaining({
      chat_id: '42',
      protect_content: true,
      text: expect.stringContaining('https://auth.openai.com/codex/device'),
    }),
  );
  expect(api).toHaveBeenLastCalledWith('deleteMessage', { chat_id: '42', message_id: 123 });
});
it('requires scoped confirmation for a hidden process and consumes it once', async () => {
  const restart = vi.fn().mockResolvedValueOnce('tray:42-123').mockResolvedValue('opened:45-222');
  const s = new Switcher(api, read, vi.fn(), [p], undefined, restart);
  expect(await s.refreshDesktop('1')).toContain('/yenile_onay');
  expect(await s.refreshDesktop('2', true)).toContain('Geçerli');
  expect(await s.refreshDesktop('1', true)).toContain('doğrulandı');
  expect(restart).toHaveBeenLastCalledWith('tray:42-123');
  expect(await s.refreshDesktop('1', true)).toContain('Geçerli');
  expect(restart).toHaveBeenCalledTimes(2);
});
it('never reports a successful switch on timeout or a stale restart', async () => {
  const s = new Switcher(api, read, vi.fn(), [p], undefined, async () => 'timeout');
  expect(await s.refreshDesktop('1')).toContain('tamamlanmadı');
  expect(canReplay('/yenile', 2)).toBe(false);
  expect(canReplay('/yenile_onay', 2)).toBe(false);
});
it('blocks a second login for one minute after a healthy restart', async () => {
  const login = vi.fn();
  const s = new Switcher(api, read, vi.fn(), [p], login, async () => 'opened:42-123');
  await s.refreshDesktop('1');
  expect(await s.select(1, '1')).toContain('saniye');
  expect(login).not.toHaveBeenCalled();
});
it('reports a late hang only after two checks and binds approval to the stale process', async () => {
  const restart = vi.fn().mockResolvedValueOnce('opened:42-123').mockResolvedValue('changed');
  const s = new Switcher(api, read, vi.fn(), [p], undefined, restart);
  await s.refreshDesktop('1');
  const hung = async () => '42-123 matched=True visible=True responding=False';
  const before = api.mock.calls.length;
  await s.monitor(hung);
  await s.monitor(async () => '42-123 matched=True visible=True responding=True');
  await s.monitor(hung);
  expect(api.mock.calls.length).toBe(before);
  await s.monitor(hung);
  await s.monitor(hung);
  expect(api.mock.calls.length).toBe(before + 1);
  expect(await s.refreshDesktop('2', true)).toContain('Geçerli');
  expect(await s.refreshDesktop('1', true)).toContain('Zorla kapatmadım');
  expect(restart).toHaveBeenLastCalledWith('hung:42-123');
});
it('can recover a frozen visible window from Telegram', async () => {
  const restart = vi.fn().mockResolvedValueOnce('hung:42-123').mockResolvedValue('opened:45-222');
  const s = new Switcher(api, read, vi.fn(), [p], undefined, restart);
  expect(await s.refreshDesktop('1')).toContain('/yenile_onay');
  expect(await s.refreshDesktop('1', true)).toContain('doğrulandı');
  expect(restart).toHaveBeenLastCalledWith('hung:42-123');
});

import { it, expect, vi, afterEach } from 'vitest';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { Registry } from '../src/registry.js';
import { Switcher, telegramCommand, manualTarget, canReplay } from '../src/switcher.js';
import { assess, readProfiles } from '../src/desktop-watch.js';

const initial = [1, 2, 3].map((id) => ({ id, email: id + '@example.com', codexHome: 'original-' + id }));
const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});
function fixture(actual = 'new@example.com') {
  const root = mkdtempSync(join(tmpdir(), 'botai-registry-'));
  roots.push(root);
  const registry = new Registry(root, initial);
  const api = vi.fn(async <T>(_method: string, _params: object) => ({ message_id: 1 }) as T);
  const login = vi.fn(async () => 'approved' as const);
  const read = vi.fn(async () => ({ email: actual }));
  const restart = vi.fn();
  const bot = new Switcher(api, read, vi.fn(), registry.profiles, login, restart);
  const manage = (cmd: string, ...args: string[]) =>
    bot.manage(registry, '42', telegramCommand(cmd), args);
  const button = () =>
    (api.mock.calls.at(-1)![1] as any).reply_markup.inline_keyboard[0][0].callback_data;
  return { root, registry, manage, bot, button, read, login, restart };
}
it('adds a fourth profile in its own directory and reloads it without switching desktop', async () => {
  const { manage, registry, root, read, restart } = fixture();
  expect(await manage('/hesapekle', 'New@example.com')).toContain('eklendi');
  const profile = registry.profiles[3];
  expect(profile.codexHome).toContain(join(root, 'codex-homes', 'managed-'));
  expect(read).toHaveBeenCalledWith(profile.codexHome, true);
  expect(restart).not.toHaveBeenCalled();
  expect(manualTarget('/hesap 4', registry.profiles)).toBe(4);
  expect(new Registry(root, initial).profiles).toEqual(registry.profiles);
  expect(await manage('/hesaplar')).toContain('4 • new@example.com');
});
it('replaces a slot only after verification and expires old buttons', async () => {
  const { registry, manage, bot, button } = fixture();
  await bot.menu('42', 'test');
  const stale = button();
  expect(await manage('/hesapdeğiştir', '2', 'new@example.com')).toContain('değiştirildi');
  expect(registry.profiles.map((p) => p.id)).toEqual([1, 2, 3]);
  expect(registry.profiles[1].email).toBe('new@example.com');
  expect(registry.profiles[0]).toEqual(initial[0]);
  expect(bot.choice('42', stale)).toBeUndefined();
});
it('preserves all original accounts on wrong login and discards only the failed new directory', async () => {
  const { registry, manage, login } = fixture('wrong@example.com');
  expect(await manage('/hesapdegistir', '1', 'new@example.com')).toContain('eşleşmedi');
  expect(registry.profiles).toEqual(initial);
  expect(existsSync((login.mock.calls[0] as any)[2])).toBe(false);
});
it('deletion is chat-bound, confirmed once and never recycles an id', async () => {
  const { registry, manage, bot, button, root } = fixture();
  await manage('/hesapsil', '3');
  const token = button();
  bot.confirmRemoval(registry, '43', token);
  expect(registry.profiles).toHaveLength(3);
  expect(bot.confirmRemoval(registry, '42', token)).toContain('çıkarıldı');
  expect(bot.confirmRemoval(registry, '42', token)).toContain('Geçersiz');
  await manage('/hesapekle', 'new@example.com');
  expect(new Registry(root, initial).profiles.map((p) => p.id)).toEqual([1, 2, 4]);
});
it('rejects duplicate, invalid and replayed edits and permits cancelling removal', async () => {
  const { registry, manage, bot, button, login } = fixture();
  await manage('/hesapsil', '1');
  const token = button();
  expect(bot.cancel('42')).toBe(true);
  bot.confirmRemoval(registry, '42', token);
  await manage('/hesapekle', '1@EXAMPLE.COM');
  await manage('/hesapekle', '../../bad');
  await manage('/hesapdegistir', '8', 'test@example.com');
  expect(login).not.toHaveBeenCalled();
  expect(registry.profiles).toEqual(initial);
  expect(canReplay('/hesapekle new@example.com', 1)).toBe(false);
});
it('does not treat an unlisted desktop as a missing login', async () => {
  const report = await readProfiles(initial, 'main', async () => ({ email: 'other@example.com' }));
  expect(assess(report).advice).toContain('takip listesinde yok');
});

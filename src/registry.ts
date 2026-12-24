import { randomUUID } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { settings } from './config/settings.js';
import type { Profile } from './desktop-watch.js';

interface State {
  next: number;
  profiles: Profile[];
}
export function validEmail(email: string) {
  return (
    email.length <= 254 &&
    /^[a-z0-9._%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(email) &&
    !email.includes('..') &&
    !email.startsWith('.') &&
    !email.includes('.@')
  );
}

export class Registry {
  readonly profiles: Profile[];
  private next: number;
  constructor(
    private root = process.cwd(),
    initial: Profile[] = settings.accounts.chatgpt,
  ) {
    const file = this.file;
    const state: State = existsSync(file)
      ? JSON.parse(readFileSync(file, 'utf8'))
      : {
          next: 1 + Math.max(0, ...initial.map((p) => p.id)),
          profiles: initial.map(({ id, email, codexHome }) => ({ id, email, codexHome })),
        };
    if (
      !Number.isSafeInteger(state.next) ||
      state.next < 1 ||
      !Array.isArray(state.profiles) ||
      state.profiles.some(
        (p) => !Number.isSafeInteger(p.id) || p.id < 1 || p.id >= state.next || !p.email || !p.codexHome,
      ) ||
      new Set(state.profiles.map((p) => p.id)).size !== state.profiles.length ||
      new Set(state.profiles.map((p) => p.email.toLowerCase())).size !== state.profiles.length
    )
      throw Error('Hesap listesi geçersiz.');
    this.next = state.next;
    this.profiles = state.profiles;
  }
  private get file() {
    return resolve(this.root, 'data', 'accounts.json');
  }
  private commit(profiles: Profile[], next = this.next) {
    mkdirSync(dirname(this.file), { recursive: true });
    const tmp = this.file + '.' + randomUUID() + '.tmp';
    try {
      writeFileSync(tmp, JSON.stringify({ next, profiles }, null, 2), {
        flag: 'wx',
        mode: 0o600,
        flush: true,
      });
      renameSync(tmp, this.file);
    } finally {
      rmSync(tmp, { force: true });
    }
    this.next = next;
    this.profiles.splice(0, this.profiles.length, ...profiles);
  }
  list() {
    return (
      this.profiles.map((p) => p.id + ' • ' + p.email).join('\n') ||
      'Kayıtlı hesap yok. /hesapekle ile ekleyebilirsin.'
    );
  }
  remove(id: number, email: string) {
    if (!this.profiles.some((p) => p.id === id && p.email === email))
      return 'Eski istek. /hesaplar ile kontrol et.';
    this.commit(this.profiles.filter((p) => p.id !== id));
    return email + ' takipten çıkarıldı. Oturum ve dosyalar korundu.';
  }
  async enroll(
    email: string,
    replace: number | undefined,
    verify: (home: string) => Promise<string | undefined>,
  ) {
    email = email.trim().toLowerCase();
    if (!validEmail(email)) return 'Geçerli bir e-posta adresi yaz.';
    const old = this.profiles.find((p) => p.id === replace);
    if (replace !== undefined && !old) return 'Hesap numarası bulunamadı. /hesaplar ile kontrol et.';
    if (this.profiles.some((p) => p.email.toLowerCase() === email))
      return 'Bu adres zaten kayıtlı. /hesaplar ile kontrol et.';
    const dir = join(this.root, 'codex-homes');
    mkdirSync(dir, { recursive: true });
    const home = mkdtempSync(join(dir, 'managed-'));
    let saved = false;
    try {
      const error = await verify(home);
      if (error) return error;
      const profile = { id: old?.id ?? this.next, email, codexHome: home };
      const rows = old
        ? this.profiles.map((p) => (p === old ? profile : p))
        : [...this.profiles, profile];
      this.commit(rows, old ? this.next : this.next + 1);
      saved = true;
      return (
        (old ? 'Hesap değiştirildi → ' : 'Hesap eklendi → ') +
        profile.id +
        ' • ' +
        email +
        '\nAçık masaüstü oturumu korundu. Geçmek için /hesap ' +
        profile.id +
        ' yaz.'
      );
    } finally {
      // Only the new, uncommitted directory created by this call can be discarded.
      if (!saved && dirname(home) === resolve(dir)) {
        try {
          rmSync(home, { recursive: true, force: true, maxRetries: 3 });
        } catch {
          /* Windows may still hold a lock. */
        }
      }
    }
  }
}

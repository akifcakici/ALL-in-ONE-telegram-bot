import { readAccount, AccountSnapshot } from './platforms/codex/account.js';
import { evaluateCodexRateLimits } from './platforms/codex/rollout-reader.js';
import { settings } from './config/settings.js';

export interface Profile {
  id: number;
  email: string;
  codexHome?: string;
}
export interface Row extends Profile {
  snapshot?: AccountSnapshot;
  active: boolean;
}
export type Report = { rows: Row[]; desktop?: string };

export async function readProfiles(
  profiles: Profile[] = settings.accounts.chatgpt,
  home = settings.codex.projectHome,
  read = readAccount,
): Promise<Report> {
  const safe = (dir: string) => read(dir).catch(() => undefined);
  const current = await safe(home);
  const desktop = current?.email.toLowerCase();
  const check = async (profile: Profile) => {
    const active = desktop === profile.email.toLowerCase();
    const data = active ? current : profile.codexHome ? await safe(profile.codexHome) : undefined;
    const snapshot = data?.email.toLowerCase() === profile.email.toLowerCase() ? data : undefined;
    return { ...profile, active, snapshot };
  };
  const rows: Row[] = [];
  const snapshot = profiles.slice();
  for (let i = 0; i < snapshot.length; i += 3) {
    rows.push(...(await Promise.all(snapshot.slice(i, i + 3).map(check))));
  }
  if (snapshot.length !== profiles.length || snapshot.some((p, i) => p !== profiles[i]))
    return readProfiles(profiles, home, read);
  return { rows, desktop };
}

const time = (ms?: number) =>
  ms
    ? new Date(ms).toLocaleString('tr-TR', {
        day: 'numeric',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
      })
    : 'bilinmiyor';

export function assess(report: Report, now = Date.now()) {
  const status = report.rows.map((row) => {
    const limits = row.snapshot?.rateLimits;
    const { primary: p, secondary: s } = limits ?? {};
    const result = evaluateCodexRateLimits(limits, now);
    const fresh = !!p && !!s && (!p.resetsAt || p.resetsAt > now) && (!s.resetsAt || s.resetsAt > now);
    const usable = fresh && !result.limited;
    const label = result.limited
      ? 'Limit dolu • yenilenme ' + time(result.resetAt)
      : usable
        ? '5 saat %' + p.remainingPercent + ' • hafta %' + s.remainingPercent + ' kaldı'
        : 'Kota veya oturum doğrulanamadı';
    return { ...row, label, usable, limited: result.limited, resetAt: result.resetAt };
  });
  const active = status.find((row) => row.active);
  const next = status
    .filter((row) => !row.active && row.usable)
    .sort((a, b) => {
      const x = a.snapshot!.rateLimits!,
        y = b.snapshot!.rateLimits!;
      return (
        y.primary!.remainingPercent - x.primary!.remainingPercent ||
        y.secondary!.remainingPercent - x.secondary!.remainingPercent
      );
    })[0];
  const resets = status.flatMap((row) => (row.resetAt ? [row.resetAt] : []));
  const advice = !status.length
    ? 'Takip listesi boş. /hesapekle ile hesap ekle.'
    : !active && report.desktop
      ? 'Açık hesap takip listesinde yok. /hesap ile geçiş yapabilirsin.'
      : !active || (!active.usable && !active.limited)
        ? 'Masaüstü hesabı veya kotası doğrulanamadı.'
        : !active.limited
          ? 'Takip edilen hesabın kotası var.'
          : next
            ? 'Önerilen hesap → ' + next.email
            : 'Hazır hesap yok.' + (resets.length ? ' İlk yenilenme ' + time(Math.min(...resets)) : '');
  return {
    rows: status,
    active,
    next,
    advice,
    text:
      status
        .map((row) => (row.active ? '▶ ' : '') + row.id + ' • ' + row.email + '\n' + row.label)
        .join('\n\n') +
      '\n\n' +
      advice,
  };
}

export class DesktopWatch {
  private owner?: string;
  private alert?: string;
  private inflight?: Promise<string>;
  private unknown = 0;
  private lastText = '';
  enabled = true;
  constructor(
    private notify: (message: string) => Promise<void>,
    private read = () => readProfiles(),
  ) {}

  refresh(): Promise<string> {
    this.inflight ??= this.poll().finally(() => {
      this.inflight = undefined;
    });
    return this.inflight;
  }

  private async poll(): Promise<string> {
    const report = await this.read();
    const { active, next, advice, text } = assess(report);
    this.lastText = text;
    if (!this.enabled) return text;
    const notices: string[] = [];
    if (!active || (!active.limited && !active.usable)) {
      if (++this.unknown === 3) notices.push(advice);
    } else {
      this.unknown = 0;
      if (this.owner && this.owner !== active.email) {
        notices.push('Ana profil değişti → ' + active.email);
        this.alert = undefined;
      }
      this.owner = active.email;
      if (active.limited) {
        const key = active.email + '|' + (next?.email ?? 'wait');
        if (key !== this.alert) notices.push(active.email + ' • ' + active.label + '\n' + advice);
        this.alert = key;
      } else {
        if (this.alert) notices.push(active.email + ' yeniden kullanılabilir.');
        this.alert = undefined;
      }
    }
    if (notices.length) {
      try {
        await this.notify(notices.join('\n'));
      } catch (err) {
        this.alert = undefined;
        this.unknown = 0;
        throw err;
      }
    }
    return text;
  }

  status() {
    return (this.enabled ? 'Kota takibi açık.' : 'Kota takibi durduruldu.') + '\n' + this.lastText;
  }
}

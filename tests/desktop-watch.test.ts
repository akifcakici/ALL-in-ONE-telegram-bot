import { it, expect, vi } from 'vitest';
import { DesktopWatch, readProfiles, assess } from '../src/desktop-watch.js';

const profiles = ['a', 'b', 'c'].map((email, i) => ({ email, id: i + 1, codexHome: email }));
const account = (email: string, p = 0, s = 0) => ({
  email,
  rateLimits: {
    primary: { usedPercent: p, remainingPercent: 100 - p, windowMinutes: 300 },
    secondary: { usedPercent: s, remainingPercent: 100 - s, windowMinutes: 10080 },
  },
});
it('matches desktop owner and ignores duplicate and exhausted profiles', async () => {
  const read = vi.fn(async (home: string) =>
    home === 'desktop' ? account('b', 100) : home === 'a' ? account('b') : account('c', 0, 100),
  );
  const report = assess(await readProfiles(profiles, 'desktop', read));
  expect(report.active?.email).toBe('b');
  expect(report.next).toBeUndefined();
  expect(read).toHaveBeenCalledTimes(3);
});
it('alerts once, then verifies a desktop change and accepts new exhaustion', async () => {
  let owner = 'a';
  let exhausted = true;
  const notify = vi.fn(async (_text: string) => {});
  const watch = new DesktopWatch(notify, () =>
    readProfiles(profiles, 'desktop', async (h) =>
      h === 'desktop' ? account(owner, exhausted ? 100 : 10) : account(h, h === 'c' ? 20 : 40),
    ),
  );
  await watch.refresh();
  await watch.refresh();
  expect(notify).toHaveBeenCalledOnce();
  expect(notify.mock.calls[0][0]).toContain('→ c');
  owner = 'c';
  exhausted = false;
  await watch.refresh();
  expect(notify.mock.calls[1][0]).toContain('değişti → c');
  exhausted = true;
  await watch.refresh();
  expect(notify).toHaveBeenCalledTimes(3);
});
it('never reports a switch on unknown data, when paused or before the quota is full', async () => {
  const notify = vi.fn();
  const watch = new DesktopWatch(notify, () =>
    readProfiles(profiles, 'desktop', async (h) => (h === 'desktop' ? account('a', 99) : account(h))),
  );
  await watch.refresh();
  watch.enabled = false;
  await watch.refresh();
  expect(notify).not.toHaveBeenCalled();
});

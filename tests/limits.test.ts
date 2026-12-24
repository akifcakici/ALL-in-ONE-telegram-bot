import { it, expect } from 'vitest';
import { parseRawRateLimits, evaluateCodexRateLimits } from '../src/platforms/codex/rollout-reader.js';
it('converts seconds to milliseconds and drops expired limits', () => {
  const limits = parseRawRateLimits({
    primary: { usedPercent: 100, windowDurationMins: 300, resetsAt: 2000 },
  });
  expect(evaluateCodexRateLimits(limits, 1000).resetAt).toBe(2000000);
  expect(evaluateCodexRateLimits(limits, 2000001).limited).toBe(false);
});
it('uses the later reset when both quotas are exhausted', () => {
  const limits = parseRawRateLimits({
    primary: { used_percent: 100, window_minutes: 300, resets_at: 3000 },
    secondary: { used_percent: 100, window_minutes: 10080, resets_at: 5000 },
  });
  expect(evaluateCodexRateLimits(limits, 1000).resetAt).toBe(5000000);
});

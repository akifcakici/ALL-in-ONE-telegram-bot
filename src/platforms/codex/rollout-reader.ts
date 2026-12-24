import type { CodexRateLimits, CodexRateLimitWindow, LimitInfo } from '../../types/index.js';
function parseRateLimitWindow(raw: unknown): CodexRateLimitWindow | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const obj = raw as Record<string, unknown>;
  const used = obj.used_percent ?? obj.usedPercent;
  const windowMinutes = obj.window_minutes ?? obj.windowDurationMins;
  if (typeof used !== 'number' || typeof windowMinutes !== 'number') return undefined;
  const reset = obj.resets_at ?? obj.resetsAt;
  const resetsAt =
    typeof reset === 'number' && reset > 0 ? (reset < 1e12 ? reset * 1000 : reset) : undefined;

  return {
    usedPercent: used,
    remainingPercent: Math.max(0, Math.round((100 - used) * 10) / 10),
    windowMinutes,
    resetsAt,
  };
}

export function parseRawRateLimits(raw: unknown): CodexRateLimits | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const obj = raw as Record<string, unknown>;
  const primary = parseRateLimitWindow(obj.primary);
  const secondary = parseRateLimitWindow(obj.secondary);
  const flag = obj.rate_limit_reached_type ?? obj.rateLimitReachedType;
  const reachedType = typeof flag === 'string' ? flag : null;

  if (!primary && !secondary && !reachedType) return undefined;

  return {
    primary,
    secondary,
    reachedType,
  };
}

export function evaluateCodexRateLimits(
  rateLimits?: CodexRateLimits,
  nowMs: number = Date.now(),
): LimitInfo {
  if (!rateLimits) return { limited: false };

  const primary = rateLimits.primary;
  const secondary = rateLimits.secondary;

  const primaryExhausted =
    !!primary && primary.usedPercent >= 100 && (!primary.resetsAt || primary.resetsAt > nowMs);

  const secondaryExhausted =
    !!secondary && secondary.usedPercent >= 100 && (!secondary.resetsAt || secondary.resetsAt > nowMs);

  const flagged = /secondary|week/i.test(rateLimits.reachedType ?? '') ? secondary : primary;
  const reachedByFlag = !!rateLimits.reachedType && (!flagged?.resetsAt || flagged.resetsAt > nowMs);

  if (primaryExhausted || secondaryExhausted || reachedByFlag) {
    const resetAt =
      Math.max(
        primaryExhausted ? (primary?.resetsAt ?? 0) : 0,
        secondaryExhausted ? (secondary?.resetsAt ?? 0) : 0,
        reachedByFlag ? (flagged?.resetsAt ?? 0) : 0,
      ) || undefined;
    const resetMinutes =
      resetAt && resetAt > nowMs ? Math.max(1, Math.ceil((resetAt - nowMs) / 60_000)) : 10;

    const reason = secondaryExhausted
      ? 'Haftalık Codex limiti (%100) doldu'
      : primaryExhausted
        ? '5 saatlik Codex limiti (%100) doldu'
        : `Codex limit uyarısı (${rateLimits.reachedType})`;

    return {
      limited: true,
      resetAt: resetAt ?? nowMs + resetMinutes * 60_000,
      resetMinutes,
      reason,
      codexRateLimits: rateLimits,
    };
  }

  return {
    limited: false,
    codexRateLimits: rateLimits,
  };
}

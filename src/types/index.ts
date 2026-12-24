export interface CodexRateLimitWindow {
  usedPercent: number;
  remainingPercent: number;
  windowMinutes: number;
  resetsAt?: number; // Unix ms
}
export interface CodexRateLimits {
  primary?: CodexRateLimitWindow;
  secondary?: CodexRateLimitWindow;
  reachedType?: string | null;
}
export interface LimitInfo {
  limited: boolean;
  resetMinutes?: number;
  resetAt?: number;
  reason?: string;
  codexRateLimits?: CodexRateLimits;
}

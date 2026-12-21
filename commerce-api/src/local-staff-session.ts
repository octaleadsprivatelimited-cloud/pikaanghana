const idleMs = 30 * 60_000;
const lifetimeMs = 12 * 60 * 60_000;

export function localStaffSessionExpiry(authTime: number | undefined, now = Date.now()) {
  if (typeof authTime !== "number" || !Number.isFinite(authTime) || authTime * 1000 > now + 30_000) return now;
  return Math.min(now + idleMs, authTime * 1000 + lifetimeMs);
}

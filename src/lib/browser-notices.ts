export type DesktopNotice = { id: string; createdAt: string; unread: boolean; channel: "account" | "promotion" };
export type DesktopPreferences = { enabledAt: number; promotionsAt?: number; seen: string[] };
const openingText = "Open your pikaanghana account to view it.";
const heading = "pikaanghana";
const generic = { account: "You have a new store update.", promotion: "You have a new campaign preview." };
const keyFor = (account: string) => `pikaanghana:desktop-notices:v1:${account}`;
const historyLimit = 350;
const maxAge = 48 * 60 * 60_000;

export function desktopNotificationsSupported() {
  return typeof window !== "undefined" && window.isSecureContext && typeof window.Notification === "function" &&
    typeof navigator !== "undefined" && Boolean(navigator.locks);
}

export function readDesktopPreferences(account: string): DesktopPreferences | null {
  if (!desktopNotificationsSupported()) return null;
  try {
    const saved = JSON.parse(localStorage.getItem(keyFor(account)) ?? "null") as DesktopPreferences | null;
    if (!saved || !Number.isFinite(saved.enabledAt) || saved.enabledAt < 1 ||
        (saved.promotionsAt !== undefined && (!Number.isFinite(saved.promotionsAt) || saved.promotionsAt < 1)) ||
        !Array.isArray(saved.seen) || !saved.seen.every(id => typeof id === "string" && id.length < 130)) return null;
    return { ...saved, seen: saved.seen.slice(-historyLimit) };
  } catch { return null; }
}

export async function setDesktopPreferences(account: string, action: "enable" | "disable" | "promotions-on" | "promotions-off") {
  if (!desktopNotificationsSupported()) return null;
  return navigator.locks.request(keyFor(account), () => {
    const current = readDesktopPreferences(account);
    if (action === "disable") { localStorage.removeItem(keyFor(account)); return null; }
    if (Notification.permission !== "granted") return current;
    if (action !== "enable" && !current) return null;
    const next = current ?? { enabledAt: Date.now(), seen: [] };
    const updated: DesktopPreferences = { ...next };
    if (action === "promotions-on") updated.promotionsAt = Date.now();
    if (action === "promotions-off") delete updated.promotionsAt;
    localStorage.setItem(keyFor(account), JSON.stringify(updated));
    return updated;
  });
}

export function desktopPreferenceChanged(event: StorageEvent, account: string) {
  return event.key === null || event.key === keyFor(account);
}

export function desktopCandidates(preferences: DesktopPreferences, notices: DesktopNotice[], now: number) {
  const seen = new Set(preferences.seen);
  const candidates = notices.flatMap(notice => {
    if (!notice.unread || !/^[a-z0-9_-]{1,100}$/i.test(notice.id)) return [];
    const after = notice.channel === "promotion" ? preferences.promotionsAt : preferences.enabledAt;
    const time = Date.parse(notice.createdAt), key = `${notice.channel}:${notice.id}`;
    return after && Number.isFinite(time) && time > Math.max(after, now - maxAge) && time <= now + 5_000 && !seen.has(key)
      ? [{ key, time, channel: notice.channel }] : [];
  });
  const unique = new Map(candidates.map(notice => [notice.key, notice]));
  return [...unique.values()].sort((left, right) => left.time - right.time || left.key.localeCompare(right.key));
}

export async function notifyDesktop(account: string, notices: DesktopNotice[], shouldContinue: () => boolean, register?: (notice: Notification) => void) {
  if (!desktopNotificationsSupported() || Notification.permission !== "granted") return 0;
  return navigator.locks.request(keyFor(account), () => {
    const preferences = readDesktopPreferences(account);
    if (!preferences || Notification.permission !== "granted" || !shouldContinue()) return 0;
    const candidates = desktopCandidates(preferences, notices, Date.now());
    if (!candidates.length) return 0;
    // Group each channel into one generic notification. Persist before opening
    // the OS entry, so a second tab cannot open the same update simultaneously.
    let delivered = 0;
    for (const channel of ["account", "promotion"] as const) {
      const page = candidates.filter(item => item.channel === channel);
      if (!page.length || !shouldContinue() || Notification.permission !== "granted") continue;
      const previous = preferences.seen;
      preferences.seen = [...previous, ...page.map(item => item.key)].slice(-historyLimit);
      localStorage.setItem(keyFor(account), JSON.stringify(preferences));
      try {
        const entry = new Notification(heading, { body: `${generic[channel]} ${openingText}`, tag: `pikaanghana-device-${channel}`, silent: true });
        register?.(entry);
        entry.onclick = () => {
          if (shouldContinue()) { window.focus(); window.location.assign("/account?tab=Notifications"); }
          entry.close();
        };
        delivered += page.length;
      } catch (error) {
        preferences.seen = previous;
        localStorage.setItem(keyFor(account), JSON.stringify(preferences));
        throw error;
      }
    }
    return delivered;
  });
}

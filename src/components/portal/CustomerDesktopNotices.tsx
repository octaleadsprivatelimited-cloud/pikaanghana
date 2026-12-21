import { useEffect, useRef, useState } from "react";
import { commerceApi, CommerceApiError, sessionExpiredEvent } from "@/lib/commerce-api";
import { localCampaignHost } from "@/lib/local-campaign-tracking";
import { desktopNotificationsSupported, desktopPreferenceChanged, notifyDesktop, readDesktopPreferences,
  setDesktopPreferences, type DesktopNotice, type DesktopPreferences,
} from "@/lib/browser-notices";
import type { CampaignPreviewDto } from "../../../commerce-api/src/local-campaigns-contract";

type NoticeResponse = { items: Array<{ id: string; createdAt: string; readAt: string | null }> };
const refreshEvery = 30_000;
const errorText = (error: unknown) => error instanceof Error ? error.message : "Browser notifications could not be checked.";

export function CustomerDesktopNotices({ accountId }: { accountId: string }) {
  const [supported, setSupported] = useState(false);
  const [permission, setPermission] = useState<NotificationPermission>("default");
  const [preferences, setPreferences] = useState<DesktopPreferences | null>(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const open = useRef(new Set<Notification>());
  const closeOpen = () => { open.current.forEach(notice => notice.close()); open.current.clear(); };

  useEffect(() => {
    if (!localCampaignHost() || !desktopNotificationsSupported()) return;
    const sync = () => {
      setPermission(Notification.permission);
      setPreferences(readDesktopPreferences(accountId));
    };
    const shared = (event: StorageEvent) => { if (desktopPreferenceChanged(event, accountId)) sync(); };
    setSupported(true); sync();
    window.addEventListener("storage", shared);
    window.addEventListener("focus", sync);
    return () => { window.removeEventListener("storage", shared); window.removeEventListener("focus", sync); };
  }, [accountId]);

  const enabled = Boolean(preferences && permission === "granted");
  const promotions = Boolean(enabled && preferences?.promotionsAt);
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    let checking = false;
    const shouldContinue = () => active && Notification.permission === "granted";
    const stop = () => { active = false; closeOpen(); };
    const check = async () => {
      if (!shouldContinue() || checking) return;
      checking = true;
      try {
        const signedIn = await commerceApi<{ id: string; role: string }>("/api/v1/auth/me");
        if (!shouldContinue() || signedIn.id !== accountId || signedIn.role !== "CUSTOMER") { stop(); return; }
        const inbox = await commerceApi<NoticeResponse>("/api/v1/account/notifications");
        const notices: DesktopNotice[] = inbox.items.map(item => ({ id: item.id, createdAt: item.createdAt, unread: !item.readAt, channel: "account" }));
        let campaignUnavailable = false;
        if (promotions) {
          try {
            const campaigns = await commerceApi<CampaignPreviewDto[]>("/api/v1/account/campaigns");
            notices.push(...campaigns.filter(item => item.channel === "PUSH").map(item => ({
              id: item.id, createdAt: item.date, unread: !item.viewed, channel: "promotion" as const,
            })));
          } catch (error) {
            if (error instanceof CommerceApiError && error.status === 401) throw error;
            campaignUnavailable = true;
          }
        }
        if (!shouldContinue()) return;
        await notifyDesktop(accountId, notices, shouldContinue, notification => {
          open.current.add(notification);
          const done = () => open.current.delete(notification);
          notification.addEventListener("close", done, { once: true });
          notification.addEventListener("error", done, { once: true });
        });
        if (active) setStatus(campaignUnavailable ? "Promotional previews are temporarily unavailable." : "");
      } catch (reason) {
        if (reason instanceof CommerceApiError && reason.status === 401) stop();
        if (active) setStatus("Unable to check for desktop notifications. This page will try again.");
      } finally { checking = false; }
    };
    const timer = window.setInterval(() => void check(), refreshEvery);
    const signOut = () => stop();
    window.addEventListener(sessionExpiredEvent, stop);
    window.addEventListener("pikaanghana-commerce-auth", signOut);
    window.addEventListener("focus", check);
    void check();
    return () => {
      stop(); window.clearInterval(timer);
      window.removeEventListener("focus", check);
      window.removeEventListener("pikaanghana-commerce-auth", signOut);
      window.removeEventListener(sessionExpiredEvent, stop);
    };
  }, [accountId, enabled, promotions]);

  async function change(action: Parameters<typeof setDesktopPreferences>[1]) {
    setBusy(true); setStatus("");
    try {
      let value = Notification.permission;
      if (action === "enable" && value === "default") value = await Notification.requestPermission();
      setPermission(value);
      if (action === "enable" && value !== "granted") {
        setStatus(value === "denied" ? "Desktop notifications are blocked in your browser settings." : "Desktop notification permission was not granted.");
        return;
      }
      setPreferences(await setDesktopPreferences(accountId, action));
    } catch (reason) { setStatus(errorText(reason)); }
    finally { setBusy(false); }
  }

  if (!supported) return null;
  return <section aria-label="Desktop notifications">
    <h3>Desktop notifications</h3>
    <p>Receive new account updates on this device while the Notifications page is open. Alert text keeps account details private.</p>
    {permission === "denied" && <p>Allow notifications in your browser settings if you want to use desktop alerts.</p>}
    {status && <p role="status">{status}</p>}
    <button type="button" className="secondary" disabled={busy || (!enabled && permission === "denied")} onClick={() => void change(enabled ? "disable" : "enable")}>
      {enabled ? "Turn off desktop notifications" : "Enable desktop notifications"}
    </button>
    {enabled && <label><input type="checkbox" checked={promotions} disabled={busy}
      onChange={event => void change(event.target.checked ? "promotions-on" : "promotions-off")} /> Show local promotional previews on this device</label>}
  </section>;
}

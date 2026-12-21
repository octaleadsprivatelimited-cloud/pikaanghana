import { useCallback, useEffect, useState } from "react";
import { commerceApi } from "@/lib/commerce-api";
import { toast } from "sonner";
import { CustomerDesktopNotices } from "./CustomerDesktopNotices";
import { CustomerCampaigns, CustomerProductAlerts } from "./CustomerCampaigns";

type Preferences = { orders: boolean; returns: boolean; support: boolean };
type Notice = {
  id: string; title: string; reference: string | null; status: string | null; readAt: string | null; createdAt: string;
  target: "orders" | "returns" | "support" | null;
  href?: string;
};
const choices: Record<keyof Preferences, string> = { orders: "Orders and payments", returns: "Returns, refunds and replacements", support: "Support replies" };
const sections = { orders: "My orders", returns: "Returns", support: "Support" };

export function CustomerNotices({ accountId }: { accountId: string }) {
  const [items, setItems] = useState<Notice[]>();
  const [preferences, setPreferences] = useState<Preferences>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const load = useCallback(async () => {
    setError("");
    try {
      const result = await commerceApi<{ items: Notice[]; preferences: Preferences }>("/api/v1/account/notifications");
      setItems(result.items);
      setPreferences(result.preferences);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Unable to load notifications."); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  return <section className="panel admin-commerce-evidence">
    <h2>Notifications</h2>
    {error && <p role="alert">{error} <button className="secondary" type="button" onClick={() => void load()}>Retry</button></p>}
    {!items && !error && <p role="status">Loading notifications…</p>}
    {items && items.length === 0 && <p>You have no store updates yet.</p>}
    {!!items?.length && <ul aria-label="Store updates">{items.map(notice => <li key={notice.id}>
      <b>{notice.title}{!notice.readAt && " · New"}</b>
      {notice.reference && <span> · {notice.reference}</span>}
      <p><time dateTime={notice.createdAt}>{new Date(notice.createdAt).toLocaleDateString("en-IN")}</time>
        {notice.status && ` · ${notice.status.toLowerCase().replaceAll("_", " ")}`}{(notice.href || notice.target) && <> · <a href={notice.href ?? `/account?tab=${encodeURIComponent(sections[notice.target!])}`}>Open details</a></>}</p>
      {!notice.readAt && <button className="secondary" type="button" disabled={!!busy} onClick={async () => {
        setBusy(notice.id);
        try {
          await commerceApi(`/api/v1/account/notifications/${notice.id}/read`, { method: "PATCH" });
          setItems(current => current?.map(item => item.id === notice.id ? { ...item, readAt: new Date().toISOString() } : item));
        } catch (reason) { toast.error(reason instanceof Error ? reason.message : "The update could not be marked read."); }
        finally { setBusy(""); }
      }}>Mark as read</button>}
    </li>)}</ul>}
    {preferences && <form onSubmit={async event => {
      event.preventDefault(); setBusy("preferences");
      try { setPreferences(await commerceApi<Preferences>("/api/v1/account/notifications/preferences", { method: "PUT", body: JSON.stringify(preferences) })); toast.success("Notification preferences saved"); }
      catch (reason) { toast.error(reason instanceof Error ? reason.message : "Preferences could not be saved."); }
      finally { setBusy(""); }
    }}>
      <h3>Account notification preferences</h3>
      {(Object.keys(choices) as Array<keyof Preferences>).map(topic => <label key={topic}><input type="checkbox" checked={preferences[topic]} disabled={busy === "preferences"} onChange={event => setPreferences({ ...preferences, [topic]: event.target.checked })} /> {choices[topic]}</label>)}
      <button className="secondary" disabled={!!busy}>Save preferences</button>
    </form>}
    <CustomerDesktopNotices key={accountId} accountId={accountId} />
    <CustomerCampaigns />
    <CustomerProductAlerts />
  </section>;
}

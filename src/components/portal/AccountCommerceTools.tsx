import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { CommerceApiError, commerceApi } from "@/lib/commerce-api";
import { logoutPortalSession } from "@/lib/portal-auth";
import { money } from "@/data/commerce";
import "./admin-commerce-evidence.css";

type Card = { id: string; suffix: string; balanceMinor: number; expiresAt: string; disabledAt?: string | null };
type Device = { id: string; label: string; current: boolean; lastActive: string; expiresAt: string };
const date = (time: string) => new Date(time).toLocaleDateString("en-IN", { dateStyle: "medium" });
const message = (error: unknown) => error instanceof Error ? error.message : "The request could not be completed.";
const selectedGiftKey = "pikaanghana-checkout-selected-gift";
export function chosenGiftCard() {
  try { return sessionStorage.getItem(selectedGiftKey) || ""; } catch { return ""; }
}
export function chooseGiftCard(id: string) {
  try { if (id) sessionStorage.setItem(selectedGiftKey, id); else sessionStorage.removeItem(selectedGiftKey); } catch { /* The checkout can still select a card directly. */ }
}

export function AccountGiftCards({ guestPrompt = false }: { guestPrompt?: boolean }) {
  const [items, setItems] = useState<Card[]>();
  const [needsSignIn, setNeedsSignIn] = useState(false);
  const [busy, setBusy] = useState(false);
  const [selected, setSelected] = useState("");
  const load = useCallback(() => void commerceApi<Card[]>("/api/v1/account/gift-cards").then(result => { if (Array.isArray(result)) setItems(result); }).catch(error => {
    if (error instanceof CommerceApiError && error.status === 401) setNeedsSignIn(true);
  }), []);
  useEffect(() => {
    load();
    if (guestPrompt) setSelected(chosenGiftCard());
    window.addEventListener("pikaanghana:gift-cards-updated", load);
    return () => window.removeEventListener("pikaanghana:gift-cards-updated", load);
  }, [load, guestPrompt]);
  if (guestPrompt && needsSignIn) return <p><a href="/login">Sign in</a> to add a gift card and select it at checkout.</p>;
  if (guestPrompt && !items) return <p>Gift cards can be applied at checkout when available.</p>;
  if (!items) return null;
  return <section className="panel admin-commerce-evidence"><h2>Gift cards</h2>
    <ul>{items.map(card => <li key={card.id}>Ending {card.suffix} · {money(card.balanceMinor / 100)} · {card.disabledAt ? "Inactive" : `Expires ${date(card.expiresAt)}`}</li>)}</ul>
    {guestPrompt && items.some(card => !card.disabledAt && card.balanceMinor > 0 && new Date(card.expiresAt).getTime() > Date.now()) && <label>Gift card for checkout<select value={selected} onChange={event => {
      chooseGiftCard(event.target.value); setSelected(event.target.value);
    }}><option value="">No gift card</option>{items.filter(card => !card.disabledAt && card.balanceMinor > 0 && new Date(card.expiresAt).getTime() > Date.now()).map(card => <option key={card.id} value={card.id}>Ending {card.suffix} · {money(card.balanceMinor / 100)}</option>)}</select><small>We check the balance against the full total at checkout.</small></label>}
    <form onSubmit={async event => {
      event.preventDefault(); setBusy(true);
      const form = event.currentTarget;
      try {
        await commerceApi("/api/v1/account/gift-cards/claim", { method: "POST", body: JSON.stringify({ code: new FormData(form).get("code") }) });
        form.reset(); load(); toast.success("Gift card added");
      } catch (error) { toast.error(message(error)); } finally { setBusy(false); }
    }}>
      <label>Gift card code<input name="code" autoComplete="off" maxLength={35} required /></label>
      <button className="secondary" disabled={busy}>Add card</button>
    </form>
  </section>;
}

export function AdminIssueGiftCard() {
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  return <details className="panel admin-commerce-evidence"><summary>Issue a local gift card</summary>
    <form onSubmit={async event => {
      event.preventDefault(); setBusy(true);
      try {
        const values = new FormData(event.currentTarget);
        const result = await commerceApi<{ code: string }>("/api/v1/admin/gift-cards", { method: "POST",
          body: JSON.stringify({ amountMinor: Math.round(Number(values.get("rupees")) * 100), validDays: Number(values.get("days")) }) });
        setCode(result.code);
      } catch (error) { toast.error(message(error)); } finally { setBusy(false); }
    }}>
      <label>Amount in INR<input name="rupees" type="number" step="0.01" min="1" max="100000" required /></label>
      <label>Valid days<input name="days" type="number" min="1" max="3650" defaultValue={365} required /></label>
      <button className="secondary" disabled={busy}>Issue card</button>
    </form>
    {code && <label>Copy this code now<input value={code} readOnly onFocus={event => event.target.select()} /></label>}
  </details>;
}

export function AccountDevices() {
  const [devices, setDevices] = useState<Device[]>();
  const [busy, setBusy] = useState("");
  const load = useCallback(() => void commerceApi<Device[]>("/api/v1/auth/devices").then(result => { if (Array.isArray(result)) setDevices(result); }).catch(() => {}), []);
  useEffect(load, [load]);
  if (!devices?.length) return null;
  return <section className="panel admin-commerce-evidence"><h2>Signed-in devices</h2>
    <ul>{devices.map(device => <li key={device.id}><b>{device.label}{device.current ? " · This device" : ""}</b> · Active {date(device.lastActive)}
      {" "}<button className="secondary" disabled={!!busy} onClick={async () => {
        setBusy(device.id);
        try {
          const result = await commerceApi<{ current: boolean }>(`/api/v1/auth/devices/${device.id}`, { method: "DELETE" });
          if (result.current) { await logoutPortalSession(); window.location.assign("/login"); }
          else { load(); toast.success("Device signed out"); }
        } catch (error) { toast.error(message(error)); } finally { setBusy(""); }
      }}>Sign out {device.current ? "here" : "device"}</button>
    </li>)}</ul>
  </section>;
}

import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { money } from "@/data/commerce";
import { commerceApi } from "@/lib/commerce-api";
import { localJournalAvailable } from "@/lib/content-page";
import type { FixtureInstrument } from "../../../commerce-api/src/local-checkout-payment-contract";

type Purchase = { cardId: string; code: string; amountMinor: number };
type Workspace = { enabled: boolean; amounts: number[]; instruments: FixtureInstrument[]; purchases: Purchase[] };
const endpoint = "/api/v1/account/gift-card-purchases";
export function LocalGiftPurchase() {
  const [data, setData] = useState<Workspace>();
  const [pending, setPending] = useState(false);
  const retry = useRef({ values: "", id: "" });
  const load = useCallback(async () => setData(await commerceApi<Workspace>(endpoint)), []);
  useEffect(() => { if (localJournalAvailable()) void load().catch(() => {}); }, [load]);
  if (!data || (!data.enabled && !data.purchases.length)) return null;
  return <details className="panel admin-commerce-evidence"><summary>Sample gift card purchases</summary>
    {data.enabled && <form onSubmit={async event => {
      event.preventDefault();
      if (pending) return;
      const fields = new FormData(event.currentTarget);
      const amountMinor = Number(fields.get("amount")), instrumentId = String(fields.get("instrument"));
      const values = JSON.stringify([amountMinor, instrumentId]);
      if (retry.current.values !== values) retry.current = { values, id: crypto.randomUUID() };
      setPending(true);
      try {
        await commerceApi<Purchase>(endpoint, { method: "POST", body: JSON.stringify({ id: retry.current.id, amountMinor, instrumentId }) });
        await load();
        retry.current = { values: "", id: "" };
        toast.success("Sample gift card ready");
      } catch (error) { toast.error(error instanceof Error ? error.message : "The sample purchase could not be completed."); }
      finally { setPending(false); }
    }}>
      <p>Use a supplied test payment method. Share the resulting code or claim it in Gift cards.</p>
      <label>Gift card amount<select name="amount">{data.amounts.map(amount => <option key={amount} value={amount}>{money(amount / 100)}</option>)}</select></label>
      <label>Sample payment method<select name="instrument">{data.instruments.map(option => <option key={option.id} value={option.id}>{option.label}</option>)}</select></label>
      <button className="secondary" disabled={pending}>{pending ? "Creating…" : "Buy sample gift card"}</button>
    </form>}
    {data.purchases.map(card => <label key={card.cardId}>{money(card.amountMinor / 100)} gift code
      <input autoComplete="off" readOnly value={card.code} onFocus={event => event.target.select()} />
    </label>)}
  </details>;
}

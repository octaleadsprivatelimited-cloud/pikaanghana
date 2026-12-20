import { useRef, useState } from "react";
import { toast } from "sonner";
import { commerceApi } from "@/lib/commerce-api";
import { money } from "@/data/commerce";
import "./admin-placed-order.css";

type Fields = { line1: string; line2: string; city: string; state: string; postalCode: string; country: "IN" };
type Contact = { name: string; email: string; phone: string };
type Line = { variantId: string; quantity: number; name: string; sku: string };
type Choice = { id: string; sku: string; title: string; name: string; available: number; price: number };
type Rate = { service: string; label: string; chargedAmount: number; etaDays: number };
type Quote = { oldTotal: number; subtotal: number; tax: number; codFee: number; discount: number; total: number; shipping: Rate; shippingOptions: Rate[]; fingerprint: string };
const defaultAddress = (fields: Partial<Record<keyof Fields, string | null>> = {}): Fields => ({
  line1: fields.line1 ?? "", line2: fields.line2 ?? "", city: fields.city ?? "", state: fields.state ?? "", postalCode: fields.postalCode ?? "", country: "IN",
});
const reasonOptions = {
  CUSTOMER_REQUEST: "Customer requested the change",
  CORRECT_ORDER: "Correct the order details",
  ITEM_UNAVAILABLE: "Item no longer available",
  DELIVERY_CHANGED: "Delivery arrangements changed",
};
const issue = (reason: unknown) => reason instanceof Error ? reason.message : "Could not save the order change.";

function AddressFields({ label, fields, change }: { label: string; fields: Fields; change: (value: Fields) => void }) {
  return <fieldset className="order-edit-address"><legend>{label}</legend>
    <label>Street address<input required minLength={3} maxLength={200} value={fields.line1} onChange={event => change({ ...fields, line1: event.target.value })} /></label>
    <label>Address line 2<input maxLength={200} value={fields.line2} onChange={event => change({ ...fields, line2: event.target.value })} /></label>
    <label>City<input required minLength={2} maxLength={100} value={fields.city} onChange={event => change({ ...fields, city: event.target.value })} /></label>
    <label>State<input required minLength={2} maxLength={100} value={fields.state} onChange={event => change({ ...fields, state: event.target.value })} /></label>
    <label>PIN code<input required inputMode="numeric" pattern="[1-9][0-9]{5}" maxLength={6} value={fields.postalCode} onChange={event => change({ ...fields, postalCode: event.target.value })} /></label>
  </fieldset>;
}

export function AdminPlacedOrderEdit({ id, revision, initialContact, initialShipping, initialBilling, initialLines, initialDiscount, canDiscount, disabled, onSaved }: {
  id: string;
  revision: number;
  initialContact: Partial<Record<keyof Contact, string | null>>;
  initialShipping: Partial<Record<keyof Fields, string | null>>;
  initialBilling?: Partial<Record<keyof Fields, string | null>> | null;
  initialLines: Line[];
  initialDiscount: number;
  canDiscount: boolean;
  disabled: boolean;
  onSaved: () => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [contact, setContact] = useState<Contact>({ name: initialContact.name ?? "", email: initialContact.email ?? "", phone: initialContact.phone ?? "" });
  const [shipping, setShipping] = useState(defaultAddress(initialShipping));
  const [billing, setBilling] = useState(defaultAddress(initialBilling ?? initialShipping));
  const [sameBilling, setSameBilling] = useState(JSON.stringify(shipping) === JSON.stringify(billing));
  const [lines, setLines] = useState(initialLines);
  const [service, setService] = useState("");
  const [override, setOverride] = useState(false);
  const [discount, setDiscount] = useState(initialDiscount.toFixed(2));
  const [reason, setReason] = useState<keyof typeof reasonOptions | "">("");
  const [query, setQuery] = useState("");
  const [choices, setChoices] = useState<Choice[]>([]);
  const [busy, setBusy] = useState<"search" | "quote" | "save" | null>(null);
  const [error, setError] = useState("");
  const [quote, setQuote] = useState<Quote>();
  const [availableRates, setAvailableRates] = useState<Rate[]>([]);
  const attemptRef = useRef<{ body: string; requestId: string } | null>(null);
  const endpoint = `/api/v1/admin/orders/${encodeURIComponent(id)}/revision`;
  const inactive = Boolean(busy || disabled);
  const body = () => ({
    revision, contact, shipping, ...(sameBilling ? {} : { billing }),
    lines: lines.map(({ variantId, quantity }) => ({ variantId, quantity })),
    ...(service && { service }), ...(canDiscount && override && { discountMinor: Math.round(Number(discount) * 100) }), reason,
  });
  const invalidate = () => { setQuote(undefined); setError(""); };
  const search = async () => {
    if (inactive || query.trim().length < 2) return;
    setBusy("search"); setError("");
    try { setChoices(await commerceApi<Choice[]>(`/api/v1/admin/order-edit/items?${new URLSearchParams({ q: query.trim() })}`)); }
    catch (reason) { setError(issue(reason)); }
    finally { setBusy(null); }
  };
  const preview = async () => {
    setBusy("quote"); setError(""); setQuote(undefined);
    try {
      const updated = await commerceApi<Quote>(`${endpoint}/preview`, { method: "POST", body: JSON.stringify(body()) });
      setQuote(updated); setAvailableRates(updated.shippingOptions);
    } catch (reason) { setError(issue(reason)); }
    finally { setBusy(null); }
  };
  const save = async () => {
    if (!quote || inactive) return;
    setBusy("save"); setError("");
    const fields = { ...body(), fingerprint: quote.fingerprint };
    const serialized = JSON.stringify(fields);
    const attempt = attemptRef.current?.body === serialized ? attemptRef.current : { body: serialized, requestId: crypto.randomUUID() };
    attemptRef.current = attempt;
    try {
      await commerceApi(endpoint, { method: "POST", body: JSON.stringify({ ...fields, requestId: attempt.requestId }) });
      setOpen(false); setQuote(undefined);
      toast.success("Placed order updated");
      await onSaved();
    } catch (reason) {
      setError(issue(reason));
    } finally { setBusy(null); }
  };

  return <section className="panel admin-placed-order">
    <header><h3>Edit placed order</h3>
      <button className="secondary" type="button" onClick={() => setOpen(value => !value)} disabled={inactive} aria-expanded={open}>{open ? "Close order editor" : "Edit COD order"}</button>
    </header>
    {open && <>
      <p>Confirm the revised total with the customer before saving. Any earlier COD confirmation will be cleared.</p>
      <form onSubmit={event => { event.preventDefault(); if (!inactive) void preview(); }} onChange={invalidate}>
        <fieldset disabled={inactive}>
          <legend>Order items</legend>
          {lines.map(line => <div className="admin-order-edit-line" key={line.variantId}>
            <span><b>{line.name}</b> · {line.sku}</span>
            <label>Quantity<input type="number" min={1} max={20} step={1} required value={line.quantity} onChange={event => setLines(current => current.map(item => item.variantId === line.variantId ? { ...item, quantity: Number(event.target.value) } : item))} /></label>
            <button className="secondary" type="button" aria-label={`Remove ${line.sku}`} onClick={() => { setLines(current => current.filter(item => item.variantId !== line.variantId)); invalidate(); }}>Remove</button>
          </div>)}
          <label>Add by product name or SKU<input value={query} maxLength={100} onChange={event => setQuery(event.target.value)} onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); void search(); } }} /></label>
          <button type="button" className="secondary" onClick={() => void search()} disabled={query.trim().length < 2}>Find product options</button>
          {choices.length > 0 && <ul className="order-edit-search-results">{choices.map(choice => <li key={choice.id}>
            <span>{choice.name} · {choice.title} · {choice.sku} · {money(choice.price)}</span>
            <button type="button" className="secondary" disabled={lines.length >= 100 || lines.some(line => line.variantId === choice.id)} onClick={() => { setLines(current => [...current, { variantId: choice.id, name: choice.name, sku: choice.sku, quantity: 1 }]); invalidate(); }}>Add option</button>
          </li>)}</ul>}
        </fieldset>
        <fieldset disabled={inactive}><legend>Customer contact</legend><div className="order-edit-contact">
          <label>Name<input required minLength={2} maxLength={100} value={contact.name} onChange={event => setContact({ ...contact, name: event.target.value })} /></label>
          <label>Email<input required type="email" maxLength={254} value={contact.email} onChange={event => setContact({ ...contact, email: event.target.value })} /></label>
          <label>Phone<input required type="tel" pattern="(?:[+]91)?[6-9][0-9]{9}" maxLength={13} value={contact.phone} onChange={event => setContact({ ...contact, phone: event.target.value })} /></label>
        </div></fieldset>
        <fieldset disabled={inactive}>
          <AddressFields label="Delivery address" fields={shipping} change={value => { if (service) setService(""); setShipping(value); }} />
          <label className="order-edit-check"><input type="checkbox" checked={sameBilling} onChange={event => setSameBilling(event.target.checked)} />Use delivery address for billing</label>
          {!sameBilling && <AddressFields label="Billing address" fields={billing} change={setBilling} />}
          {availableRates.length > 0 && <label>Delivery service<select value={service || quote?.shipping.service || ""} onChange={event => setService(event.target.value)}>
            <option value="">Current or first eligible service</option>{availableRates.map(rate => <option key={rate.service} value={rate.service}>{rate.label} · {money(rate.chargedAmount)}</option>)}
          </select></label>}
          {canDiscount && <>
            <label className="order-edit-check"><input type="checkbox" checked={override} onChange={event => setOverride(event.target.checked)} />Replace the existing discount with a manual amount</label>
            {override && <label>Discount (₹)<input required type="number" min={0} max={99999999.99} step={0.01} value={discount} onChange={event => setDiscount(event.target.value)} /></label>}
          </>}
          <label>Reason<select required value={reason} onChange={event => setReason(event.target.value as keyof typeof reasonOptions | "")}>
            <option value="">Choose a reason</option>{Object.entries(reasonOptions).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select></label>
        </fieldset>
        <button type="submit" className="secondary" disabled={inactive || !lines.length}>{busy === "quote" ? "Checking revised total…" : "Review revised order"}</button>
      </form>
      {quote && <div className="order-edit-quote">
        <dl>
          <div><dt>Previous total</dt><dd>{money(quote.oldTotal)}</dd></div>
          <div><dt>Subtotal</dt><dd>{money(quote.subtotal)}</dd></div>
          <div><dt>Tax</dt><dd>{money(quote.tax)}</dd></div>
          <div><dt>Discount</dt><dd>{money(quote.discount)}</dd></div>
          <div><dt>{quote.shipping.label}</dt><dd>{money(quote.shipping.chargedAmount)}</dd></div>
          {quote.codFee > 0 && <div><dt>Cash-on-delivery fee</dt><dd>{money(quote.codFee)}</dd></div>}
          <div><dt>Revised total</dt><dd><b>{money(quote.total)}</b></dd></div>
        </dl>
        <button className="primary" type="button" disabled={inactive} onClick={() => void save()}>{busy === "save" ? "Saving revision…" : "Confirm revised order"}</button>
      </div>}
      {error && <p role="alert" className="admin-order-alert error">{error}</p>}
    </>}
  </section>;
}

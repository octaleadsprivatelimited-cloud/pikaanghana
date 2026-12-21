import type { GstPublicQuote } from "../../../commerce-api/src/gst-contract";
import { useEffect, useMemo, useState } from "react";
import { useLocation, useNavigate } from "@tanstack/react-router";
import { toast } from "sonner";
import { money } from "@/data/commerce";
import { commerceApi } from "@/lib/commerce-api";
import { useStoreProducts } from "@/lib/store-products";
import { isVariantAvailable } from "@/lib/variant-availability";

import "./admin-draft-orders.css";

type DraftOrderPayload = {
  lines: Array<{ variantId: string; quantity: number }>;
  contact: { name: string; email: string; phone: string };
  shippingAddress: { line1: string; line2?: string; city: string; state: string; country: "IN" };
  postalCode: string;
  couponCode?: string;
};
type DraftStatus = "OPEN" | "CONVERTED" | "DISCARDED";
type DraftOrder = { id: string; status: DraftStatus; revision: number; updatedAt: string; payload: DraftOrderPayload | null; placedOrderId: string | null };
type DraftList = { items: Array<Omit<DraftOrder, "payload"> & { customerName: string | null; itemCount: number | null }>; page: number; totalPages: number };
type Quote = { fingerprint: string; gst?: GstPublicQuote; subtotal: number; tax: number; discount: number; shipping: number; total: number; delivery: { label: string; etaMinDays?: number; etaDays: number } };

const emptyDraft: DraftOrderPayload = { lines: [], contact: { name: "", email: "", phone: "" }, shippingAddress: { line1: "", line2: "", city: "", state: "", country: "IN" }, postalCode: "", couponCode: "" };
const endpoint = "/api/v1/admin/draft-orders";
const statusLabels = { OPEN: "Open", CONVERTED: "Converted", DISCARDED: "Discarded" };
const errorText = (reason: unknown) => reason instanceof Error ? reason.message : "Could not complete this draft order action.";
const date = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" });

export function AdminDraftOrders() {
  const location = useLocation();
  const draftId = new URLSearchParams(location.searchStr).get("draftId") || "";
  return <DraftOrderSection key={draftId} initialDraftId={draftId} />;
}

function DraftOrderSection({ initialDraftId }: { initialDraftId: string }) {
  const [open, setOpen] = useState(Boolean(initialDraftId));
  return <section className="panel admin-drafts">
    <div className="panel-head"><div><h2>Draft orders</h2><p>Prepare a manual COD order with the current catalog and delivery rates.</p></div>
      <button className="secondary" type="button" aria-expanded={open} onClick={() => setOpen(value => !value)}>{open ? "Hide draft orders" : "Manage draft orders"}</button>
    </div>
    {open && <DraftWorkspace initialDraftId={initialDraftId} />}
  </section>;
}

function DraftWorkspace({ initialDraftId }: { initialDraftId: string }) {
  const navigate = useNavigate();
  const [status, setStatus] = useState<DraftStatus>("OPEN");
  const [page, setPage] = useState(1);
  const [list, setList] = useState<DraftList>({ items: [], page: 1, totalPages: 1 });
  const [refresh, setRefresh] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState<DraftOrder | "new" | null>(null);
  const [opening, setOpening] = useState(false);

  useEffect(() => {
    if (!initialDraftId) return;
    let current = true;
    setOpening(true);
    commerceApi<DraftOrder>(`${endpoint}/${encodeURIComponent(initialDraftId)}`)
      .then(draft => { if (current && draft.status === "OPEN") setEditing(draft); })
      .catch(reason => { if (current) setError(errorText(reason)); })
      .finally(() => { if (current) setOpening(false); });
    return () => { current = false; };
  }, [initialDraftId]);

  useEffect(() => {
    let current = true;
    setLoading(true);
    setError("");
    commerceApi<DraftList>(`${endpoint}?${new URLSearchParams({ status, page: String(page) })}`)
      .then(result => { if (current) { setList(result); if (page > result.totalPages) setPage(result.totalPages); } })
      .catch(reason => { if (current) setError(errorText(reason)); })
      .finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [status, page, refresh]);

  const openDraft = async (id: string) => {
    setOpening(true); setError("");
    try { setEditing(await commerceApi<DraftOrder>(`${endpoint}/${id}`)); }
    catch (reason) { setError(errorText(reason)); }
    finally { setOpening(false); }
  };

  const viewOrder = (id: string) => {
    setEditing(null);
    setRefresh(value => value + 1);
    void navigate({ href: `/admin/orders?orderId=${encodeURIComponent(id)}` });
  };

  if (editing) return <DraftEditor key={editing === "new" ? editing : editing.id} draft={editing === "new" ? undefined : editing}
    close={() => { setEditing(null); setRefresh(value => value + 1); }}
    viewOrder={viewOrder} />;

  return <div className="admin-draft-browser" aria-busy={loading || opening}>
    <div className="admin-draft-controls">
      <label>Draft status<select value={status} onChange={event => { setStatus(event.target.value as DraftStatus); setPage(1); }}>
        {Object.entries(statusLabels).map(([value, label]) => <option value={value} key={value}>{label}</option>)}
      </select></label>
      <button className="primary" type="button" disabled={opening} onClick={() => setEditing("new")}>New draft order</button>
    </div>
    {error && <p role="alert">{error} <button type="button" className="secondary" onClick={() => setRefresh(value => value + 1)}>Try again</button></p>}
    {loading ? <p role="status">Loading draft orders…</p> : !list.items.length ? <p>No {statusLabels[status].toLowerCase()} draft orders.</p> : <ul className="admin-draft-list">
      {list.items.map(item => <li key={item.id}>
        <div><strong>{item.customerName || `Draft ${item.id.slice(0, 8)}`}</strong><span>{date.format(new Date(item.updatedAt))}{item.itemCount !== null ? ` · ${item.itemCount} units` : ""}</span></div>
        {item.status === "OPEN" && <button type="button" className="secondary" disabled={opening} onClick={() => void openDraft(item.id)}>Edit draft</button>}
        {item.placedOrderId && <button type="button" className="secondary" onClick={() => viewOrder(item.placedOrderId!)}>View order</button>}
      </li>)}
    </ul>}
    {list.totalPages > 1 && <nav className="admin-draft-controls" aria-label="Draft order pages">
      <button type="button" className="secondary" disabled={loading || page <= 1} onClick={() => setPage(page - 1)}>Previous</button>
      <span>Page {page} of {list.totalPages}</span>
      <button type="button" className="secondary" disabled={loading || page >= list.totalPages} onClick={() => setPage(page + 1)}>Next</button>
    </nav>}
  </div>;
}

function DraftEditor({ draft, close, viewOrder }: { draft?: DraftOrder; close: () => void; viewOrder: (id: string) => void }) {
  const products = useStoreProducts();
  const [saved, setSaved] = useState(draft);
  const [payload, setPayload] = useState(draft?.payload || emptyDraft);
  const [search, setSearch] = useState("");
  const [selection, setSelection] = useState("");
  const [quote, setQuote] = useState<Quote | null>(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [askDiscard, setAskDiscard] = useState(false);
  const [placed, setPlaced] = useState<{ id: string; number: string } | null>(null);
  const dirty = JSON.stringify(saved?.payload || emptyDraft) !== JSON.stringify(payload);

  const choices = useMemo(() => products.flatMap(product => (product.variants || []).map(variant => ({
    id: variant.id,
    label: `${product.name} · ${variant.title || Object.values(variant.options).join(" / ") || variant.sku} (${variant.sku})`,
    available: isVariantAvailable(variant),
    stockLabel: variant.inventoryTracked === false ? "Tracking off" : `${variant.stock} in stock`,
  }))), [products]);
  const matchingChoices = choices.filter(choice => choice.label.toLowerCase().includes(search.trim().toLowerCase())).slice(0, 60);
  const edit = (next: Partial<DraftOrderPayload>) => { setQuote(null); setPayload(current => ({ ...current, ...next })); };
  const save = async () => {
    if (busy) return;
    setBusy("save"); setError("");
    try {
      const result = saved ? await commerceApi<DraftOrder>(`${endpoint}/${saved.id}`, { method: "PUT", body: JSON.stringify({ revision: saved.revision, payload }) })
        : await commerceApi<DraftOrder>(endpoint, { method: "POST", body: JSON.stringify(payload) });
      setSaved(result); setPayload(result.payload || emptyDraft); setQuote(null); toast.success("Draft saved");
    } catch (reason) { setError(errorText(reason)); }
    finally { setBusy(""); }
  };
  const review = async () => {
    if (!saved || dirty || busy) return;
    setBusy("quote"); setError(""); setQuote(null);
    try { setQuote(await commerceApi<Quote>(`${endpoint}/${saved.id}/quote`, { method: "POST", body: JSON.stringify({ revision: saved.revision }) })); }
    catch (reason) { setError(errorText(reason)); }
    finally { setBusy(""); }
  };
  const finalize = async () => {
    if (!saved || !quote || dirty || busy) return;
    setBusy("finalize"); setError("");
    try {
      setPlaced(await commerceApi<{ id: string; number: string }>(`${endpoint}/${saved.id}/finalize`, { method: "POST", body: JSON.stringify({ revision: saved.revision, fingerprint: quote.fingerprint }) }));
      toast.success("COD order created");
    } catch (reason) { setError(errorText(reason)); }
    finally { setBusy(""); }
  };
  const discard = async () => {
    if (!saved || busy) return;
    setBusy("discard"); setError("");
    try {
      await commerceApi(`${endpoint}/${saved.id}/discard`, { method: "PATCH", body: JSON.stringify({ revision: saved.revision }) });
      toast.success("Draft discarded"); close();
    } catch (reason) { setError(errorText(reason)); }
    finally { setBusy(""); }
  };

  if (placed) return <div className="admin-draft-browser" role="status">
    <p>Order {placed.number} was created. The buyer pays on delivery.</p>
    <div className="admin-draft-controls"><button className="primary" type="button" onClick={() => viewOrder(placed.id)}>View order</button><button className="secondary" type="button" onClick={close}>Back to drafts</button></div>
  </div>;
  return <form className="admin-draft-editor" onSubmit={event => { event.preventDefault(); void save(); }} aria-busy={Boolean(busy)}>
    <div className="admin-draft-controls"><h3>{saved ? "Edit draft order" : "New draft order"}</h3><button className="secondary" type="button" disabled={Boolean(busy)} onClick={close}>Back to drafts</button></div>
    <fieldset disabled={Boolean(busy)}>
      <legend>Customer and delivery</legend>
      <div className="admin-draft-fields">
        <label>Customer name<input autoComplete="off" maxLength={100} value={payload.contact.name} onChange={event => edit({ contact: { ...payload.contact, name: event.target.value } })} /></label>
        <label>Email<input inputMode="email" autoComplete="off" maxLength={254} value={payload.contact.email} onChange={event => edit({ contact: { ...payload.contact, email: event.target.value } })} /></label>
        <label>Delivery phone<input type="tel" autoComplete="off" maxLength={30} value={payload.contact.phone} onChange={event => edit({ contact: { ...payload.contact, phone: event.target.value } })} /></label>
        <label>Street address<input maxLength={200} value={payload.shippingAddress.line1} onChange={event => edit({ shippingAddress: { ...payload.shippingAddress, line1: event.target.value } })} /></label>
        <label>Address line 2<input maxLength={200} value={payload.shippingAddress.line2 || ""} onChange={event => edit({ shippingAddress: { ...payload.shippingAddress, line2: event.target.value } })} /></label>
        <label>City<input maxLength={100} value={payload.shippingAddress.city} onChange={event => edit({ shippingAddress: { ...payload.shippingAddress, city: event.target.value } })} /></label>
        <label>State<input maxLength={100} value={payload.shippingAddress.state} onChange={event => edit({ shippingAddress: { ...payload.shippingAddress, state: event.target.value } })} /></label>
        <label>Indian PIN code<input inputMode="numeric" maxLength={6} value={payload.postalCode} onChange={event => edit({ postalCode: event.target.value.replace(/\D/g, "") })} /></label>
        <label>Coupon code<input maxLength={40} value={payload.couponCode || ""} onChange={event => edit({ couponCode: event.target.value.toUpperCase() })} /></label>
      </div>
    </fieldset>
    <fieldset disabled={Boolean(busy)}>
      <legend>Products</legend>
      <div className="admin-draft-fields">
        <label>Find by name or SKU<input type="search" value={search} onChange={event => { setSearch(event.target.value); setSelection(""); }} /></label>
        <label>Product option<select value={selection} onChange={event => setSelection(event.target.value)}><option value="">Choose an option</option>{matchingChoices.map(choice => <option key={choice.id} value={choice.id} disabled={!choice.available || payload.lines.some(line => line.variantId === choice.id)}>{choice.label} · {choice.stockLabel}</option>)}</select></label>
        <button className="secondary" type="button" disabled={!selection || payload.lines.length >= 100} onClick={() => { edit({ lines: [...payload.lines, { variantId: selection, quantity: 1 }] }); setSelection(""); }}>Add product</button>
      </div>
      {payload.lines.length > 0 && <ul className="admin-draft-list" aria-label="Selected products">{payload.lines.map(line => {
        const choice = choices.find(entry => entry.id === line.variantId);
        return <li key={line.variantId}>
          <span>{choice?.label || "Unavailable product option"}</span>
          <label>Quantity<input type="number" min={1} max={20} value={line.quantity} onChange={event => {
            const quantity = Number(event.target.value); if (Number.isInteger(quantity) && quantity >= 1 && quantity <= 20) edit({ lines: payload.lines.map(entry => entry.variantId === line.variantId ? { ...entry, quantity } : entry) });
          }} /></label>
          <button className="secondary" type="button" onClick={() => edit({ lines: payload.lines.filter(entry => entry.variantId !== line.variantId) })}>Remove</button>
        </li>;
      })}</ul>}
    </fieldset>
    <div className="admin-draft-controls">
      <button className="primary" type="submit" disabled={Boolean(busy) || Boolean(saved && !dirty)}>{busy === "save" ? "Saving…" : "Save draft"}</button>
      <button className="secondary" type="button" disabled={!saved || dirty || Boolean(busy)} onClick={() => void review()}>{busy === "quote" ? "Checking price…" : "Review price"}</button>
      {saved && <button className="secondary" type="button" disabled={Boolean(busy)} onClick={() => setAskDiscard(true)}>Discard draft</button>}
    </div>
    {askDiscard && <div className="admin-draft-controls"><span>Remove the saved products and contact details from this draft?</span><button className="secondary" type="button" disabled={Boolean(busy)} onClick={() => setAskDiscard(false)}>Keep draft</button><button className="primary" type="button" disabled={Boolean(busy)} onClick={() => void discard()}>Confirm discard</button></div>}
    {error && <p role="alert">{error}</p>}
    {quote && <div className="admin-draft-quote">
      <h4>Review COD order</h4>
      <dl>{[["Subtotal", quote.subtotal], ["Discount", quote.discount], [quote.gst ? "GST added" : "Tax", quote.tax], ["Delivery", quote.shipping], ["Collect on delivery", quote.total]].map(([label, amount]) => <div key={label}><dt>{label}</dt><dd>{money(amount as number)}</dd></div>)}</dl>
      {!!quote.gst?.includedTaxMinor && <p>GST included in prices {money(quote.gst.includedTaxMinor / 100)}</p>}
      <p>{quote.delivery.label} · {quote.delivery.etaMinDays && quote.delivery.etaMinDays !== quote.delivery.etaDays ? `${quote.delivery.etaMinDays}–` : ""}{quote.delivery.etaDays} business days</p>
      <button className="primary" type="button" disabled={Boolean(busy)} onClick={() => void finalize()}>{busy === "finalize" ? "Creating order…" : "Create COD order"}</button>
    </div>}
  </form>;
}

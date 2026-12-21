import { Link, createFileRoute } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { CommerceApiError, commerceApi, sessionExpiredEvent } from "@/lib/commerce-api";
import { localCampaignHost } from "@/lib/local-campaign-tracking";
import {
  accountTradePath, saveTrade, tradeError, tradeMoney,
  type BuyerCompany, type TradeCatalogKit, type TradeItem, type TradePurchase, type TradeQuote, type TradeStockRequest,
} from "@/components/portal/trade-ui";
import "@/components/portal/trade-workspace.css";

export const Route = createFileRoute("/wholesale")({
  component: WholesalePage,
  head: () => ({ meta: [{ title: "Wholesale account | pikaanghana" }, { name: "robots", content: "noindex, nofollow" }] }),
});

type Workspace = { companies: BuyerCompany[]; purchases: TradePurchase[]; deferred: TradeStockRequest[] };
type Catalog = { items: TradeItem[]; page: number; pages: number };
type BagLine = { item: TradeItem; quantity: number };
type BagKit = { kit: TradeCatalogKit; quantity: number };

function withinBagLimits(bag: BagLine[], kits: BagKit[]) {
  const quantities = new Map(bag.map(line => [line.item.variantId, line.quantity]));
  for (const { kit, quantity } of kits)
    for (const part of kit.components) quantities.set(part.id, (quantities.get(part.id) ?? 0) + part.units * quantity);
  const units = [...quantities.values()];
  return kits.length <= 15 && units.length <= 30 && units.every(quantity => quantity <= 1000) && units.reduce((sum, quantity) => sum + quantity, 0) <= 2500;
}

function PurchaseHistory({ purchases, onCancel }: { purchases: TradePurchase[]; onCancel: (purchase: TradePurchase) => void }) {
  const [selected, setSelected] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [message, setMessage] = useState("");
  const cancel = async (purchase: TradePurchase) => {
    if (busy) return;
    setBusy(true); setProblem(""); setMessage("");
    try {
      await saveTrade(`${accountTradePath}/orders/${purchase.orderId}/cancel`, "POST", {});
      onCancel(purchase); setSelected(undefined); setMessage(`Purchase order ${purchase.poNumber} was cancelled.`);
    } catch (reason) { setProblem(tradeError(reason)); }
    finally { setBusy(false); }
  };
  return <section className="trade-block" aria-label="Wholesale purchase history">
    <h2>Purchase orders</h2>
    {problem && <p role="alert">{problem}</p>}{message && <p role="status">{message}</p>}
    {!purchases.length && <p>You have no wholesale orders yet.</p>}
    <ul className="trade-list">{purchases.map(purchase => <li className="trade-line" key={purchase.orderId}>
      <div><strong>{purchase.orderNumber}</strong><br />{purchase.companyName} · PO {purchase.poNumber} · {purchase.locationLabel}
        {purchase.kits.map(kit => <div key={kit.kitId}>{kit.quantity} × {kit.name}</div>)}</div>
      <div><strong>{tradeMoney(purchase.totalMinor)}</strong><br />{purchase.paymentStatus.toLowerCase()} · Due {purchase.dueDate}</div>
      {purchase.orderStatus === "PAYMENT_PENDING" && (selected === purchase.orderId ? <div className="trade-actions">
        <button type="button" className="trade-primary" disabled={busy} onClick={() => void cancel(purchase)}>Confirm cancellation</button>
        <button type="button" disabled={busy} onClick={() => setSelected(undefined)}>Keep purchase order</button>
      </div> : <button type="button" disabled={busy} onClick={() => { setSelected(purchase.orderId); setProblem(""); }}>Cancel {purchase.poNumber}</button>)}
    </li>)}</ul>
    {purchases.length > 0 && <Link to="/account" className="trade-link">View order status in My account</Link>}
  </section>;
}

function CatalogKit({ kit, quantity, disabled, onQuantity }: { kit: TradeCatalogKit; quantity: number; disabled: boolean; onQuantity: (quantity: number) => void }) {
  return <li className="trade-block">
    <h3>{kit.name}</h3>
    {kit.description && <p>{kit.description}</p>}
    <ul>{kit.components.map(part => <li key={part.id}>{part.units} × {part.name} · {part.sku}</li>)}</ul>
    {kit.quantity < kit.minimum ? <p>Insufficient stock to meet the minimum quantity.</p> : <>
      <p>{kit.quantity} kits available. Review totals for the component prices.</p>
      <form className="trade-form" onSubmit={event => {
        event.preventDefault();
        const requested = Number(new FormData(event.currentTarget).get("kits"));
        if (requested >= kit.minimum && requested <= kit.quantity) onQuantity(requested);
      }}><label className="trade-number">Quantity for {kit.name}<input type="number" name="kits" min={kit.minimum} max={kit.quantity} defaultValue={quantity || kit.minimum} required /></label>
        <button type="submit" disabled={disabled}>{quantity ? "Update kit quantity" : "Add kit to purchase"}</button></form>
    </>}
  </li>;
}

function CatalogItem({ item, quantity, disabled, onQuantity, onDeferred }: { item: TradeItem; quantity: number; disabled: boolean; onQuantity: (quantity: number) => void; onDeferred: (quantity: number, requestId: string) => Promise<void> }) {
  const stockLimit = Math.min(item.stock, 1000);
  const [requestId, setRequestId] = useState<string>();
  const deferred = item.deferred;
  const deferredMinimum = item.beforeRelease ? item.minimum : Math.max(item.minimum, item.stock + 1);
  return <li className="trade-block">
    <h3>{item.name}</h3>
    <p>{item.title} · {item.sku}</p>
    <p>Minimum {item.minimum} · {item.stock} available</p>
    <p>Retail price {tradeMoney(item.retailMinor)} per unit</p>
    <ul>{item.tiers.map(tier => <li key={tier.from}>{tier.from}+ units · {tradeMoney(tier.priceMinor)} per unit</li>)}</ul>
    {item.beforeRelease ? <p>Preorder before the {deferred?.availableOn} release.</p> : stockLimit < item.minimum ? <p>Insufficient stock to meet the minimum quantity.</p> :
      <form className="trade-form" onSubmit={event => {
        event.preventDefault();
        const requested = Number(new FormData(event.currentTarget).get("units"));
        if (requested >= item.minimum && requested <= stockLimit) onQuantity(requested);
      }}>
        <label className="trade-number">Units for {item.sku}<input type="number" name="units" min={item.minimum} max={stockLimit} defaultValue={quantity || item.minimum} required /></label>
        <button type="submit" disabled={disabled}>{quantity ? "Update quantity" : "Add to purchase"}</button>
      </form>}
    {deferred && deferred.maximum >= deferredMinimum && (item.beforeRelease || deferred.mode === "BACKORDER") && <form className="trade-form" onSubmit={event => {
      event.preventDefault();
      const count = Number(new FormData(event.currentTarget).get("requestUnits"));
      const key = requestId ?? crypto.randomUUID();
      setRequestId(key);
      void onDeferred(count, key);
    }}>
      <label className="trade-number">{deferred.mode === "PREORDER" ? "Preorder units" : "Backorder units"} for {item.sku}
        <input type="number" name="requestUnits" min={deferredMinimum} max={deferred.maximum} defaultValue={deferredMinimum} required onChange={() => setRequestId(undefined)} />
      </label><button type="submit" disabled={disabled}>Request {deferred.mode.toLowerCase()}</button>
      <small>Expected availability {deferred.availableOn}. Review pricing and payment when the request is ready.</small>
    </form>}
  </li>;
}

function CompanyCatalog({ company, locationId, onOrder, onDeferred }: { company: BuyerCompany; locationId: string; onOrder: (purchase: TradePurchase) => void; onDeferred: (request: TradeStockRequest) => void }) {
  const [catalog, setCatalog] = useState<Catalog>();
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const [bag, setBag] = useState<BagLine[]>([]);
  const [kits, setKits] = useState<TradeCatalogKit[]>([]);
  const [bagKits, setBagKits] = useState<BagKit[]>([]);
  const [quote, setQuote] = useState<TradeQuote>();
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const load = async () => {
      const params = new URLSearchParams({ companyId: company.id, locationId, q: search, page: String(page) });
      try {
        const data = await commerceApi<Catalog>(`${accountTradePath}/catalog?${params}`, { signal: controller.signal });
        if (!controller.signal.aborted) setCatalog(data);
      } catch (reason) { if (!controller.signal.aborted) { setCatalog(undefined); setError(tradeError(reason)); } }
      finally { if (!controller.signal.aborted) setLoading(false); }
    };
    void load();
    return () => controller.abort();
  }, [company.id, locationId, search, page, revision]);
  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({ companyId: company.id, locationId });
    void commerceApi<TradeCatalogKit[]>(`${accountTradePath}/kits?${params}`, { signal: controller.signal }).then(result => {
      if (!controller.signal.aborted) setKits(result);
    }).catch(reason => { if (!controller.signal.aborted) setError(tradeError(reason)); });
    return () => controller.abort();
  }, [company.id, locationId, revision]);
  const orderInput = { companyId: company.id, locationId, lines: bag.map(line => ({ variantId: line.item.variantId, quantity: line.quantity })),
    kits: bagKits.map(({ kit, quantity }) => ({ kitId: kit.id, quantity })) };
  const hasBag = bag.length > 0 || bagKits.length > 0;
  const clearReview = () => { setQuote(undefined); setMessage(""); setError(""); };
  const limitError = () => setError("Use up to 30 product options and 2,500 units, with at most 1,000 units per option including kit components.");
  const changeBag = (item: TradeItem, quantity: number) => {
    if (inFlight.current) return;
    clearReview();
    const next = bag.filter(line => line.item.variantId !== item.variantId);
    if (quantity) next.push({ item, quantity });
    if (!withinBagLimits(next, bagKits)) { limitError(); return; }
    setBag(next);
  };
  const changeKit = (kit: TradeCatalogKit, quantity: number) => {
    if (inFlight.current) return;
    clearReview();
    const next = bagKits.filter(line => line.kit.id !== kit.id);
    if (quantity) next.push({ kit, quantity });
    if (next.length > 15) { setError("Use up to 15 different kits per purchase."); return; }
    if (!withinBagLimits(bag, next)) { limitError(); return; }
    setBagKits(next);
  };
  const act = async (handler: () => Promise<void>) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true); setError(""); setMessage("");
    try { await handler(); }
    catch (reason) {
      if (reason instanceof CommerceApiError && ["TRADE_QUOTE_CHANGED", "TRADE_LINE_UNAVAILABLE", "TRADE_INSUFFICIENT_STOCK", "TRADE_MINIMUM_QUANTITY", "TRADE_KIT_UNAVAILABLE"].includes(reason.code)) {
        setQuote(undefined); setRevision(value => value + 1);
      }
      setError(tradeError(reason));
    } finally { inFlight.current = false; setBusy(false); }
  };
  return <div className="trade-workspace">
    <section className="trade-block" aria-label="Private catalog">
      <h2>Private catalog</h2>
      <p>{company.customerGroup} · Net {company.netDays} terms</p>
      <form className="trade-form" onSubmit={event => {
        event.preventDefault();
        const value = String(new FormData(event.currentTarget).get("search") ?? "").trim();
        if (value !== search || page !== 1) { setLoading(true); setError(""); setPage(1); setSearch(value); }
      }}><label>Find a product or SKU<input name="search" maxLength={80} /></label><button disabled={busy || loading}>Search</button></form>
      {loading && <p role="status">Loading catalog…</p>}
      {!loading && catalog?.items.length === 0 && <p>No wholesale products match this location and search.</p>}
      {!loading && <ul className="trade-list">{catalog?.items.map(item => <CatalogItem key={item.variantId} item={item}
        quantity={bag.find(line => line.item.variantId === item.variantId)?.quantity ?? 0} disabled={busy} onQuantity={quantity => changeBag(item, quantity)}
        onDeferred={(quantity, requestId) => act(async () => {
          const { request } = await saveTrade<{ request: TradeStockRequest }>(`${accountTradePath}/stock-requests`, "POST", { companyId: company.id, locationId, variantId: item.variantId, quantity, requestId });
          onDeferred({ ...request, availableOn: item.deferred?.availableOn });
          setMessage(`${request.mode === "PREORDER" ? "Preorder" : "Backorder"} request saved. Find it under Stock requests.`);
        })} />)}</ul>}
      {catalog && catalog.pages > 1 && <div className="trade-actions">
        <button type="button" disabled={busy || loading || page <= 1} onClick={() => { setLoading(true); setPage(page - 1); }}>Previous</button>
        <span>Page {catalog.page} of {catalog.pages}</span>
        <button type="button" disabled={busy || loading || page >= catalog.pages} onClick={() => { setLoading(true); setPage(page + 1); }}>Next</button>
      </div>}
    </section>
    {kits.length > 0 && <section className="trade-block" aria-label="Wholesale kits">
      <h2>Product kits</h2>
      <ul className="trade-list">{kits.map(kit => <CatalogKit key={kit.id} kit={kit} quantity={bagKits.find(line => line.kit.id === kit.id)?.quantity ?? 0}
        disabled={busy} onQuantity={quantity => changeKit(kit, quantity)} />)}</ul>
    </section>}
    <section className="trade-block" aria-label="Current purchase">
      <h2>Current purchase</h2>
      {message && <p role="status">{message}</p>}
      {error && <p role="alert">{error}</p>}
      {!hasBag && <p>Add items from the private catalog to begin.</p>}
      <ul className="trade-list">{bag.map(({ item, quantity }) => <li className="trade-line" key={item.variantId}>
        <span>{item.name} · {item.sku} · {quantity} units</span>
        <button type="button" disabled={busy} onClick={() => changeBag(item, 0)}>Remove {item.sku}</button>
      </li>)}{bagKits.map(({ kit, quantity }) => <li className="trade-line" key={kit.id}>
        <span>{kit.name} · {quantity} kits</span><button type="button" disabled={busy} onClick={() => changeKit(kit, 0)}>Remove {kit.name}</button>
      </li>)}</ul>
      {hasBag && <button type="button" className="trade-primary" disabled={busy} onClick={() => void act(async () => {
        setQuote(undefined);
        setQuote(await saveTrade<TradeQuote>(`${accountTradePath}/quote`, "POST", orderInput));
      })}>Review purchase totals</button>}
      {quote && <div className="trade-block">
        <h3>Quote for {quote.companyName} · {quote.locationLabel}</h3>
        {quote.kits.map(kit => <p key={kit.kitId}>{kit.quantity} × {kit.name}. The items below include its components.</p>)}
        <ul className="trade-list">{quote.lines.map(line => <li className="trade-line" key={line.variantId}><span>{line.quantity} × {line.name} · {line.sku}</span><span>{tradeMoney(line.priceMinor)} per unit</span></li>)}</ul>
        <dl className="trade-list">
          <div className="trade-line"><dt>Subtotal</dt><dd>{tradeMoney(quote.subtotalMinor)}</dd></div>
          <div className="trade-line"><dt>Delivery · {quote.deliveryLabel}</dt><dd>{tradeMoney(quote.shippingMinor)}</dd></div>
          <div className="trade-line"><dt>Additional tax</dt><dd>{tradeMoney(quote.taxMinor)}</dd></div>
          <div className="trade-line"><dt>Total</dt><dd><strong>{tradeMoney(quote.totalMinor)}</strong></dd></div>
        </dl>
        <p>Net {quote.netDays} · Due {quote.dueDate}. Keep your purchase order number to arrange bank payment with pikaanghana.</p>
        <form className="trade-form" onSubmit={event => {
          event.preventDefault();
          const poNumber = String(new FormData(event.currentTarget).get("po") ?? "").trim();
          void act(async () => {
            const { purchase } = await saveTrade<{ purchase: TradePurchase }>(`${accountTradePath}/orders`, "POST", { quote: orderInput, fingerprint: quote.fingerprint, poNumber });
            onOrder(purchase); setBag([]); setBagKits([]); setQuote(undefined); setRevision(value => value + 1);
            setMessage(`Purchase order ${purchase.poNumber} placed as ${purchase.orderNumber}.`);
          });
        }}><label>Purchase order number<input name="po" autoComplete="off" minLength={2} maxLength={32} required /></label>
          <button type="submit" className="trade-primary" disabled={busy}>Place purchase order</button></form>
      </div>}
    </section>
  </div>;
}

function StockRequestRow({ request, canConvert, onUpdate, onOrder }: { request: TradeStockRequest; canConvert: boolean;
  onUpdate: (request: TradeStockRequest) => void; onOrder: (purchase: TradePurchase) => void;
}) {
  const [quote, setQuote] = useState<TradeQuote>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const input = { companyId: request.companyId, locationId: request.locationId, lines: [{ variantId: request.variantId, quantity: request.quantity }], requestId: request.id };
  const run = async (action: () => Promise<void>) => {
    if (busy) return;
    setBusy(true); setError(""); setMessage("");
    try { await action(); }
    catch (reason) { setQuote(undefined); setError(tradeError(reason)); }
    finally { setBusy(false); }
  };
  return <li className="trade-block">
    <strong>{request.productName} · {request.quantity} units</strong>
    <p>{request.sku} · {request.companyName} · {request.locationLabel}</p>
    <p>{request.mode.toLowerCase()} · {request.state.toLowerCase()}{request.availableOn ? ` · Expected ${request.availableOn}` : ""}</p>
    {error && <p role="alert">{error}</p>}{message && <p role="status">{message}</p>}
    <div className="trade-actions">
      {request.state === "READY" && canConvert && <button type="button" disabled={busy} onClick={() => void run(async () => {
        setQuote(await saveTrade<TradeQuote>(`${accountTradePath}/quote`, "POST", input));
      })}>Review purchase</button>}
      {(request.state === "READY" || request.state === "QUEUED") && <button type="button" disabled={busy} onClick={() => void run(async () => {
        const updated = await saveTrade<TradeStockRequest>(`${accountTradePath}/stock-requests/${request.id}/cancel`, "POST", {});
        onUpdate(updated); setQuote(undefined); setMessage("Stock request cancelled.");
      })}>Cancel request</button>}
    </div>
    {quote && <div className="trade-block">
      <p>Items {tradeMoney(quote.subtotalMinor)} · Delivery {tradeMoney(quote.shippingMinor)} · Additional tax {tradeMoney(quote.taxMinor)}</p>
      <p><strong>Total {tradeMoney(quote.totalMinor)}</strong> · Net {quote.netDays} · Due {quote.dueDate}</p>
      <form className="trade-form" onSubmit={event => {
        event.preventDefault();
        const poNumber = String(new FormData(event.currentTarget).get("po") ?? "");
        void run(async () => {
          const { purchase } = await saveTrade<{ purchase: TradePurchase }>(`${accountTradePath}/orders`, "POST", { quote: input, fingerprint: quote.fingerprint, poNumber });
          onUpdate({ ...request, state: "ORDERED" }); onOrder(purchase); setQuote(undefined); setMessage(`Purchase order ${purchase.poNumber} placed.`);
        });
      }}><label>Purchase order number<input name="po" required minLength={2} maxLength={32} /></label><button className="trade-primary" disabled={busy}>Place purchase order</button></form>
    </div>}
  </li>;
}

function WholesalePage() {
  const [local, setLocal] = useState<boolean>();
  const [workspace, setWorkspace] = useState<Workspace>();
  const [error, setError] = useState("");
  const [signIn, setSignIn] = useState(false);
  const [selection, setSelection] = useState({ companyId: "", locationId: "" });
  useEffect(() => { setLocal(localCampaignHost()); }, []);
  useEffect(() => {
    if (!local) return;
    const controller = new AbortController();
    const expired = () => { controller.abort(); setWorkspace(undefined); setSignIn(true); };
    window.addEventListener(sessionExpiredEvent, expired);
    void commerceApi<Workspace>(accountTradePath, { signal: controller.signal }).then(data => {
      if (!controller.signal.aborted) setWorkspace(data);
    }).catch(reason => {
      if (controller.signal.aborted) return;
      if (reason instanceof CommerceApiError && [401, 403].includes(reason.status)) setSignIn(true);
      else setError(tradeError(reason));
    });
    return () => { controller.abort(); window.removeEventListener(sessionExpiredEvent, expired); };
  }, [local]);
  const company = workspace?.companies.find(row => row.id === selection.companyId) ?? workspace?.companies[0];
  const location = company?.locations.find(row => row.id === selection.locationId) ?? company?.locations[0];
  const recordOrder = (purchase: TradePurchase) => setWorkspace(current => current && { ...current, purchases: [purchase, ...current.purchases.filter(row => row.orderId !== purchase.orderId)] });
  const recordDeferred = (request: TradeStockRequest) => setWorkspace(current => current && { ...current, deferred: [request, ...current.deferred.filter(row => row.id !== request.id)] });
  return <main className="trade-page trade-workspace">
    <header><h1>Wholesale account</h1><Link to="/account">My account</Link></header>
    {local === false && <p>Wholesale ordering is available in the local preview.</p>}
    {(local === undefined || local && !workspace && !signIn && !error) && <p role="status">Loading wholesale account…</p>}
    {signIn && <p><Link to="/login" className="trade-link">Sign in with a customer account</Link></p>}
    {error && <p role="alert">{error}</p>}
    {workspace && <>
      {!company ? <p>Ask pikaanghana to grant your account access to a wholesale company.</p> :
        <div className="trade-workspace">
          <section className="trade-block" aria-label="Wholesale company and delivery location">
            <div className="trade-form">
              <label>Company<select value={company.id} onChange={event => setSelection({ companyId: event.target.value, locationId: "" })}>
                {workspace.companies.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
              </select></label>
              <label>Delivery location<select value={location?.id ?? ""} onChange={event => setSelection({ companyId: company.id, locationId: event.target.value })}>
                {!company.locations.length && <option value="">No active locations</option>}
                {company.locations.map(row => <option key={row.id} value={row.id}>{row.label} · {row.city}</option>)}
              </select></label>
            </div>
            <small>Your current purchase resets when you change company or location.</small>
          </section>
          {location && <CompanyCatalog key={`${company.id}:${location.id}`} company={company} locationId={location.id} onOrder={recordOrder} onDeferred={recordDeferred} />}
        </div>}
      {workspace.deferred.length > 0 && <section className="trade-block" aria-label="Stock requests">
        <h2>Stock requests</h2><ul className="trade-list">{workspace.deferred.map(request => <StockRequestRow key={request.id} request={request}
          canConvert={workspace.companies.some(row => row.id === request.companyId && row.locations.some(site => site.id === request.locationId))}
          onUpdate={recordDeferred} onOrder={recordOrder} />)}</ul>
      </section>}
      <PurchaseHistory purchases={workspace.purchases} onCancel={purchase => {
        setWorkspace(current => current && { ...current, purchases: current.purchases.map(row => row.orderId === purchase.orderId
          ? { ...row, orderStatus: "CANCELLED", paymentStatus: "CANCELLED" } : row) });
      }} />
    </>}
  </main>;
}

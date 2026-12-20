import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, Archive, Plus, Save, TicketPercent } from "lucide-react";
import { toast } from "sonner";
import { commerceApi } from "../../lib/commerce-api";
import { CouponPerformance } from "./CouponPerformance";

type CouponType = "PERCENTAGE" | "FIXED_AMOUNT" | "FREE_SHIPPING" | "BUY_X_GET_Y";
type ProductScope = "ALL_PRODUCTS" | "SELECTED_PRODUCTS" | "SELECTED_COLLECTIONS";
type Coupon = {
  code: string; type: CouponType; value: number; minimumSpend: number; minimumQuantity?: number; maximumDiscount?: number;
  startsAt: number | string; endsAt: number | string; enabled: boolean; usageLimit?: number;
  perUserLimit: number; used: number; appliesTo?: ProductScope; productIds?: string[]; collectionIds?: string[];
  customerTags?: string[]; customerIds?: string[]; firstOrderOnly?: boolean; combinesWithOnlineOffer?: boolean;
  buyQuantity?: number; rewardQuantity?: number; rewardCycleLimit?: number;
};
type FormState = {
  code: string; type: CouponType; value: string; minimumSpend: string; minimumQuantity: string; maximumDiscount: string;
  startsAt: string; endsAt: string; enabled: boolean; usageLimit: string; perUserLimit: string;
  appliesTo: ProductScope; productIds: string[]; collectionIds: string[]; customerTags: string; customerIds: string[];
  firstOrderOnly: boolean; combinesWithOnlineOffer: boolean;
  buyQuantity: string; rewardQuantity: string; rewardCycleLimit: string;
};
type ProductOption = { id: string; name: string; status: string };
type CollectionOption = { id: string; title: string; status: string };
type CustomerOption = { id: string; name: string; email: string; accountStatus: string };
type ProductPage = { items: ProductOption[]; pagination: { totalPages: number } };
const localDate = (value: number | string) => {
  const date = new Date(value), offset = date.getTimezoneOffset() * 60000;
  return new Date(date.getTime() - offset).toISOString().slice(0, 16);
};
const fresh = (): FormState => ({ code: "", type: "PERCENTAGE", value: "10", minimumSpend: "0", minimumQuantity: "", maximumDiscount: "", startsAt: localDate(Date.now()), endsAt: localDate(Date.now() + 30 * 86400000), enabled: true, usageLimit: "", perUserLimit: "1", appliesTo: "ALL_PRODUCTS", productIds: [], collectionIds: [], customerIds: [], customerTags: "", firstOrderOnly: false, combinesWithOnlineOffer: true, buyQuantity: "2", rewardQuantity: "1", rewardCycleLimit: "" });
const statusOf = (coupon: Coupon) => !coupon.enabled ? "Paused" : new Date(coupon.startsAt) > new Date() ? "Scheduled" : new Date(coupon.endsAt) < new Date() ? "Expired" : "Active";
const couponLabel = (coupon: Coupon) => {
  switch (coupon.type) {
    case "BUY_X_GET_Y": return `Buy ${coupon.buyQuantity}, get ${coupon.rewardQuantity} at ${coupon.value}% off`;
    case "PERCENTAGE": return `${coupon.value}% off`;
    case "FIXED_AMOUNT": return `₹${coupon.value} off`;
    case "FREE_SHIPPING": return "Free shipping";
  }
};

export function AdminCouponsWorkspace() {
  const [items, setItems] = useState<Coupon[]>([]), [form, setForm] = useState<FormState>(fresh);
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const [listLoading, setListLoading] = useState(true);
  const mutation = useRef(false), loadVersion = useRef(0);
  const [products, setProducts] = useState<ProductOption[]>([]), [productSearch, setProductSearch] = useState("");
  const [productsLoading, setProductsLoading] = useState(true), [productsError, setProductsError] = useState("");
  const [editingCode, setEditingCode] = useState("");
  const [collections, setCollections] = useState<CollectionOption[]>([]);
  const [collectionError, setCollectionError] = useState("");
  const [customerSearch, setCustomerSearch] = useState("");
  const [customerResults, setCustomerResults] = useState<CustomerOption[]>([]);
  const [customerNames, setCustomerNames] = useState<Record<string, string>>({});
  const [customerError, setCustomerError] = useState("");
  const [batchOpen, setBatchOpen] = useState(false);
  const [batchPrefix, setBatchPrefix] = useState("");
  const [batchCount, setBatchCount] = useState("10");
  const [batchCodes, setBatchCodes] = useState<string[]>([]);
  const batchAttempt = useRef<{ signature: string; requestId: string } | null>(null);
  const editing = !!editingCode;
  const load = useCallback(async () => {
    const version = ++loadVersion.current;
    setListLoading(true);
    try { const coupons = await commerceApi<Coupon[]>("/api/v1/admin/coupons"); if (version === loadVersion.current) { setItems(coupons); setError(""); } }
    catch (reason) { if (version === loadVersion.current) setError(reason instanceof Error ? reason.message : "Coupons could not be loaded"); }
    finally { if (version === loadVersion.current) setListLoading(false); }
  }, []);
  useEffect(() => {
    if (form.appliesTo !== "SELECTED_COLLECTIONS") return;
    let cancelled = false;
    void commerceApi<{ items: CollectionOption[] }>("/api/v1/admin/collections").then(result => {
      if (!cancelled) { setCollections(result.items); setCollectionError(""); }
    }).catch(reason => {
      if (!cancelled) setCollectionError(reason instanceof Error ? reason.message : "Collections could not be loaded.");
    });
    return () => { cancelled = true; };
  }, [form.appliesTo]);
  useEffect(() => { void load(); return () => { loadVersion.current += 1; }; }, [load]);
  useEffect(() => {
    let cancelled = false;
    const loadProducts = async () => {
      try {
        const options: ProductOption[] = [];
        let page = 1, totalPages = 1;
        do {
          const result = await commerceApi<ProductPage>(`/api/v1/admin/products?status=ALL&sortBy=name&sortOrder=asc&limit=100&page=${page}`);
          options.push(...result.items);
          totalPages = result.pagination.totalPages;
          page++;
        } while (page <= totalPages && !cancelled);
        if (!cancelled) setProducts(options);
      } catch (reason) {
        if (!cancelled) setProductsError(reason instanceof Error ? reason.message : "Products could not be loaded. Reload this page to try again.");
      } finally { if (!cancelled) setProductsLoading(false); }
    };
    void loadProducts();
    return () => { cancelled = true; };
  }, []);
  const visibleProducts = useMemo(() => products.filter(product => product.name.toLowerCase().includes(productSearch.trim().toLowerCase())), [products, productSearch]);
  const missingSelections = form.productIds.filter(id => !products.some(product => product.id === id));
  const field = <K extends keyof FormState>(key: K, value: FormState[K]) => setForm(current => ({ ...current, [key]: value }));
  const toggleProduct = (id: string) => setForm(current => ({ ...current, productIds: current.productIds.includes(id) ? current.productIds.filter(value => value !== id) : [...current.productIds, id] }));
  const toggleCollection = (id: string) => setForm(current => ({ ...current, collectionIds: current.collectionIds.includes(id) ? current.collectionIds.filter(value => value !== id) : [...current.collectionIds, id] }));
  const toggleCustomer = (id: string) => setForm(current => ({ ...current, customerIds: current.customerIds.includes(id) ? current.customerIds.filter(value => value !== id) : [...current.customerIds, id] }));
  const findCustomers = async () => {
    if (customerSearch.trim().length < 2) return;
    setCustomerError("");
    try {
      const result = await commerceApi<{ items: CustomerOption[] }>(`/api/v1/admin/customers?${new URLSearchParams({ search: customerSearch.trim(), status: "ACTIVE", limit: "20" })}`);
      setCustomerResults(result.items);
      setCustomerNames(current => ({ ...current, ...Object.fromEntries(result.items.map(customer => [customer.id, customer.name])) }));
    } catch (reason) { setCustomerError(reason instanceof Error ? reason.message : "Customer search could not be loaded."); }
  };
  const edit = (coupon: Coupon) => {
    setProductSearch(""); setError(""); setEditingCode(coupon.code);
    setForm({ code: coupon.code, type: coupon.type, value: String(coupon.value), minimumSpend: String(coupon.minimumSpend), minimumQuantity: coupon.minimumQuantity ? String(coupon.minimumQuantity) : "", maximumDiscount: coupon.maximumDiscount === undefined ? "" : String(coupon.maximumDiscount), startsAt: localDate(coupon.startsAt), endsAt: localDate(coupon.endsAt), enabled: coupon.enabled, usageLimit: coupon.usageLimit === undefined ? "" : String(coupon.usageLimit), perUserLimit: String(coupon.perUserLimit || 1), appliesTo: coupon.appliesTo || "ALL_PRODUCTS", productIds: coupon.productIds || [],
      collectionIds: coupon.collectionIds || [], customerTags: (coupon.customerTags || []).join(", "), customerIds: coupon.customerIds || [],
      firstOrderOnly: coupon.firstOrderOnly ?? false, combinesWithOnlineOffer: coupon.combinesWithOnlineOffer ?? true,
      buyQuantity: String(coupon.buyQuantity ?? 2), rewardQuantity: String(coupon.rewardQuantity ?? 1), rewardCycleLimit: coupon.rewardCycleLimit?.toString() ?? "",
    });
  };
  const formRule = () => ({
    type: form.type, value: form.type === "FREE_SHIPPING" ? 0 : Number(form.value), minimumSpend: Number(form.minimumSpend), minimumQuantity: Number(form.minimumQuantity),
    maximumDiscount: form.maximumDiscount ? Number(form.maximumDiscount) : undefined, startsAt: new Date(form.startsAt).toISOString(), endsAt: new Date(form.endsAt).toISOString(),
    enabled: form.enabled, usageLimit: form.usageLimit ? Number(form.usageLimit) : undefined, perUserLimit: Number(form.perUserLimit), appliesTo: form.appliesTo,
    productIds: form.appliesTo === "SELECTED_PRODUCTS" ? form.productIds : [], collectionIds: form.appliesTo === "SELECTED_COLLECTIONS" ? form.collectionIds : [],
    customerIds: form.customerIds, customerTags: form.customerTags.split(",").map(tag => tag.trim()).filter(Boolean),
    firstOrderOnly: form.firstOrderOnly, combinesWithOnlineOffer: form.combinesWithOnlineOffer,
    ...(form.type === "BUY_X_GET_Y" && { buyQuantity: Number(form.buyQuantity), rewardQuantity: Number(form.rewardQuantity), rewardCycleLimit: form.rewardCycleLimit ? Number(form.rewardCycleLimit) : undefined }),
  });
  const issueBatch = async () => {
    if (mutation.current) return;
    mutation.current = true; setBusy(true); setError(""); setBatchCodes([]);
    try {
      const input = { prefix: batchPrefix.trim().toUpperCase(), count: Number(batchCount), rule: formRule() };
      const signature = JSON.stringify(input);
      if (!batchAttempt.current || batchAttempt.current.signature !== signature) batchAttempt.current = { signature, requestId: crypto.randomUUID() };
      const response = await commerceApi<{ codes: string[] }>("/api/v1/admin/coupons/bulk", { method: "POST", body: JSON.stringify({ ...input, requestId: batchAttempt.current.requestId }) });
      batchAttempt.current = null; setBatchCodes(response.codes); await load();
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Coupon batch could not be issued."); }
    finally { mutation.current = false; setBusy(false); }
  };
  const save = async () => {
    if (mutation.current) return;
    if (!editing && items.some(item => item.code === form.code.trim().toUpperCase())) { setError("This code already exists. Choose it from All coupons to edit."); return; }
    if (form.appliesTo === "SELECTED_PRODUCTS" && !form.productIds.length) { setError("Select at least one product."); return; }
    mutation.current = true; setBusy(true); setError("");
    try {
      const payload = { code: form.code.trim().toUpperCase(), ...formRule() };
      const saved = await commerceApi<Coupon>("/api/v1/admin/coupons", { method: "PUT", ...(!editing ? { headers: { "If-None-Match": "*" } } : {}), body: JSON.stringify(payload) });
      setItems(current => [saved, ...current.filter(item => item.code !== saved.code)]);
      toast.success(`Coupon ${payload.code} saved`); setForm(fresh()); setEditingCode(""); await load();
    } catch (reason) { const message = reason instanceof Error ? reason.message : "Coupon could not be saved"; setError(message); toast.error(message); }
    finally { mutation.current = false; setBusy(false); }
  };
  const archive = async (code: string) => {
    if (mutation.current) return;
    if (!window.confirm(`Pause coupon ${code}? Existing order history will be preserved.`)) return;
    mutation.current = true; setBusy(true); setError("");
    try {
      await commerceApi(`/api/v1/admin/coupons/${encodeURIComponent(code)}`, { method: "DELETE" });
      setItems(current => current.map(item => item.code === code ? { ...item, enabled: false } : item));
      toast.success(`${code} paused`); if (form.code === code) { setForm(fresh()); setEditingCode(""); } await load();
    } catch (reason) { const message = reason instanceof Error ? reason.message : "Coupon could not be paused"; setError(message); toast.error(message); }
    finally { mutation.current = false; setBusy(false); }
  };
  return <div className="coupon-admin">
    <div className="editor-top"><div><p className="portal-eyebrow">Discounts</p><h2>Coupons</h2><span>Create controlled offers that are revalidated securely at checkout.</span></div><button className="secondary" disabled={busy} onClick={() => { setForm(fresh()); setEditingCode(""); setProductSearch(""); setError(""); }}><Plus /> New coupon</button></div>
    {error && <p className="settings-error" role="alert"><AlertTriangle />{error}</p>}
    <div className="coupon-admin-grid">
      <form className="panel coupon-editor" onSubmit={event => { event.preventDefault(); void save(); }}>
        <div className="panel-head"><div><h2>{editing ? `Edit ${form.code}` : "Create coupon"}</h2><p>Codes are case-insensitive</p></div></div>
        <fieldset className="coupon-fields" disabled={busy} style={{ border: 0, margin: 0, padding: 0, minWidth: 0 }}>
          <label>Coupon code<input required minLength={3} maxLength={40} value={form.code} disabled={editing} placeholder="WELCOME10" onChange={event => field("code", event.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, ""))} /></label>
          <label>Discount type<select value={form.type} onChange={event => field("type", event.target.value as CouponType)}><option value="PERCENTAGE">Percentage</option><option value="FIXED_AMOUNT">Fixed amount</option><option value="FREE_SHIPPING">Free shipping</option><option value="BUY_X_GET_Y">Buy X Get Y</option></select></label>
          {form.type !== "FREE_SHIPPING" && <label>{form.type === "BUY_X_GET_Y" ? "Reward percentage off" : form.type === "PERCENTAGE" ? "Percentage" : "Amount (₹)"}<input required type="number" min={form.type === "BUY_X_GET_Y" ? "0.01" : "0"} max={form.type === "FIXED_AMOUNT" ? 10000000 : 100} step="0.01" value={form.value} onChange={event => field("value", event.target.value)} /></label>}
          {form.type === "BUY_X_GET_Y" && <>
            <label>Units to buy<input required type="number" min="1" max="100" step="1" value={form.buyQuantity} onChange={event => field("buyQuantity", event.target.value)} /></label>
            <label>Reward units<input required type="number" min="1" max="100" step="1" value={form.rewardQuantity} onChange={event => field("rewardQuantity", event.target.value)} /></label>
            <label>Maximum reward groups per order<input type="number" min="1" max="100" step="1" placeholder="No limit" value={form.rewardCycleLimit} onChange={event => field("rewardCycleLimit", event.target.value)} /></label>
            <p>Customers add the purchase and reward units to their bag. The cheapest eligible units receive the reward.</p>
          </>}
          <label>Minimum eligible spend (₹)<input required type="number" min="0" step="0.01" value={form.minimumSpend} onChange={event => field("minimumSpend", event.target.value)} /></label>
          <label>Minimum eligible items<input type="number" min="0" max="2000" step="1" placeholder="No minimum" value={form.minimumQuantity} onChange={event => field("minimumQuantity", event.target.value)} /></label>
          {(form.type === "PERCENTAGE" || form.type === "BUY_X_GET_Y") && <label>Maximum discount (₹)<input type="number" min="0.01" step="0.01" placeholder="No cap" value={form.maximumDiscount} onChange={event => field("maximumDiscount", event.target.value)} /></label>}
          <label>Starts at<input required type="datetime-local" value={form.startsAt} onChange={event => field("startsAt", event.target.value)} /></label>
          <label>Ends at<input required type="datetime-local" value={form.endsAt} onChange={event => field("endsAt", event.target.value)} /></label>
          <label>Total usage limit<input type="number" min="1" placeholder="Unlimited" value={form.usageLimit} onChange={event => field("usageLimit", event.target.value)} /></label>
          <label>Uses per signed-in account<input required type="number" min="1" max="100" value={form.perUserLimit} onChange={event => field("perUserLimit", event.target.value)} /></label>
          <label className="coupon-scope-field">Applies to<select value={form.appliesTo} onChange={event => field("appliesTo", event.target.value as ProductScope)}><option value="ALL_PRODUCTS">All products</option><option value="SELECTED_PRODUCTS">Selected products</option><option value="SELECTED_COLLECTIONS">Selected collections</option></select></label>
          {form.appliesTo === "SELECTED_PRODUCTS" && <fieldset className="coupon-product-picker">
            <legend>Choose eligible products</legend>
            <p>All sizes and colours of the selected garments count toward the minimum spend and item quantity.</p>
            <label>Search products<input type="search" value={productSearch} onChange={event => setProductSearch(event.target.value)} placeholder="Search by product name" /></label>
            <div className="coupon-selection-count"><span>{form.productIds.length} selected</span><button type="button" disabled={!form.productIds.length} onClick={() => field("productIds", [])}>Clear selection</button></div>
            {productsLoading ? <p role="status">Loading products…</p> : productsError ? <p role="alert">{productsError}</p> : <div className="coupon-product-options">
              {visibleProducts.map(product => <label key={product.id}><input type="checkbox" checked={form.productIds.includes(product.id)} disabled={!form.productIds.includes(product.id) && form.productIds.length >= 500} onChange={() => toggleProduct(product.id)} /><span>{product.name}{product.status !== "ACTIVE" && <small>{product.status.toLowerCase()}</small>}</span></label>)}
              {!visibleProducts.length && <p>No matching products.</p>}
              {missingSelections.map(id => <label key={id}><input type="checkbox" checked onChange={() => toggleProduct(id)} /><span>Unavailable product — uncheck to remove</span></label>)}
            </div>}
            {form.type === "FREE_SHIPPING" && <p>Free shipping applies to the order when the eligible items meet the coupon requirements.</p>}
          </fieldset>}
          {form.appliesTo === "SELECTED_COLLECTIONS" && <fieldset className="coupon-product-picker">
            <legend>Choose eligible collections</legend>
            <p>Only products in the selected collections while they are published receive this discount.</p>
            {collectionError && <p role="alert">{collectionError}</p>}
            <div className="coupon-product-options">
              {collections.map(collection => <label key={collection.id}><input type="checkbox" checked={form.collectionIds.includes(collection.id)}
                disabled={!form.collectionIds.includes(collection.id) && form.collectionIds.length >= 50}
                onChange={() => toggleCollection(collection.id)} /><span>{collection.title}{collection.status !== "ACTIVE" && <small>{collection.status.toLowerCase()}</small>}</span></label>)}
              {form.collectionIds.filter(id => !collections.some(item => item.id === id)).map(id =>
                <label key={id}><input type="checkbox" checked onChange={() => toggleCollection(id)} /><span>Additional collection · {id}</span></label>)}
              {!collections.length && !collectionError && <p>No collections available.</p>}
            </div>
          </fieldset>}
          <fieldset className="coupon-product-picker">
            <legend>Customer eligibility</legend>
            <p>Leave both account and tag lists empty to allow any customer. A targeted coupon matches a selected account or a customer tag.</p>
            <label>Customer tags<input maxLength={1640} value={form.customerTags} placeholder="VIP, Returning" onChange={event => field("customerTags", event.target.value)} /></label>
            <label>Find customer accounts<input type="search" maxLength={120} value={customerSearch} onChange={event => setCustomerSearch(event.target.value)}
              onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); void findCustomers(); } }} /></label>
            <button className="secondary" type="button" disabled={customerSearch.trim().length < 2} onClick={() => void findCustomers()}>Search customers</button>
            {customerError && <p role="alert">{customerError}</p>}
            <div className="coupon-product-options">
              {customerResults.map(customer => <label key={customer.id}><input type="checkbox" checked={form.customerIds.includes(customer.id)}
                disabled={!form.customerIds.includes(customer.id) && form.customerIds.length >= 200}
                onChange={() => toggleCustomer(customer.id)} /><span>{customer.name} <small>{customer.email}</small></span></label>)}
              {form.customerIds.filter(id => !customerResults.some(customer => customer.id === id)).map(id =>
                <label key={id}><input type="checkbox" checked onChange={() => toggleCustomer(id)} /><span>{customerNames[id] || id}</span></label>)}
            </div>
            <label className="coupon-switch"><input type="checkbox" checked={form.firstOrderOnly} onChange={event => field("firstOrderOnly", event.target.checked)} /> First order for a signed-in customer only</label>
          </fieldset>
          <label className="coupon-switch"><input type="checkbox" checked={form.combinesWithOnlineOffer} onChange={event => field("combinesWithOnlineOffer", event.target.checked)} /> Combine with the online payment offer</label>
          <label className="coupon-switch"><input type="checkbox" checked={form.enabled} onChange={event => field("enabled", event.target.checked)} /> Coupon enabled</label>
        </fieldset>
        <button className="primary coupon-save" disabled={busy || form.code.length < 3 || (form.appliesTo === "SELECTED_PRODUCTS" && (!form.productIds.length || productsLoading || !!productsError || !!missingSelections.length)) ||
          (form.appliesTo === "SELECTED_COLLECTIONS" && !form.collectionIds.length)}><Save />{busy ? "Saving…" : "Save coupon"}</button>
        <button className="secondary" type="button" aria-expanded={batchOpen} disabled={busy} onClick={() => setBatchOpen(value => !value)}>Issue multiple codes</button>
        {batchOpen && <fieldset className="coupon-product-picker" disabled={busy}>
          <legend>Coupon batch</legend>
          <p>Apply the rules above to every generated code. Individual code text is generated automatically.</p>
          <label>Code prefix<input maxLength={21} value={batchPrefix} onChange={event => setBatchPrefix(event.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, ""))} /></label>
          <label>Number of codes<input type="number" min="1" max="100" step="1" value={batchCount} onChange={event => setBatchCount(event.target.value)} /></label>
          <button className="primary" type="button" disabled={batchPrefix.length < 2 || !batchCount || Number(batchCount) < 1 || Number(batchCount) > 100}
            onClick={() => void issueBatch()}>Generate codes</button>
          {batchCodes.length > 0 && <label>{batchCodes.length} issued codes<textarea value={batchCodes.join("\n")} rows={5} readOnly /></label>}
        </fieldset>}
      </form>
      <section className="panel coupon-list" aria-busy={listLoading}><div className="panel-head"><div><h2>All coupons</h2><p>{listLoading ? "Loading coupons…" : `${items.length} configured`}</p></div><button className="secondary" type="button" disabled={busy || listLoading} onClick={() => { void load(); }}>Refresh</button></div>
        {items.length === 0 ? <div className="module-empty"><TicketPercent /><h3>{listLoading ? "Loading coupons…" : "No coupons yet"}</h3><p>{listLoading ? "Fetching the latest offers." : "Create your first offer using the form."}</p></div> : items.map(coupon => <article key={coupon.code}>
          <div className="coupon-icon"><TicketPercent /></div><div><button className="coupon-edit" disabled={busy || listLoading} onClick={() => edit(coupon)}>{coupon.code}</button><span>{couponLabel(coupon)}</span><small>{coupon.appliesTo === "SELECTED_PRODUCTS" ? `${coupon.productIds?.length || 0} selected products` : coupon.appliesTo === "SELECTED_COLLECTIONS" ? `${coupon.collectionIds?.length || 0} selected collections` : "All products"}</small>{coupon.firstOrderOnly && <small>First order</small>}{Boolean(coupon.minimumQuantity) && <small>Minimum {coupon.minimumQuantity} eligible {coupon.minimumQuantity === 1 ? "item" : "items"}</small>}<small>{coupon.used}{coupon.usageLimit ? ` / ${coupon.usageLimit}` : ""} uses · {coupon.perUserLimit || 1} per account</small></div>
          <em className={`coupon-status ${statusOf(coupon).toLowerCase()}`}>{statusOf(coupon)}</em><button aria-label={`Pause coupon ${coupon.code}`} disabled={busy || listLoading || !coupon.enabled} onClick={() => void archive(coupon.code)}><Archive /></button>
        </article>)}
      </section>
    </div>
    <CouponPerformance />
  </div>;
}

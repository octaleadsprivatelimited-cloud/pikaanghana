import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { commerceApi } from "@/lib/commerce-api";
import { refreshLocalMarkets } from "@/lib/local-markets";
import { localJournalAvailable } from "@/lib/content-page";
import { marketCountries, marketCurrencies, marketPaths, marketPreviewHost, type AdminMarket, type MarketCountry, type MarketWorkspace } from "../../../commerce-api/src/local-market-contract";
import { storefrontLanguages } from "../../../commerce-api/src/local-translation-contract";

const defaultForm: AdminMarket = { country: "IN", name: "", language: "en", currency: "INR", enabled: false };
type MarketProduct = { id: string; name: string };
export function AdminLocalMarkets() {
  const [open, setOpen] = useState(false);
  const [local, setLocal] = useState(false);
  const [book, setBook] = useState<MarketWorkspace>();
  const [form, setForm] = useState<AdminMarket>(defaultForm);
  const [editing, setEditing] = useState(false);
  const [alert, setAlert] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [couponCode, setCouponCode] = useState("");
  const [productSearch, setProductSearch] = useState("");
  const [productOptions, setProductOptions] = useState<MarketProduct[]>([]);
  const [selectedNames, setSelectedNames] = useState<Record<string, string>>({});
  const [productError, setProductError] = useState("");
  const selectedIds = form.hiddenProductIds?.join(",");
  useEffect(() => setLocal(localJournalAvailable()), []);
  useEffect(() => {
    if (!local || !open) return;
    let active = true;
    void commerceApi<MarketWorkspace>(marketPaths.admin).then(value => {
      if (active) setBook(value);
    }).catch(error => { if (active) setAlert(error instanceof Error ? error.message : "Markets could not be loaded."); });
    return () => { active = false; };
  }, [local, open]);
  useEffect(() => {
    if (!local || !open || !selectedIds) return;
    const controller = new AbortController();
    void commerceApi<MarketProduct[]>(`${marketPaths.productSearch}?ids=${encodeURIComponent(selectedIds)}`, { signal: controller.signal })
      .then(rows => { if (!controller.signal.aborted) setSelectedNames(Object.fromEntries(rows.map(row => [row.id, row.name]))); })
      .catch(() => {});
    return () => controller.abort();
  }, [local, open, selectedIds]);
  useEffect(() => {
    if (!local || !open || productSearch.trim().length < 2) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void commerceApi<MarketProduct[]>(`${marketPaths.productSearch}?q=${encodeURIComponent(productSearch.trim())}`, { signal: controller.signal })
        .then(rows => { if (!controller.signal.aborted) setProductOptions(rows); })
        .catch(() => { if (!controller.signal.aborted) setProductError("Product search is unavailable. Try again."); });
    }, 280);
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [local, open, productSearch]);
  if (!local) return null;
  const available = Object.keys(marketCountries).filter(key => !book?.markets.some(item => item.country === key));
  const country = editing || available.includes(form.country) ? form.country : available[0] as MarketCountry | undefined;

  function edit(next: AdminMarket, update: boolean) {
    setEditing(update); setForm(next); setAlert(""); setNotice(""); setCouponCode(""); setProductSearch(""); setProductOptions([]); setProductError("");
  }

  function addCoupon() {
    const code = couponCode.trim().toUpperCase();
    const assigned = form.exclusiveCouponCodes ?? [];
    if (!/^[A-Z0-9_-]{3,40}$/.test(code)) { setAlert("Enter an existing coupon code."); return; }
    if (assigned.includes(code)) { setAlert("This coupon is already assigned."); return; }
    setAlert(""); setCouponCode(""); setForm({ ...form, exclusiveCouponCodes: [...assigned, code] });
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!book || !country || busy) return;
    setBusy(true); setAlert(""); setNotice("");
    try {
      const result = await commerceApi<MarketWorkspace>(marketPaths.admin, { method: "PUT", body: JSON.stringify({
        revision: book.revision, action: editing ? "UPDATE" : "CREATE", market: { ...form, country },
      }) });
      setBook(result); setEditing(true); setForm(result.markets.find(row => row.country === country) ?? form);
      refreshLocalMarkets();
      setNotice("Market saved.");
    } catch (error) { setAlert(error instanceof Error ? error.message : "The market could not be saved."); }
    finally { setBusy(false); }
  }

  return <details className="panel admin-commerce-evidence" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>Local country markets</summary>
    <p>Create countries shoppers can select. Choose the content language and display currency for each profile.</p>
    {alert && <p role="alert">{alert}</p>}
    {notice && <p role="status">{notice}</p>}
    {!book && !alert && <p>Loading markets…</p>}
    {book && <><ul>{book.markets.map(market => <li key={market.country}>
        <button type="button" className="secondary" disabled={busy} onClick={() => edit(market, true)}>
        {market.name} · {marketCountries[market.country]} · {market.enabled ? "Enabled" : "Disabled"}
      </button>
    </li>)}</ul>
    {editing && !!available.length && <button type="button" className="secondary" disabled={busy} onClick={() => edit(defaultForm, false)}>Create another market</button>}
    {country && <form onSubmit={save}>
      <fieldset disabled={busy}>
        <legend>{editing ? "Edit market" : "Create market"}</legend>
        <label>Country<select value={country} disabled={editing} onChange={event => setForm({ ...form, country: event.target.value as MarketCountry })}>
          {(editing ? [country] : available).map(code => <option key={code} value={code}>{marketCountries[code as MarketCountry]}</option>)}
        </select></label>
        <label>Market name<input value={form.name} maxLength={64} minLength={2} required onChange={event => setForm({ ...form, name: event.target.value })} /></label>
        <label>Content language<select value={form.language} onChange={event => setForm({ ...form, language: event.target.value as AdminMarket["language"] })}>
          {Object.entries(storefrontLanguages).map(([code, name]) => <option key={code} value={code} lang={code}>{name}</option>)}
        </select></label>
        <label>Market display currency<select value={form.currency} onChange={event => setForm({ ...form, currency: event.target.value as AdminMarket["currency"] })}>
          {marketCurrencies.map(code => <option key={code}>{code}</option>)}
        </select></label>
        <label><input type="checkbox" checked={form.enabled} onChange={event => setForm({ ...form, enabled: event.target.checked })} /> Enable market for shoppers</label>
        <label>Find products to hide in this market<input type="search" maxLength={100} value={productSearch} onChange={event => {
          setProductOptions([]); setProductError(""); setProductSearch(event.target.value);
        }} /></label>
        {productError && <p role="alert">{productError}</p>}
        {productOptions.filter(product => !form.hiddenProductIds?.includes(product.id)).map(product => <button type="button" className="secondary" key={product.id}
          disabled={(form.hiddenProductIds?.length ?? 0) >= 100} onClick={() => {
            setSelectedNames(current => ({ ...current, [product.id]: product.name }));
            setForm({ ...form, hiddenProductIds: [...(form.hiddenProductIds ?? []), product.id] });
          }}>Hide {product.name}</button>)}
        {!!form.hiddenProductIds?.length && <ul>{form.hiddenProductIds.map(id => <li key={id}>
          {selectedNames[id] || id} <button type="button" className="secondary" onClick={() => setForm({ ...form, hiddenProductIds: form.hiddenProductIds?.filter(item => item !== id) })}>Restore visibility</button>
        </li>)}</ul>}
        <label>Existing coupon to reserve for this market<input value={couponCode} maxLength={40} onChange={event => setCouponCode(event.target.value)}
          onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); addCoupon(); } }} /></label>
        <button type="button" className="secondary" disabled={!couponCode.trim() || (form.exclusiveCouponCodes?.length ?? 0) >= 50} onClick={addCoupon}>Assign coupon</button>
        {!!form.exclusiveCouponCodes?.length && <ul>{form.exclusiveCouponCodes.map(code => <li key={code}>{code} <button type="button" className="secondary" onClick={() => setForm({ ...form, exclusiveCouponCodes: form.exclusiveCouponCodes?.filter(item => item !== code) })}>Remove coupon assignment</button></li>)}</ul>}
        <p>Assign a coupon to every market where shoppers may redeem it. Checkout currently delivers within India.</p>
        <p>Local preview hostname <code>{marketPreviewHost(country)}</code></p>
        <button className="secondary">{editing ? "Save market" : "Create market"}</button>
      </fieldset>
    </form>}</>}
  </details>;
}

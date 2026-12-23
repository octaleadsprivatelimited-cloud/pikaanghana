import { AdminPanelSummary } from "./AdminPanelSummary";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { commerceApi } from "@/lib/commerce-api";
import type { SearchRules } from "../../../commerce-api/src/catalog-search-rules";
import "./admin-commerce-evidence.css";

type VersionedRules = { revision: number; rules: SearchRules };

export function AdminSearchRules() {
  const [value, setValue] = useState<VersionedRules>();
  const [synonyms, setSynonyms] = useState("");
  const [redirects, setRedirects] = useState("");
  const [featured, setFeatured] = useState("");
  const [popular, setPopular] = useState("");
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => void commerceApi<VersionedRules>("/api/v1/admin/search-rules").then(result => {
    if (!result?.rules) return;
    setValue(result);
    setSynonyms(result.rules.synonyms.map(group => group.join(", ")).join("\n"));
    setRedirects(result.rules.redirects.map(row => `${row.term} | ${row.path}`).join("\n"));
    setFeatured(result.rules.featured.map(row => `${row.term} | ${row.products.join(", ")}`).join("\n"));
    setPopular(result.rules.popular.join("\n"));
  }).catch(() => {}), []);
  useEffect(load, [load]);
  if (!value) return null;
  const split = (text: string) => text.split("\n").map(line => line.trim()).filter(Boolean);
  const parts = (line: string) => line.split("|").map(item => item.trim());
  const words = (line: string) => line.split(",").map(item => item.trim()).filter(Boolean);
  return <details className="panel admin-commerce-evidence"><summary>Search merchandising</summary>
    <form onSubmit={async event => {
      event.preventDefault(); setBusy(true);
      try {
        const rules = {
          synonyms: split(synonyms).map(words), popular: split(popular),
          redirects: split(redirects).map(line => { const [term, path] = parts(line); return { term, path }; }),
          featured: split(featured).map(line => { const [term, productIds] = parts(line); return { term, products: words(productIds || "") }; }),
        };
        setValue(await commerceApi<VersionedRules>("/api/v1/admin/search-rules", { method: "PUT", body: JSON.stringify({ revision: value.revision, rules }) }));
        toast.success("Search rules saved");
      } catch (error) { toast.error(error instanceof Error ? error.message : "Search rules could not be saved."); }
      finally { setBusy(false); }
    }}>
      <label>Synonyms<textarea rows={3} value={synonyms} onChange={event => setSynonyms(event.target.value)} placeholder="kurta, kurti" /></label>
      <label>Search redirect<textarea rows={3} value={redirects} onChange={event => setRedirects(event.target.value)} placeholder="fresh arrivals | /collections/new-arrivals" /></label>
      <label>Pinned search products<textarea rows={3} value={featured} onChange={event => setFeatured(event.target.value)} placeholder="occasion wear | published product ID, product ID" /></label>
      <label>Popular search phrases<textarea rows={3} value={popular} onChange={event => setPopular(event.target.value)} placeholder="One popular phrase per line" /></label>
      <button className="primary" disabled={busy}>Save search rules</button>
      <button type="button" className="secondary" disabled={busy} onClick={load}>Reload</button>
    </form>
  </details>;
}

type Offer = { id: string; label: string; enabled: boolean; priority: number; type: "PERCENTAGE" | "FIXED_AMOUNT" | "FREE_SHIPPING"; value: number; minimumSpend: number; products: string[]; startsAt: string; endsAt: string; combinesWithCode: boolean; combinesWithOnline: boolean };
type Offers = { revision: number; combinations: "BEST_ONLY" | "ALLOW_CODE_AND_AUTOMATIC"; rules: Offer[] };
const localField = (value: string) => new Date(new Date(value).getTime() - new Date(value).getTimezoneOffset() * 60000).toISOString().slice(0, 16);

export function AdminAutomaticOffers() {
  const [data, setData] = useState<Offers>();
  const [products, setProducts] = useState<{ id: string; name: string; category: string }[]>([]);
  useEffect(() => {
    const controller = new AbortController();
    commerceApi<typeof products>("/api/v1/products", { signal: controller.signal }).then(setProducts)
      .catch(() => { if (!controller.signal.aborted) toast.error("Unable to load sale products."); });
    return () => controller.abort();
  }, []);
  const [busy, setBusy] = useState(false);
  useEffect(() => { void commerceApi<Offers>("/api/v1/admin/automatic-discounts").then(value => { if (Array.isArray(value?.rules)) setData(value); }).catch(() => {}); }, []);
  if (!data) return null;
  const replace = (next: Offer) => setData({ ...data, rules: data.rules.map(rule => rule.id === next.id ? next : rule) });
  return <details className="panel admin-commerce-evidence admin-offers"><AdminPanelSummary kind="offers" hint="Schedule discounts, select products and set coupon combinations.">Sale rules and automatic checkout offers</AdminPanelSummary>
    <p>Enabled percentage and fixed discounts appear on the <a href="/sale" target="_blank" rel="noreferrer">sale page</a> during their scheduled dates. Checkout applies the best eligible automatic offer.</p>
    <form onSubmit={async event => {
      event.preventDefault(); setBusy(true);
      try { setData(await commerceApi<Offers>("/api/v1/admin/automatic-discounts", { method: "PUT", body: JSON.stringify(data) })); toast.success("Automatic offers saved"); }
      catch (error) { toast.error(error instanceof Error ? error.message : "Automatic offers could not be saved."); }
      finally { setBusy(false); }
    }}>
      <label>Combination rule<select value={data.combinations} onChange={event => setData({ ...data, combinations: event.target.value as Offers["combinations"] })}>
        <option value="BEST_ONLY">Typed code takes priority</option><option value="ALLOW_CODE_AND_AUTOMATIC">Allow one eligible automatic offer with a code</option>
      </select></label>
      {data.rules.map(offer => <fieldset key={offer.id} disabled={busy}><legend>{offer.label || "New offer"}</legend>
        <label>Public offer label<input minLength={2} maxLength={80} required value={offer.label} onChange={event => replace({ ...offer, label: event.target.value })} /></label>
        <label>Type<select value={offer.type} onChange={event => replace({ ...offer, type: event.target.value as Offer["type"] })}>
          <option value="PERCENTAGE">Percentage</option><option value="FIXED_AMOUNT">Fixed amount</option><option value="FREE_SHIPPING">Free shipping</option></select></label>
        {offer.type !== "FREE_SHIPPING" && <label>Discount {offer.type === "PERCENTAGE" ? "(%)" : "(₹)"}<input type="number" max={offer.type === "PERCENTAGE" ? 100 : 10000000} min="0.01" step="0.01" required value={offer.value} onChange={event => replace({ ...offer, value: Number(event.target.value) })} /></label>}
        <label>Minimum eligible spend<input type="number" min="0" step="0.01" value={offer.minimumSpend} onChange={event => replace({ ...offer, minimumSpend: Number(event.target.value) })} /></label>
        <label>Start<input type="datetime-local" required value={localField(offer.startsAt)} onChange={event => { if (event.target.value) replace({ ...offer, startsAt: new Date(event.target.value).toISOString() }); }} /></label>
        <label>End<input type="datetime-local" required value={localField(offer.endsAt)} onChange={event => { if (event.target.value) replace({ ...offer, endsAt: new Date(event.target.value).toISOString() }); }} /></label>
        <label>Priority<input type="number" min="0" max="1000" value={offer.priority} onChange={event => replace({ ...offer, priority: Number(event.target.value) })} /></label>
        <details>
          <summary>{offer.products.length ? offer.products.length + " selected products" : "All products · choose specific products"}</summary>
          <small>With no products selected, the offer applies storewide.</small>
          <div style={{ maxHeight: 240, overflowY: "auto" }}>
            {offer.products.filter(id => !products.some(p => p.id === id)).map(id =>
              <button type="button" key={id} onClick={() => replace({ ...offer, products: offer.products.filter(x => x !== id) })}>Remove {id}</button>)}
            {products.map(p => <label key={p.id}><input type="checkbox" checked={offer.products.includes(p.id)}
              disabled={offer.products.length >= 100 && !offer.products.includes(p.id)}
              onChange={e => replace({ ...offer, products: e.target.checked ? [...offer.products, p.id] : offer.products.filter(id => id !== p.id) })} />
              {p.name} · {p.category}</label>)}
          </div>
        </details>
        <label><input type="checkbox" checked={offer.enabled} onChange={event => replace({ ...offer, enabled: event.target.checked })} /> Enabled</label>
        <label><input type="checkbox" checked={offer.combinesWithCode} onChange={event => replace({ ...offer, combinesWithCode: event.target.checked })} /> Combines with typed coupon</label>
        <label><input type="checkbox" checked={offer.combinesWithOnline} onChange={event => replace({ ...offer, combinesWithOnline: event.target.checked })} /> Combines with online-payment offer</label>
        <button className="secondary" type="button" onClick={() => setData({ ...data, rules: data.rules.filter(rule => offer.id !== rule.id) })}>Remove offer</button>
      </fieldset>)}
      <div className="admin-offer-actions">
      <button className="secondary" type="button" disabled={busy || data.rules.length >= 24} onClick={() => setData({ ...data, rules: [...data.rules, { id: crypto.randomUUID(), label: "", enabled: false, priority: 100, type: "PERCENTAGE", value: 10, minimumSpend: 0, products: [], startsAt: new Date().toISOString(), endsAt: new Date(Date.now() + 7 * 86400000).toISOString(), combinesWithCode: false, combinesWithOnline: false }] })}>Add offer</button>
      <button className="primary" disabled={busy}>Publish offers</button>
      </div>
    </form>
  </details>;
}

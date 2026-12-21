import { useEffect, useState, type FormEvent } from "react";
import { commerceApi } from "@/lib/commerce-api";
import { localCampaignHost } from "@/lib/local-campaign-tracking";
import type { StoreProduct } from "@/lib/store-products";

type Snippets = { link: string; embed: string; expiresAt: string };
export function AdminBuyButtons({ canEdit }: { canEdit: boolean }) {
  const [local, setLocal] = useState(false);
  const [open, setOpen] = useState(false);
  const [catalog, setCatalog] = useState<StoreProduct[]>();
  const [search, setSearch] = useState("");
  const [productId, setProductId] = useState("");
  const [variantId, setVariantId] = useState("");
  const [origin, setOrigin] = useState("http://localhost:8080");
  const [result, setResult] = useState<Snippets>();
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { setLocal(localCampaignHost()); }, []);
  useEffect(() => {
    if (!local || !open || !canEdit || catalog) return;
    const controller = new AbortController();
    commerceApi<StoreProduct[]>("/api/v1/products", { signal: controller.signal })
      .then(value => { if (!controller.signal.aborted) setCatalog(value); })
      .catch(reason => { if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : "Products are unavailable."); });
    return () => controller.abort();
  }, [local, open, canEdit, catalog]);
  if (!local || !canEdit) return null;
  const product = catalog?.find(item => item.id === productId);
  async function generate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true); setResult(undefined); setError(""); setNotice("");
    try {
      setResult(await commerceApi<Snippets>("/api/v1/admin/content/buy-buttons", {
        method: "POST", body: JSON.stringify({ productId, ...(variantId && { variantId }), origin }),
      }));
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Could not generate the buy button."); }
    finally { setBusy(false); }
  }
  async function copy(value: string) {
    try { await navigator.clipboard.writeText(value); setNotice("Snippet copied."); }
    catch { setNotice("Select the snippet and copy it manually."); }
  }
  return <details className="panel local-content-list" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>External buy buttons</summary>
    <p>Generate a link or embeddable iframe for a published product on another local website. Shoppers continue to the product on pikaanghana.</p>
    {error && <p role="alert">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    <form className="campaign-form" onSubmit={generate}>
      <label>Search published products<input type="search" value={search} onChange={event => { setSearch(event.target.value); setResult(undefined); }} /></label>
      <label>Product<select required disabled={!catalog || busy} value={productId} onChange={event => { setProductId(event.target.value); setVariantId(""); setResult(undefined); }}>
        <option value="">Choose a product</option>
        {catalog?.filter(item => item.id === productId || item.name.toLowerCase().includes(search.toLowerCase())).map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select></label>
      <label>Variant<select disabled={!product || busy} value={variantId} onChange={event => { setVariantId(event.target.value); setResult(undefined); }}>
        <option value="">Let the shopper choose</option>
        {product?.variants.map(item => <option key={item.id} value={item.id}>{item.title || item.sku}</option>)}
      </select></label>
      <label>External website origin<input required type="url" maxLength={120} value={origin} onChange={event => { setOrigin(event.target.value); setResult(undefined); }} /></label>
      <button className="secondary" type="submit" disabled={busy || !product}>Generate buy button</button>
    </form>
    {result && <div className="campaign-form">
      <label>Link HTML<textarea readOnly rows={3} value={result.link} /></label>
      <button className="secondary" type="button" onClick={() => void copy(result.link)}>Copy link HTML</button>
      <label>Iframe HTML<textarea readOnly rows={4} value={result.embed} /></label>
      <button className="secondary" type="button" onClick={() => void copy(result.embed)}>Copy iframe HTML</button>
      <small>Embed expires {new Date(result.expiresAt).toLocaleDateString()}.</small>
    </div>}
  </details>;
}

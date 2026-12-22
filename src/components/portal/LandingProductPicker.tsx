import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { loadCatalog } from "@/lib/product-loader";
import type { ContentPageCopy } from "@/lib/content-page";
import "../store/landing-products.css";

type Options = NonNullable<ContentPageCopy["landing"]>;
export function LandingProductPicker({ value, onChange }: { value: Options; onChange: (next: Options) => void }) {
  const [filter, setFilter] = useState("");
  const [limit, setLimit] = useState(20);
  const catalog = useQuery({ queryKey: ["landing-catalog"], queryFn: loadCatalog, retry: 1 });
  const ids = value.productIds || [];
  const rows = catalog.data || [];
  const byId = new Map(rows.map(p => [p.id, p]));
  const hits = rows.filter(p => !ids.includes(p.id) && (p.name + " " + p.category).toLowerCase().includes(filter.trim().toLowerCase()));
  return <fieldset className="landing-picker">
    <legend>Products · {ids.length} of 50 selected</legend>
    <p>Leave the selection empty to show the entire catalog. Selected products appear in the order added.</p>
    <label><input type="checkbox" checked={!!value.saleOnly} onChange={e => onChange({ ...value, saleOnly: e.target.checked })} /> Only show items on sale</label>
    <label><input type="checkbox" checked={value.showSaleTag !== false} onChange={e => onChange({ ...value, showSaleTag: e.target.checked })} /> Show sale badges</label>
    <label><input type="checkbox" checked={!!value.suggested} disabled={!ids.length} onChange={e => onChange({ ...value, suggested: e.target.checked })} /> Suggest other products below your selection</label>
    {ids.map(id => <button type="button" key={id} onClick={() => onChange({ ...value, productIds: ids.filter(x => x !== id) })}>
      {byId.get(id)?.name || id} · Remove</button>)}
    <a href="/sale" target="_blank" rel="noreferrer">View current sale items ↗</a>
    <label>Find a product<input type="search" placeholder="Product or category" value={filter} onChange={e => {setFilter(e.target.value); setLimit(20);}} /></label>
    {catalog.isPending ? <p>Loading products…</p> : catalog.isError ? <button type="button" onClick={() => void catalog.refetch()}>Retry loading products</button> :
      <div>{hits.slice(0, limit).map(p => <button type="button" key={p.id} disabled={ids.length >= 50} onClick={() => onChange({ ...value, productIds: [...ids, p.id] })}>
        {p.image && <img src={p.image} alt="" width={34} height={44} loading="lazy" />} Add {p.name}</button>)}
        {hits.length > limit && <button type="button" onClick={() => setLimit(limit + 20)}>Show more</button>}
        {!hits.length && <p>No other matching products</p>}</div>}
  </fieldset>;
}

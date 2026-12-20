import { useRef, useState } from "react";
import { commerceApi } from "@/lib/commerce-api";
import { ProductDescription } from "@/components/store/ProductDescription";
import { productMetafieldKinds, productRelationshipKinds, productRelationshipLabels, type ProductMetafield, type ProductPresentation, type ProductRelationshipKind } from "../../../commerce-api/src/product-presentation-contract";

export function AdminProductDescription({ value, formatted, onFormat, onChange }: { value: string; formatted: boolean; onFormat: (formatted: boolean) => void; onChange: (value: string) => void }) {
  const input = useRef<HTMLTextAreaElement>(null);
  function insert(before: string, after = "") {
    const area = input.current;
    if (!area) return;
    const { selectionStart: start, selectionEnd: end } = area;
    const replacement = `${before}${value.slice(start, end) || "Text"}${after}`;
    onChange(value.slice(0, start) + replacement + value.slice(end));
    window.requestAnimationFrame(() => { area.focus(); area.setSelectionRange(start + before.length, start + replacement.length - after.length); });
  }
  return <div className="catalog-description-editor">
    <label>Text style<select value={formatted ? "formatted" : "plain"} onChange={event => onFormat(event.target.value === "formatted")}><option value="plain">Plain text</option><option value="formatted">Formatted text</option></select></label>
    {formatted && <div className="catalog-format-buttons" role="group" aria-label="Description formatting">
      <button type="button" className="secondary" onClick={() => insert("**", "**")}>Bold</button>
      <button type="button" className="secondary" onClick={() => insert("*", "*")}>Italic</button>
      <button type="button" className="secondary" onClick={() => insert("\n## ", "\n")}>Heading</button>
      <button type="button" className="secondary" onClick={() => insert("\n- ", "\n")}>List item</button>
    </div>}
    <label>Description<textarea ref={input} maxLength={20000} value={value} onChange={event => onChange(event.target.value)} placeholder="Materials, fit, use and care details" /></label>
    {formatted && value.trim() && <div className="catalog-description-preview"><small>Formatted preview</small><ProductDescription value={value} formatted /></div>}
  </div>;
}

type ProductChoice = { id: string; name: string; slug: string };
function Relationships({ productId, value, onChange }: { productId?: string; value: ProductPresentation; onChange: (patch: Partial<ProductPresentation>) => void }) {
  const [query, setQuery] = useState("");
  const [choices, setChoices] = useState<ProductChoice[]>([]);
  const [names, setNames] = useState<Record<string, string>>({});
  const [kind, setKind] = useState<ProductRelationshipKind>("related");
  const [state, setState] = useState("");
  const [loading, setLoading] = useState(false);
  async function searchProducts() {
    setLoading(true); setState("");
    try {
      const { items } = await commerceApi<{ items: ProductChoice[] }>(`/api/v1/admin/products?search=${encodeURIComponent(query.trim())}&limit=20&sortBy=name&sortOrder=asc`);
      setChoices(items.filter(item => item.id !== productId));
      setNames(previous => ({ ...previous, ...Object.fromEntries(items.map(item => [item.id, item.name])) }));
      setState(items.some(item => item.id !== productId) ? "" : "No matching products.");
    } catch { setState("Could not load product choices. Try searching again."); }
    finally { setLoading(false); }
  }
  function setGroup(key: ProductRelationshipKind, ids: string[]) { onChange({ relationships: { ...value.relationships, [key]: ids } }); }
  return <div className="catalog-relationships">
    <h4>Product relationships</h4>
    <div className="product-form-grid">
      <label>Group<select value={kind} onChange={event => setKind(event.target.value as ProductRelationshipKind)}>{productRelationshipKinds.map(key => <option key={key} value={key}>{productRelationshipLabels[key]}</option>)}</select></label>
      <label>Search products<input value={query} maxLength={120} onChange={event => setQuery(event.target.value)} onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); void searchProducts(); } }} /></label>
    </div>
    <button type="button" className="secondary" disabled={loading} onClick={() => void searchProducts()}>{loading ? "Searching…" : "Find products"}</button>
    {state && <p role="status">{state}</p>}
    {choices.length > 0 && <ul className="catalog-choice-list">{choices.map(item => {
      const ids = value.relationships?.[kind] ?? [];
      return <li key={item.id}><button type="button" className="secondary" disabled={ids.length >= 10 || ids.includes(item.id)} onClick={() => setGroup(kind, [...ids, item.id])}>Add {item.name}</button></li>;
    })}</ul>}
    {productRelationshipKinds.map(key => <div key={key}><strong>{productRelationshipLabels[key]}</strong>
      <ol className="catalog-choice-list">{(value.relationships?.[key] ?? []).map((id, index, ids) => <li key={id}>
        <a href={`/product/${id}`} target="_blank" rel="noreferrer">{names[id] || id}</a>
        <button type="button" className="secondary" aria-label={`Move ${names[id] || id} earlier`} disabled={!index} onClick={() => { const reordered = [...ids]; reordered[index] = reordered[index - 1]!; reordered[index - 1] = id; setGroup(key, reordered); }}>↑</button>
        <button type="button" className="secondary" aria-label={`Remove ${names[id] || id}`} onClick={() => setGroup(key, ids.filter(entry => entry !== id))}>Remove</button>
      </li>)}</ol>
    </div>)}
  </div>;
}

export function AdminProductPresentation({ productId, value, onChange }: { productId?: string; value: ProductPresentation; onChange: (patch: Partial<ProductPresentation>) => void }) {
  const fields = value.metafields ?? [];
  function updateField(index: number, patch: Partial<ProductMetafield>) {
    onChange({ metafields: fields.map((field, position) => position === index ? { ...field, ...patch } : field) });
  }
  return <section className="panel product-admin-card">
    <header><div><h3>Product presentation</h3><p>Control how this product is grouped and shown in the online store.</p></div></header>
    <div className="product-form-grid">
      <label>Product type<input maxLength={80} value={value.typeLabel ?? ""} onChange={event => onChange({ typeLabel: event.target.value })} placeholder="Wrap dress" /></label>
      <label>Page template<select value={value.template ?? "classic"} onChange={event => onChange({ template: event.target.value as ProductPresentation["template"] })}><option value="classic">Classic</option><option value="gallery">Full-width gallery</option></select></label>
    </div>
    <label>Tags, separated by commas<input value={(value.tags ?? []).join(",")} onChange={event => onChange({ tags: event.target.value.split(",") })} maxLength={820} /></label>
    <label>Warranty terms<textarea value={value.warranty ?? ""} maxLength={1500} onChange={event => onChange({ warranty: event.target.value })} placeholder="Add coverage, conditions and how to request help." /></label>
    <div className="catalog-metafields">
      <h4>Custom product fields</h4>
      {fields.map((field, index) => <div key={index} className="product-form-grid">
        <label>Field key<input value={field.key} maxLength={40} onChange={event => updateField(index, { key: event.target.value.toLowerCase() })} placeholder="fabric-weight" /></label>
        <label>Display name<input value={field.label} maxLength={80} onChange={event => updateField(index, { label: event.target.value })} /></label>
        <label>Value type<select value={field.type} onChange={event => updateField(index, { type: event.target.value as ProductMetafield["type"] })}>{productMetafieldKinds.map(kind => <option key={kind} value={kind}>{kind}</option>)}</select></label>
        <label>Value{field.type === "boolean" ? <select value={field.value} onChange={event => updateField(index, { value: event.target.value })}><option value="">Choose value</option><option value="true">Yes</option><option value="false">No</option></select> : <input value={field.value} maxLength={500} inputMode={field.type === "number" ? "decimal" : field.type === "url" ? "url" : "text"} onChange={event => updateField(index, { value: event.target.value })} />}</label>
        <button type="button" className="secondary" onClick={() => onChange({ metafields: fields.filter((_, position) => position !== index) })}>Remove field</button>
      </div>)}
      <button type="button" className="secondary" disabled={fields.length >= 20} onClick={() => onChange({ metafields: [...fields, { key: "", label: "", type: "text", value: "" }] })}>Add custom field</button>
    </div>
    <Relationships productId={productId} value={value} onChange={onChange} />
  </section>;
}

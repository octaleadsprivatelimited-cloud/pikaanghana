import { useEffect, useState, type FormEvent } from "react";
import { commerceApi } from "@/lib/commerce-api";
import type { CatalogCategory } from "../../../commerce-api/src/category-hierarchy-contract";
import type { CategoryFacet, CategoryFacetRecord } from "../../../commerce-api/src/category-facet-contract";

export function AdminCategoryFacets({ category, canEdit }: { category: CatalogCategory; canEdit: boolean }) {
  const endpoint = `/api/v1/admin/category-hierarchy/${encodeURIComponent(category.id)}/filters`;
  const [record, setRecord] = useState<CategoryFacetRecord>();
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    void commerceApi<CategoryFacetRecord>(endpoint, { signal: controller.signal }).then(result => {
      if (!controller.signal.aborted) setRecord(result);
    }).catch(reason => { if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : "Could not load category filters."); });
    return () => controller.abort();
  }, [endpoint]);

  const update = (facets: CategoryFacet[]) => {
    setRecord(row => row ? { ...row, facets } : row);
    setNotice("");
  };

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!record || !canEdit || busy) return;
    setBusy(true); setError(""); setNotice("");
    try {
      setRecord(await commerceApi<CategoryFacetRecord>(endpoint, { method: "PUT", body: JSON.stringify(record) }));
      setNotice("Category filters saved.");
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Could not save category filters."); }
    finally { setBusy(false); }
  }

  return <form className="settlement-form" onSubmit={event => void save(event)}>
    <h3>Shop filters for {category.name}</h3>
    <p>Use the name of a product specification or variant option. Available values come from the products in this category.</p>
    {!record && !error && <p role="status">Loading category filters…</p>}
    {error && <p role="alert" className="settlement-error">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {record && <fieldset className="settlement-fields" disabled={busy || !canEdit}>
      {record.facets.map((facet, index) => <div className="settlement-form-lines managed-collection-actions" key={index}>
        <label>Filter name<input required minLength={2} maxLength={40} value={facet.name} onChange={event => update(record.facets.map((value, at) => at === index ? { ...value, name: event.target.value } : value))} /></label>
        <label>Read values from<select value={facet.source} onChange={event => update(record.facets.map((value, at) => at === index ? { ...value, source: event.target.value as CategoryFacet["source"] } : value))}>
          <option value="PRODUCT">Product specifications</option><option value="VARIANT">Variant options</option>
        </select></label>
        <button type="button" className="secondary" onClick={() => update(record.facets.filter((_, at) => at !== index))}>Remove filter</button>
      </div>)}
      <div className="settlement-form-lines managed-collection-actions">
        <button type="button" className="secondary" disabled={record.facets.length >= 6} onClick={() => update([...record.facets, { name: "", source: "PRODUCT" }])}>Add filter</button>
        <button type="submit" className="primary">{busy ? "Saving…" : "Save shop filters"}</button>
      </div>
    </fieldset>}
  </form>;
}

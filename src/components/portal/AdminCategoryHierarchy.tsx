import { useEffect, useState, type FormEvent } from "react";
import { commerceApi } from "@/lib/commerce-api";
import { categoryTree, type CatalogCategory, type CatalogCategoryTreeNode } from "../../../commerce-api/src/category-hierarchy-contract";
import { AdminCategoryFacets } from "./AdminCategoryFacets";

const endpoint = "/api/v1/admin/category-hierarchy";
const failure = (reason: unknown) => reason instanceof Error ? reason.message : "The category hierarchy could not be saved.";

function CategoryBranch({ nodes }: { nodes: CatalogCategoryTreeNode[] }) {
  return <ul>{nodes.map(node => <li key={node.id}>{node.name}{node.children.length > 0 && <CategoryBranch nodes={node.children} />}</li>)}</ul>;
}

export function AdminCategoryHierarchy({ canEdit, canCreate, onChanged }: { canEdit: boolean; canCreate: boolean; onChanged: () => void }) {
  const [categories, setCategories] = useState<CatalogCategory[]>([]);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [version, setVersion] = useState(0);
  const [selected, setSelected] = useState("");
  const [parent, setParent] = useState("");
  const row = categories.find(category => category.id === selected);
  const tree = categoryTree(categories.map(category => ({ ...category, hasProducts: false })));

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    void commerceApi<CatalogCategory[]>(endpoint, { signal: controller.signal }).then(result => {
      if (controller.signal.aborted) return;
      setCategories(result); setLoaded(true);
    }).catch(reason => { if (!controller.signal.aborted) setError(failure(reason)); });
    return () => controller.abort();
  }, [open, version]);

  async function save(event: FormEvent<HTMLFormElement>, adding: boolean) {
    event.preventDefault();
    if (busy || (adding ? !canCreate : !canEdit || !row)) return;
    const form = event.currentTarget;
    const fields = new FormData(form);
    const body = adding ? { name: fields.get("name"), parentId: fields.get("parent") || null }
      : { parentId: parent || null, previousParentId: row!.parentId };
    setBusy(true); setError(""); setNotice("");
    try {
      const saved = await commerceApi<CatalogCategory>(adding ? endpoint : `${endpoint}/${encodeURIComponent(row!.id)}`, {
        method: adding ? "POST" : "PATCH", body: JSON.stringify(body),
      });
      if (adding) form.reset();
      else setParent(saved.parentId ?? "");
      setVersion(value => value + 1);
      onChanged();
      setNotice(adding ? "Category created." : "Category hierarchy saved.");
    } catch (reason) { setError(failure(reason)); }
    finally { setBusy(false); }
  }

  return <details className="managed-collection-hierarchy" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>Category hierarchy</summary>
    {error && <p role="alert" className="settlement-error">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {open && !loaded && !error && <p role="status">Loading categories…</p>}
    {loaded && (tree.length > 0 ? <CategoryBranch nodes={tree} /> : <p>No categories yet.</p>)}
    {loaded && canCreate && <form className="settlement-form" onSubmit={event => void save(event, true)}>
      <fieldset className="settlement-fields" disabled={busy}>
        <label>New category name<input name="name" maxLength={100} minLength={2} required /></label>
        <label>Parent category<select name="parent"><option value="">Top level</option>{categories.map(category => <option key={category.id} value={category.id}>{category.name}</option>)}</select></label>
        <button type="submit" className="primary">Add category</button>
      </fieldset>
    </form>}
    {loaded && canEdit && categories.length > 0 && <form className="settlement-form" onSubmit={event => void save(event, false)}>
      <fieldset className="settlement-fields" disabled={busy}>
        <label>Category<select value={selected} onChange={event => { const id = event.target.value; setSelected(id); setParent(categories.find(category => category.id === id)?.parentId ?? ""); }}>
          <option value="">Choose category</option>{categories.map(category => <option key={category.id} value={category.id}>{category.name}</option>)}
        </select></label>
        <label>Move under<select value={parent} disabled={!row} onChange={event => setParent(event.target.value)}>
          <option value="">Top level</option>{categories.filter(category => category.id !== selected).map(category => <option key={category.id} value={category.id}>{category.name}</option>)}
        </select></label>
        <button type="submit" className="secondary" disabled={!row || parent === (row.parentId ?? "")}>Save parent</button>
      </fieldset>
    </form>}
    {row && <AdminCategoryFacets key={row.id} category={row} canEdit={canEdit} />}
  </details>;
}

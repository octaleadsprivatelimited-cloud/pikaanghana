import { useEffect, useId, useState, type FormEvent } from "react";
import { ChevronDown, ChevronUp, Layers3, Plus, Trash2 } from "lucide-react";
import { commerceApi } from "@/lib/commerce-api";
import { collectionModes, collectionRuleFields, type CollectionAdminList, type CollectionDraft, type CollectionRecord, type CollectionRule } from "../../../commerce-api/src/managed-collection-contract";
import { AdminCategoryHierarchy } from "./AdminCategoryHierarchy";
import "./admin-managed-collections.css";

const endpoint = "/api/v1/admin/collections";
const empty: CollectionDraft = { title: "", slug: "", description: "", imageUrl: "", imageAlt: "", seoTitle: "", seoDescription: "", status: "DRAFT", mode: "MANUAL", featured: false, position: 0, publishAt: null, productIds: [], rules: { match: "ALL", items: [] } };
const message = (error: unknown) => error instanceof Error ? error.message : "Collections are temporarily unavailable.";
const activeStatus = (row: CollectionRecord) => row.status === "DRAFT" ? "Draft" : row.publishAt && Date.parse(row.publishAt) > Date.now() ? "Scheduled" : "Live";
const localInput = (value: string | null) => {
  if (!value) return "";
  const date = new Date(value);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
};

function editableFields(record: CollectionRecord): CollectionDraft {
  const { id: _id, revision: _revision, updatedAt: _updatedAt, ...draft } = record;
  return draft;
}

type BulkChoice = "ACTIVE" | "DRAFT" | "FEATURE" | "UNFEATURE" | "POSITION";

export function AdminManagedCollections({ canEdit, canCreate, canDelete }: { canEdit: boolean; canCreate: boolean; canDelete: boolean }) {
  const title = useId();
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<CollectionAdminList>();
  const [edit, setEdit] = useState<CollectionRecord | "new" | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [selected, setSelected] = useState<string[]>([]);
  const [bulkAction, setBulkAction] = useState<BulkChoice>("ACTIVE");
  const [bulkPosition, setBulkPosition] = useState("0");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    void commerceApi<CollectionAdminList>(endpoint, { signal: controller.signal }).then(result => {
      if (!controller.signal.aborted) setData(result);
    }).catch(error => { if (!controller.signal.aborted) setError(message(error)); });
    return () => controller.abort();
  }, [open, refresh]);

  async function applyBulk() {
    if (!canEdit || busy || !data || !selected.length) return;
    const ids = new Set(selected);
    const targets = data.items.filter(item => ids.has(item.id));
    const start = Number(bulkPosition);
    if (bulkAction === "POSITION" && (bulkPosition === "" || !Number.isInteger(start) || start < 0 || start + targets.length - 1 > 9999)) {
      setError("Enter a starting position that keeps all selected collections between 0 and 9999.");
      return;
    }
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const changes = targets.map(({ id, revision }, index) => ({ id, revision, ...(bulkAction === "POSITION" ? { position: start + index }
        : bulkAction === "ACTIVE" || bulkAction === "DRAFT" ? { status: bulkAction } : { featured: bulkAction === "FEATURE" }) }));
      await commerceApi(`${endpoint}/bulk`, { method: "PATCH", body: JSON.stringify({ changes }) });
      setNotice("Collections updated.");
      setSelected([]);
      setRefresh(value => value + 1);
    } catch (reason) { setError(message(reason)); }
    finally { setBusy(false); }
  }

  return <section className="panel admin-commerce-report managed-collection-admin" aria-labelledby={title}>
    <details onToggle={event => setOpen(event.currentTarget.open)}>
      <summary id={title}><Layers3 aria-hidden="true" /> Collections</summary>
      <div className="managed-collection-admin-body">
        <div className="managed-collection-actions">
          {canCreate && !edit && <button type="button" className="primary" onClick={() => { setEdit("new"); setError(""); setNotice(""); }}><Plus /> New collection</button>}
          <button type="button" className="secondary" disabled={busy || Boolean(edit)} onClick={() => { setError(""); setSelected([]); setRefresh(value => value + 1); }}>Refresh collections</button>
        </div>
        {notice && <p role="status">{notice}</p>}
        {error && <p role="alert" className="settlement-error">{error}</p>}
        {!data && open && !error && <p role="status">Loading collections…</p>}
        {data && !data.items.length && !edit && <p>No managed collections.</p>}
        {data && edit && <CollectionEditor key={edit === "new" ? edit : edit.id} initial={edit} data={data} writable={edit === "new" ? canCreate : canEdit} removable={canDelete} onClose={() => setEdit(null)} onSaved={notice => {
          setEdit(null); setNotice(notice); setSelected([]); setRefresh(value => value + 1);
        }} />}
        {data && !edit && data.items.length > 0 && <>
          {canEdit && selected.length > 0 && <form className="managed-collection-actions" onSubmit={event => { event.preventDefault(); void applyBulk(); }}>
            <span>{selected.length} selected</span>
            <label>Bulk action<select value={bulkAction} disabled={busy} onChange={event => setBulkAction(event.target.value as BulkChoice)}>
              <option value="ACTIVE">Publish now</option><option value="DRAFT">Move to draft</option><option value="FEATURE">Feature</option><option value="UNFEATURE">Unfeature</option><option value="POSITION">Set positions</option>
            </select></label>
            {bulkAction === "POSITION" && <label>Starting position<input type="number" min="0" max="9999" required value={bulkPosition} disabled={busy} onChange={event => setBulkPosition(event.target.value)} /></label>}
            <button type="submit" className="primary" disabled={busy}>{busy ? "Applying…" : "Apply to selected"}</button>
          </form>}
          <div className="table-wrap settlement-table" role="region" aria-label="Managed collections" tabIndex={0}>
            <table><thead><tr>{canEdit && <th scope="col">Select</th>}<th scope="col">Collection</th><th scope="col">Position</th><th scope="col">Membership</th><th scope="col">Visibility</th><th scope="col">Action</th></tr></thead>
              <tbody>{data.items.map(item => <tr key={item.id}>
                {canEdit && <td><input type="checkbox" aria-label={`Select ${item.title}`} checked={selected.includes(item.id)} disabled={busy || (selected.length === 25 && !selected.includes(item.id))} onChange={event => setSelected(ids => event.target.checked ? [...ids, item.id] : ids.filter(id => id !== item.id))} /></td>}
                <th scope="row">{item.title}{item.featured && <small> · Featured</small>}</th><td>{item.position}</td><td>{collectionModes[item.mode]}</td><td>{activeStatus(item)}</td>
                <td><button className="secondary" type="button" disabled={busy} onClick={() => { setEdit(item); setError(""); setNotice(""); }}>{canEdit ? "Edit" : "View"}</button></td>
              </tr>)}</tbody>
            </table>
          </div>
        </>}
        {open && !edit && <AdminCategoryHierarchy canEdit={canEdit} canCreate={canCreate} onChanged={() => setRefresh(value => value + 1)} />}
      </div>
    </details>
  </section>;
}

function CollectionEditor({ initial, data, writable, removable, onClose, onSaved }: {
  initial: CollectionRecord | "new"; data: CollectionAdminList; writable: boolean; removable: boolean; onClose: () => void; onSaved: (notice: string) => void;
}) {
  const [draft, setDraft] = useState(() => initial === "new" ? empty : editableFields(initial));
  const [schedule, setSchedule] = useState(() => localInput(draft.publishAt));
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const products = new Map(data.products.map(product => [product.id, product]));
  const candidates = data.products.filter(product => !draft.productIds.includes(product.id) && product.name.toLowerCase().includes(query.toLowerCase())).slice(0, 20);
  const update = <K extends keyof CollectionDraft>(key: K, value: CollectionDraft[K]) => setDraft(current => ({ ...current, [key]: value }));
  const updateRule = (index: number, rule: CollectionRule) => update("rules", { ...draft.rules, items: draft.rules.items.map((item, at) => at === index ? rule : item) });

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!writable || busy) return;
    setBusy(true); setError("");
    try {
      const payload = { ...draft, publishAt: draft.status === "ACTIVE" && schedule ? new Date(schedule).toISOString() : null,
        rules: draft.mode === "RULE" ? draft.rules : empty.rules, productIds: draft.mode === "MANUAL" ? draft.productIds : [],
      };
      const existing = initial !== "new";
      await commerceApi(existing ? `${endpoint}/${encodeURIComponent(initial.id)}` : endpoint, {
        method: existing ? "PUT" : "POST", body: JSON.stringify({ ...payload, ...(existing && { revision: initial.revision }) }),
      });
      onSaved("Collection saved.");
    } catch (reason) { setError(message(reason)); }
    finally { setBusy(false); }
  }

  async function remove() {
    if (initial === "new" || !removable || busy || initial.status !== "DRAFT" || !window.confirm(`Delete “${initial.title}”? This removes its collection page and membership.`)) return;
    setBusy(true); setError("");
    try {
      await commerceApi(`${endpoint}/${encodeURIComponent(initial.id)}`, { method: "DELETE", body: JSON.stringify({ revision: initial.revision }) });
      onSaved("Collection deleted.");
    } catch (reason) { setError(message(reason)); }
    finally { setBusy(false); }
  }

  function move(index: number, by: number) {
    const ids = [...draft.productIds];
    const next = index + by;
    if (next < 0 || next >= ids.length) return;
    [ids[index], ids[next]] = [ids[next]!, ids[index]!];
    update("productIds", ids);
  }

  return <form className="settlement-form managed-collection-editor" onSubmit={event => void save(event)}>
    <h3>{initial === "new" ? "New collection" : initial.title}</h3>
    <fieldset className="settlement-fields" disabled={!writable || busy}>
      <label>Title<input value={draft.title} maxLength={120} minLength={2} required onChange={event => update("title", event.target.value)} /></label>
      <label>URL handle<input value={draft.slug} maxLength={100} pattern="[a-z0-9]+(-[a-z0-9]+)*" required onChange={event => update("slug", event.target.value)} /></label>
      <label>Visibility<select value={draft.status} onChange={event => update("status", event.target.value as CollectionDraft["status"])}><option value="DRAFT">Draft</option><option value="ACTIVE">Publish</option></select></label>
      <label>Position<input type="number" min="0" max="9999" required value={draft.position} onChange={event => update("position", Number(event.target.value))} /></label>
      {draft.status === "ACTIVE" && <label>Publish at (local time)<input type="datetime-local" value={schedule} onChange={event => setSchedule(event.target.value)} /></label>}
      <label className="managed-collection-check"><input type="checkbox" checked={draft.featured} onChange={event => update("featured", event.target.checked)} /> Featured collection</label>
      <label className="settlement-form-lines">Description<textarea value={draft.description} rows={3} maxLength={10000} onChange={event => update("description", event.target.value)} /></label>
      <label>Image URL<input value={draft.imageUrl} maxLength={2000} onChange={event => update("imageUrl", event.target.value)} /></label>
      <label>Image description<input value={draft.imageAlt} maxLength={200} required={Boolean(draft.imageUrl)} onChange={event => update("imageAlt", event.target.value)} /></label>
      <label>SEO title<input value={draft.seoTitle} maxLength={70} onChange={event => update("seoTitle", event.target.value)} /></label>
      <label>SEO description<input value={draft.seoDescription} maxLength={170} onChange={event => update("seoDescription", event.target.value)} /></label>
      <label>Product assignment<select value={draft.mode} onChange={event => update("mode", event.target.value as CollectionDraft["mode"])}>{Object.entries(collectionModes).map(([value, text]) => <option key={value} value={value}>{text}</option>)}</select></label>
      <div className="settlement-form-lines managed-collection-membership">
        {draft.mode === "MANUAL" ? <>
          <label>Find products<input value={query} type="search" onChange={event => setQuery(event.target.value)} /></label>
          {data.productChoicesTruncated && <p>Product choices show the first 1,500 catalog entries plus previously selected products.</p>}
          <div className="managed-collection-actions">{candidates.map(product => <button type="button" key={product.id} className="secondary" disabled={draft.productIds.length >= 150} onClick={() => update("productIds", [...draft.productIds, product.id])}>Add {product.name} · {product.status.toLowerCase()}</button>)}</div>
          <ol>{draft.productIds.map((id, index) => <li key={id}><span>{products.get(id)?.name ?? "Unavailable product"}</span>
            <button className="secondary" type="button" aria-label={`Move ${products.get(id)?.name ?? "product"} up`} onClick={() => move(index, -1)} disabled={index === 0}><ChevronUp /></button>
            <button className="secondary" type="button" aria-label={`Move ${products.get(id)?.name ?? "product"} down`} onClick={() => move(index, 1)} disabled={index === draft.productIds.length - 1}><ChevronDown /></button>
            <button className="secondary" type="button" aria-label={`Remove ${products.get(id)?.name ?? "product"}`} onClick={() => update("productIds", draft.productIds.filter(value => value !== id))}><Trash2 /></button>
          </li>)}</ol>
        </> : <>
          <label>Conditions<select value={draft.rules.match} onChange={event => update("rules", { ...draft.rules, match: event.target.value as CollectionDraft["rules"]["match"] })}><option value="ALL">Match all</option><option value="ANY">Match any</option></select></label>
          {draft.rules.items.map((rule, index) => <div className="managed-collection-actions" key={index}>
            <label>Condition {index + 1}<select value={rule.field} onChange={event => updateRule(index, { field: event.target.value as CollectionRule["field"], value: event.target.value === "IN_STOCK" ? "yes" : "" })}>{Object.entries(collectionRuleFields).map(([value, text]) => <option key={value} value={value}>{text}</option>)}</select></label>
            {rule.field === "NAME" ? <label>Product name<input value={rule.value} required minLength={2} maxLength={80} onChange={event => updateRule(index, { ...rule, value: event.target.value })} /></label>
              : <label>Value<select value={rule.value} required onChange={event => updateRule(index, { ...rule, value: event.target.value })}>
                <option value="">Select</option>
                {(rule.field === "IN_STOCK" ? [{ id: "yes", name: "Yes" }, { id: "no", name: "No" }] : rule.field === "CATEGORY" ? data.categories : data.brands).map(option => <option key={option.id} value={option.id}>{option.name}</option>)}
              </select></label>}
            <button type="button" className="secondary" onClick={() => update("rules", { ...draft.rules, items: draft.rules.items.filter((_, at) => at !== index) })}>Remove condition</button>
          </div>)}
          <button type="button" className="secondary" disabled={draft.rules.items.length >= 8} onClick={() => update("rules", { ...draft.rules, items: [...draft.rules.items, { field: "NAME", value: "" }] })}>Add condition</button>
        </>}
      </div>
    </fieldset>
    {error && <p role="alert" className="settlement-error">{error}</p>}
    <div className="managed-collection-actions">
      {writable && <button type="submit" className="primary" disabled={busy || (draft.mode === "RULE" && !draft.rules.items.length)}>{busy ? "Saving…" : "Save collection"}</button>}
      <button type="button" className="secondary" disabled={busy} onClick={onClose}>Close</button>
      {removable && initial !== "new" && initial.status === "DRAFT" && <button type="button" className="secondary danger" disabled={busy} onClick={() => void remove()}>Delete draft</button>}
    </div>
  </form>;
}

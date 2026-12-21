import { useEffect, useId, useState, type FormEvent } from "react";
import { CommerceApiError, commerceApi } from "@/lib/commerce-api";

const path = "/api/v1/admin/custom-data";
const kinds = ["TEXT", "INTEGER", "BOOLEAN", "DATE"] as const;
type Value = string | number | boolean | null;
type Field = { key: string; label: string; type: (typeof kinds)[number]; required: boolean };
type Definition = { namespace: "record" | "product"; key: string; label: string; public: boolean; revision: number; fields: Field[] };
type Entry = { id: string; revision: number; values: Record<string, Value> };
const field = (): Field => ({ key: "", label: "", type: "TEXT", required: false });
const empty = (): Definition => ({ namespace: "record", key: "", label: "", public: false, revision: 0, fields: [field()] });
const errorMessage = (error: unknown) => error instanceof Error ? error.message : "Custom data is unavailable.";
const definitionId = (definition: Definition) => `${definition.namespace}/${definition.key}`;
const keyPattern = "[a-z][a-z0-9_]{1,31}";
const uuidPattern = "[a-fA-F0-9-]{36}";

export function AdminCustomData() {
  const [list, setList] = useState<Definition[]>();
  const [select, setSelect] = useState("");
  const [unavailable, setUnavailable] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [page, setPage] = useState(1);
  const [current, setCurrent] = useState<Entry>();
  const [entries, setEntries] = useState<{ entries: Entry[]; next: boolean }>();
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);
  const title = useId();
  const definition = list?.find(row => definitionId(row) === select);
  const endpoint = `${path}/${select}`;

  useEffect(() => {
    const state = new AbortController();
    void commerceApi<Definition[]>(path, { signal: state.signal }).then(rows => {
      if (!state.signal.aborted) setList(rows);
    }).catch(reason => {
      if (state.signal.aborted) return;
      if (reason instanceof CommerceApiError && reason.status === 404) setUnavailable(true);
      else setError(errorMessage(reason));
    });
    return () => state.abort();
  }, []);
  useEffect(() => {
    if (!select) return;
    const state = new AbortController();
    void commerceApi<{ entries: Entry[]; next: boolean }>(`${endpoint}?page=${page}`, { signal: state.signal }).then(rows => {
      if (!state.signal.aborted) setEntries(rows);
    }).catch(reason => { if (!state.signal.aborted) setError(errorMessage(reason)); });
    return () => state.abort();
  }, [endpoint, page, reload, select]);
  if (unavailable || (!list && !error)) return null;

  function change(id: string) { setSelect(id); setPage(1); setCurrent(undefined); setEntries(undefined); setError(""); setNotice(""); }
  async function act(op: () => Promise<void>, message: string) {
    setBusy(true); setError(""); setNotice("");
    try { await op(); setNotice(message); }
    catch (reason) { setError(errorMessage(reason)); }
    finally { setBusy(false); }
  }

  return <section className="panel" aria-labelledby={title}>
    <div className="panel-head"><h2 id={title}>Custom data</h2></div>
    {error && <p role="alert" className="settings-error">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    <label>Data definition <select value={select} disabled={busy} onChange={event => change(event.target.value)}>
      <option value="">Create a definition</option>
      {list?.map(item => <option key={definitionId(item)} value={definitionId(item)}>{item.label}</option>)}
    </select></label>
    <DefinitionForm key={`${select}:${definition?.revision ?? 0}`} definition={definition} busy={busy} save={draft => void act(async () => {
      const next = await commerceApi<Definition>(path, { method: "PUT", body: JSON.stringify(draft) });
      const id = definitionId(next);
      setList(rows => [...(rows ?? []).filter(row => definitionId(row) !== id), next].sort((a, b) => a.label.localeCompare(b.label)));
      if (id !== select) change(id);
      setCurrent(undefined);
    }, "Definition saved")} />
    {definition && <>
      <h3>{definition.namespace === "product" ? "Product metafields" : "Metaobject entries"}</h3>
      {entries?.entries.map(entry => <div className="theme-editor-buttons" key={entry.id}>
        <button type="button" className="secondary" disabled={busy} onClick={() => setCurrent(entry)}>Edit {entry.id}</button>
        <button type="button" className="secondary" disabled={busy} onClick={() => {
          if (!window.confirm("Delete this custom data entry?")) return;
          void act(async () => {
            await commerceApi(`${endpoint}/${entry.id}?revision=${entry.revision}`, { method: "DELETE" });
            if (current?.id === entry.id) setCurrent(undefined);
            setReload(value => value + 1);
          }, "Entry removed");
        }}>Delete {entry.id}</button>
      </div>)}
      {(!entries || !entries.entries.length) && <p>{entries ? "No entries on this page." : "Loading entries…"}</p>}
      {(page > 1 || entries?.next) && <div className="theme-editor-buttons">
        <button type="button" className="secondary" disabled={busy || page === 1} onClick={() => setPage(value => value - 1)}>Previous entries</button>
        <button type="button" className="secondary" disabled={busy || !entries?.next} onClick={() => setPage(value => value + 1)}>Next entries</button>
      </div>}
      {current && <button type="button" className="secondary" disabled={busy} onClick={() => setCurrent(undefined)}>New entry</button>}
      <EntryForm key={`${select}:${definition.revision}:${current?.id ?? ""}:${current?.revision ?? 0}:${reload}`} definition={definition}
        current={current} busy={busy} save={entry => void act(async () => {
          await commerceApi(`${endpoint}/${entry.id}`, { method: "PUT", body: JSON.stringify({ revision: entry.revision, values: entry.values }) });
          setCurrent(undefined); setReload(value => value + 1);
        }, "Entry saved")} />
    </>}
  </section>;
}

function DefinitionForm({ definition, busy, save }: { definition?: Definition; busy: boolean; save: (value: Definition) => void }) {
  const [draft, setDraft] = useState(definition ?? empty);
  const update = (index: number, patch: Partial<Field>) => setDraft(value => ({
    ...value, fields: value.fields.map((entry, offset) => offset === index ? { ...entry, ...patch } : entry),
  }));
  function submit(event: FormEvent<HTMLFormElement>) { event.preventDefault(); save(draft); }
  return <form className="campaign-form" onSubmit={submit}>
    <fieldset disabled={busy}><legend>Definition</legend>
      <div className="form-row">
        <label>Type <select disabled={Boolean(definition)} value={draft.namespace} onChange={event => setDraft({ ...draft, namespace: event.target.value as Definition["namespace"], public: false })}>
          <option value="record">Metaobject</option><option value="product">Product metafields</option>
        </select></label>
        <label>Key <input disabled={Boolean(definition)} required pattern={keyPattern} value={draft.key} onChange={event => setDraft({ ...draft, key: event.target.value })} /></label>
        <label>Label <input required minLength={2} maxLength={80} value={draft.label} onChange={event => setDraft({ ...draft, label: event.target.value })} /></label>
      </div>
      {draft.namespace === "product" && <label><input type="checkbox" checked={draft.public} onChange={event => setDraft({ ...draft, public: event.target.checked })} /> Publish values on the local product page</label>}
      {draft.fields.map((item, index) => <fieldset key={index}><legend>Field {index + 1}</legend>
        <div className="form-row">
          <label>Field key <input required pattern={keyPattern} value={item.key} onChange={event => update(index, { key: event.target.value })} /></label>
          <label>Field label <input required minLength={2} maxLength={80} value={item.label} onChange={event => update(index, { label: event.target.value })} /></label>
          <label>Value type <select value={item.type} onChange={event => update(index, { type: event.target.value as Field["type"] })}>
            {kinds.map(kind => <option key={kind}>{kind}</option>)}
          </select></label>
          <label><input type="checkbox" checked={item.required} onChange={event => update(index, { required: event.target.checked })} /> Required</label>
          <button type="button" className="secondary" disabled={draft.fields.length <= 1} onClick={() => setDraft({ ...draft, fields: draft.fields.filter((_, offset) => offset !== index) })}>Remove field {index + 1}</button>
        </div>
      </fieldset>)}
      <div className="theme-editor-buttons">
        <button type="button" className="secondary" disabled={draft.fields.length >= 16} onClick={() => setDraft({ ...draft, fields: [...draft.fields, field()] })}>Add field</button>
        <button className="primary">Save definition</button>
      </div>
    </fieldset>
  </form>;
}

function EntryForm({ definition, current, busy, save }: { definition: Definition; current?: Entry; busy: boolean; save: (value: Entry) => void }) {
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const values = Object.fromEntries(definition.fields.map(item => {
      const text = String(form.get(`value:${item.key}`) ?? "");
      return [item.key, !text ? null : item.type === "INTEGER" ? Number(text) : item.type === "BOOLEAN" ? text === "true" : text];
    }));
    save({ id: current?.id ?? String(form.get("id")), revision: current?.revision ?? 0, values });
  }
  return <form className="campaign-form" onSubmit={submit}>
    <fieldset disabled={busy}><legend>{current ? "Edit entry" : "New entry"}</legend>
      <label>{definition.namespace === "product" ? "Product ID" : "Entry key"}
        <input name="id" required disabled={Boolean(current)} defaultValue={current?.id} pattern={definition.namespace === "product" ? uuidPattern : keyPattern} /></label>
      {definition.fields.map(item => <label key={item.key}>{item.label}
        {item.type === "BOOLEAN"
          ? <select name={`value:${item.key}`} required={item.required} defaultValue={String(current?.values[item.key] ?? "")}>
            <option value="">Choose a value</option><option value="true">Yes</option><option value="false">No</option>
          </select>
          : <input name={`value:${item.key}`} type={item.type === "DATE" ? "date" : item.type === "INTEGER" ? "number" : "text"}
            maxLength={500} required={item.required} defaultValue={String(current?.values[item.key] ?? "")} />}
      </label>)}
      <button className="primary">Save entry</button>
    </fieldset>
  </form>;
}

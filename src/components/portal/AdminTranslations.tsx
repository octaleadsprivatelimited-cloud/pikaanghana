import { useEffect, useState, type FormEvent } from "react";
import { commerceApi } from "@/lib/commerce-api";
import { localJournalAvailable } from "@/lib/content-page";
import { storefrontLanguages, translationAdminPath, translationKinds, type TranslationCopy, type TranslationEntry, type TranslationKind, type TranslationTarget } from "../../../commerce-api/src/local-translation-contract";

type Items = { items: TranslationTarget[]; page: number; next: boolean };
const empty = { title: "", description: "" };
const explain = (error: unknown) => error instanceof Error ? error.message : "The translation could not be saved.";

export function AdminTranslations({ canEdit, canPublish }: { canEdit: boolean; canPublish: boolean }) {
  const [local, setLocal] = useState(false);
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<TranslationKind>("PRODUCT");
  const [language, setLanguage] = useState<"hi" | "te">("hi");
  const [item, setItem] = useState<TranslationTarget>();
  const [draft, setDraft] = useState<TranslationCopy>(empty);
  const [stored, setStored] = useState<TranslationEntry>();
  const [term, setTerm] = useState("");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [items, setItems] = useState<Items>();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const path = item ? `${translationAdminPath}/${kind}/${encodeURIComponent(item.key)}/${language}` : "";
  const dirty = JSON.stringify(draft) !== JSON.stringify(stored?.draft ?? empty);
  useEffect(() => { setLocal(localJournalAvailable()); }, []);
  useEffect(() => {
    if (!local || !open) return;
    const controller = new AbortController(), search = new URLSearchParams({ kind, q: query, page: String(page) });
    commerceApi<Items>(`${translationAdminPath}?${search}`, { signal: controller.signal }).then(result => {
      if (!controller.signal.aborted) setItems(result);
    }).catch(reason => { if (!controller.signal.aborted) setError(explain(reason)); });
    return () => controller.abort();
  }, [kind, query, page, local, open]);
  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();
    setBusy(true);
    commerceApi<TranslationEntry>(path, { signal: controller.signal }).then(result => {
      if (!controller.signal.aborted) { setStored(result); setDraft(result.draft ?? empty); }
    }).catch(reason => { if (!controller.signal.aborted) setError(explain(reason)); })
      .finally(() => { if (!controller.signal.aborted) setBusy(false); });
    return () => controller.abort();
  }, [path]);
  if (!local) return null;
  function allowChange() {
    if (dirty && !window.confirm("Discard unsaved translation changes?")) return false;
    setStored(undefined); setDraft(empty); setError(""); setNotice(""); setBusy(false);
    return true;
  }
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!stored || busy) return;
    await request("", "PUT", { revision: stored.revision, copy: draft }, "Translation draft saved.");
  }
  async function request(suffix: string, method: string, data: object, message: string) {
    setBusy(true); setError(""); setNotice("");
    try {
      const result = await commerceApi<TranslationEntry>(path + suffix, { method, body: JSON.stringify(data) });
      setStored(result); setDraft(result.draft ?? empty); setNotice(message);
    } catch (reason) { setError(explain(reason)); }
    finally { setBusy(false); }
  }
  return <details className="panel local-content-list" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>Storefront translations</summary>
    <p>Write Hindi or Telugu copy for a product, collection, or page. Shoppers can choose their language from the storefront footer.</p>
    {error && <p role="alert">{error}</p>}{notice && <p role="status">{notice}</p>}
    <div className="local-content-controls">
      <label>Content type<select value={kind} disabled={busy} onChange={event => {
        if (allowChange()) { setKind(event.target.value as TranslationKind); setItem(undefined); setPage(1); }
      }}>{translationKinds.map(key => <option key={key} value={key}>{key[0] + key.slice(1).toLowerCase()}</option>)}</select></label>
      <label>Language<select value={language} disabled={busy} onChange={event => {
        if (allowChange()) setLanguage(event.target.value as "hi" | "te");
      }}><option value="hi" lang="hi">{storefrontLanguages.hi}</option><option value="te" lang="te">{storefrontLanguages.te}</option></select></label>
    </div>
    <form className="local-content-controls" onSubmit={event => { event.preventDefault(); setPage(1); setQuery(term); }}>
      <label>Find content<input type="search" maxLength={60} value={term} onChange={event => setTerm(event.target.value)} /></label>
      <button className="secondary">Search</button>
    </form>
    <div className="local-content-controls" aria-label="Content to translate">
      {items?.items.map(entry => <button type="button" className="secondary" key={entry.key} disabled={busy || item?.key === entry.key} onClick={() => {
        if (allowChange()) setItem(entry);
      }}>{entry.title}</button>)}
      {items && !items.items.length && <p>No matching content.</p>}
    </div>
    {(page > 1 || items?.next) && <div className="local-content-controls">
      <button type="button" className="secondary" disabled={page === 1} onClick={() => setPage(value => value - 1)}>Previous</button>
      <span>Page {page}</span><button type="button" className="secondary" disabled={!items?.next} onClick={() => setPage(value => value + 1)}>Next</button>
    </div>}
    {stored && <section aria-busy={busy}>
      <h3>{item?.title}</h3>
      <p>{stored.published ? "Published translation" : "Draft translation"}</p>
      <form className="campaign-form" onSubmit={save}>
        <label>Translated title<input lang={language} required maxLength={150} value={draft.title} readOnly={!canEdit} onChange={event => setDraft({ ...draft, title: event.target.value })} /></label>
        <label>Translated description<textarea lang={language} required maxLength={20_000} value={draft.description} readOnly={!canEdit} onChange={event => setDraft({ ...draft, description: event.target.value })} /></label>
        {canEdit && <button className="secondary" disabled={!dirty || busy}>Save translation draft</button>}
      </form>
      {canPublish && <div className="local-content-controls">
        <button type="button" className="secondary" disabled={busy || dirty || !stored.draft} onClick={() => void request("/publication", "PATCH", { revision: stored.revision, action: "publish" }, "Translation published.")}>Publish translation</button>
        {stored.published && <button type="button" className="secondary" disabled={busy || dirty} onClick={() => void request("/publication", "PATCH", { revision: stored.revision, action: "unpublish" }, "Translation unpublished.")}>Unpublish translation</button>}
      </div>}
      {!!stored.versions.length && <details><summary>Translation versions</summary>
        {stored.versions.map(entry => <div className="local-content-controls" key={entry.revision}>
          <span>Version {entry.revision} · {entry.kind.toLowerCase()}</span>
          <time dateTime={entry.at}>{new Date(entry.at).toLocaleString()}</time>
          {entry.copy && canEdit && <button type="button" className="secondary" disabled={busy || dirty} onClick={() => void request("/restore", "POST", { revision: stored.revision, sourceRevision: entry.revision }, "Version restored as a draft.")}>Restore to draft</button>}
        </div>)}
      </details>}
    </section>}
  </details>;
}

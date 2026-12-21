import { useEffect, useState } from "react";
import { commerceApi } from "@/lib/commerce-api";
import { localJournalAvailable } from "@/lib/content-page";
import { plainProductDescription } from "../../../commerce-api/src/product-presentation-contract";

const assistantPath = "/api/v1/admin/local-assistant";
type Recommendation = { id: string; name: string; slug: string };

function useAssistantStatus(scope?: "support") {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (!localJournalAvailable()) return;
    const controller = new AbortController();
    void commerceApi<{ available: boolean }>(`${assistantPath}/${scope ? `${scope}/` : ""}status`, { signal: controller.signal })
      .then(result => { if (!controller.signal.aborted) setReady(result.available); }).catch(() => {});
    return () => controller.abort();
  }, [scope]);
  return ready;
}

export function LocalCatalogAssistant({ id, name, category, details, relatedIds, onApply, onRelated }: {
  id?: string; name: string; category: string; details: string; relatedIds: string[];
  onApply: (text: string) => void; onRelated: (ids: string[]) => void;
}) {
  const ready = useAssistantStatus();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [draft, setDraft] = useState("");
  const [items, setItems] = useState<Recommendation[]>();
  const additional = items?.filter(item => !relatedIds.includes(item.id)) ?? [];
  const facts = plainProductDescription(details).slice(0, 1600);
  async function request(kind: "description" | "recommendations") {
    setBusy(true); setError("");
    try {
      if (kind === "description") {
        const result = await commerceApi<{ text: string }>(`${assistantPath}/description`, {
          method: "POST", body: JSON.stringify({ name, category, details: facts }),
        });
        setDraft(result.text);
      } else {
        const result = await commerceApi<{ items: Recommendation[] }>(`${assistantPath}/recommendations`, {
          method: "POST", body: JSON.stringify({ productId: id }),
        });
        setItems(result.items);
      }
    } catch (reason) { setError(reason instanceof Error ? reason.message : "The assistant could not prepare a draft."); }
    finally { setBusy(false); }
  }
  if (!ready) return null;
  return <details className="catalog-media-library">
    <summary>Local AI assistant</summary>
    <p>Add product facts to the description field before drafting. Review suggested copy before saving.</p>
    <button type="button" className="secondary" disabled={busy || name.trim().length < 2 || category.trim().length < 2 || facts.length < 10} onClick={() => void request("description")}>Draft description</button>
    {id && <button type="button" className="secondary" disabled={busy} onClick={() => void request("recommendations")}>Suggest related products</button>}
    {busy && <p role="status">Preparing a suggestion…</p>}
    {error && <p role="alert">{error}</p>}
    {draft && <div><p>{draft}</p><button type="button" className="secondary" onClick={() => { onApply(draft); setDraft(""); }}>Use in editor</button></div>}
    {items && (items.length ? <ul>{items.map(item => <li key={item.id}><a href={`/product/${encodeURIComponent(item.slug)}`}>{item.name}</a></li>)}</ul> : <p>No related products were suggested.</p>)}
    {additional.length > 0 && relatedIds.length < 10 && <button type="button" className="secondary" onClick={() => onRelated([...relatedIds, ...additional.map(item => item.id)].slice(0, 10))}>Add to related products</button>}
  </details>;
}

export function LocalSupportAssistant({ onApply }: { onApply: (text: string) => void }) {
  const ready = useAssistantStatus("support");
  const [topic, setTopic] = useState("DELIVERY");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [draft, setDraft] = useState("");
  async function generate() {
    setBusy(true); setError("");
    try {
      const result = await commerceApi<{ text: string }>(`${assistantPath}/support`, { method: "POST", body: JSON.stringify({ topic }) });
      setDraft(result.text);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "The assistant could not prepare a reply."); }
    finally { setBusy(false); }
  }
  if (!ready) return null;
  return <details className="catalog-media-library"><summary>Draft a support reply</summary>
    <label>Help topic<select value={topic} disabled={busy} onChange={event => { setTopic(event.target.value); setDraft(""); }}>
      <option value="DELIVERY">Delivery</option><option value="RETURNS">Returns</option><option value="SIZING">Sizing</option>
    </select></label>
    <button type="button" className="secondary" disabled={busy} onClick={() => void generate()}>{busy ? "Drafting…" : "Get draft"}</button>
    {error && <p role="alert">{error}</p>}
    {draft && <div><p>{draft}</p><button type="button" className="secondary" onClick={() => { onApply(draft); setDraft(""); }}>Use in reply</button></div>}
  </details>;
}

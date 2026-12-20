import { useEffect, useState } from "react";
import { toast } from "sonner";
import { commerceApi } from "@/lib/commerce-api";
import { loadPortalSession } from "@/lib/portal-auth";
import { localCampaignHost } from "@/lib/local-campaign-tracking";

type Question = { id: string; question: string; answer: string | null; revision?: number; status?: string; product?: { name: string } };
type Result = { rows: Question[]; page: number; pages: number };
function questionError(error: unknown) {
  return error instanceof Error ? error.message : "The question could not be saved.";
}
export function ProductQuestions({ id }: { id: string }) {
  const [result, setResult] = useState<Result>();
  const [page, setPage] = useState(1);
  const [customer, setCustomer] = useState(false);
  const [busy, setBusy] = useState(false);
  const url = `/api/v1/catalog/products/${id}/questions`;
  useEffect(() => {
    if (!localCampaignHost()) return;
    let active = true;
    void commerceApi<Result>(`${url}?page=${page}`).then(value => { if (active) setResult(value); }).catch(() => {});
    return () => { active = false; };
  }, [url, page]);
  useEffect(() => {
    if (localCampaignHost()) void loadPortalSession().then(value => setCustomer(value.role === "CUSTOMER")).catch(() => {});
  }, []);
  if (!result) return null;
  return <section className="product-reviews" aria-label="Product questions">
    <header><h2>Product questions</h2>{!result.rows.length && <p>No published questions yet.</p>}</header>
    {result.rows.map(row => <article key={row.id}><h3>{row.question}</h3><p>{row.answer}</p></article>)}
    {result.pages > 1 && <nav aria-label="Question pages"><button type="button" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button><span>Page {page} of {result.pages}</span><button type="button" disabled={page >= result.pages} onClick={() => setPage(page + 1)}>Next</button></nav>}
    {customer ? <details><summary>Ask a product question</summary><form onSubmit={async event => {
      event.preventDefault(); const form = event.currentTarget; setBusy(true);
      try {
        await commerceApi(url, { method: "POST", body: JSON.stringify({ question: new FormData(form).get("question") }) });
        form.reset(); toast.success("Question sent for moderation");
      } catch (error) { toast.error(questionError(error)); } finally { setBusy(false); }
    }}><label>Question<textarea name="question" minLength={10} maxLength={500} required /></label><button disabled={busy}>Send question</button></form></details> : <a href="/login">Sign in to ask a question</a>}
  </section>;
}

const adminPath = "/api/v1/admin/product-questions";
export function AdminProductQuestions({ editable }: { editable: boolean }) {
  const [result, setResult] = useState<Result>();
  const [page, setPage] = useState(1);
  const [busy, setBusy] = useState("");
  const [version, setVersion] = useState(0);
  useEffect(() => {
    if (!localCampaignHost()) return;
    let active = true;
    void commerceApi<Result>(`${adminPath}?page=${page}`).then(value => { if (active) setResult(value); }).catch(() => {});
    return () => { active = false; };
  }, [page, version]);
  if (!result) return null;
  return <details className="panel admin-commerce-evidence"><summary>Product questions</summary>
    {!result.rows.length && <p>There are no questions to review.</p>}
    {result.rows.map(row => <article key={`${row.id}:${row.revision}`}>
      <h3>{row.product?.name}</h3><p>{row.question}</p>
      {editable ? <form onSubmit={async event => {
        event.preventDefault(); const form = new FormData(event.currentTarget); setBusy(row.id);
        try {
          await commerceApi(`${adminPath}/${row.id}`, { method: "PATCH", body: JSON.stringify({ status: form.get("status"), answer: form.get("answer"), revision: row.revision }) });
          toast.success("Question decision saved"); setVersion(value => value + 1);
        } catch (error) { toast.error(questionError(error)); } finally { setBusy(""); }
      }}>
        <label>Answer<textarea name="answer" maxLength={1500} defaultValue={row.answer || ""} /></label>
        <label>Decision<select name="status" defaultValue={row.status === "REJECTED" ? "REJECTED" : "PUBLISHED"}><option value="PUBLISHED">Publish answer</option><option value="REJECTED">Reject question</option></select></label>
        <button className="secondary" disabled={!!busy}>Save decision</button>
      </form> : <p>{row.status}</p>}
    </article>)}
    {result.pages > 1 && <nav aria-label="Question moderation pages"><button className="secondary" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button><button className="secondary" disabled={page >= result.pages} onClick={() => setPage(page + 1)}>Next</button></nav>}
  </details>;
}

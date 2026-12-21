import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { commerceApi } from "@/lib/commerce-api";
import { loadPortalSession } from "@/lib/portal-auth";
import { ReviewAttachments, ReviewMediaEditor, type ReviewAttachment } from "./ReviewMedia";

type Review = { id: string; title: string; body: string; rating: number; status?: string; verified: boolean; helpfulCount: number; votedHelpful?: boolean; merchantReply?: string; createdAt: string; media?: ReviewAttachment[] };
type ReviewList = { rows: Review[]; pages: number; count: number; average: number | null };
type OwnReview = { review: Review | null; eligible: boolean };
const explain = (error: unknown) => error instanceof Error ? error.message : "Could not save the review.";

export function ProductReviews({ id }: { id: string }) {
  const path = `/api/v1/catalog/products/${id}/reviews`;
  const [result, setResult] = useState<ReviewList>();
  const [mine, setMine] = useState<OwnReview | null>(null);
  const [signedIn, setSignedIn] = useState(false);
  const [sort, setSort] = useState("RECENT");
  const [page, setPage] = useState(1);
  const [busy, setBusy] = useState(false);
  const refresh = useCallback(() => {
    void commerceApi<ReviewList>(`${path}?sort=${sort}&page=${page}`).then(setResult).catch(() => {});
  }, [path, sort, page]);
  const refreshMine = useCallback(() => {
    void commerceApi<OwnReview>(`${path}/mine`).then(setMine).catch(() => {});
  }, [path]);
  useEffect(refresh, [refresh]);
  useEffect(() => {
    let current = true;
    void loadPortalSession().then(session => {
      if (current && session?.role === "CUSTOMER") { setSignedIn(true); refreshMine(); }
    }).catch(() => {});
    return () => { current = false; };
  }, [refreshMine]);
  useEffect(() => { if (signedIn) refresh(); }, [signedIn, refresh]);
  if (!result) return null;
  const submitFeedback = async (reviewId: string, body: { kind: "HELPFUL"; active: boolean } | { kind: "REPORT"; reason: string }) => {
    if (busy) return;
    setBusy(true);
    try {
      await commerceApi(`/api/v1/catalog/reviews/${reviewId}/feedback`, { method: "POST", body: JSON.stringify(body) });
      if (body.kind === "REPORT") toast.success("Review reported");
      refresh();
    } catch (error) { toast.error(explain(error)); }
    finally { setBusy(false); }
  };
  return <section className="product-reviews" aria-label="Customer reviews">
    <header><h2>Customer reviews</h2><p>{result.average === null ? "No published reviews yet" : `${result.average.toFixed(1)} out of 5 · ${result.count} reviews`}</p>
      {result.count > 0 && <label>Sort reviews <select value={sort} onChange={event => { setPage(1); setSort(event.target.value); }}><option value="RECENT">Most recent</option><option value="HELPFUL">Most helpful</option><option value="TOP">Highest rated</option></select></label>}
    </header>
    {result.rows.map(review => <article key={review.id}>
      <p><b>{review.rating}/5</b> {review.verified && " · Verified purchase"}</p><h3>{review.title}</h3><p>{review.body}</p>
      <ReviewAttachments reviewId={review.id} items={review.media} visibility="public" />
      {review.merchantReply && <blockquote><b>pikaanghana</b><p>{review.merchantReply}</p></blockquote>}
      <div className="review-actions">
        {signedIn && mine?.review?.id !== review.id ? <>
          <button type="button" disabled={busy} aria-pressed={!!review.votedHelpful} onClick={() => void submitFeedback(review.id, { kind: "HELPFUL", active: !review.votedHelpful })}>Helpful ({review.helpfulCount})</button>
          <details><summary>Report review</summary><form onSubmit={event => { event.preventDefault(); void submitFeedback(review.id, { kind: "REPORT", reason: String(new FormData(event.currentTarget).get("reason") || "") }); }}>
            <label>Reason<textarea name="reason" required minLength={5} maxLength={500} /></label><button disabled={busy}>Send report</button>
          </form></details>
        </> : <small>{review.helpfulCount} found this helpful</small>}
      </div>
    </article>)}
    {result.pages > 1 && <nav aria-label="Review pages"><button type="button" disabled={page === 1} onClick={() => setPage(page - 1)}>Previous</button><span>Page {page} of {result.pages}</span><button type="button" disabled={page >= result.pages} onClick={() => setPage(page + 1)}>Next</button></nav>}
    {!signedIn ? <p><a href="/login">Sign in</a> to review a purchase.</p> : mine?.eligible ? <details>
      <summary>{mine.review ? "Manage your review" : "Write a review"}</summary>
      <form key={mine.review ? `${mine.review.id}:${mine.review.status}` : "new-review"} onSubmit={async event => {
        event.preventDefault();
        const values = new FormData(event.currentTarget); setBusy(true);
        try {
          await commerceApi(`${path}/mine`, { method: "PUT", body: JSON.stringify({ rating: Number(values.get("rating")), title: values.get("title"), body: values.get("review") }) });
          toast.success("Review submitted for moderation"); refreshMine(); refresh();
        } catch (error) { toast.error(explain(error)); } finally { setBusy(false); }
      }}>
        {mine.review && <p>Review status · {mine.review.status?.toLowerCase()}</p>}
        <label>Rating <select name="rating" defaultValue={mine.review?.rating || 5}>{[5,4,3,2,1].map(rating => <option key={rating} value={rating}>{rating} out of 5</option>)}</select></label>
        <label>Title<input name="title" required maxLength={120} defaultValue={mine.review?.title || ""} /></label>
        <label>Review<textarea name="review" required minLength={12} maxLength={3000} defaultValue={mine.review?.body || ""} /></label>
        <div className="review-actions"><button disabled={busy}>Submit for review</button>
          {!!mine.review && <button type="button" disabled={busy} onClick={async () => {
            if (!window.confirm("Delete your review?")) return;
            setBusy(true);
            try { await commerceApi(`${path}/mine`, { method: "DELETE" }); toast.success("Review deleted"); refreshMine(); refresh(); }
            catch (error) { toast.error(explain(error)); } finally { setBusy(false); }
          }}>Delete review</button>}
        </div>
      </form>
      {mine.review && <ReviewMediaEditor key={mine.review.id} reviewId={mine.review.id} items={mine.review.media} onChange={() => { refreshMine(); refresh(); }} />}
    </details> : null}
  </section>;
}

type ModerationReview = Review & { product: { name: string }; feedback: { reason: string }[] };
export function AdminReviewModeration({ editable }: { editable: boolean }) {
  const [reviews, setReviews] = useState<ModerationReview[]>();
  const [busy, setBusy] = useState("");
  const refresh = useCallback(() => void commerceApi<ModerationReview[]>("/api/v1/admin/reviews").then(setReviews).catch(() => {}), []);
  useEffect(refresh, [refresh]);
  if (!reviews) return null;
  return <details className="panel admin-commerce-evidence"><summary>Review moderation ({reviews.length})</summary>
    {reviews.map(review => <article key={review.id}>
      <h3>{review.product.name} · {review.rating}/5</h3><b>{review.title}</b><p>{review.body}</p>
      <ReviewAttachments reviewId={review.id} items={review.media} visibility="admin" />
      {!!review.feedback.length && <ul aria-label="Report reasons">{review.feedback.map((report, index) => <li key={index}>{report.reason}</li>)}</ul>}
      {editable ? <form onSubmit={async event => {
        event.preventDefault();
        const values = new FormData(event.currentTarget); setBusy(review.id);
        try {
          await commerceApi(`/api/v1/admin/reviews/${review.id}`, { method: "PATCH", body: JSON.stringify({ status: values.get("status"), reply: values.get("reply"), mediaIds: review.media?.map(item => item.id) ?? [] }) });
          toast.success("Review decision saved"); refresh();
        } catch (error) { toast.error(explain(error)); refresh(); } finally { setBusy(""); }
      }}>
        <label>Status<select name="status" defaultValue={review.status}><option value="PENDING">Pending</option><option value="APPROVED">Publish</option><option value="REJECTED">Reject</option></select></label>
        <label>Public reply<textarea name="reply" defaultValue={review.merchantReply || ""} maxLength={1500} /></label><button className="secondary" disabled={!!busy}>Save decision</button>
      </form> : <p>{review.status}</p>}
    </article>)}
  </details>;
}

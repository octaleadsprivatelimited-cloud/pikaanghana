import { useEffect, useState, type FormEvent } from "react";
import { commerceApi, CommerceApiError } from "@/lib/commerce-api";
import type { BlogIndexPost } from "../../../commerce-api/src/content-layout-contract";
import "../portal/content-workspaces.css";
import { useStorefrontConfig } from "@/lib/storefront-config";
import { formatStoreDate } from "../../../commerce-api/src/locale-presentation";

const journalPath = "/api/v1/storefront/journal";
const message = (error: unknown) => error instanceof Error ? error.message : "The journal is temporarily unavailable.";
type Filters = { category: string; tag: string };
type BlogList = { items: BlogIndexPost[]; page: number; next: boolean };

export function StoreJournalIndex() {
  const presentation = useStorefrontConfig();
  const [filters, setFilters] = useState<Filters>({ category: "", tag: "" });
  const [criteria, setCriteria] = useState<Filters>(filters);
  const [page, setPage] = useState(1);
  const [result, setResult] = useState<BlogList>();
  const [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    const query = new URLSearchParams({ page: String(page) });
    if (criteria.category) query.set("category", criteria.category);
    if (criteria.tag) query.set("tag", criteria.tag);
    setError("");
    commerceApi<BlogList>(`${journalPath}?${query}`, { signal: controller.signal }).then(value => {
      if (!controller.signal.aborted) setResult(value);
    }).catch(reason => { if (!controller.signal.aborted) setError(message(reason)); });
    return () => controller.abort();
  }, [page, criteria]);
  const refine = (value: Filters) => { setPage(1); setFilters(value); setCriteria(value); };
  return <main className="information-page journal-page">
    <header><h1>pikaanghana journal</h1></header>
    <form className="local-content-controls" onSubmit={event => {
      event.preventDefault(); refine({ category: filters.category.trim(), tag: filters.tag.trim() });
    }}>
      <label>Category<input maxLength={40} value={filters.category} onChange={event => setFilters(previous => ({ ...previous, category: event.target.value }))} /></label>
      <label>Tag<input maxLength={40} value={filters.tag} onChange={event => setFilters(previous => ({ ...previous, tag: event.target.value }))} /></label>
      <button type="submit" className="btn outline">Filter posts</button>
      {(criteria.category || criteria.tag) && <button type="button" className="btn outline" onClick={() => refine({ category: "", tag: "" })}>Clear filters</button>}
    </form>
    {error ? <p role="alert">{error}</p> : !result ? <p role="status">Loading journal…</p> : !result.items.length ? <p>No journal posts match these filters.</p> :
      result.items.map(post => <article key={post.slug}>
        <p className="journal-labels"><button type="button" className="inline-policy-button" onClick={() => refine({ category: post.blog.category, tag: "" })}>{post.blog.category}</button>
          {" · "}<time dateTime={post.publishedAt}>{formatStoreDate(post.publishedAt, presentation)}</time></p>
        <h2><a href={`/pages/${post.slug}`}>{post.title}</a></h2>
        <p>{post.blog.excerpt}</p>
        {!!post.blog.tags.length && <div className="local-content-controls" aria-label="Tags">{post.blog.tags.map(tag =>
          <button type="button" className="inline-policy-button" key={tag} onClick={() => refine({ category: "", tag })}>{tag}</button>)}</div>}
      </article>)
    }
    {(page > 1 || result?.next) && <div className="local-content-controls" aria-label="Journal pages">
      <button className="btn outline" type="button" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button>
      <span>Page {page}</span>
      <button className="btn outline" type="button" disabled={!result?.next} onClick={() => setPage(page + 1)}>Next</button>
    </div>}
  </main>;
}

type JournalComments = { comments: { id: string; body: string; createdAt: string }[]; page: number; next: boolean; open: boolean };
export function StoreJournalComments({ slug }: { slug: string }) {
  const presentation = useStorefrontConfig();
  const path = `${journalPath}/${encodeURIComponent(slug)}/comments`;
  const [page, setPage] = useState(1);
  const [data, setData] = useState<JournalComments>();
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [signin, setSignin] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    commerceApi<JournalComments>(`${path}?page=${page}`, { signal: controller.signal })
      .then(value => { if (!controller.signal.aborted) setData(value); })
      .catch(reason => {
        if (!controller.signal.aborted && (!(reason instanceof CommerceApiError) || reason.status !== 404)) setError(message(reason));
      });
    return () => controller.abort();
  }, [path, page]);

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true); setError(""); setNotice(""); setSignin(false);
    const form = event.currentTarget;
    try {
      await commerceApi(path, { method: "POST", body: JSON.stringify({ body: new FormData(form).get("body") }) });
      form.reset();
      setNotice("Your comment is awaiting moderation.");
    } catch (reason) {
      if (reason instanceof CommerceApiError && (reason.status === 401 || reason.status === 403)) setSignin(true);
      setError(message(reason));
    } finally { setBusy(false); }
  }
  if (!data && !error) return null;
  return <section aria-label="Article comments">
    <h2>Comments</h2>
    {error && <p role="alert">{error} {signin && <a href="/login">Sign in</a>}</p>}
    {notice && <p role="status">{notice}</p>}
    {data && !data.comments.length && <p>No published comments yet.</p>}
    {data?.comments.map(comment => <article key={comment.id}>
      <p className="whitespace-pre-line break-words">{comment.body}</p>
      <time dateTime={comment.createdAt}>{formatStoreDate(comment.createdAt, presentation)}</time>
    </article>)}
    {(page > 1 || data?.next) && <div className="local-content-controls" aria-label="Comment pages">
      <button type="button" className="btn outline" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button>
      <span>Page {page}</span>
      <button type="button" className="btn outline" disabled={!data?.next} onClick={() => setPage(page + 1)}>Next</button>
    </div>}
    {data?.open && <form className="local-content-layout" onSubmit={send}>
      <label>Your comment<textarea name="body" rows={3} minLength={3} maxLength={1000} required /></label>
      <button type="submit" className="btn outline" disabled={busy}>Submit comment</button>
    </form>}
  </section>;
}

import { useEffect, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { commerceApi, commerceDownload } from "@/lib/commerce-api";
import "./review-media.css";

export type ReviewAttachment = { id: string; kind: string; caption: string };
type Visibility = "public" | "mine" | "admin";
const root = (reviewId: string) => `/api/v1/catalog/reviews/${reviewId}/media`;
const apiOrigin = (import.meta.env.VITE_COMMERCE_API_URL || "").replace(/\/$/, "");
const describe = (error: unknown) => error instanceof Error ? error.message : "The attachment could not be saved.";

function ReviewMediaItem({ item, path, visibility }: { item: ReviewAttachment; path: string; visibility: Visibility }) {
  const [source, setSource] = useState(visibility === "public" ? apiOrigin + path : "");
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState("");
  useEffect(() => {
    if (!loading || visibility === "public") return;
    let active = true;
    let preview = "";
    void commerceDownload(path).then(blob => {
      if (!active) return;
      preview = URL.createObjectURL(blob);
      setSource(preview);
    }).catch(error => { if (active) { setLoadError(describe(error)); setLoading(false); } });
    return () => { active = false; if (preview) URL.revokeObjectURL(preview); };
  }, [loading, path, visibility]);

  return <figure className="review-media-item">
    {source ? item.kind === "VIDEO"
      ? <video src={source} controls playsInline preload={visibility === "public" ? "none" : "metadata"} aria-label={item.caption} />
      : <img src={source} alt={item.caption} loading="lazy" />
      : <button type="button" className="secondary" disabled={loading} onClick={() => { setLoadError(""); setLoading(true); }}>
        {loading ? "Loading…" : item.kind === "VIDEO" ? "Preview video" : "Preview photo"}
      </button>}
    <figcaption>{item.caption}</figcaption>
    {loadError && <p role="alert">{loadError}</p>}
  </figure>;
}

export function ReviewAttachments({ reviewId, items = [], visibility, onRemove, busy }: {
  reviewId: string; items?: ReviewAttachment[]; visibility: Visibility; onRemove?: (id: string) => void; busy?: boolean;
}) {
  if (!items.length) return null;
  return <ul className="review-media-grid" aria-label="Review attachments">
    {items.map(item => {
      const path = visibility === "admin" ? `/api/v1/admin/reviews/${reviewId}/media/${item.id}`
        : `${root(reviewId)}/${item.id}${visibility === "mine" ? "/mine" : ""}`;
      return <li key={item.id}>
        <ReviewMediaItem item={item} path={path} visibility={visibility} />
        {onRemove && <button type="button" disabled={busy} onClick={() => onRemove(item.id)} aria-label={`Remove ${item.caption}`}>Remove</button>}
      </li>;
    })}
  </ul>;
}

export function ReviewMediaEditor({ reviewId, items = [], onChange }: { reviewId: string; items?: ReviewAttachment[]; onChange: () => void }) {
  const [busy, setBusy] = useState(false);

  async function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget, data = new FormData(form), file = data.get("file");
    if (!(file instanceof File) || file.size <= 0 || file.size > 8 * 1024 * 1024) { toast.error("Choose a file up to 8 MB."); return; }
    setBusy(true);
    try {
      await commerceApi(root(reviewId), { method: "POST", body: data });
      form.reset();
      toast.success("Attachment submitted for moderation.");
      onChange();
    } catch (error) { toast.error(describe(error)); }
    finally { setBusy(false); }
  }

  async function remove(id: string) {
    setBusy(true);
    try {
      await commerceApi(`${root(reviewId)}/${id}`, { method: "DELETE" });
      toast.success("Attachment removed.");
      onChange();
    } catch (error) { toast.error(describe(error)); }
    finally { setBusy(false); }
  }
  return <section className="review-media-editor" aria-label="Manage your review attachments">
    <h3>Review photos and videos</h3>
    <p>Add up to four JPEG, PNG, WebP or MP4 files, up to 8 MB each. A moderator reviews additions before they appear.</p>
    <ReviewAttachments reviewId={reviewId} items={items} visibility="mine" onRemove={id => void remove(id)} busy={busy} />
    {items.length < 4 && <form onSubmit={upload}>
      <label>Photo or video<input type="file" name="file" accept="image/jpeg,image/png,image/webp,video/mp4" required /></label>
      <label>Describe the photo or video<input name="caption" minLength={3} maxLength={160} required /></label>
      <button disabled={busy}>Add attachment</button>
    </form>}
  </section>;
}

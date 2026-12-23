import { useEffect, useRef, useState, type FormEvent } from "react";
import { ExternalLink, ImagePlus, Trash2 } from "lucide-react";
import { categories } from "@/data/commerce";
import { commerceApi } from "@/lib/commerce-api";
import { categorySlots, styleImageChangeKey, type StyleImage, type StyleImageList } from "@/lib/hero-slides";

const endpoint = "/api/v1/admin/style-images";
type Slot = StyleImage["slot"];

export function AdminStyleImages({ editable }: { editable: boolean }) {
  const [images, setImages] = useState<StyleImage[]>();
  const [reload, setReload] = useState(0);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const saving = useRef(false);
  const section = useRef<HTMLElement>(null);
  useEffect(() => {
    if (window.location.hash !== "#find-your-style") return;
    const frame = requestAnimationFrame(() => section.current?.scrollIntoView({ block: "start" }));
    return () => cancelAnimationFrame(frame);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void commerceApi<StyleImageList>(endpoint, { signal: controller.signal })
      .then(result => { if (!controller.signal.aborted) setImages(result.images); })
      .catch(() => { if (!controller.signal.aborted) setError("Could not load collection images."); });
    return () => controller.abort();
  }, [reload]);

  async function save(slot: Slot, previous?: StyleImage, form?: FormData) {
    if (!editable || saving.current || (!form && !previous)) return;
    saving.current = true;
    setBusy(true);
    setError("");
    setStatus("");
    try {
      if (form && previous) form.set("previousId", previous.id);
      const result = await commerceApi<StyleImageList>(
        form ? `${endpoint}/${slot}` : `${endpoint}/${slot}/${previous!.id}`,
        form ? { method: "POST", body: form } : { method: "DELETE" },
      );
      setImages(result.images);
      setStatus(!form ? "Image deleted. The original design is visible again." :
        previous ? "Image replaced and previous upload deleted." : "Image published.");
      try { localStorage.setItem(styleImageChangeKey, crypto.randomUUID()); } catch { /* Refresh on focus. */ }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not update the image.");
    } finally { saving.current = false; setBusy(false); }
  }

  return <section ref={section} style={{ scrollMarginTop: "6rem" }} id="find-your-style" className="panel hero-slide-admin" aria-label="Find your style" aria-busy={busy}>
    <div className="hero-slide-admin-heading">
      <div><h2>Find your style</h2><p>Choose a portrait image for each homepage collection. Keep the subject near the centre.</p></div>
      <a href="/#shop" target="_blank" rel="noreferrer" className="secondary"><ExternalLink size={16} />View collections</a>
    </div>
    {status && <p role="status">{status}</p>}
    {error && <div role="alert"><p className="hero-slide-admin-error">{error}</p>
      <button className="secondary" onClick={() => { setError(""); setImages(undefined); setReload(n => n + 1); }}>Reload images</button>
    </div>}
    {!images && !error && <p role="status">Loading collection images…</p>}
    {images && <ul className="hero-slide-admin-list style-image-list">
      {categories.map(([name, , glyph]) => {
        const slot = categorySlots[name];
        const image = images.find(item => item.slot === slot);
        return <StyleEditor key={image?.id ?? slot} name={name} image={image} glyph={glyph}
          editable={editable} busy={busy} save={form => save(slot, image, form)} />;
      })}
    </ul>}
  </section>;
}

function StyleEditor({ name, image, glyph, editable, busy, save }: {
  name: string; image?: StyleImage; glyph: string; editable: boolean; busy: boolean;
  save: (form?: FormData) => Promise<void>;
}) {
  const [preview, setPreview] = useState("");
  const [removing, setRemoving] = useState(false);
  const [error, setError] = useState("");
  const file = useRef<HTMLInputElement>(null);
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const alt = String(form.get("alt") || "").trim();
    if (!alt || !preview) { setError("Choose an image and describe it first."); return; }
    form.set("alt", alt);
    setError("");
    void save(form);
  }

  return <li>
    {preview || image ? <img src={preview || image?.imageUrl} alt={preview ? name + " preview" : image?.alt} /> :
      <span className="style-image-placeholder" aria-hidden="true">{glyph}</span>}
    <div className="hero-slide-admin-row">
      <strong>{name}</strong>
      {editable && <form onSubmit={submit} aria-label={name + " image"}>
        <label className="secondary hero-slide-replace"><ImagePlus size={16} />Choose image
          <input ref={file} type="file" name="image" aria-label={"Choose image for " + name} disabled={busy}
            accept="image/jpeg,image/png,image/webp,image/avif,image/heic,image/heif,.heic,.heif"
            onChange={event => {
              const upload = event.target.files?.[0];
              setRemoving(false);
              setPreview("");
              setError("");
              if (!upload) return;
              if (upload.size > 10 * 1024 * 1024) {
                event.target.value = "";
                setError("Choose an image up to 10 MB.");
                return;
              }
              setPreview(URL.createObjectURL(upload));
            }} />
        </label>
        {!preview && <small>Up to 10 MB</small>}
        {preview && <>
          <label>Image description<input name="alt" maxLength={150} required readOnly={busy} placeholder="Describe the new photo" /></label>
          {image && <small>Replacing permanently deletes the current upload.</small>}
          <button type="submit" className="primary" disabled={busy}>{image ? "Replace image" : "Publish image"}</button>
          <button type="button" className="secondary" disabled={busy} onClick={() => {
            if (file.current) file.current.value = "";
            setPreview(""); setError("");
          }}>Cancel</button>
        </>}
        {error && <p className="hero-slide-admin-error" role="alert">{error}</p>}
      </form>}
      {editable && image && !preview && (removing ? <div className="hero-slide-admin-confirm">
        <p>Permanently delete the {name} image and restore the original design?</p>
        <div className="hero-slide-admin-actions">
          <button className="secondary danger" disabled={busy} onClick={() => void save()}>Delete permanently</button>
          <button className="secondary" disabled={busy} onClick={() => setRemoving(false)}>Cancel</button>
        </div>
      </div> : <button type="button" className="secondary" disabled={busy} onClick={() => setRemoving(true)}>
        <Trash2 size={15} />Remove image
      </button>)}
    </div>
  </li>;
}

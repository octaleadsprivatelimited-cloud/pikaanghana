import { useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowDown, ArrowUp, ImagePlus, ExternalLink, Trash2 } from "lucide-react";
import { commerceApi } from "@/lib/commerce-api";
import { heroSlideChangeKey, type HeroSlide, type HeroSlideList } from "@/lib/hero-slides";
import "./admin-hero-slides.css";

const endpoint = "/api/v1/admin/hero-slides";
const acceptedImages = "image/jpeg,image/png,image/webp,image/avif,image/heic,image/heif,.heic,.heif";
const maxSlides = 6;
const maxImageBytes = 10 * 1024 * 1024;
const errorText = (reason: unknown) => reason instanceof Error ? reason.message : "The homepage slides could not be updated.";

export function AdminHeroSlides({ editable }: { editable: boolean }) {
  const [slides, setSlides] = useState<HeroSlide[]>();
  const [upload, setUpload] = useState<File>();
  const [alt, setAlt] = useState("");
  const [removing, setRemoving] = useState<HeroSlide>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [attempt, setAttempt] = useState(0);
  const fileInput = useRef<HTMLInputElement>(null);
  const inFlight = useRef(false);

  useEffect(() => {
    const controller = new AbortController();
    void commerceApi<HeroSlideList>(endpoint, { signal: controller.signal })
      .then(result => { if (!controller.signal.aborted) setSlides(result.slides); })
      .catch(reason => { if (!controller.signal.aborted) setError(errorText(reason)); });
    return () => controller.abort();
  }, [attempt]);

  async function update(path: string, options: RequestInit, message: string, completed?: () => void) {
    if (!editable || inFlight.current) return;
    inFlight.current = true;
    setPending(true);
    setError("");
    setStatus("");
    try {
      const result = await commerceApi<HeroSlideList>(path, options);
      setSlides(result.slides);
      setStatus(message);
      completed?.();
      try { localStorage.setItem(heroSlideChangeKey, crypto.randomUUID()); } catch { /* The homepage also refreshes on focus. */ }
    } catch (reason) { setError(errorText(reason)); }
    finally {
      inFlight.current = false;
      setPending(false);
    }
  }

  function addSlide(event: FormEvent) {
    event.preventDefault();
    if (!upload || !alt.trim()) return;
    if (upload.size > maxImageBytes) {
      setError("Choose an image no larger than 10 MB.");
      return;
    }
    const form = new FormData();
    form.append("image", upload);
    form.append("alt", alt.trim());
    void update(endpoint, { method: "POST", body: form }, "Slide added to the homepage.", () => {
      setUpload(undefined);
      setAlt("");
      if (fileInput.current) fileInput.current.value = "";
    });
  }

  function move(index: number, offset: -1 | 1) {
    if (!slides) return;
    const ids = slides.map(slide => slide.id);
    const next = index + offset;
    if (next < 0 || next >= ids.length) return;
    [ids[index], ids[next]] = [ids[next], ids[index]];
    void update(endpoint, { method: "PATCH", body: JSON.stringify({ ids }) }, "Slide order saved.");
  }

  function replaceImage(slide: HeroSlide, image: File) {
    if (image.size > maxImageBytes) {
      setError("Choose an image no larger than 10 MB.");
      return;
    }
    const form = new FormData();
    form.append("image", image);
    form.append("alt", slide.alt);
    void update(`${endpoint}/${slide.id}/image`, { method: "POST", body: form }, "Slide image replaced. The previous upload was deleted.");
  }

  return <section id="homepage-hero-images" className="panel hero-slide-admin" aria-label="Homepage hero images" aria-busy={pending}>
    <div className="hero-slide-admin-heading">
      <div><h2>Homepage hero images</h2><p>Upload up to six images. The first slide appears when shoppers open the homepage.</p></div>
      <a className="secondary" href="/" target="_blank" rel="noreferrer"><ExternalLink aria-hidden="true" />View homepage</a>
    </div>
    {error && <p className="hero-slide-admin-error" role="alert">{error}</p>}
    {status && <p role="status">{status}</p>}
    {!slides ? error
      ? <button type="button" className="secondary" onClick={() => { setError(""); setAttempt(value => value + 1); }}>Reload slides</button>
      : <p role="status">Loading hero images…</p> : <>
      {slides.length ? <ol className="hero-slide-admin-list">
        {slides.map((slide, index) => <li key={slide.id}>
          <img src={slide.imageUrl} alt={slide.alt} loading="lazy" />
          <div className="hero-slide-admin-row">
            <p><strong>Slide {index + 1}</strong></p>
            <form onSubmit={event => {
              event.preventDefault();
              const value = String(new FormData(event.currentTarget).get("alt")).trim();
              if (!value || value === slide.alt) return;
              void update(`${endpoint}/${slide.id}`, { method: "PATCH", body: JSON.stringify({ alt: value }) }, "Image description saved.");
            }}>
              <label>Image description<input name="alt" key={slide.alt} defaultValue={slide.alt} maxLength={150} required readOnly={!editable} /></label>
              {editable && <button className="secondary" type="submit" disabled={pending || Boolean(removing)}>Save description</button>}
            </form>
            {editable && <div className="hero-slide-admin-actions">
              <label className="secondary hero-slide-replace">
                <ImagePlus aria-hidden="true" />Replace image
                <input type="file" aria-label={`Replace slide ${index + 1} image`} accept={acceptedImages} disabled={pending || Boolean(removing)} onChange={event => {
                  const file = event.target.files?.[0];
                  event.target.value = "";
                  if (file) replaceImage(slide, file);
                }} />
              </label>
              <button className="secondary" type="button" aria-label={`Move slide ${index + 1} earlier`} disabled={index === 0 || pending || Boolean(removing)} onClick={() => move(index, -1)}><ArrowUp aria-hidden="true" />Earlier</button>
              <button className="secondary" type="button" aria-label={`Move slide ${index + 1} later`} disabled={index === slides.length - 1 || pending || Boolean(removing)} onClick={() => move(index, 1)}><ArrowDown aria-hidden="true" />Later</button>
              <button className="secondary" type="button" aria-label={`Delete slide ${index + 1}`} disabled={pending || Boolean(removing)} onClick={() => setRemoving(slide)}><Trash2 aria-hidden="true" />Delete</button>
            </div>}
            {removing?.id === slide.id && <div className="hero-slide-admin-confirm" role="group" aria-label={`Confirm deletion of slide ${index + 1}`}>
              <p>Permanently delete this slide and its uploaded image?</p>
              <div className="hero-slide-admin-actions">
                <button className="primary" type="button" disabled={pending} onClick={() => void update(`${endpoint}/${slide.id}`, { method: "DELETE" }, "Slide and image permanently deleted.", () => setRemoving(undefined))}>{pending ? "Deleting…" : "Delete permanently"}</button>
                <button className="secondary" type="button" disabled={pending} onClick={() => setRemoving(undefined)}>Cancel</button>
              </div>
            </div>}
          </div>
        </li>)}
      </ol> : <p>There are no uploaded slides. The homepage uses its existing hero.</p>}
      {editable && (slides.length < maxSlides
        ? <form className="hero-slide-admin-upload" onSubmit={addSlide}>
          <label>Hero image<input ref={fileInput} type="file" accept={acceptedImages} required onChange={event => setUpload(event.target.files?.[0])} /><small>Up to 10 MB. Choose an image that can crop on mobile.</small></label>
          <label>Image description<input value={alt} onChange={event => setAlt(event.target.value)} maxLength={150} required /></label>
          <button className="primary" type="submit" disabled={pending || Boolean(removing)}><ImagePlus aria-hidden="true" />Add slide</button>
        </form> : <p>Delete a slide to make room for another image.</p>)}
    </>}
  </section>;
}

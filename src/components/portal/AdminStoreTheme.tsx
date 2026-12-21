import { useEffect, useId, useState, type FormEvent, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { commerceApi } from "@/lib/commerce-api";
import { useStorefrontConfig } from "@/lib/storefront-config";
import { storeThemeDesign, themeAdminPath, themeChangeKey } from "@/lib/store-theme";
import { useStoreProducts } from "@/lib/store-products";
import { loadPublishedCollections } from "@/lib/collection-loader";
import { blankStoreTheme, type StoreTheme, type StoreThemeWorkspace, type ThemeBlock, type ThemeBlockKind,
  type ThemeLink, type ThemeLinkGroup, type ThemeMedia, type ThemeSlide } from "../../../commerce-api/src/store-theme-contract";
import type { PublishedCollection } from "../../../commerce-api/src/managed-collection-contract";
import { ThemeMenuLinks } from "@/components/store/ThemeNavigation";
import { StoreThemeHomeSections } from "@/components/store/ThemeHomeContent";
import { AdminContentHistory } from "./AdminContentHistory";
import { AdminThemeTemplates } from "./AdminThemeTemplates";
import { ThemeCodeEditor } from "./ThemeCodeEditor";
import { parseThemeCode } from "../../../commerce-api/src/theme-code-contract";
import { localJournalAvailable } from "@/lib/content-page";

const blankLink = (): ThemeLink => ({ label: "", href: "/" });
const blankGroup = (): ThemeLinkGroup => ({ title: "", links: [blankLink()] });
const blankSlide = (): ThemeSlide => ({ image: "", mobileImage: "", alt: "", eyebrow: "", heading: "", body: "", link: null });
const baseHero = "/images/pikaanghana-fashion-hero.png";
const mediaPath = themeAdminPath + "/media";

const blockLabels: Record<ThemeBlockKind, string> = {
  featured: "Featured products", arrivals: "New arrivals", "best-sellers": "Best sellers", trending: "Trending products",
  collections: "Collections", offers: "Deals and promotions", brands: "Brands", testimonials: "Testimonial", reviews: "Approved reviews",
  video: "Video", "rich-text": "Formatted text", html: "Custom HTML", newsletter: "Newsletter signup",
};

type ListControls = { remove: () => void; move: (direction: -1 | 1) => void; first: boolean; last: boolean };
function EditableList<T>({ items, onChange, title, maximum, create, render }: {
  items: T[]; onChange: (items: T[]) => void; title: string; maximum: number; create: () => T;
  render: (item: T, replace: (item: T) => void, index: number) => ReactNode;
}) {
  const controls = (index: number): ListControls => ({
    first: index === 0, last: index === items.length - 1, remove: () => onChange(items.filter((_, i) => i !== index)),
    move: (direction) => {
      const next = items.slice();
      const target = index + direction;
      [next[index], next[target]] = [next[target]!, next[index]!];
      onChange(next);
    },
  });
  return <fieldset className="theme-editor-fieldset">
    <legend>{title}</legend>
    {items.map((item, index) => {
      const { first, last, move, remove } = controls(index);
      return <fieldset key={index}>
        <legend>{title} {index + 1}</legend>
        {render(item, next => onChange(items.map((value, i) => i === index ? next : value)), index)}
        <div className="theme-editor-buttons">
          <button type="button" className="secondary" disabled={first} onClick={() => move(-1)}>Move up</button>
          <button type="button" className="secondary" disabled={last} onClick={() => move(1)}>Move down</button>
          <button type="button" className="secondary" onClick={remove}>Remove</button>
        </div>
      </fieldset>;
    })}
    <button type="button" className="secondary" disabled={items.length >= maximum} onClick={() => onChange([...items, create()])}>Add {title.toLowerCase()}</button>
  </fieldset>;
}

function LinkFields({ value, onChange }: { value: ThemeLink; onChange: (link: ThemeLink) => void }) {
  return <div className="theme-editor-grid">
    <label>Link text <input required maxLength={60} value={value.label} onChange={event => onChange({ ...value, label: event.target.value })} /></label>
    <label>Store path <input required maxLength={350} value={value.href} onChange={event => onChange({ ...value, href: event.target.value })} placeholder="/shop" /></label>
  </div>;
}
function OptionalLink({ value, onChange }: { value: ThemeLink | null; onChange: (value: ThemeLink | null) => void }) {
  return value ? <><LinkFields value={value} onChange={onChange} />
    <button type="button" className="secondary" onClick={() => onChange(null)}>Remove link</button></>
    : <button type="button" className="secondary" onClick={() => onChange(blankLink())}>Add link</button>;
}
function GroupList({ value, onChange }: { value: ThemeLinkGroup[]; onChange: (value: ThemeLinkGroup[]) => void }) {
  return <EditableList title="Link group" items={value} onChange={onChange} maximum={4} create={blankGroup} render={(group, replace) => <>
    <label>Group title <input required maxLength={60} value={group.title} onChange={event => replace({ ...group, title: event.target.value })} /></label>
    <EditableList title="Link" items={group.links} onChange={links => replace({ ...group, links })} maximum={10} create={blankLink}
      render={(link, update) => <LinkFields value={link} onChange={update} />} />
  </>} />;
}

type Design = StoreTheme["design"];
const designOptions = {
  headings: ["default", "serif", "sans"], body: ["default", "sans", "system"], buttons: ["default", "square", "round"],
  density: ["default", "compact", "spacious"], product: ["default", "stacked"], collections: ["default", "list"],
  cart: ["default", "stacked"], search: ["default", "compact"],
} satisfies Record<Exclude<keyof Design, "accent" | "background">, string[]>;
const designLabels: Record<keyof typeof designOptions, string> = {
  headings: "Heading font", body: "Body font", buttons: "Button shape", density: "Page spacing",
  product: "Product layout", collections: "Collection layout", cart: "Bag layout", search: "Search layout",
};

function errorMessage(error: unknown) { return error instanceof Error ? error.message : "The store theme could not be saved."; }

export function AdminStoreTheme({ canEdit, canPublish }: { canEdit: boolean; canPublish: boolean }) {
  const [form, setForm] = useState<StoreTheme>(blankStoreTheme);
  const [workspace, setWorkspace] = useState<StoreThemeWorkspace>();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [mediaPage, setMediaPage] = useState(1);
  const [library, setLibrary] = useState<{ items: ThemeMedia[]; pages: number }>();
  const [feedback, setFeedback] = useState("");
  const [error, setError] = useState("");
  const [device, setDevice] = useState<"desktop" | "mobile" | "">("");
  const [previewSlide, setPreviewSlide] = useState(0);
  const [pageRefresh, setPageRefresh] = useState(0);
  const [localEditor, setLocalEditor] = useState(false);
  const [upload, setUpload] = useState<File>();
  const [alt, setAlt] = useState("");
  const [collections, setCollections] = useState<PublishedCollection[]>([]);
  const products = useStoreProducts();
  const config = useStorefrontConfig();
  const mediaOptions = useId();
  const dirty = Boolean(workspace && JSON.stringify(form) !== JSON.stringify(workspace.draft));
  const validCode = !form.code || Boolean(parseThemeCode(form.code));
  useEffect(() => { setLocalEditor(localJournalAvailable()); }, []);
  function applyWorkspace(next: StoreThemeWorkspace) {
    setWorkspace(next);
    setForm(next.draft);
  }

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    void commerceApi<StoreThemeWorkspace>(themeAdminPath, { signal: controller.signal }).then(result => {
      if (controller.signal.aborted) return;
      applyWorkspace(result); setError("");
    }).catch(reason => { if (!controller.signal.aborted) setError(errorMessage(reason)); });
    void loadPublishedCollections().then(rows => { if (!controller.signal.aborted) setCollections(rows); }).catch(() => {});
    return () => controller.abort();
  }, [open, pageRefresh]);

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    void commerceApi<{ items: ThemeMedia[]; pages: number }>(`${mediaPath}?page=${mediaPage}`, { signal: controller.signal })
      .then(result => { if (!controller.signal.aborted) setLibrary(result); }).catch(reason => {
        if (!controller.signal.aborted) setError(errorMessage(reason));
      });
    return () => controller.abort();
  }, [open, mediaPage]);

  const patch = (value: Partial<StoreTheme>) => setForm(previous => ({ ...previous, ...value }));
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!workspace || !dirty || busy || !canEdit || !validCode) return;
    setBusy(true); setError(""); setFeedback("");
    try {
      applyWorkspace(await commerceApi<StoreThemeWorkspace>(themeAdminPath, { method: "PUT", body: JSON.stringify({ revision: workspace.revision, theme: form }) }));
      setFeedback("Draft saved.");
    } catch (reason) { setError(errorMessage(reason)); }
    finally { setBusy(false); }
  }

  async function publish(action: "publish" | "reset") {
    if (!workspace || dirty || busy || !canPublish) return;
    if (action === "reset" && !window.confirm("Restore the built-in storefront design? The draft will remain saved.")) return;
    setBusy(true); setError(""); setFeedback("");
    try {
      applyWorkspace(await commerceApi<StoreThemeWorkspace>(themeAdminPath + "/publication", {
        method: "PATCH", body: JSON.stringify({ revision: workspace.revision, action }),
      }));
      try { localStorage.setItem(themeChangeKey, crypto.randomUUID()); } catch { /* Other tabs refresh on focus. */ }
      setFeedback(action === "publish" ? "Theme published." : "Built-in design restored.");
    } catch (reason) { setError(errorMessage(reason)); }
    finally { setBusy(false); }
  }

  async function uploadImage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!upload || !canEdit || busy) return;
    const uploadForm = event.currentTarget;
    const body = new FormData();
    body.set("image", upload); body.set("alt", alt);
    setBusy(true); setError(""); setFeedback("");
    try {
      await commerceApi<ThemeMedia>(mediaPath, { method: "POST", body });
      setLibrary(await commerceApi<{ items: ThemeMedia[]; pages: number }>(mediaPath + "?page=1"));
      setMediaPage(1); setUpload(undefined); setAlt(""); uploadForm.reset();
      setFeedback("Optimized image added to the library.");
    } catch (reason) { setError(errorMessage(reason)); }
    finally { setBusy(false); }
  }

  const slideIndex = Math.min(previewSlide, Math.max(0, form.slides.length - 1));
  const slide = form.slides[slideIndex];
  return <section className="panel theme-admin-workspace" aria-label="Store theme">
    <div className="panel-head"><div><h2>Store theme</h2><p>Navigation, homepage, design and media library</p></div>
      <button type="button" className="secondary" onClick={() => {
        if (open && dirty && !window.confirm("Discard unsaved theme changes?")) return;
        setOpen(!open);
      }}>{open ? "Close theme editor" : "Open theme editor"}</button></div>
    {open && <>
      {error && <p role="alert">{error} <button type="button" className="secondary" onClick={() => {
        if (dirty && !window.confirm("Reload the saved draft and discard the changes in this tab?")) return;
        setPageRefresh(n => n + 1);
      }}>Reload</button></p>}
      {feedback && <p role="status">{feedback}</p>}
      <details className="theme-editor-fieldset">
        <summary>Media library</summary>
        {canEdit && <form className="theme-editor-grid" onSubmit={uploadImage}>
          <label>Image <input type="file" required accept="image/jpeg,image/png,image/webp,image/avif,image/heic,image/heif" onChange={event => setUpload(event.target.files?.[0])} /></label>
          <label>Alternative text <input required maxLength={150} value={alt} onChange={event => setAlt(event.target.value)} /></label>
          <button className="secondary" disabled={busy}>Optimize and upload</button>
        </form>}
        <div className="theme-media-library">{library?.items.map(image => <figure key={image.id}>
          <img loading="lazy" src={image.thumbnailUrl} alt={image.alt} />
          <figcaption>{image.alt} · {image.width} × {image.height}</figcaption>
          <label>Media URL <input readOnly value={image.url} onFocus={event => event.currentTarget.select()} /></label>
        </figure>)}</div>
        {library && !library.items.length && <p>No theme images have been uploaded.</p>}
        {library && library.pages > 1 && <div className="theme-editor-buttons">
          <button type="button" className="secondary" disabled={mediaPage <= 1} onClick={() => setMediaPage(page => page - 1)}>Previous images</button>
          <span>Page {mediaPage} of {library.pages}</span>
          <button type="button" className="secondary" disabled={mediaPage >= library.pages} onClick={() => setMediaPage(page => page + 1)}>Next images</button>
        </div>}
        <datalist id={mediaOptions}>{library?.items.map(image => <option key={image.id} value={image.url}>{image.alt}</option>)}</datalist>
      </details>
      {workspace && <AdminThemeTemplates workspace={workspace} draft={form} canEdit={canEdit} disabled={busy} dirty={dirty} setDraft={setForm} install={applyWorkspace} />}
      {workspace && <AdminContentHistory<StoreThemeWorkspace> path={themeAdminPath} revision={workspace.revision} canEdit={canEdit} disabled={busy} dirty={dirty}
        restore={next => { applyWorkspace(next); setFeedback("Theme version copied to the draft."); }} />}
      {workspace && <form className="theme-admin-workspace" onSubmit={save}>
        <fieldset className="theme-editor-fieldset" disabled={!canEdit || busy}>
          <legend>Theme draft</legend>
          <details>
            <summary>Header and footer</summary>
            <EditableList items={form.header} onChange={header => patch({ header })} title="Menu item" maximum={6} create={() => ({ ...blankLink(), groups: [] })} render={(item, replace) => <>
              <LinkFields value={item} onChange={link => replace({ ...item, ...link })} />
              <GroupList value={item.groups} onChange={groups => replace({ ...item, groups })} />
            </>} />
            <fieldset className="theme-editor-fieldset"><legend>Footer</legend><GroupList value={form.footer} onChange={footer => patch({ footer })} /></fieldset>
          </details>
          <details>
            <summary>Theme hero content</summary>
            <p>Use <Link to="/admin/$section" params={{ section: "settings" }} hash="homepage-hero-images">Homepage hero images</Link> to upload, reorder, or permanently delete dedicated slider images. Theme images are the fallback and may be shared with other sections.</p>
            <EditableList title="Slide" items={form.slides} onChange={slides => patch({ slides })} maximum={6} create={blankSlide} render={(item, replace) => <>
              <div className="theme-editor-grid">
                <label>Image URL <input required list={mediaOptions} value={item.image} onChange={event => replace({ ...item, image: event.target.value })} /></label>
                <label>Mobile image URL <input list={mediaOptions} value={item.mobileImage} onChange={event => replace({ ...item, mobileImage: event.target.value })} /></label>
                <label>Alternative text <input required maxLength={150} value={item.alt} onChange={event => replace({ ...item, alt: event.target.value })} /></label>
                <label>Heading <input required maxLength={120} value={item.heading} onChange={event => replace({ ...item, heading: event.target.value })} /></label>
                <label>Intro label <input maxLength={80} value={item.eyebrow} onChange={event => replace({ ...item, eyebrow: event.target.value })} /></label>
                <label>Description <textarea maxLength={400} value={item.body} onChange={event => replace({ ...item, body: event.target.value })} /></label>
              </div>
              <OptionalLink value={item.link} onChange={link => replace({ ...item, link })} />
            </>} />
          </details>
          <details>
            <summary>Homepage sections</summary>
            <label><input type="checkbox" checked={form.replaceDefaultHome} onChange={event => patch({ replaceDefaultHome: event.target.checked })} /> Replace the built-in homepage sections</label>
            <EditableList title="Section" items={form.sections} onChange={sections => patch({ sections })} maximum={20}
              create={(): ThemeBlock => ({ id: crypto.randomUUID(), kind: "rich-text", heading: "", body: "", media: "", caption: "", link: null, selections: [] })}
              render={(block, replace) => <>
                <div className="theme-editor-grid">
                  <label>Section type <select value={block.kind} onChange={event => replace({ ...block, kind: event.target.value as ThemeBlockKind, selections: [], media: "" })}>
                    {Object.entries(blockLabels).map(([value, label]) => <option value={value} key={value}>{label}</option>)}
                  </select></label>
                  <label>Heading <input required maxLength={130} value={block.heading} onChange={event => replace({ ...block, heading: event.target.value })} /></label>
                  <label>{block.kind === "video" ? "Direct video URL (MP4 or WebM)" : "Image URL"} <input required={block.kind === "video"} list={block.kind === "video" ? undefined : mediaOptions} value={block.media} onChange={event => replace({ ...block, media: event.target.value })} /></label>
                  <label>{block.kind === "testimonials" ? "Attribution" : "Image alternative text"} <input maxLength={150} value={block.caption} onChange={event => replace({ ...block, caption: event.target.value })} /></label>
                </div>
                {(block.kind === "featured" || block.kind === "collections" || block.kind === "brands") && <label>
                  {block.kind === "featured" ? "Products" : block.kind === "collections" ? "Collections" : "Brands"}
                  <select multiple size={5} value={block.selections} onChange={event => replace({ ...block, selections: Array.from(event.currentTarget.selectedOptions, option => option.value).slice(0, 12) })}>
                    {block.kind === "featured" ? products.map(product => <option value={product.id} key={product.id}>{product.name}</option>)
                      : block.kind === "collections" ? collections.map(collection => <option value={collection.slug} key={collection.slug}>{collection.title}</option>)
                      : [...new Set(products.map(product => product.brand).filter(Boolean))].map(brand => <option value={brand} key={brand}>{brand}</option>)}
                  </select><small>Select up to 12.</small>
                </label>}
                <label>{block.kind === "html" ? "Section HTML" : block.kind === "video" ? "Video transcript or summary" : "Section text"}
                  <textarea maxLength={4000} rows={4} value={block.body} onChange={event => replace({ ...block, body: event.target.value })} />
                </label>
                {block.kind === "rich-text" && <small>Use **bold**, *italics*, and blank lines for paragraphs.</small>}
                {block.kind === "html" && <small>Allowed tags include p, strong, em, headings h3/h4, lists and blockquote. Place links in the separate link field.</small>}
                <OptionalLink value={block.link} onChange={link => replace({ ...block, link })} />
              </>} />
          </details>
          <details>
            <summary>Typography, colors and page layouts</summary>
            <div className="theme-editor-grid">
              {(Object.keys(designOptions) as Array<keyof typeof designOptions>).map(key => <label key={key}>{designLabels[key]}
                <select value={form.design[key]} onChange={event => patch({ design: { ...form.design, [key]: event.target.value } })}>
                  {designOptions[key].map(value => <option key={value} value={value}>{value}</option>)}
                </select>
              </label>)}
              <label>Accent color <input maxLength={7} value={form.design.accent} placeholder="#622f2e" onChange={event => patch({ design: { ...form.design, accent: event.target.value } })} /></label>
              <label>Page color <input maxLength={7} value={form.design.background} placeholder="#f4f0e8" onChange={event => patch({ design: { ...form.design, background: event.target.value } })} /></label>
            </div>
          </details>
          {localEditor && <ThemeCodeEditor value={form.code} onChange={code => patch({ code })} />}
          {canEdit && <button className="primary" disabled={!dirty || !validCode}>Save theme draft</button>}
        </fieldset>
      </form>}
      {workspace && <div className="theme-editor-buttons">
        <button type="button" className="secondary" aria-pressed={device === "mobile"} onClick={() => setDevice(device === "mobile" ? "" : "mobile")}>Mobile preview</button>
        <button type="button" className="secondary" aria-pressed={device === "desktop"} onClick={() => setDevice(device === "desktop" ? "" : "desktop")}>Desktop preview</button>
        {canPublish && <>
          <button type="button" className="primary" disabled={dirty || busy || workspace.revision === 0} onClick={() => void publish("publish")}>Publish saved draft</button>
          <button type="button" className="secondary" disabled={dirty || busy || !workspace.published} onClick={() => void publish("reset")}>Restore built-in theme</button>
        </>}
        {workspace.publishedAt && <span>Published {new Date(workspace.publishedAt).toLocaleString()}</span>}
      </div>}
      {device && <div className="theme-preview-outer"><section aria-label={`${device} storefront preview`} className="store-shell theme-device-preview"
        {...storeThemeDesign(form)} onClick={event => { if (event.target instanceof Element && event.target.closest("a")) event.preventDefault(); }}
        style={{ ...storeThemeDesign(form).style, width: device === "mobile" ? "min(100%, 390px)" : "1024px" }}>
        <header><strong>{config.storeName}</strong><nav aria-label="Preview navigation">
          {form.header.length ? <ThemeMenuLinks items={form.header} /> : <a href="/shop">Shop all</a>}
        </nav></header>
        <div className="theme-preview-hero">
          <img className="theme-desktop-preview-picture" src={slide?.image || baseHero} alt={slide?.alt || "Storefront hero"} />
          {slide?.mobileImage && <img className="theme-mobile-preview-picture" src={slide.mobileImage} alt={slide.alt} />}
          <h1>{slide?.heading || "Made for your everyday moments."}</h1>
          {slide?.body && <p>{slide.body}</p>}
          {form.slides.length > 1 && <div className="theme-editor-buttons">
            <button type="button" onClick={() => setPreviewSlide((slideIndex + form.slides.length - 1) % form.slides.length)}>Previous slide</button>
            <span aria-live="polite">{slideIndex + 1} / {form.slides.length}</span>
            <button type="button" onClick={() => setPreviewSlide((slideIndex + 1) % form.slides.length)}>Next slide</button>
          </div>}
        </div>
        <main><StoreThemeHomeSections theme={form} products={products} collections={collections} preview /></main>
        <footer>{form.footer.map((group, index) => <section key={index}><strong>{group.title}</strong>
          {group.links.map((link, i) => <a key={i} href={link.href}>{link.label}</a>)}</section>)}</footer>
      </section></div>}
    </>}
  </section>;
}

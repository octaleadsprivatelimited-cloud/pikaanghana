import { LandingProductPicker } from "./LandingProductPicker";
import { useEffect, useState, type FormEvent } from "react";
import { Link } from "@tanstack/react-router";
import { AlertTriangle, ExternalLink, FileText, Plus } from "lucide-react";
import { commerceApi } from "@/lib/commerce-api";
import type { ContentPageCopy } from "@/lib/content-page";
import { ContentBlocks } from "../store/ContentBlocks";
import { AdminStoreTheme } from "./AdminStoreTheme";
import { storeHelpCopy } from "@/lib/store-help-copy";
import { AdminBlogComments } from "./AdminBlogComments";
import { AdminBuyButtons } from "./AdminBuyButtons";
import { AdminTranslations } from "./AdminTranslations";
import { AdminContentHistory } from "./AdminContentHistory";
import { ContentLayoutEditor } from "./ContentLayoutEditor";

const pagesPath = "/api/v1/admin/content/pages";
const blankCopy: ContentPageCopy = { title: "", body: "", seoTitle: "", seoDescription: "" };
const blankLanding: ContentPageCopy = { ...blankCopy, landing: { description: "" } };
const suggestSlug = (title: string) => title.normalize("NFKD").toLowerCase().replace(/[\u0300-\u036f]/g, "")
  .replace(/[^a-z0-9]+/g, "-").slice(0, 100).replace(/^-|-$/g, "");
type Publication = { publishedAt: string | null; scheduledAt: string | null };
type PageSummary = Publication & { landing?: boolean; slug: string; title: string };
type SavedPage = Publication & { slug: string; revision: number; content: ContentPageCopy };
type PageList = { items: PageSummary[]; page: number; pageCount: number };
type Action = "publish" | "schedule" | "unpublish" | "cancel-schedule" | "archive";

function publicationStatus(page: Publication) {
  if (page.scheduledAt) return page.publishedAt ? "Live · update scheduled" : "Scheduled";
  return page.publishedAt ? "Live" : "Draft";
}

const errorMessage = (reason: unknown) => reason instanceof Error ? reason.message : "Content pages are temporarily unavailable.";

export function AdminContentWorkspace({ canEdit, canPublish, landingOnly = false }: { canEdit: boolean; canPublish: boolean; landingOnly?: boolean }) {
  const initial = landingOnly ? blankLanding : blankCopy;
  const [customSlug, setCustomSlug] = useState(false);
  const [list, setList] = useState<PageList>();
  const [listPage, setListPage] = useState(1);
  const [refresh, setRefresh] = useState(0);
  const [listError, setListError] = useState("");
  const [slug, setSlug] = useState("");
  const [copy, setCopy] = useState(initial);
  const [saved, setSaved] = useState<SavedPage>();
  const [editOpen, setEditOpen] = useState(false);
  const [editorInstance, setEditorInstance] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [scheduledAt, setScheduledAt] = useState("");
  const [archiveOpen, setArchiveOpen] = useState(false);
  const dirty = JSON.stringify(copy) !== JSON.stringify(saved?.content ?? initial) || (!saved && Boolean(slug));

  useEffect(() => {
    const controller = new AbortController();
    commerceApi<PageList>(`${pagesPath}?page=${listPage}${landingOnly ? "&kind=landing" : ""}`, { signal: controller.signal }).then(result => {
      if (controller.signal.aborted) return;
      if (result.page > result.pageCount) setListPage(result.pageCount);
      else setList(result);
      setListError("");
    }).catch(reason => { if (!controller.signal.aborted) setListError(errorMessage(reason)); });
    return () => controller.abort();
  }, [listPage, refresh, landingOnly]);

  function openEditor(page?: SavedPage) {
    setSaved(page);
    setCustomSlug(false);
    setSlug(page?.slug ?? "");
    setCopy(page?.content ?? initial);
    setScheduledAt("");
    setArchiveOpen(false);
    setEditorInstance(value => value + 1);
    setEditOpen(true);
  }

  function duplicateLanding(page: SavedPage) {
    openEditor();
    setCopy({ ...page.content, title: (page.content.title + " copy").slice(0, 150) });
    setSlug(page.slug.slice(0, 95).replace(/-$/, "") + "-copy");
    setError("");
    setNotice("Choose a unique address and save this copy as a new draft.");
  }

  function openHelpDraft(slug: keyof typeof storeHelpCopy) {
    if (dirty && !window.confirm("Discard unsaved page changes?")) return;
    openEditor();
    setSlug(slug);
    setCopy(storeHelpCopy[slug]);
  }

  async function selectPage(value: string) {
    if (dirty && !window.confirm("Discard unsaved page changes?")) return;
    setBusy(true); setError(""); setNotice("");
    try { openEditor(await commerceApi<SavedPage>(`${pagesPath}/${encodeURIComponent(value)}`)); }
    catch (reason) { setError(errorMessage(reason)); }
    finally { setBusy(false); }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canEdit || busy || !dirty) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const page = await commerceApi<SavedPage>(saved ? `${pagesPath}/${encodeURIComponent(saved.slug)}` : pagesPath, {
        method: saved ? "PUT" : "POST",
        body: JSON.stringify(saved ? { ...copy, revision: saved.revision } : { ...copy, slug }),
      });
      openEditor(page);
      setNotice("Draft saved");
      setRefresh(value => value + 1);
    } catch (reason) { setError(errorMessage(reason)); }
    finally { setBusy(false); }
  }

  const date = scheduledAt ? new Date(scheduledAt) : undefined;
  const canSchedule = date && Number.isFinite(date.getTime()) && date.getTime() > Date.now();
  async function changePublication(action: Action) {
    if (!canPublish || !saved || busy || dirty || (action === "schedule" && !canSchedule)) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const page = await commerceApi<SavedPage>(`${pagesPath}/${encodeURIComponent(saved.slug)}/publication`, {
        method: "PATCH", body: JSON.stringify({ action, revision: saved.revision, ...(action === "schedule" ? { scheduledAt: date!.toISOString() } : {}) }),
      });
      if (action === "archive") { openEditor(); setEditOpen(false); }
      else openEditor(page);
      setNotice({ publish: "Page published", schedule: "Publication scheduled", unpublish: "Page unpublished", "cancel-schedule": "Schedule canceled", archive: "Page archived" }[action]);
      setRefresh(value => value + 1);
    } catch (reason) { setError(errorMessage(reason)); }
    finally { setBusy(false); }
  }

  const changeLandingDescription = (description: string) => setCopy(previous => ({ ...previous, landing: { ...previous.landing, description } }));
  const changeCopy = (key: "title" | "body" | "seoTitle" | "seoDescription", value: string) => setCopy(previous => ({ ...previous, [key]: value }));

  return <section className={landingOnly ? "landing-workspace" : undefined} aria-labelledby="content-pages-heading">
    <div className="editor-top">
      <div><h2 id="content-pages-heading">{landingOnly ? "Landing pages" : "Content pages"}</h2><span>{landingOnly ? "Create a page for each collection, offer or campaign." : "Manage information pages at /pages/."}</span></div>
      {canEdit && <button className="primary" disabled={busy} onClick={() => {
        if (dirty && !window.confirm("Discard unsaved page changes?")) return;
        setError(""); setNotice(""); openEditor();
      }}><Plus /> {landingOnly ? "New landing page" : "New page"}</button>}
    </div>
    {error && <p className="settings-error" role="alert"><AlertTriangle />{error}</p>}
    {notice && <p role="status">{notice}</p>}
    <div className="coupon-admin-grid">
      <section className="panel coupon-list" aria-label="Saved pages" aria-busy={!list && !listError}>
        <div className="panel-head"><h2>Pages</h2>{listError && <button className="secondary" onClick={() => { setListError(""); setRefresh(value => value + 1); }}>Retry</button>}</div>
        {listError ? <p className="settings-error" role="alert">{listError}</p> : !list ? <p role="status">Loading pages…</p> : !list.items.length ?
          <div className="module-empty"><FileText /><h3>{landingOnly ? "No landing pages yet" : "No content pages"}</h3></div> : list.items.map(item => <article key={item.slug}>
            <FileText /><div><button className="coupon-edit" disabled={busy} onClick={() => void selectPage(item.slug)}>{item.title}</button><small>/{item.landing || landingOnly ? "lp" : "pages"}/{item.slug}</small></div><span>{publicationStatus(item)}</span>
          </article>)}
        {list && list.pageCount > 1 && <div className="newsletter-admin-pagination">
          <button className="secondary" disabled={busy || listPage <= 1} onClick={() => setListPage(value => value - 1)}>Previous</button>
          <span>Page {list.page} of {list.pageCount}</span>
          <button className="secondary" disabled={busy || listPage >= list.pageCount} onClick={() => setListPage(value => value + 1)}>Next</button>
        </div>}
      </section>
      {!landingOnly && canEdit && <div className="theme-editor-buttons" aria-label="Start an editable store page">
        <button type="button" className="secondary" onClick={() => openHelpDraft("about")}>Start About draft</button>
        <button type="button" className="secondary" onClick={() => openHelpDraft("faq")}>Start FAQ draft</button>
      </div>}
      {editOpen && <section className="panel coupon-editor" aria-label="Page editor" aria-busy={busy}>
        <div className="panel-head"><div><h2>{saved ? "Edit draft" : copy.landing ? "New landing page" : "New page"}</h2>{saved && <p>{publicationStatus(saved)}</p>}</div>
          {saved && copy.landing && canEdit && <button className="secondary" disabled={busy || dirty} onClick={() => duplicateLanding(saved)}>Duplicate</button>}
          {saved?.publishedAt && <Link to={saved.content.landing ? "/lp/$slug" : "/pages/$slug"} params={{ slug: saved.slug }} target="_blank" rel="noreferrer" className="secondary"><ExternalLink /> View live page</Link>}
        </div>
        <form onSubmit={save}>
          <fieldset className="campaign-form" disabled={!canEdit || busy}>
            <label>Title <input required maxLength={150} value={copy.title} onChange={event => {
              changeCopy("title", event.target.value);
              if (copy.landing && !saved && !customSlug) setSlug(suggestSlug(event.target.value));
            }} /></label>
            <label>Page address <input required maxLength={100} pattern="[a-z0-9]+(?:-[a-z0-9]+)*" value={slug} disabled={Boolean(saved)} onChange={event => {
              setCustomSlug(Boolean(event.target.value));
              setSlug(event.target.value.toLowerCase());
            }} placeholder="our-story" />
              {copy.landing && <small>/lp/{slug || "your-page"} · The address is fixed after saving.</small>}
            </label>
            {copy.landing && <label>Page description
              <textarea required rows={3} maxLength={300} value={copy.landing.description} onChange={event => changeLandingDescription(event.target.value)}
                placeholder="Summarise the offer or collection in one or two sentences." />
              <small>{copy.landing.description.length}/300 · Appears below the title and serves as the default search description.</small>
            </label>}
            <label>Page content <textarea required rows={9} maxLength={20000} value={copy.body} onChange={event => changeCopy("body", event.target.value)} /><small>Use a blank line between paragraphs.</small></label>
            <label>Search title <input maxLength={150} value={copy.seoTitle} onChange={event => changeCopy("seoTitle", event.target.value)} /></label>
            <label>Search description <textarea maxLength={300} value={copy.seoDescription} onChange={event => changeCopy("seoDescription", event.target.value)} /></label>
            {copy.landing && <LandingProductPicker value={copy.landing} onChange={landing => setCopy(previous => ({ ...previous, landing }))} />}
            <ContentLayoutEditor landingOnly={Boolean(copy.landing)} key={editorInstance} value={copy} onChange={fields => setCopy(previous => ({ ...previous, ...fields }))} />
            {copy.landing && <details className="landing-preview">
              <summary>Preview landing page</summary>
              <div>
                <h2>{copy.title || "Page title"}</h2>
                <p>{copy.landing.description}</p>
                <p>{copy.body}</p>
                {copy.blocks && <ContentBlocks preview blocks={copy.blocks.map(block => ({
                  ...block, image: /^\/(images|uploads)\/[-a-zA-Z0-9_/.]+\.(avif|webp|png|jpe?g)$/i.test(block.image) && !block.image.includes("..") ? block.image : "",
                }))} />}
              </div>
            </details>}
            {canEdit && <button className="primary" disabled={!dirty}>Save draft</button>}
          </fieldset>
        </form>
        {saved && <AdminContentHistory<SavedPage> key={saved.slug} path={`${pagesPath}/${encodeURIComponent(saved.slug)}`} revision={saved.revision}
          canEdit={canEdit} disabled={busy} dirty={dirty} restore={page => { openEditor(page); setRefresh(value => value + 1); setNotice("Version copied to the draft"); }} />}
        {saved && canPublish && <fieldset className="campaign-form" disabled={busy || dirty}>
          <legend>Publication</legend>
          {saved.scheduledAt && <p>Scheduled for <time dateTime={saved.scheduledAt}>{new Date(saved.scheduledAt).toLocaleString()}</time>.</p>}
          <div className="form-row">
            <button type="button" className="primary" onClick={() => void changePublication("publish")}>Publish draft</button>
            {saved.publishedAt && <button type="button" className="secondary" onClick={() => void changePublication("unpublish")}>Unpublish</button>}
            {saved.scheduledAt && <button type="button" className="secondary" onClick={() => void changePublication("cancel-schedule")}>Cancel schedule</button>}
          </div>
          <div className="form-row">
            <label>Schedule publication (local time)<input type="datetime-local" value={scheduledAt} onChange={event => setScheduledAt(event.target.value)} /></label>
            <button type="button" className="secondary" disabled={!canSchedule} onClick={() => void changePublication("schedule")}>Schedule draft</button>
          </div>
          {archiveOpen ? <div>
            <p>Archiving removes this page from the storefront and the page list. Its address stays reserved.</p>
            <button type="button" className="secondary" onClick={() => void changePublication("archive")}>Confirm archive</button>
            <button type="button" className="secondary" onClick={() => setArchiveOpen(false)}>Keep page</button>
          </div> : <button type="button" className="secondary" onClick={() => setArchiveOpen(true)}>Archive page</button>}
        </fieldset>}
      </section>}
    </div>
    {!landingOnly && <>
    <AdminBlogComments canPublish={canPublish} />
    <AdminBuyButtons canEdit={canEdit} />
    <AdminTranslations canEdit={canEdit} canPublish={canPublish} />
    <AdminStoreTheme canEdit={canEdit} canPublish={canPublish} />
    </>}
  </section>;
}

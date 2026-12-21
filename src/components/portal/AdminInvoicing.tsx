import { useEffect, useRef, useState, type FormEvent } from "react";
import { Download, ImagePlus, ReceiptText, Search, Trash2 } from "lucide-react";
import { Link, useLocation } from "@tanstack/react-router";
import { commerceApi, saveCommerceDownload } from "@/lib/commerce-api";
import { publishStorefrontConfig, useStorefrontConfig, type StorefrontConfig } from "@/lib/storefront-config";
import { formatStoreDate } from "../../../commerce-api/src/locale-presentation";
import { orderStatusText } from "../store/OrderTrackingDetails";
import { AdminGstSettings } from "./AdminGstSettings";
import { GstOrderDocuments } from "./GstOrderDocuments";
import "./admin-invoicing.css";

type SellerDetails = { legalName: string; businessGstin: string; businessAddress: string; email: string; phone: string };
type InvoiceSettings = SellerDetails & { storeName: string; logoUrl: string };
type InvoiceOrder = { id: string; number: string; status: string; createdAt: string; workspaceRedacted?: boolean };
type InvoiceOrdersPage = { items: InvoiceOrder[]; pagination: { totalPages: number } };
const settingsPath = "/api/v1/admin/invoicing";
const pageSize = 10;
const errorMessage = (error: unknown) => error instanceof Error ? error.message : "The request could not be completed.";

function SellerSettings({ editable }: { editable: boolean }) {
  const [saved, setSaved] = useState<InvoiceSettings>();
  const [draft, setDraft] = useState<InvoiceSettings>();
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");

  useEffect(() => {
    const abort = new AbortController();
    void commerceApi<InvoiceSettings>(settingsPath, { signal: abort.signal })
      .then(result => { if (!abort.signal.aborted) { setSaved(result); setDraft(result); } })
      .catch(reason => { if (!abort.signal.aborted) setError(errorMessage(reason)); });
    return () => abort.abort();
  }, [attempt]);

  function update(field: keyof SellerDetails, value: string) {
    setStatus("");
    setDraft(current => current && { ...current, [field]: value });
  }

  async function run(action: string, request: () => Promise<void>) {
    setBusy(action);
    setError("");
    setStatus("");
    try { await request(); }
    catch (reason) { setError(errorMessage(reason)); }
    finally { setBusy(""); }
  }

  if (!draft || !saved) return <section className="panel invoice-card">
    <h2>Seller details</h2>
    {error ? <><p role="alert">{error}</p><button className="secondary" type="button" onClick={() => { setError(""); setAttempt(value => value + 1); }}>Try again</button></> : <p role="status">Loading seller details…</p>}
  </section>;

  const { legalName, businessGstin, businessAddress, email, phone } = draft;
  const details: SellerDetails = { legalName, businessGstin, businessAddress, email, phone };
  const changes = Object.fromEntries((Object.keys(details) as (keyof SellerDetails)[]).filter(field => saved[field] !== details[field]).map(field => [field, details[field]]));
  const hasChanges = Object.keys(changes).length > 0;

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if ((event.nativeEvent as SubmitEvent).submitter?.getAttribute("value") === "preview" || !editable) {
      void run("preview", async () => {
        await saveCommerceDownload(`${settingsPath}/preview`, "sample-invoice.pdf", { method: "POST", body: JSON.stringify(changes) });
        setStatus("Sample invoice downloaded.");
      });
      return;
    }
    if (!hasChanges) return;
    void run("save", async () => {
      const result = await commerceApi<InvoiceSettings>(settingsPath, { method: "PATCH", body: JSON.stringify(changes) });
      setSaved(result);
      setDraft(result);
      setStatus("Seller details saved.");
      void commerceApi<StorefrontConfig>("/api/v1/storefront/config").then(publishStorefrontConfig).catch(() => undefined);
    });
  }

  function changeLogo(file?: File) {
    setStatus("");
    if (file && file.size > 10 * 1024 * 1024) {
      setError("Choose an image no larger than 10 MB.");
      return;
    }
    void run("logo", async () => {
      const upload = new FormData();
      if (file) upload.append("image", file);
      const result = await commerceApi<InvoiceSettings>(`${settingsPath}/logo`, file ? { method: "POST", body: upload } : { method: "DELETE" });
      setSaved(current => current && { ...current, logoUrl: result.logoUrl });
      setDraft(current => current && { ...current, logoUrl: result.logoUrl });
      setStatus(file ? "Invoice logo uploaded." : "Invoice logo removed.");
    });
  }

  return <div className="invoice-layout">
    <section className="panel invoice-card">
      <div><h2>Seller details</h2><p>Set the firm name and registered address used on customer documents.</p></div>
      {!editable && <p>You have read-only access to seller details.</p>}
      <form className="invoice-form" onSubmit={handleSubmit}>
        <fieldset disabled={!editable || Boolean(busy)}>
          <div className="invoice-form-row">
            <label>Legal firm name<input autoComplete="organization" maxLength={160} value={legalName} onChange={event => update("legalName", event.target.value)} /></label>
            <div className="invoice-field">
              <label>GSTIN<input maxLength={15} pattern="[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][A-Z0-9]Z[A-Z0-9]" autoCapitalize="characters" spellCheck={false} value={businessGstin} onChange={event => update("businessGstin", event.target.value.toUpperCase())} aria-describedby="invoice-gstin-help" /></label>
              <small id="invoice-gstin-help">Enter the 15-character registration number if your firm is registered.</small>
            </div>
          </div>
          <label>Registered address<textarea rows={3} autoComplete="street-address" maxLength={500} value={businessAddress} onChange={event => update("businessAddress", event.target.value)} /></label>
          <div className="invoice-form-row">
            <label>Invoice email<input type="email" autoComplete="email" maxLength={254} value={email} onChange={event => update("email", event.target.value)} /></label>
            <label>Invoice phone<input type="tel" autoComplete="tel" maxLength={30} value={phone} onChange={event => update("phone", event.target.value)} /></label>
          </div>
          <p>Invoice contact details default to your storefront support contacts. Clear a contact to leave it off the PDF.</p>
          <p>Save your GSTIN and address before enabling GST in <Link to="/admin/$section" params={{ section: "invoicing" }} search={{ view: "tax" }}>GST and numbering</Link>.</p>
        </fieldset>
        <div className="invoice-form-actions">
          {editable && <button type="submit" className="primary" disabled={!hasChanges || Boolean(busy)}>{busy === "save" ? "Saving…" : "Save seller details"}</button>}
          <button type="submit" value="preview" className="secondary" disabled={Boolean(busy)}><Download aria-hidden="true" />{busy === "preview" ? "Preparing PDF…" : "Download sample PDF"}</button>
        </div>
      </form>
      <div className="invoice-logo-controls">
        <div><h3>Invoice logo</h3><p>PNG, JPEG, WebP, AVIF or HEIC · up to 10 MB. Logo changes save immediately.</p></div>
        {editable && <div className="invoice-form-actions">
          <label className={`secondary invoice-upload${busy ? " is-busy" : ""}`}>
            <ImagePlus aria-hidden="true" />{busy === "logo" ? "Updating logo…" : draft.logoUrl ? "Replace logo" : "Upload logo"}
            <input type="file" accept="image/png,image/jpeg,image/webp,image/avif,image/heic,image/heif,.heic,.heif" disabled={Boolean(busy)} onChange={event => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (file) changeLogo(file);
            }} />
          </label>
          {draft.logoUrl && <button className="secondary" type="button" disabled={Boolean(busy)} onClick={() => changeLogo()}><Trash2 aria-hidden="true" />Remove logo</button>}
        </div>}
      </div>
      {status && <p className="invoice-success" role="status">{status}</p>}
      {error && <p className="invoice-error" role="alert">{error}</p>}
    </section>
    <section className="panel invoice-card">
      <div><h2>Invoice header preview</h2><p>Updates as you edit. Download a sample to see the full PDF.</p></div>
      <div className="invoice-paper">
        <div className="invoice-paper-heading">
          <div className="invoice-paper-brand">{draft.logoUrl && <img alt="Invoice logo" src={draft.logoUrl} />}<strong>{draft.storeName}</strong></div>
          <span>Invoice</span>
        </div>
        <dl className="invoice-paper-seller">
          <div><dt>Legal firm</dt><dd>{legalName || draft.storeName}</dd></div>
          {businessAddress && <div><dt>Registered address</dt><dd className="invoice-paper-address">{businessAddress}</dd></div>}
          {businessGstin && <div><dt>GSTIN</dt><dd>{businessGstin}</dd></div>}
          {(email || phone) && <div><dt>Contact</dt><dd>{[email, phone].filter(Boolean).join(" · ")}</dd></div>}
        </dl>
      </div>
    </section>
  </div>;
}

function InvoiceDocuments({ canIssueCreditNotes }: { canIssueCreditNotes: boolean }) {
  const storefront = useStorefrontConfig();
  const [searchText, setSearchText] = useState("");
  const [search, setSearch] = useState({ value: "", page: 1, attempt: 0 });
  const [result, setResult] = useState<InvoiceOrdersPage>();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [downloadError, setDownloadError] = useState("");
  const [downloading, setDownloading] = useState("");
  const [selected, setSelected] = useState<InvoiceOrder>();
  const selectedPanel = useRef<HTMLElement>(null);

  useEffect(() => {
    const abort = new AbortController();
    const params = new URLSearchParams({ page: String(search.page), pageSize: String(pageSize), archive: "all", search: search.value });
    void commerceApi<InvoiceOrdersPage>(`/api/v1/admin/orders?${params}`, { signal: abort.signal })
      .then(data => { if (!abort.signal.aborted) setResult(data); })
      .catch(reason => { if (!abort.signal.aborted) setError(errorMessage(reason)); })
      .finally(() => { if (!abort.signal.aborted) setLoading(false); });
    return () => abort.abort();
  }, [search]);

  useEffect(() => {
    if (!selected) return;
    selectedPanel.current?.focus({ preventScroll: true });
    selectedPanel.current?.scrollIntoView({ block: "nearest" });
  }, [selected]);

  function load(page: number, value = search.value) {
    setSelected(undefined);
    setLoading(true);
    setError("");
    setDownloadError("");
    setSearch(current => ({ value, page, attempt: current.attempt + 1 }));
  }

  async function download(order: InvoiceOrder) {
    setDownloading(order.id);
    setDownloadError("");
    try { await saveCommerceDownload(`/api/v1/orders/${encodeURIComponent(order.id)}/invoice`, `invoice-${order.number}.pdf`); }
    catch (reason) { setDownloadError(errorMessage(reason)); }
    finally { setDownloading(""); }
  }

  return <div className="invoice-documents">
    <section className="panel invoice-card">
      <div><h2>Order documents</h2><p>Find an order to download its invoice or review GST credit notes.</p></div>
      <form className="invoice-search" onSubmit={event => { event.preventDefault(); load(1, searchText.trim()); }}>
        <label>Order number, name or email<input maxLength={120} id="invoice-order-search" value={searchText} onChange={event => setSearchText(event.target.value)} /></label>
        <button className="primary" type="submit" disabled={loading}><Search aria-hidden="true" />Search orders</button>
      </form>
      {loading ? <p role="status">Loading orders…</p> : error ? <div><p className="invoice-error" role="alert">{error}</p><button type="button" className="secondary" onClick={() => load(search.page)}>Try again</button></div> :
        !result?.items.length ? <p>{search.value ? "No orders matched your search." : "There are no orders yet."}</p> : <>
          <ul className="invoice-order-list">
            {result.items.map(order => <li key={order.id}>
              <div>
                <Link to="/admin/$section" params={{ section: "orders" }} search={{ orderId: order.id }}>#{order.number}</Link>
                <small><time dateTime={order.createdAt}>{formatStoreDate(order.createdAt, storefront, true)}</time> · {orderStatusText(order.status)}</small>
              </div>
              {order.workspaceRedacted ? <small>Documents unavailable</small> : <div className="invoice-form-actions">
                <button className="secondary" type="button" onClick={() => void download(order)} disabled={Boolean(downloading)}><Download aria-hidden="true" />{downloading === order.id ? "Downloading…" : "Invoice PDF"}</button>
                <button className="secondary" type="button" aria-pressed={selected?.id === order.id} onClick={() => setSelected(selected?.id === order.id ? undefined : order)}>GST documents</button>
              </div>}
            </li>)}
          </ul>
          {result.pagination.totalPages > 1 && <div className="invoice-form-actions">
            <button className="secondary" type="button" onClick={() => load(search.page - 1)} disabled={search.page === 1}>Previous</button>
            <span>Page {search.page} of {Math.min(1000, result.pagination.totalPages)}</span>
            <button className="secondary" type="button" onClick={() => load(search.page + 1)} disabled={search.page >= Math.min(1000, result.pagination.totalPages)}>Next</button>
          </div>}
        </>}
      {downloadError && <p className="invoice-error" role="alert">{downloadError}</p>}
    </section>
    {selected && <section className="panel invoice-card invoice-selected" ref={selectedPanel} tabIndex={-1} aria-label={`GST documents for ${selected.number}`}>
      <h2>GST documents for #{selected.number}</h2>
      <GstOrderDocuments key={selected.id} orderId={selected.id} finance={canIssueCreditNotes} initiallyOpen />
    </section>}
  </div>;
}

export function AdminInvoicing({ canReadSettings, canEditSettings, canReadExemptions, canEditExemptions, canReadOrders, canIssueCreditNotes }: {
  canReadSettings: boolean;
  canEditSettings: boolean;
  canReadExemptions: boolean;
  canEditExemptions: boolean;
  canReadOrders: boolean;
  canIssueCreditNotes: boolean;
}) {
  const { searchStr } = useLocation();
  const requested = new URLSearchParams(searchStr).get("view");
  const view = requested === "documents" && canReadOrders ? "documents" : requested === "tax" && canReadSettings ? "tax" : canReadSettings ? "seller" : "documents";
  return <div className="invoice-workspace">
    <nav className="invoice-tabs" aria-label="Invoicing sections">
      {canReadSettings && <>
        <Link to="/admin/$section" params={{ section: "invoicing" }} search={{}} aria-current={view === "seller" ? "page" : undefined}><ReceiptText aria-hidden="true" />Seller details</Link>
        <Link to="/admin/$section" params={{ section: "invoicing" }} search={{ view: "tax" }} aria-current={view === "tax" ? "page" : undefined}>GST and numbering</Link>
      </>}
      {canReadOrders && <Link to="/admin/$section" params={{ section: "invoicing" }} search={{ view: "documents" }} aria-current={view === "documents" ? "page" : undefined}>Order documents</Link>}
    </nav>
    {canReadSettings && <div hidden={view !== "seller"}><SellerSettings editable={canEditSettings} /></div>}
    {canReadSettings && <div hidden={view !== "tax"}><AdminGstSettings editable={canEditSettings} customerAccess={canReadExemptions} customerEdit={canEditExemptions} /></div>}
    {view === "documents" && canReadOrders && <InvoiceDocuments canIssueCreditNotes={canIssueCreditNotes} />}
  </div>;
}

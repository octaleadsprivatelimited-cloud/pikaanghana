import { useId, useState } from "react";
import { Download, FileSpreadsheet, Upload } from "lucide-react";
import { commerceApi, commerceDownload } from "@/lib/commerce-api";
import { AdminCatalogJobs, queueCatalogJob } from "./AdminCatalogJobs";
import "./admin-catalog-csv.css";

type Preview = {
  rows: number;
  review: Array<{ handle: string; name: string; action: "CREATE" | "UPDATE"; newVariants: number; updatedVariants: number }>;
  issues: Array<{ row: number; message: string }>;
  issueCount: number;
  previewToken: string | null;
};

export function AdminCatalogCsv({ filters, canImport, onImported, canQueue = false }: {
  filters: { search: string; status: string; category: string };
  canImport: boolean;
  canQueue?: boolean;
  onImported: () => void;
}) {
  const titleId = useId();
  const [file, setFile] = useState<File | null>(null);
  const [review, setReview] = useState<{ csv: string; result: Preview } | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [reloadJobs, setReloadJobs] = useState(0);

  async function download(template: boolean) {
    setBusy(true); setError(""); setMessage("");
    try {
      const query = new URLSearchParams(template ? { template: "true" } : filters);
      const blob = await commerceDownload(`/api/v1/admin/products/csv?${query}`);
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = template ? "pikaanghana-catalog-template.csv" : "pikaanghana-catalog.csv";
      anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The catalog could not be downloaded.");
    } finally { setBusy(false); }
  }

  async function inspect() {
    if (!file || busy) return;
    setError(""); setMessage(""); setReview(null);
    if (file.size > 200 * 1024) { setError("Choose a CSV file that is 200 KB or smaller."); return; }
    setBusy(true);
    try {
      const csv = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
      const result = await commerceApi<Preview>("/api/v1/admin/products/csv/import", { method: "POST", body: JSON.stringify({ csv }) });
      setReview({ csv, result });
    } catch (reason) {
      setError(reason instanceof TypeError ? "Save the catalog as a UTF-8 CSV and try again." : reason instanceof Error ? reason.message : "The CSV could not be read.");
    } finally { setBusy(false); }
  }

  async function apply() {
    if (busy || !review?.result.previewToken) return;
    setBusy(true); setError(""); setMessage("");
    try {
      const result = await commerceApi<{ ids: string[] }>("/api/v1/admin/products/csv/import", {
        method: "POST", body: JSON.stringify({ csv: review.csv, previewToken: review.result.previewToken }),
      });
      setMessage(`Imported ${result.ids.length} ${result.ids.length === 1 ? "product" : "products"}.`);
      setReview(null);
      onImported();
    } catch (reason) {
      setReview(null);
      setError(reason instanceof Error ? reason.message : "The CSV could not be imported.");
    } finally { setBusy(false); }
  }

  async function queue(backgroundImport: boolean) {
    if (busy) return;
    setBusy(true); setError(""); setMessage("");
    try {
      if (backgroundImport) {
        if (!review?.result.previewToken) return;
        await queueCatalogJob({ kind: "IMPORT", input: { csv: review.csv, previewToken: review.result.previewToken } });
        setReview(null);
      } else await queueCatalogJob({ kind: "EXPORT", input: filters });
      setReloadJobs(value => value + 1); setMessage("Catalog job queued.");
    } catch (reason) { setError(reason instanceof Error ? reason.message : "The catalog job could not be queued."); }
    finally { setBusy(false); }
  }

  return <section className="panel catalog-csv" aria-labelledby={titleId} aria-busy={busy}>
    <div className="panel-head"><div><h2 id={titleId}>Catalog CSV</h2><p>Export the filtered catalog, including every matching product page.</p></div></div>
    <div className="catalog-csv-content">
      <div className="catalog-csv-actions">
        <button type="button" className="secondary" disabled={busy} onClick={() => void download(false)}><Download /> Export filtered products</button>
        {canQueue && <button type="button" className="secondary" disabled={busy} onClick={() => void queue(false)}>Export in background</button>}
        {canImport && <button type="button" className="secondary" disabled={busy} onClick={() => void download(true)}><FileSpreadsheet /> Download blank template</button>}
      </div>
      {canImport && <>
        <p>Use one row per variant, repeating the product details for each row. Import up to 200 rows or 200 KB at a time. The handle identifies the product and the SKU identifies its variant. New products start as drafts with zero stock. Use the product editor to manage media and Inventory to change stock.</p>
        <form className="catalog-csv-actions" onSubmit={event => { event.preventDefault(); void inspect(); }}>
          <label>Catalog CSV file <input type="file" accept=".csv,text/csv" disabled={busy} onChange={event => { setFile(event.target.files?.[0] ?? null); setReview(null); setMessage(""); setError(""); }} /></label>
          <button type="submit" className="secondary" disabled={!file || busy}><Upload /> Preview import</button>
        </form>
      </>}
      {busy && <p role="status">Working on the catalog CSV…</p>}
      {error && <p role="alert">{error}</p>}
      {message && <p role="status">{message}</p>}
      {canQueue && <AdminCatalogJobs reload={reloadJobs} onImported={onImported} />}
      {review && <>
        <p role="status">{review.result.rows} variant rows reviewed. {review.result.issueCount ? `${review.result.issueCount} issues to fix before importing.` : "Ready to import."}</p>
        {review.result.issues.length > 0 && <ul className="catalog-csv-preview" aria-label="CSV validation issues">
          {review.result.issues.map((issue, index) => <li key={`${issue.row}-${index}`}>Record {issue.row}: {issue.message}</li>)}
        </ul>}
        {review.result.review.length > 0 && <ul className="catalog-csv-preview" aria-label="Products to import">
          {review.result.review.map(product => <li key={product.handle}>{product.action === "CREATE" ? "Create draft" : "Update"} {product.name} ({product.handle}) · {product.newVariants} new, {product.updatedVariants} existing variants</li>)}
        </ul>}
        {review.result.previewToken && <button type="button" className="primary" disabled={busy} onClick={() => void apply()}>Import products</button>}
        {review.result.previewToken && canQueue && <button type="button" className="secondary" disabled={busy} onClick={() => void queue(true)}>Import in background</button>}
      </>}
    </div>
  </section>;
}

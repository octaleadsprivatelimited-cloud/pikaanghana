import { CloudUpload, RefreshCw } from "lucide-react";
import type { MediaStorageState } from "@/lib/media-storage";

export function MediaStorageStatus({ storage }: { storage: MediaStorageState }) {
  const message = storage.loading ? "Checking upload settings…"
    : storage.error ? "Upload settings could not be checked. Retry before uploading."
    : storage.data?.reason === "S3_CONFIGURATION_INCOMPLETE" ? "Uploads are disabled until the S3 configuration is complete."
    : storage.data?.reason === "EPHEMERAL_LOCAL_STORAGE" ? "Uploads are disabled because this server’s local disk is temporary. Select persistent storage before uploading."
    : storage.data?.provider === "s3" ? "S3 upload configuration is complete. Connectivity has not been tested."
    : storage.uploadsEnabled ? "Local uploads are available on this server."
    : "Uploads are disabled by the current storage settings.";
  return <section className="media-storage-status" aria-label="Image storage status" style={{ padding: "14px 18px", margin: "0 0 16px", border: "1px solid var(--p-line, #ddd5d2)", borderRadius: 8 }}>
    <div style={{ display: "flex", alignItems: "center", gap: 9, flexWrap: "wrap" }}><CloudUpload style={{ width: 18, height: 18 }} aria-hidden="true" /><strong style={{ fontSize: 13 }}>Image storage{storage.data ? ` · ${storage.data.provider === "s3" ? "S3" : "Local disk"}` : ""}</strong><button type="button" className="secondary" disabled={storage.loading} onClick={storage.retry} style={{ marginLeft: "auto", minHeight: 34 }}><RefreshCw style={{ width: 13, height: 13 }} aria-hidden="true" />{storage.loading ? "Checking…" : "Check again"}</button></div>
    <p role="status" style={{ marginTop: 9, fontSize: 12, lineHeight: 1.6 }}>{message}</p>
    {storage.error && <p role="alert" style={{ marginTop: 5, fontSize: 12, lineHeight: 1.6 }}>{storage.error}</p>}
    {!storage.uploadsEnabled && <p style={{ marginTop: 5, fontSize: 12, lineHeight: 1.6 }}>Image URL links and other fields remain editable.</p>}
    <p style={{ marginTop: 7, fontSize: 11, lineHeight: 1.6, color: "var(--p-muted, #75656a)" }}>Removing or replacing a published image detaches its reference. Published files are retained to protect shared assets.</p>
  </section>;
}

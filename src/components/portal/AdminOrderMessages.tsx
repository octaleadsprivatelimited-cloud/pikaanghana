import { useRef, useState } from "react";
import { Mail } from "lucide-react";
import { commerceApi, commerceDownload } from "@/lib/commerce-api";

type Kind = "INVOICE" | "CONFIRMATION" | "CONTACT";
type Receipt = { id: string; status: string; replayed: boolean };
type Preview = { subject: string; text: string; attachment: string | null };

export function AdminOrderMessages({ orderId, email, disabled }: { orderId: string; email: string; disabled: boolean }) {
  const [pending, setPending] = useState<Kind>();
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [preview, setPreview] = useState<Preview>();
  const [previewId, setPreviewId] = useState<string>();
  const [draft, setDraft] = useState("");
  const [contactOpen, setContactOpen] = useState(false);
  const request = useRef<{ kind: Kind; id: string; body: string } | null>(null);
  const endpoint = `/api/v1/admin/orders/${encodeURIComponent(orderId)}/email`;

  async function record(kind: Kind) {
    if (disabled || pending) return;
    const body = kind === "CONTACT" ? draft.trim() : "";
    setPending(kind);
    setMessage("");
    setError("");
    setPreview(undefined);
    setPreviewId(undefined);
    const attempt = request.current?.kind === kind && request.current.body === body ? request.current : { kind, id: crypto.randomUUID(), body };
    request.current = attempt;
    try {
      const result = await commerceApi<Receipt>(endpoint, { method: "POST", body: JSON.stringify({ kind, requestId: attempt.id, ...(kind === "CONTACT" ? { message: body } : {}) }) });
      request.current = null;
      if (kind === "CONTACT") { setDraft(""); setContactOpen(false); }
      if (result.status === "LOCAL_PREVIEW") {
        setPreviewId(result.id);
        setMessage("Local preview saved.");
      } else {
        setMessage(result.status === "SENT" ? "Email sent." : result.status === "FAILED" ? "Delivery failed. Review the email configuration before trying again." : "Email queued for delivery.");
      }
    } catch (reason) { setError(reason instanceof Error ? reason.message : "The email request could not be recorded."); }
    finally { setPending(undefined); }
  }

  async function showPreview() {
    if (!previewId) return;
    try { setPreview(await commerceApi<Preview>(`${endpoint}/${encodeURIComponent(previewId)}`)); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "The preview could not be loaded."); }
  }

  async function downloadAttachment() {
    if (!previewId || !preview?.attachment) return;
    try {
      const blob = await commerceDownload(`${endpoint}/${encodeURIComponent(previewId)}/attachment`);
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = preview.attachment;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "The invoice attachment could not be downloaded."); }
  }

  return <section className="admin-order-actions">
    <div><h3>Order email</h3><p>Recipient from the order · {email}</p></div>
    <div>
      <button className="secondary" type="button" disabled={disabled || Boolean(pending)} onClick={() => void record("INVOICE")}><Mail aria-hidden="true" />{pending === "INVOICE" ? "Preparing invoice…" : "Email invoice"}</button>
      <button className="secondary" type="button" disabled={disabled || Boolean(pending)} onClick={() => void record("CONFIRMATION")}><Mail aria-hidden="true" />{pending === "CONFIRMATION" ? "Preparing confirmation…" : "Resend confirmation"}</button>
      <button className="secondary" type="button" disabled={disabled || Boolean(pending)} onClick={() => setContactOpen(value => !value)} aria-expanded={contactOpen}><Mail aria-hidden="true" />Contact customer</button>
      {previewId && !preview && <button className="secondary" type="button" onClick={() => void showPreview()}>View email preview</button>}
      {message && <p role="status">{message}</p>}
      {error && <p role="alert">{error}</p>}
    </div>
    {contactOpen && <form className="admin-order-contact-form" onSubmit={event => { event.preventDefault(); if (draft.trim().length >= 5) void record("CONTACT"); }}>
      <label>Order message<textarea rows={4} minLength={5} maxLength={1000} required value={draft} onChange={event => setDraft(event.target.value)} disabled={Boolean(pending) || disabled} /></label>
      <button className="primary" type="submit" disabled={Boolean(pending) || disabled || draft.trim().length < 5}>{pending === "CONTACT" ? "Preparing message…" : "Record customer email"}</button>
    </form>}
    {preview && <details open>
      <summary>{preview.subject}</summary>
      <p style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{preview.text}</p>
      {preview.attachment && <button className="secondary" type="button" onClick={() => void downloadAttachment()}>Download email attachment</button>}
    </details>}
  </section>;
}

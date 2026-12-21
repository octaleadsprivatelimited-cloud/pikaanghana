import { useState, type FormEvent } from "react";
import { commerceApi, saveCommerceDownload } from "@/lib/commerce-api";
import { money } from "@/data/commerce";
import { toast } from "sonner";
import "./gst-settings.css";

const taxLabels = { taxableMinor: "Taxable credit", cgst: "CGST", sgst: "SGST", utgst: "UTGST", igst: "IGST" } as const;
type CreditAmounts = Record<keyof typeof taxLabels, number>;
type CreditNote = { refundId: string; number: string; amountMinor: number };
type Documents = {
  invoiceNumber: string | null; notes: CreditNote[];
  refunds: Array<{ id: string; amountMinor: number; date: string; source: string }>;
};
const emptyAmounts: CreditAmounts = { taxableMinor: 0, cgst: 0, sgst: 0, utgst: 0, igst: 0 };
const errorText = (error: unknown) => error instanceof Error ? error.message : "Documents could not be loaded.";

export function GstOrderDocuments({ orderId, finance = false, initiallyOpen = false }: { orderId: string; finance?: boolean; initiallyOpen?: boolean }) {
  const [data, setData] = useState<Documents>();
  const [ref, setRef] = useState("");
  const [reason, setReason] = useState("");
  const [amount, setAmount] = useState<CreditAmounts>(emptyAmounts);
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const ownPath = `/api/v1/orders/${orderId}/gst-credit-notes`;
  const path = finance ? `/api/v1/admin/orders/${orderId}/gst-credit-notes` : ownPath;

  async function perform(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    try { await action(); }
    catch (failure) { setError(errorText(failure)); }
    finally { setBusy(false); }
  }
  const refresh = async () => setData(await commerceApi<Documents>(path));

  async function issue(event: FormEvent) {
    event.preventDefault();
    await perform(async () => {
      await commerceApi<CreditNote>(path, { method: "POST", body: JSON.stringify({ refundId: ref, reason, acknowledged: confirmed, ...amount }) });
      toast.success("GST credit note issued");
      setRef(""); setReason(""); setConfirmed(false); setAmount(emptyAmounts);
      await refresh();
    });
  }

  async function download(note: CreditNote) {
    await perform(async () => {
      await saveCommerceDownload(`${ownPath}/${note.refundId}/pdf`, `credit-note-${note.number}.pdf`);
    });
  }

  return <details className="gst-documents" open={initiallyOpen || undefined} onToggle={event => { if (event.currentTarget.open && !data && !busy) void perform(refresh); }}>
    <summary>Tax invoice and credit notes</summary>
    {error && <div><p role="alert">{error}</p>{!busy && !data && <button className="secondary" type="button" onClick={() => void perform(refresh)}>Try again</button>}</div>}
    {busy && !data && <p role="status">Loading…</p>}
    {!!data && <p>{data.invoiceNumber ? `Tax invoice ${data.invoiceNumber}` : "No GST invoice issued for this order."}</p>}
    {!!data?.invoiceNumber && !data.notes.length && <p>No credit notes issued.</p>}
    {data?.notes.map(note => <button className="secondary" key={note.refundId} type="button" disabled={busy} onClick={() => void download(note)}>
      {note.number} · {money(note.amountMinor / 100)} PDF
    </button>)}
    {finance && <button className="secondary" type="button" disabled={busy} onClick={() => void perform(refresh)}>Refresh GST documents</button>}
    {!!data?.refunds.length && <form onSubmit={issue}>
      <fieldset disabled={busy}>
        <legend>Issue a credit note</legend>
        <label>Completed refund<select required value={ref} onChange={event => { setRef(event.target.value); setAmount(emptyAmounts); setConfirmed(false); }}>
          <option value="">Select refund</option>
          {data.refunds.map(refund => <option key={refund.id} value={refund.id}>{refund.source} · {money(refund.amountMinor / 100)} · {refund.date.slice(0, 10)} · {refund.id.slice(-8)}</option>)}
        </select></label>
        {ref && <>
          <div className="form-grid">
            {(Object.keys(taxLabels) as Array<keyof CreditAmounts>).map(key => <label key={key}>{taxLabels[key]} (₹)
              <input type="number" required min="0" step="0.01" value={amount[key] / 100} onChange={event => setAmount(current => ({ ...current, [key]: Math.round(Number(event.target.value) * 100) }))} />
            </label>)}
          </div>
          <label>Credit reason shown to the customer<textarea required minLength={3} maxLength={250} value={reason} onChange={event => setReason(event.target.value)} /></label>
          <label className="gst-check"><input type="checkbox" required checked={confirmed} onChange={event => setConfirmed(event.target.checked)} /> I verified these amounts against the original invoice and refund.</label>
          <button className="primary" type="submit" disabled={!confirmed}>Issue credit note</button>
        </>}
      </fieldset>
    </form>}
  </details>;
}

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { commerceApi, CommerceApiError } from "@/lib/commerce-api";
import { downloadCommerceDocument } from "../AdminOrderEvidence";
import { formatAccountDate } from "./shared";

type TestParcel = {
  trackingCode: string; status: string; carrier: string; canDownload: boolean;
  scans: { status: string; occurredAt: string }[];
};

const options: Record<string, [string, string][]> = {
  LABEL_CREATED: [["COLLECTED", "Record collection"], ["CANCELLED", "Cancel this label"]],
  COLLECTED: [["IN_TRANSIT", "Record in transit"]],
  IN_TRANSIT: [["DELIVERED", "Record courier delivery"]],
};
const display = (status: string) => status.replaceAll("_", " ").toLowerCase();
const isTestParcel = (value: unknown): value is TestParcel => {
  if (!value || typeof value !== "object") return false;
  const row = value as Partial<TestParcel>;
  return typeof row.trackingCode === "string" && typeof row.status === "string" && typeof row.carrier === "string" &&
    typeof row.canDownload === "boolean" && Array.isArray(row.scans) && row.scans.every(scan =>
      scan && typeof scan.status === "string" && typeof scan.occurredAt === "string");
};

export function LocalReturnCarrier({ id, approved, admin = false, canWrite = false }: { id: string; approved: boolean; admin?: boolean; canWrite?: boolean }) {
  const path = `/api/v1/${admin ? "admin" : "account"}/returns/${id}/test-carrier`;
  const [parcel, setParcel] = useState<TestParcel | null>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [version, refresh] = useState(0);

  useEffect(() => {
    let active = true;
    void commerceApi<unknown>(path).then(value => { if (active && (value === null || isTestParcel(value))) setParcel(value); }).catch(reason => {
      if (active && (!(reason instanceof CommerceApiError) || reason.status !== 404)) setError(reason instanceof Error ? reason.message : "Tracking could not load.");
    });
    return () => { active = false; };
  }, [path, version]);

  const action = async (method: "POST" | "PATCH", body: object) => {
    setError(""); setBusy(true);
    try {
      const value = await commerceApi<unknown>(path, { method, body: JSON.stringify(body) });
      if (!isTestParcel(value)) throw new Error("Tracking response was unavailable. Refresh before trying again.");
      setParcel(value);
    }
    catch (reason) { setError(reason instanceof Error ? reason.message : "The carrier operation could not be saved."); }
    finally { setBusy(false); }
  };

  if (!parcel && (!admin || !approved || !canWrite || parcel === undefined) && !error) return null;
  const next = parcel && approved && admin && canWrite ? options[parcel.status] || [] : [];
  return <section className={admin ? "ops-detail-card" : "customer-service-team-note"} aria-label="Test carrier tracking">
    <h3>Local test carrier</h3>
    {error && <p role="alert">{error}</p>}
    {parcel ? <>
      <p>{parcel.carrier} · <b>{parcel.trackingCode}</b> · {display(parcel.status)}</p>
      <ol>{parcel.scans.map(scan => <li key={scan.status}>{display(scan.status)} · <time dateTime={scan.occurredAt}>{formatAccountDate(scan.occurredAt)}</time></li>)}</ol>
      {parcel.canDownload && <button type="button" className="secondary" onClick={() => void downloadCommerceDocument(`${path}/label`, "return-test-label.pdf").catch(reason => toast.error(reason instanceof Error ? reason.message : "Label could not be downloaded."))}>Download test carrier label</button>}
      {!admin && <button type="button" className="secondary" onClick={() => refresh(current => current + 1)}>Refresh carrier tracking</button>}
      {next.length > 0 && <form className="pickup-form" key={parcel.status} onSubmit={event => {
        event.preventDefault();
        const fields = new FormData(event.currentTarget);
        void action("PATCH", { status: fields.get("status"), note: fields.get("note") });
      }}>
        <label>New tracking milestone<select name="status">{next.map(([status, label]) => <option key={status} value={status}>{label}</option>)}</select></label>
        <label>Scan note<input name="note" minLength={3} maxLength={200} required /></label>
        <button className="secondary" disabled={busy}>Record test carrier scan</button>
      </form>}
    </> : admin && approved && canWrite && <button type="button" className="secondary" disabled={busy} onClick={() => void action("POST", {})}>Issue test carrier label</button>}
  </section>;
}

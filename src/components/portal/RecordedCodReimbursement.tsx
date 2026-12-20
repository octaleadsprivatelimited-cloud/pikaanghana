export type CodReimbursementSummary = {
  method: "MANUAL_COD";
  amount: number;
  currency: string;
  status: "PARTIAL" | "RECORDED";
  recordedAt: string;
};

export function RecordedCodReimbursement({ summary }: { summary?: CodReimbursementSummary | null }) {
  if (!summary || summary.amount <= 0) return null;
  const amount = new Intl.NumberFormat("en-IN", { style: "currency", currency: summary.currency || "INR" }).format(summary.amount);
  const recordedAt = new Date(summary.recordedAt);
  return <section className="recorded-cod-reimbursement" aria-label="Recorded COD reimbursement">
    <div><b>Recorded COD reimbursement</b><strong>{amount}</strong></div>
    <p>Recorded as completed outside the website.</p>
    {Number.isNaN(recordedAt.getTime()) ? null : <small>Last recorded {new Intl.DateTimeFormat("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "Asia/Kolkata" }).format(recordedAt)}</small>}
  </section>;
}

import { useMemo, useRef, useState } from "react";
import {
  CheckCircle2,
  ChevronRight,
  Clock3,
  PackageCheck,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  XCircle,
} from "lucide-react";
import { toast } from "sonner";
import { Link } from "@tanstack/react-router";
import { commerceApi } from "@/lib/commerce-api";
import { AdminReturnLogistics } from "../customer-service/ReturnLogistics";
import { LocalReturnCarrier } from "../customer-service/LocalReturnCarrier";
import { AdminReturnStock, downloadCommerceDocument } from "../AdminOrderEvidence";
import {
  DetailDrawer,
  MetricStrip,
  PaginationControls,
  StatusBadge,
  WorkspaceState,
  facetCount,
  formatCurrency,
  formatDate,
  toQuery,
  useClampedPage,
  useDebouncedValue,
  useLiveResource,
  useMountedRef,
} from "./shared";
import { CreateReturnForm } from "./CreateReturnForm";
import { ExchangeWorkspace } from "./ExchangeWorkspace";
import { ReturnReport } from "./ReturnReport";
import { ReturnReasonCatalog } from "./ReturnReasonCatalog";
import type {
  ReturnDetail,
  ReturnListItem,
  ReturnListResponse,
  ReturnStatus,
} from "./types";

const LIMIT = 20;

export function ReturnsWorkspace({ initialSearch = "", canRefund = false, canUpdate = false, canExport = false, canDispatchReplacement = false, canEditReasons = false, canReadStock = false, canUpdateStock = false, canReadRefundDocuments = false }: {
  initialSearch?: string;
  canRefund?: boolean;
  canUpdate?: boolean;
  canDispatchReplacement?: boolean;
  canExport?: boolean;
  canEditReasons?: boolean;
  canReadStock?: boolean;
  canUpdateStock?: boolean;
  canReadRefundDocuments?: boolean;
}) {
  const [search, setSearch] = useState(initialSearch);
  const [status, setStatus] = useState<"" | ReturnStatus>(initialSearch ? "" : "REQUESTED");
  const [page, setPage] = useState(1);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const debouncedSearch = useDebouncedValue(search);
  const url = useMemo(
    () =>
      `/api/v1/admin/returns${toQuery({
        search: debouncedSearch,
        status,
        page,
        limit: LIMIT,
      })}`,
    [debouncedSearch, status, page],
  );
  const resource = useLiveResource<ReturnListResponse>(url);
  const data = resource.data;
  useClampedPage({
    page,
    pagination: data?.pagination,
    itemCount: data?.items.length || 0,
    ready: resource.resolvedUrl === url,
    onPage: setPage,
  });
  const filtersApplied = Boolean(search || status);
  const metrics = [
    data?.pagination.total !== undefined
      ? {
          label: status ? `${status.toLowerCase()} returns` : "All returns",
          value: data.pagination.total,
          icon: RotateCcw,
        }
      : null,
    facetCount(data?.facets, "statuses", "REQUESTED") !== undefined
      ? {
          label: "Awaiting decision",
          value: facetCount(data?.facets, "statuses", "REQUESTED"),
          icon: Clock3,
        }
      : null,
    facetCount(data?.facets, "statuses", "APPROVED") !== undefined
      ? {
          label: "Approved",
          value: facetCount(data?.facets, "statuses", "APPROVED"),
          icon: PackageCheck,
        }
      : null,
    facetCount(data?.facets, "statuses", "REJECTED") !== undefined
      ? {
          label: "Rejected",
          value: facetCount(data?.facets, "statuses", "REJECTED"),
          icon: XCircle,
        }
      : null,
  ].filter((item): item is NonNullable<typeof item> => Boolean(item));

  return (
    <div className="ops-workspace">
      <div className="ops-heading">
        <div>
          <p className="portal-eyebrow">After-sales care</p>
          <h2>Returns</h2>
          <span>Review customer requests and record a clear decision.</span>
        </div>
        <div className="ops-return-heading-actions">
        {canUpdate && <button className="primary" type="button" onClick={() => setCreating(true)}><Plus /> Create return</button>}
        <button
          className="secondary"
          type="button"
          onClick={resource.reload}
          disabled={resource.loading || resource.refreshing}
        >
          <RefreshCw
            className={resource.loading || resource.refreshing ? "spin" : ""}
          />{" "}
          {resource.refreshing ? "Updating…" : "Refresh"}
        </button>
        </div>
      </div>

      <MetricStrip items={metrics} />
      <ReturnReport canExport={canExport} />

      <ReturnReasonCatalog canEdit={canEditReasons} />
      <section className="ops-panel">
        <div className="ops-toolbar">
          <label className="ops-search">
            <Search />
            <span className="sr-only">Search returns</span>
            <input
              type="search"
              maxLength={200}
              value={search}
              onChange={(event) => {
                setSearch(event.target.value);
                setPage(1);
              }}
              placeholder="Search order, customer or reason"
            />
          </label>
          <label>
            <span>Status</span>
            <select
              value={status}
              onChange={(event) => {
                setStatus(event.target.value as "" | ReturnStatus);
                setPage(1);
              }}
            >
              <option value="">All statuses</option>
              <option value="REQUESTED">Awaiting decision</option>
              <option value="APPROVED">Approved</option>
              <option value="REJECTED">Rejected</option>
              <option value="RECEIVED">Received</option>
              <option value="REFUNDED">Refunded</option>
              <option value="COMPLETED">Completed — no reimbursement due</option>
            </select>
          </label>
        </div>

        <WorkspaceState
          loading={resource.loading && !data}
          error={resource.error}
          empty={!data?.items.length}
          emptyTitle={
            filtersApplied ? "No matching returns" : "No return requests"
          }
          emptyBody={
            filtersApplied
              ? "Try another search or status."
              : "Return requests from customers and the admin portal appear here."
          }
          onRetry={resource.reload}
        >
          <div className="ops-table-wrap">
            <table className="ops-table">
              <thead>
                <tr>
                  <th>Request</th>
                  <th>Customer</th>
                  <th>Reason</th>
                  <th>Requested</th>
                  <th>Status</th>
                  <th>
                    <span className="sr-only">Open</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {data?.items.map((item) => (
                  <ReturnRow
                    item={item}
                    onOpen={() => setSelectedId(item.id)}
                    key={item.id}
                  />
                ))}
              </tbody>
            </table>
          </div>
          <PaginationControls pagination={data?.pagination} onPage={setPage} />
        </WorkspaceState>
      </section>

      <DetailDrawer open={creating && canUpdate} title="Create return" subtitle="Look up an order to request a return on the customer's behalf" onClose={() => { setCreating(false); resource.reload(); }}>
        {creating && canUpdate && <CreateReturnForm initialNumber={search.slice(0, 101)} onCreated={created => {
          setCreating(false);
          setSearch(created.order?.number || "");
          setStatus("");
          setPage(1);
          resource.reload();
          setSelectedId(created.id);
          toast.success("Return requested");
        }} />}
      </DetailDrawer>

      <DetailDrawer
        open={Boolean(selectedId)}
        title="Return request"
        subtitle="Review the request before making a decision"
        onClose={() => setSelectedId(null)}
      >
        {selectedId && (
          <ReturnDetailContent
            returnId={selectedId}
            onChanged={resource.reload}
            canRefund={canRefund}
            canUpdate={canUpdate}
            canDispatchReplacement={canDispatchReplacement}
            canReadStock={canReadStock}
            canUpdateStock={canUpdateStock}
            canReadRefundDocuments={canReadRefundDocuments}
          />
        )}
      </DetailDrawer>
    </div>
  );
}

function ReturnRow({
  item,
  onOpen,
}: {
  item: ReturnListItem;
  onOpen: () => void;
}) {
  return (
    <tr>
      <td>
        <button className="ops-record-title" type="button" onClick={onOpen}>
          <b>{item.order ? `#${item.order.number}` : "Order unavailable"}</b>
          <small>
            {item.itemCount} {item.itemCount === 1 ? "item" : "items"}
          </small>
        </button>
      </td>
      <td>
        <b>{item.customer?.name || "Guest or unavailable"}</b>
        <small className="ops-cell-subtitle">
          {item.customer?.email || "No account email"}
        </small>
      </td>
      <td>
        <span className="ops-clamp">{item.reason}</span>
      </td>
      <td>{formatDate(item.createdAt)}</td>
      <td>
        <StatusBadge value={item.status} />
      </td>
      <td>
        <button
          className="ops-open"
          type="button"
          onClick={onOpen}
          aria-label={`Open return ${item.order ? `for order ${item.order.number}` : item.id}`}
        >
          <ChevronRight />
        </button>
      </td>
    </tr>
  );
}

export function ReturnDetailContent({
  returnId,
  onChanged,
  canRefund = false,
  canUpdate = false,
  canDispatchReplacement = false,
  canReadStock = false,
  canUpdateStock = false,
  canReadRefundDocuments = false,
}: {
  returnId: string;
  onChanged: () => void;
  canRefund?: boolean;
  canUpdate?: boolean;
  canDispatchReplacement?: boolean;
  canReadStock?: boolean;
  canUpdateStock?: boolean;
  canReadRefundDocuments?: boolean;
}) {
  const resource = useLiveResource<ReturnDetail>(
    `/api/v1/admin/returns/${encodeURIComponent(returnId)}`,
  );
  const item = resource.data;
  const zeroDue = Boolean(item?.manualReimbursement && item.manualReimbursement.eligibleAmount === 0 && item.manualReimbursement.recordedAmount === 0 && item.manualReimbursement.remainingAmount === 0);
  const canCompleteZeroDue = Boolean(item?.status === "RECEIVED" && item.manualReimbursement?.canCompleteWithoutReimbursement === true && zeroDue);
  const [decision, setDecision] = useState<"APPROVED" | "REJECTED" | null>(
    null,
  );
  const [notes, setNotes] = useState("");
  const [replacementShipping, setReplacementShipping] = useState("");
  const isExchange = Boolean(item?.exchange && item.exchange.status !== "CANCELLED");
  const validReplacementShipping = /^\d{1,6}(?:\.\d{1,2})?$/.test(replacementShipping) && Number(replacementShipping) <= 100000;
  const [receiptConfirmed, setReceiptConfirmed] = useState(false);
  const [saving, setSaving] = useState(false);
  const mounted = useMountedRef();

  const decide = async () => {
    if (!decision || !canUpdate || saving || (decision === "APPROVED" && isExchange && !validReplacementShipping)) return;
    setSaving(true);
    try {
      const updated = await commerceApi<ReturnDetail>(
        `/api/v1/admin/returns/${encodeURIComponent(returnId)}`,
        {
          method: "PATCH",
          body: JSON.stringify({
            status: decision,
            notes: notes.trim() || undefined,
            ...(decision === "APPROVED" && isExchange ? { replacementShippingCostMinor: Math.round(Number(replacementShipping) * 100) } : {}),
          }),
        },
      );
      if (!mounted.current) {
        onChanged();
        return;
      }
      resource.setData(updated);
      setDecision(null);
      setNotes("");
      onChanged();
      toast.success(
        decision === "APPROVED" ? "Return approved" : "Return rejected",
      );
    } catch (error) {
      if (mounted.current)
        toast.error(
          error instanceof Error
            ? error.message
            : "The return decision could not be saved",
        );
    } finally {
      if (mounted.current) setSaving(false);
    }
  };

  const markReceived = async () => {
    if (!receiptConfirmed || !canUpdate || saving) return;
    setSaving(true);
    try {
      const updated = await commerceApi<ReturnDetail>(
        `/api/v1/admin/returns/${encodeURIComponent(returnId)}`,
        {
          method: "PATCH",
          body: JSON.stringify({
            status: "RECEIVED",
            notes: notes.trim() || undefined,
          }),
        },
      );
      if (!mounted.current) {
        onChanged();
        return;
      }
      resource.setData(updated);
      setNotes("");
      setReceiptConfirmed(false);
      onChanged();
      toast.success("Return marked as received");
    } catch (error) {
      if (mounted.current)
        toast.error(
          error instanceof Error
            ? error.message
            : "The return receipt could not be recorded",
        );
    } finally {
      if (mounted.current) setSaving(false);
    }
  };

  return (
    <WorkspaceState
      loading={resource.loading && !item}
      error={resource.error}
      empty={!item}
      emptyTitle="Return not found"
      emptyBody="This request may no longer be available."
      onRetry={resource.reload}
    >
      {item && (
        <div className="ops-detail-stack">
          <section className="ops-detail-card ops-return-summary">
            <div className="ops-section-head">
              <div>
                <RotateCcw />
                <span>
                  <h3>
                    {item.order
                      ? `Order #${item.order.number}`
                      : "Order record unavailable"}
                  </h3>
                  <p>Requested {formatDate(item.createdAt, true)}</p>
                </span>
              </div>
              <StatusBadge value={item.status} />
            </div>
            <dl className="ops-detail-list">
              {item.reasonCode && <div>
                <dt>Reason code</dt>
                <dd>{item.reasonCode}</dd>
              </div>}
              <div>
                <dt>Customer</dt>
                <dd>{item.customer?.name || "Guest or unavailable"}</dd>
              </div>
              <div>
                <dt>Email</dt>
                <dd>{item.customer?.email || "No account email"}</dd>
              </div>
              {item.order && (
                <div>
                  <dt>Order total</dt>
                  <dd>
                    {formatCurrency(item.order.total, item.order.currency)}
                  </dd>
                </div>
              )}
              {item.refund && (
                <div>
                  <dt>Refund</dt>
                  <dd>
                    {formatCurrency(item.refund.amount, item.refund.currency)} ·{" "}
                    {item.refund.status.toLowerCase()}
                  </dd>
                </div>
              )}
            </dl>
          </section>

          <section className="ops-detail-card">
            <div className="ops-section-head">
              <div>
                <PackageCheck />
                <span>
                  <h3>Customer’s reason</h3>
                  <p>Submitted with the return request.</p>
                </span>
              </div>
            </div>
            <blockquote className="ops-customer-message">
              {item.reason}
            </blockquote>
            {item.notes && (
              <p className="ops-existing-note">
                <b>Decision note</b>
                {item.notes}
              </p>
            )}
          </section>

          <AdminReturnLogistics key={item.id} returnId={item.id} status={item.status} canUpdate={canDispatchReplacement} />
          {["APPROVED", "RECEIVED", "REFUNDED", "COMPLETED"].includes(item.status) && <LocalReturnCarrier key={`carrier:${item.id}`} id={item.id} approved={item.status === "APPROVED"} admin canWrite={canDispatchReplacement} />}
          {["APPROVED", "RECEIVED", "REFUNDED", "COMPLETED"].includes(item.status) && <button className="secondary" type="button" onClick={() => void downloadCommerceDocument(`/api/v1/admin/returns/${item.id}/label`, "return-label.pdf").catch(error => toast.error(error.message))}>Download return label</button>}
          {canReadRefundDocuments && item.status === "REFUNDED" && <button className="secondary" type="button" onClick={() => void downloadCommerceDocument(`/api/v1/admin/returns/${item.id}/refund-confirmation`, "refund-confirmation.pdf").catch(error => toast.error(error.message))}>Download refund confirmation</button>}
          {canReadStock && item.status === "REFUNDED" && <AdminReturnStock key={item.id} returnId={item.id} canUpdate={canUpdateStock} />}
          {item.exchange && <ExchangeWorkspace key={item.id} item={item} canUpdate={canUpdate} canDispatch={canDispatchReplacement} onChanged={updated => { resource.setData(updated); onChanged(); }} />}

          {item.items.length ? (
            <section className="ops-detail-card">
              <div className="ops-section-head">
                <div>
                  <PackageCheck />
                  <span>
                    <h3>Order items</h3>
                    <p>Items recorded against this order.</p>
                  </span>
                </div>
              </div>
              <div className="ops-compact-list">
                {item.items.map((line, index) => (
                  <article key={`${line.sku || line.name}-${index}`}>
                    <span>
                      <b>{line.name}</b>
                      <small>
                        {line.sku || "SKU not recorded"}
                        {line.condition ? ` · ${line.condition}` : ""}
                      </small>
                    </span>
                    <span>
                      <b>× {line.quantity}</b>
                    </span>
                  </article>
                ))}
              </div>
            </section>
          ) : null}

          {!canUpdate && (item.status === "REQUESTED" || item.status === "APPROVED") ? (
            <p className="ops-resolved-callout">A staff member with return update permission can review or receive this return.</p>
          ) : item.status === "REQUESTED" ? (
            <section className="ops-detail-card ops-decision-card">
              <div className="ops-section-head">
                <div>
                  <Clock3 />
                  <span>
                    <h3>Make a decision</h3>
                    <p>The customer will see the updated status.</p>
                  </span>
                </div>
              </div>
              <div
                className="ops-decision-options"
                role="group"
                aria-label="Return decision"
              >
                <button
                  type="button"
                  className={decision === "APPROVED" ? "active approve" : ""}
                  aria-pressed={decision === "APPROVED"}
                    disabled={saving}
                  onClick={() => setDecision("APPROVED")}
                >
                  <CheckCircle2 /> Approve return
                </button>
                <button
                  type="button"
                  className={decision === "REJECTED" ? "active reject" : ""}
                  aria-pressed={decision === "REJECTED"}
                    disabled={saving}
                  onClick={() => setDecision("REJECTED")}
                >
                  <XCircle /> Reject return
                </button>
              </div>
              {decision && (
                <div className="ops-decision-confirm">
                  <label>
                    Decision note <small>(optional)</small>
                    <textarea
                      value={notes}
                      maxLength={1000}
                      disabled={saving}
                      onChange={(event) => setNotes(event.target.value)}
                      placeholder="Add a clear reason or next step"
                    />
                  </label>
                  {decision === "APPROVED" && isExchange && <label>Replacement delivery cost paid by the store (₹)<input type="number" min="0" max="100000" step="0.01" inputMode="decimal" value={replacementShipping} onChange={event => setReplacementShipping(event.target.value)} disabled={saving} /></label>}
                  <p>
                    You are about to mark this return as{" "}
                    <b>{decision.toLowerCase()}</b>.
                  </p>
                  <button
                    className={
                      decision === "REJECTED" ? "primary danger" : "primary"
                    }
                    type="button"
                    onClick={() => void decide()}
                    disabled={saving || (decision === "APPROVED" && isExchange && !validReplacementShipping)}
                  >
                    {saving ? (
                      <RefreshCw className="spin" />
                    ) : decision === "APPROVED" ? (
                      <CheckCircle2 />
                    ) : (
                      <XCircle />
                    )}
                    {saving
                      ? "Saving decision…"
                      : `Confirm ${decision.toLowerCase()}`}
                  </button>
                </div>
              )}
            </section>
          ) : item.status === "APPROVED" ? (
            <section className="ops-detail-card ops-decision-card">
              <div className="ops-section-head">
                <div>
                  <PackageCheck />
                  <span>
                    <h3>Record warehouse receipt</h3>
                    <p>
                      Use this only after the returned items physically reach
                      the store.
                    </p>
                  </span>
                </div>
              </div>
              <label>
                Receipt note <small>(optional)</small>
                <textarea
                  value={notes}
                  maxLength={1000}
                  onChange={(event) => setNotes(event.target.value)}
                  placeholder="Condition, package details or warehouse note"
                  disabled={saving}
                />
              </label>
              <label className="ops-receipt-confirmation">
                <input
                  type="checkbox"
                  checked={receiptConfirmed}
                  onChange={(event) =>
                    setReceiptConfirmed(event.target.checked)
                  }
                  disabled={saving}
                />
                <span>
                  I confirm the selected items have been physically received.
                </span>
              </label>
              <button
                className="primary"
                type="button"
                onClick={() => void markReceived()}
                disabled={saving || !receiptConfirmed}
              >
                {saving ? (
                  <RefreshCw className="spin" />
                ) : (
                  <PackageCheck />
                )}
                {saving ? "Recording receipt…" : "Mark return received"}
              </button>
            </section>
          ) : item.status === "RECEIVED" && item.order && !isExchange ? (
            <section className="ops-detail-card">
              <h3>{canCompleteZeroDue ? "No reimbursement due" : "Review the refund"}</h3>
              {canCompleteZeroDue ? <p>The eligible returned merchandise and GST total {formatCurrency(0, item.manualReimbursement!.currency)}. Review and confirm completion below; no reimbursement or payment will be created.</p> : <><p>The returned items have been received. Open the matching order to review its payment, refundable balance and this return before submitting a refund.</p><Link className="primary" to="/admin/$section" params={{ section: "orders" }} search={{ orderId: item.order.id, returnRequestId: item.id }}>Review order #{item.order.number} and refund</Link></>}
            </section>
          ) : (
            <section className="ops-resolved-callout">
              <CheckCircle2 />
              <span>
                <b>Decision recorded</b>
                <p>
                  This request has already been {item.status.toLowerCase()}.
                </p>
              </span>
            </section>
          )}
          {item.manualReimbursement && <section className="ops-detail-card">
            <h3>{canCompleteZeroDue || item.status === "COMPLETED" ? "COD return completion" : "Manual COD reimbursement record"}</h3>
            {zeroDue ? <p>No reimbursement is due for the returned merchandise: {formatCurrency(0, item.manualReimbursement.currency)}. No monetary reimbursement record is created.</p> : <p>Eligible merchandise and GST: {formatCurrency(item.manualReimbursement.eligibleAmount, item.manualReimbursement.currency)} · Recorded: {formatCurrency(item.manualReimbursement.recordedAmount, item.manualReimbursement.currency)} · Remaining: {formatCurrency(item.manualReimbursement.remainingAmount, item.manualReimbursement.currency)}</p>}
            {item.manualReimbursement.records.map(record => <div className="ops-existing-note" key={record.id}><b>{formatCurrency(record.amount, record.currency)} · {record.reference}</b><p>{record.reason}</p><small>Recorded {formatDate(record.recordedAt, true)}</small></div>)}
            {canCompleteZeroDue ? canRefund ? <NoReimbursementCompletionForm returnId={item.id} onCompleted={updated => { resource.setData(updated); onChanged(); }} /> : <p>A staff member with refund permission must confirm this no-reimbursement completion.</p> : item.manualReimbursement.available && item.status === "RECEIVED" && item.manualReimbursement.remainingAmount > 0 ? canRefund ? <ManualReimbursementForm returnId={item.id} remaining={item.manualReimbursement.remainingAmount} currency={item.manualReimbursement.currency} onRecorded={updated => { resource.setData(updated); onChanged(); }} /> : <p>A staff member with refund permission must record any completed reimbursement.</p> : <p>{item.status === "COMPLETED" ? "Return completed. No reimbursement was due for the returned merchandise." : item.manualReimbursement.reason || "No manual reimbursement is currently available."}</p>}
          </section>}
        </div>
      )}
    </WorkspaceState>
  );
}

function NoReimbursementCompletionForm({ returnId, onCompleted }: { returnId: string; onCompleted: (value: ReturnDetail) => void }) {
  const [reason, setReason] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [key, setKey] = useState(() => crypto.randomUUID());
  const inFlight = useRef(false);
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (inFlight.current) return;
    if (!confirmed || reason.trim().length < 3 || reason.trim().length > 500) { setError("Enter a completion reason and confirm that no reimbursement is due."); return; }
    inFlight.current = true; setPending(true); setError("");
    try {
      const updated = await commerceApi<ReturnDetail>(`/api/v1/admin/returns/${encodeURIComponent(returnId)}/complete-without-reimbursement`, { method: "POST", headers: { "Idempotency-Key": key }, body: JSON.stringify({ reason: reason.trim(), confirmedNoReimbursementDue: true }) });
      onCompleted(updated);
      toast.success("Return completed. No reimbursement was due; no money was transferred.");
    } catch (value) { setError(value instanceof Error ? value.message : "Return completion could not be saved. Retry without changing the reason."); }
    finally { inFlight.current = false; setPending(false); }
  };
  return <form className="ops-manual-reimbursement ops-no-reimbursement-completion" onSubmit={event => { void submit(event); }}>
    <p>Complete this received COD return only after reviewing why the eligible merchandise has no reimbursement due. This does not transfer money or create a payment or reimbursement record.</p>
    <fieldset disabled={pending} style={{ border: 0, padding: 0, margin: "14px 0", display: "grid", gap: 12 }}>
      <label>Completion reason<textarea value={reason} required minLength={3} maxLength={500} onChange={event => { setReason(event.target.value); setConfirmed(false); setError(""); setKey(crypto.randomUUID()); }} /></label>
      <label className="ops-receipt-confirmation"><input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} /><span>I confirm that the returned merchandise has no reimbursement due. Complete the return without transferring money or creating a monetary reimbursement record.</span></label>
      <button className="primary" type="submit" disabled={!confirmed || pending}>{pending ? "Completing return…" : "Complete return — no reimbursement due"}</button>
    </fieldset>
    {error && <p role="alert">{error}</p>}
  </form>;
}

function ManualReimbursementForm({ returnId, remaining, currency, onRecorded }: { returnId: string; remaining: number; currency: string; onRecorded: (value: ReturnDetail) => void }) {
  const [amount, setAmount] = useState("");
  const [reference, setReference] = useState("");
  const [reason, setReason] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [key, setKey] = useState(() => crypto.randomUUID());
  const changed = () => { setConfirmed(false); setError(""); setKey(crypto.randomUUID()); };
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (pending) return;
    if (!confirmed || !Number.isFinite(Number(amount)) || Number(amount) <= 0 || Number(amount) > remaining || reference.trim().length < 3 || reason.trim().length < 3) { setError("Enter a valid amount within the remaining balance, a reference and reason, then confirm that reimbursement has already been completed."); return; }
    setPending(true); setError("");
    try {
      const updated = await commerceApi<ReturnDetail>(`/api/v1/admin/returns/${encodeURIComponent(returnId)}/reimbursements`, { method: "POST", headers: { "Idempotency-Key": key }, body: JSON.stringify({ amount: Number(amount), reference: reference.trim(), reason: reason.trim(), confirmedReimbursed: true }) });
      onRecorded(updated); setAmount(""); setReference(""); setReason(""); setConfirmed(false); setKey(crypto.randomUUID());
      toast.success("Manual reimbursement recorded. This action did not transfer money.");
    } catch (value) { setError(value instanceof Error ? value.message : "The reimbursement record could not be saved. Retry without changing the details."); }
    finally { setPending(false); }
  };
  return <form className="ops-manual-reimbursement" onSubmit={event => { void submit(event); }}>
    <p>Record an external reimbursement only after it has actually been completed. This action does not transfer money or refund a payment through a gateway.</p>
    <fieldset disabled={pending} style={{ border: 0, padding: 0, margin: "14px 0", display: "grid", gap: 12 }}>
      <label>Amount ({currency})<input type="number" inputMode="decimal" min="0.01" step="0.01" max={remaining} required value={amount} onChange={event => { setAmount(event.target.value); changed(); }} /></label>
      <label>External reimbursement reference<input value={reference} minLength={3} maxLength={120} required onChange={event => { setReference(event.target.value); changed(); }} /></label>
      <label>Reimbursement reason<textarea value={reason} minLength={3} maxLength={500} required onChange={event => { setReason(event.target.value); changed(); }} /></label>
      <label className="ops-receipt-confirmation"><input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} /><span>I confirm that {amount ? formatCurrency(Number(amount), currency) : "this amount"} has already been reimbursed externally. This only records the completed reimbursement.</span></label>
      <button className="primary" type="submit" disabled={!confirmed}>{pending ? "Recording…" : "Record completed reimbursement"}</button>
    </fieldset>
    {error && <p role="alert">{error}</p>}
  </form>;
}

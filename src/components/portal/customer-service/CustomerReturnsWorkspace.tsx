import { Link } from "@tanstack/react-router";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  Clock3,
  PackageCheck,
  Plus,
  RefreshCw,
  RotateCcw,
  X,
  XCircle,
} from "lucide-react";
import { toast } from "sonner";
import { CommerceApiError, commerceApi } from "@/lib/commerce-api";
import { ReturnPhotoControls, ReturnPickupSummary } from "./ReturnLogistics";
import { LocalReturnCarrier } from "./LocalReturnCarrier";
import { downloadCommerceDocument } from "../AdminOrderEvidence";
import type { ReturnReasonOption } from "../../../../commerce-api/src/return-reason-contract";
import { ExchangeOptionPicker } from "../ExchangeOptionPicker";
import {
  CustomerServiceState,
  CustomerStatus,
  formatAccountDate,
  toCustomerServiceError,
  type CustomerServiceError,
} from "./shared";
import type {
  CustomerOrder,
  CustomerReturn,
  CustomerReturnStatus,
} from "./types";

const returnGuidance: Record<CustomerReturnStatus, string> = {
  REQUESTED: "Your request is waiting for the store team to review it.",
  APPROVED: "Your return is approved. Follow the store’s return instructions.",
  REJECTED: "The store could not approve this request. See the note below, if provided.",
  RECEIVED: "The returned items have reached the store and are being checked.",
  REFUNDED: "The store has completed the refund for this return.",
  COMPLETED: "Return completed. No reimbursement was due for the returned merchandise.",
};

export function CustomerReturnsWorkspace({ initialOrderId = "" }: { initialOrderId?: string } = {}) {
  const [orders, setOrders] = useState<CustomerOrder[]>([]);
  const [returns, setReturns] = useState<CustomerReturn[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<CustomerServiceError | null>(null);
  const [showCreate, setShowCreate] = useState(Boolean(initialOrderId));
  const [selectedOrderId, setSelectedOrderId] = useState(initialOrderId);
  const [reason, setReason] = useState("");
  const [reasonCode, setReasonCode] = useState("");
  const [reasonOptions, setReasonOptions] = useState<Array<Pick<ReturnReasonOption, "code" | "label">>>([]);
  const [reasonError, setReasonError] = useState("");
  const [replacement, setReplacement] = useState(false);
  const [replacementVariantId, setReplacementVariantId] = useState("");
  const [wholeOrder, setWholeOrder] = useState(true);
  const [quantities, setQuantities] = useState<Record<string, number>>({});
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState("");
  const [photos, setPhotos] = useState<File[]>([]);
  const requestVersion = useRef(0);
  const returnOperation = useRef<{ body: string; key: string } | null>(null);
  const orderSelectRef = useRef<HTMLSelectElement>(null);

  const load = useCallback(async (initial = false) => {
    const version = ++requestVersion.current;
    if (initial) setLoading(true);
    else setRefreshing(true);
    setError(null);
    try {
      const [orderData, returnData, reasons] = await Promise.all([
        commerceApi<CustomerOrder[]>("/api/v1/account/orders"),
        commerceApi<CustomerReturn[]>("/api/v1/account/returns"),
        commerceApi<Array<Pick<ReturnReasonOption, "code" | "label">>>("/api/v1/account/returns/reasons").catch(() => null),
      ]);
      if (version !== requestVersion.current) return;
      setReasonOptions(reasons ?? []);
      setReasonError(reasons?.length ? "" : "Return reasons could not be loaded. Refresh to try again.");
      setReasonCode(current => reasons?.some(reason => reason.code === current) ? current : "");
      setOrders(
        [...orderData].sort((left, right) =>
          right.createdAt.localeCompare(left.createdAt),
        ),
      );
      setReturns(
        [...returnData].sort((left, right) =>
          right.createdAt.localeCompare(left.createdAt),
        ),
      );
    } catch (value) {
      if (version === requestVersion.current)
        setError(
          toCustomerServiceError(value, "Your returns could not be loaded."),
        );
    } finally {
      if (version === requestVersion.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, []);

  useEffect(() => {
    void load(true);
    return () => {
      requestVersion.current += 1;
    };
  }, [load]);

  const eligibleOrders = useMemo(
    () => orders.filter(order => order.returnEligibility?.eligible && order.returnEligibility.remainingItems.some(item => item.quantity > 0)),
    [orders],
  );
  const selectedOrder = eligibleOrders.find(
    (order) => order.id === selectedOrderId,
  );
  const deadlineReview = orders.find(order => order.id === selectedOrderId)?.returnEligibility;
  const formOpen = showCreate && Boolean(selectedOrder);
  const remainingLines = (selectedOrder?.returnEligibility?.remainingItems || []).flatMap(item => {
    const line = selectedOrder?.lines.find(entry => entry.variantId === item.variantId);
    return line && item.quantity > 0 ? [{ ...line, quantity: item.quantity }] : [];
  });
  const selectedItems = remainingLines.map(line => ({ variantId: line.variantId, quantity: Math.min(line.quantity,
    wholeOrder ? line.quantity : Math.max(0, Math.floor(quantities[line.variantId] || 0))),
  })).filter(line => line.quantity > 0);
  const activeCount = returns.filter((item) =>
    ["REQUESTED", "APPROVED", "RECEIVED"].includes(item.status),
  ).length;
  const completedCount = returns.filter(
    (item) => item.status === "REFUNDED" || item.status === "COMPLETED",
  ).length;

  useEffect(() => {
    if (formOpen) orderSelectRef.current?.focus();
  }, [formOpen]);

  const openCreate = () => {
    setSelectedOrderId(eligibleOrders[0]?.id || "");
    setReason("");
    setReasonCode("");
    setReplacement(false);
    setReplacementVariantId("");
    setWholeOrder(true);
    setQuantities({});
    setSubmitError("");
    setShowCreate(true);
  };

  const resetCreate = () => {
    setShowCreate(false);
    setReason("");
    setReasonCode("");
    setReplacement(false);
    setReplacementVariantId("");
    setWholeOrder(true);
    setQuantities({});
    setSubmitError("");
    setPhotos([]);
  };

  const submitReturn = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!selectedOrder) {
      setSubmitError("Choose an order with remaining eligible items.");
      return;
    }
    const cleanReason = reason.trim();
    if (!reasonOptions.some(option => option.code === reasonCode)) {
      setSubmitError("Choose a return reason.");
      return;
    }
    if (cleanReason.length < 5) {
      setSubmitError("Please tell us the reason in at least 5 characters.");
      return;
    }
    if (!selectedItems.length) {
      setSubmitError("Choose at least one item and quantity to return.");
      return;
    }
    if (replacement && !replacementVariantId) { setSubmitError("Choose a replacement variant."); return; }

    setSubmitting(true);
    setSubmitError("");
    try {
      const body = JSON.stringify({ orderId: selectedOrder.id, reason: cleanReason, reasonCode, items: selectedItems, ...(replacement ? { replacementVariantId } : {}) });
      if (returnOperation.current?.body !== body) returnOperation.current = { body, key: crypto.randomUUID() };
      const created = await commerceApi<CustomerReturn>(
        "/api/v1/account/returns",
        {
          method: "POST",
          body,
          headers: { "Idempotency-Key": returnOperation.current.key },
        },
      );
      let uploadFailures = 0;
      for (const photo of photos) {
        const upload = new FormData();
        upload.set("image", photo);
        try { await commerceApi(`/api/v1/account/returns/${created.id}/photos`, { method: "POST", body: upload }); }
        catch { uploadFailures++; }
      }
      if (uploadFailures) toast.error("Your return was saved. Add any missing photos in its details.");
      setReturns((current) => [
        created,
        ...current.filter((item) => item.id !== created.id),
      ]);
      resetCreate();
      returnOperation.current = null;
      toast.success(`${replacement ? "Replacement" : "Return"} requested for order #${selectedOrder.number}`);
      void load(false);
    } catch (value) {
      const nextError = toCustomerServiceError(
        value,
        "Your return request could not be submitted.",
      );
      setSubmitError(nextError.message);
      if (value instanceof CommerceApiError && value.code === "RETURN_REASON_UNAVAILABLE") void load(false);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="customer-service-workspace">
      <div className="customer-service-heading">
        <div>
          <p className="portal-eyebrow">After delivery</p>
          <h2>Returns</h2>
          <span>Report a product issue and follow the review from your account.</span>
        </div>
        <div className="customer-service-heading-actions">
          <button
            className="secondary"
            type="button"
            onClick={() => void load(false)}
            disabled={loading || refreshing}
          >
            <RefreshCw className={refreshing ? "spin" : ""} />
            {refreshing ? "Updating…" : "Refresh"}
          </button>
          <button
            className="primary"
            type="button"
            onClick={openCreate}
            disabled={!eligibleOrders.length || formOpen || submitting}
            aria-expanded={formOpen}
            aria-controls="customer-return-form"
          >
            <Plus /> Start a return
          </button>
        </div>
      </div>

      {!loading && !error && (
        <div className="customer-service-metrics" aria-label="Return summary">
          <article className="panel">
            <Clock3 />
            <span>
              <small>In progress</small>
              <b>{activeCount}</b>
            </span>
          </article>
          <article className="panel">
            <CheckCircle2 />
            <span>
              <small>Completed</small>
              <b>{completedCount}</b>
            </span>
          </article>
          <article className="panel">
            <PackageCheck />
            <span>
              <small>Eligible orders</small>
              <b>{eligibleOrders.length}</b>
            </span>
          </article>
        </div>
      )}

      <p className="customer-service-note">For an undelivered order, contact <Link to="/account" search={{ tab: "Support" }}>order support</Link>. See our <Link to="/shipping-returns">returns and refund policy</Link> for review criteria and available remedies.</p>

      {error && (orders.length > 0 || returns.length > 0) && (
        <div className="customer-service-inline-alert" role="alert">
          <AlertCircle />
          <span>{error.message}</span>
          <button type="button" onClick={() => void load(false)}>
            Try again
          </button>
        </div>
      )}

      {!loading && !error && showCreate && !selectedOrder && (
        <p className="customer-service-note" role="status">
          {deadlineReview?.needsReview ? <>{deadlineReview.reason} <Link to="/account" search={{ tab: "Support" }}>Contact order support</Link></> : "The selected order is no longer eligible for a new return. Check its return history below or choose another eligible order."}
        </p>
      )}

      {showCreate && selectedOrder && (
        <form
          id="customer-return-form"
          className="panel customer-service-create"
          onSubmit={(event) => void submitReturn(event)}
        >
          <header>
            <div>
              <p className="portal-eyebrow">New request</p>
              <h3>Start a return</h3>
              <span>Select the affected items and describe the problem.</span>
            </div>
            <button
              type="button"
              className="customer-service-icon-button"
              onClick={resetCreate}
              aria-label="Close return form"
              disabled={submitting}
            >
              <X />
            </button>
          </header>
          <p className="customer-service-note">
            Change-of-mind returns, exchanges and refunds are not offered. Requests for damaged, defective, wrong or missing goods are reviewed under our <Link to="/shipping-returns">returns and refund policy</Link>; submitting a request does not guarantee a refund. Statutory remedies remain available.
          </p>
          <div className="customer-return-form-grid">
            <label>
              Eligible order
              <span className="customer-service-select">
                <select
                  ref={orderSelectRef}
                  value={selectedOrderId}
                  onChange={(event) => {
                    setSelectedOrderId(event.target.value);
                    setQuantities({});
                    setReplacementVariantId("");
                  }}
                  disabled={submitting}
                >
                  {eligibleOrders.map((order) => (
                    <option value={order.id} key={order.id}>
                      #{order.number} · {formatAccountDate(order.createdAt)}
                    </option>
                  ))}
                </select>
                <ChevronDown aria-hidden="true" />
              </span>
            </label>
            <label>
              Reason for return
              <span className="customer-service-select">
                <select name="reasonCode" value={reasonCode} onChange={event => setReasonCode(event.target.value)} required disabled={submitting || !reasonOptions.length}>
                  <option value="">Choose a reason</option>
                  {reasonOptions.map(option => <option key={option.code} value={option.code}>{option.label}</option>)}
                </select>
                <ChevronDown aria-hidden="true" />
              </span>
              {reasonError && <small role="alert">{reasonError}</small>}
            </label>
            <label className="customer-return-reason">
              Return details
              <textarea
                value={reason}
                onChange={(event) => setReason(event.target.value)}
                minLength={5}
                maxLength={1000}
                rows={4}
                placeholder="Describe the damage, defect, wrong item or missing contents"
                required
                disabled={submitting}
              />
              <small>{reason.length}/1000 characters</small>
            </label>
          </div>

          <label className="customer-return-reason">Photos (optional)
            <input type="file" accept="image/jpeg,image/png,image/webp,image/avif,image/heic,image/heif" multiple disabled={submitting} onChange={event => {
              const selection = [...(event.target.files || [])];
              if (selection.length > 4 || selection.some(file => file.size > 6 * 1024 * 1024)) {
                toast.error("Choose up to four photos, each 6 MB or smaller."); event.target.value = ""; setPhotos([]); return;
              }
              setPhotos(selection);
            }} />
          </label>
          <fieldset className="customer-return-items">
            <legend>Items to return</legend>
            <label className="customer-service-check">
              <input
                type="checkbox"
                checked={wholeOrder}
                onChange={(event) => setWholeOrder(event.target.checked)}
                disabled={submitting}
              />
              <span>
                <b>Return all remaining eligible items</b>
                <small>Only quantities still eligible for return will be included.</small>
              </span>
            </label>
            {!wholeOrder && (
              <div className="customer-return-lines">
                {remainingLines.map((line) => (
                  <label key={line.variantId}>
                    <span>
                      <b>{line.name}</b>
                      <small>{line.sku || "SKU unavailable"}</small>
                    </span>
                    <span>
                      Quantity
                      <input
                        type="number"
                        inputMode="numeric"
                        min={0}
                        max={line.quantity}
                        step={1}
                        value={quantities[line.variantId] || 0}
                        onChange={(event) =>
                          setQuantities((current) => ({
                            ...current,
                            [line.variantId]: Math.min(
                              line.quantity,
                              Math.max(0, Number(event.target.value) || 0),
                            ),
                          }))
                        }
                        aria-label={`Quantity of ${line.name} to return, maximum ${line.quantity}`}
                        disabled={submitting}
                      />
                      <small>of {line.quantity}</small>
                    </span>
                  </label>
                ))}
              </div>
            )}
          </fieldset>
          <label className="customer-service-check"><input type="checkbox" checked={replacement} onChange={event => { setReplacement(event.target.checked); setReplacementVariantId(""); }} disabled={submitting} /><span><b>Request a replacement for the reported issue</b><small>The store will confirm stock, any price difference and delivery after review.</small></span></label>
          {replacement && <ExchangeOptionPicker endpoint={`/api/v1/account/orders/${encodeURIComponent(selectedOrder.id)}/exchange-options`} selection={selectedItems} value={replacementVariantId} onChange={setReplacementVariantId} disabled={submitting} />}

          {submitError && (
            <p className="customer-service-form-error" role="alert">
              <AlertCircle /> {submitError}
            </p>
          )}
          <footer>
            <button
              className="secondary"
              type="button"
              onClick={resetCreate}
              disabled={submitting}
            >
              Cancel
            </button>
            <button className="primary" type="submit" disabled={submitting || !reasonCode || (replacement && !replacementVariantId)}>
              {submitting ? <RefreshCw className="spin" /> : <RotateCcw />}
              {submitting ? "Sending request…" : replacement ? "Submit replacement request" : "Submit return request"}
            </button>
          </footer>
        </form>
      )}

      {!loading && !error && !eligibleOrders.length && !showCreate && (
        <div className="customer-service-note">
          <PackageCheck />
          <span>
            <b>No remaining items are currently eligible</b>
            <p>
              Product issues can be submitted here after delivery for review. Orders with an active return
              are already shown in the history below.
            </p>
          </span>
        </div>
      )}

      <section className="panel customer-service-list-panel">
        <header>
          <div>
            <h3>Return history</h3>
            <p>Live updates from the store team.</p>
          </div>
          {returns.length > 0 && (
            <span aria-live="polite">
              {returns.length} {returns.length === 1 ? "request" : "requests"}
            </span>
          )}
        </header>
        <CustomerServiceState
          loading={loading}
          error={error && orders.length === 0 && returns.length === 0 ? error : null}
          empty={!returns.length}
          emptyTitle="No return requests yet"
          emptyBody="Your submitted returns and their live status will appear here."
          onRetry={() => void load(true)}
        >
          <div className="customer-return-history">
            {returns.map((item) => (
              <ReturnCard
                item={item}
                order={orders.find((order) => order.id === item.orderId)}
                key={item.id}
              />
            ))}
          </div>
        </CustomerServiceState>
      </section>
    </div>
  );
}

function ReturnCard({
  item,
  order,
}: {
  item: CustomerReturn;
  order?: CustomerOrder;
}) {
  return (
    <article className="customer-return-card">
      <header>
        <span className="customer-service-record-icon">
          {item.status === "REJECTED" ? <XCircle /> : <RotateCcw />}
        </span>
        <span>
          <small>Order</small>
          <b>{order ? `#${order.number}` : item.orderId}</b>
          <time dateTime={item.createdAt}>
            Requested {formatAccountDate(item.createdAt)}
          </time>
        </span>
        <CustomerStatus value={item.status} />
      </header>
      <p className="customer-return-guidance">{item.exchange && item.status === "COMPLETED" ? `Replacement ${item.exchange.status.toLowerCase()}.` : returnGuidance[item.status]}</p>
      {item.pickup && <ReturnPickupSummary pickup={item.pickup} />}
      {["APPROVED", "RECEIVED", "REFUNDED", "COMPLETED"].includes(item.status) && <LocalReturnCarrier key={`carrier:${item.id}`} id={item.id} approved={item.status === "APPROVED"} />}
      {item.refund && <p>Refund {item.refund.status.toLowerCase()} · {new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" }).format(item.refund.amount)}</p>}
      {["APPROVED", "RECEIVED", "REFUNDED"].includes(item.status) && <button className="secondary" type="button" onClick={() => void downloadCommerceDocument(`/api/v1/account/returns/${item.id}/label`, "return-label.pdf").catch(error => toast.error(error.message))}>Download return label</button>}
      {item.status === "REFUNDED" && <button className="secondary" type="button" onClick={() => void downloadCommerceDocument(`/api/v1/account/returns/${item.id}/refund-confirmation`, "refund-confirmation.pdf").catch(error => toast.error(error.message))}>Download refund confirmation</button>}
      <ReturnPhotoControls key={`${item.id}:${item.photos?.length || 0}`} returnId={item.id} initialPhotos={item.photos || []} canUpload={["REQUESTED", "APPROVED"].includes(item.status)} />
      {item.exchange && <div className="customer-service-team-note">
        <b>Replacement · {item.exchange.status.toLowerCase()}</b>
        <p>{item.exchange.name} · {item.exchange.sku} · Qty {item.exchange.quantity}</p>
        {item.exchange.updatedAt && <p>Updated <time dateTime={item.exchange.updatedAt}>{formatAccountDate(item.exchange.updatedAt)}</time></p>}
        {item.exchange.differenceMinor !== null && item.exchange.status !== "CANCELLED" && <p>{item.exchange.differenceMinor === 0 ? "No price difference." : `${new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" }).format(Math.abs(item.exchange.differenceMinor) / 100)} ${item.exchange.differenceMinor > 0 ? "additional payment" : "to reimburse"}.`}</p>}
        {item.exchange.courier && <p>{item.exchange.courier}{item.exchange.trackingNumber ? ` · ${item.exchange.trackingNumber}` : ""}{item.exchange.trackingUrl && <a href={item.exchange.trackingUrl} target="_blank" rel="noreferrer"> Track replacement</a>}</p>}
      </div>}
      {item.reimbursement && <p className="customer-service-note">Manual reimbursement recorded: {new Intl.NumberFormat("en-IN", { style: "currency", currency: item.reimbursement.currency }).format(item.reimbursement.amount)}{item.reimbursement.status === "PARTIAL" ? " · Partially recorded" : " · Completed"}.</p>}
      <blockquote>{item.reason}</blockquote>
      {item.items.length > 0 && (
        <div className="customer-return-card-lines">
          {item.items.map((line) => (
            <span key={line.id}>
              <span>
                <b>{line.name}</b>
                <small>
                  {line.sku || "SKU unavailable"}
                  {line.condition ? ` · ${line.condition}` : ""}
                </small>
              </span>
              <b>× {line.quantity}</b>
            </span>
          ))}
        </div>
      )}
      {item.notes && (
        <div className="customer-service-team-note">
          <b>Store note</b>
          <p>{item.notes}</p>
        </div>
      )}
      <footer>
        <span>
          Last updated {formatAccountDate(item.updatedAt, true)}
        </span>
      </footer>
    </article>
  );
}

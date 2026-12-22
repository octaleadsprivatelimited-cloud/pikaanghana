import { isVariantAvailable } from "@/lib/variant-availability";
import { GstOrderDocuments } from "./GstOrderDocuments";
import { productPath } from "@/lib/product-url";
import { removeWishlistProduct } from "@/lib/commerce-wishlist";
import { WishlistActions } from "./WishlistActions";
import { priceIncludingTax } from "@/lib/catalog-price";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  ChevronRight,
  CreditCard,
  Download,
  Heart,
  LayoutDashboard,
  LifeBuoy,
  MessageSquare,
  MapPin,
  Package,
  RefreshCw,
  RotateCcw,
  Settings,
  ShieldCheck,
  ShoppingBag,
  Trash2,
  Wallet,
} from "lucide-react";
import { PortalShell } from "./PortalShell";
import { RecordedCodReimbursement } from "./RecordedCodReimbursement";
import { MobileCredentialForm } from "../store/MobileCredentialForm";
import { OrderTrackingDetails, orderStatusText } from "../store/OrderTrackingDetails";
import {
  commerceApi,
  CommerceApiError,
  saveCommerceDownload,
  clearAccessToken,
  sessionExpiredEvent,
} from "@/lib/commerce-api";
import { prepareFirebaseAuth, firebaseGoogleCredential, firebaseAuthMessage } from "@/lib/firebase-auth";
import {
  loadPortalSession,
  logoutPortalSession,
  type PortalSession,
} from "@/lib/portal-auth";
import { checkoutMobileInput } from "@/lib/checkout-autofill";
import { hydrateCommerceCart } from "@/lib/cart-state";
import { usePostalLookup } from "@/lib/postal-lookup";
import { toast } from "sonner";
import { Link, useLocation, useNavigate } from "@tanstack/react-router";
import { PortalRedirect } from "./PortalRedirect";
import { CustomerContactPreferences } from "./CustomerContactPreferences";
import { CancelCustomerOrder } from "./CancelCustomerOrder";
import "./admin-order-workspace.css";
import { AccountDevices, AccountGiftCards } from "./AccountCommerceTools";
import { CustomerMembership } from "./LocalMembership";
import { LocalGiftPurchase } from "./LocalGiftPurchase";
import { LocalPasswordAccount } from "./LocalPassword";
import { AccountRewardsPanel } from "./CustomerRewards";
import { CustomerReturnsWorkspace } from "./customer-service/CustomerReturnsWorkspace";
import { CustomerSupportWorkspace } from "./customer-service/CustomerSupportWorkspace";
import { SavedTestPayments } from "./LocalCheckoutPayments";
import { CustomerNotices } from "./CustomerNotices";
import { AppleCredentialButton } from "../store/AppleCredentialButton";
import { AccountRetailBackorders } from "./RetailBackorders";
import type { CustomerOrder } from "./customer-service/types";
import { collectedPayments, customerTransactionPath, settledRefundAmount, type CustomerPayment } from "@/lib/transactions";
import { useStorefrontConfig } from "@/lib/storefront-config";
import { formatStoreDate } from "../../../commerce-api/src/locale-presentation";

const nav: [string, React.ReactNode][] = [
  ["My overview", <LayoutDashboard />],
  ["My orders", <Package />],
  ["Wishlist", <Heart />],
  ["Addresses", <MapPin />],
  ["Payments", <Wallet />],
  ["Returns", <RotateCcw />],
  ["Support", <LifeBuoy />],
  ["Notifications", <MessageSquare />],
  ["Profile settings", <Settings />],
];
type AccountUser = PortalSession;
type AccountAuthMethods = {
  google: { linked: boolean; enabled: boolean };
  apple?: { linked: boolean; enabled: boolean };
  mobileOtp?: { linked: boolean; enabled: boolean; mobile: string | null };
};
type DeletionCredential = { googleCredential: string } | { mobileCredential: string } | { appleCredential: string };

const accountTabs = new Set(nav.map(([label]) => label));
const paymentMoney = (value: number, currency: string) =>
  new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: currency || "INR",
    maximumFractionDigits: 2,
  }).format(value);

export function CustomerOrdersPanel({ compact = false }: { compact?: boolean }) {
  const presentation = useStorefrontConfig();
  const [orders, setOrders] = useState<CustomerOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [downloadingId, setDownloadingId] = useState("");
  const [reorderingId, setReorderingId] = useState("");
  const [reorderFeedback, setReorderFeedback] = useState<{ orderId: string; message: string; error?: boolean; hasItems?: boolean } | null>(null);
  const load = async (refresh = false) => {
    if (refresh) setRefreshing(true);
    else setLoading(true);
    setError("");
    try {
      const result = await commerceApi<CustomerOrder[]>("/api/v1/account/orders");
      setOrders(result);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Orders could not be loaded");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };
  useEffect(() => { void load(); }, []);
  const download = async (order: CustomerOrder) => {
    setDownloadingId(order.id);
    try {
      await saveCommerceDownload(`/api/v1/orders/${order.id}/invoice`, `invoice-${order.number}.pdf`);
    } catch (reason) {
      toast.error(reason instanceof Error ? reason.message : "Invoice could not be downloaded");
    } finally {
      setDownloadingId("");
    }
  };
  const visibleOrders = compact ? orders.slice(0, 2) : orders;
  const reorder = async (orderId: string) => {
    if (reorderingId) return;
    setReorderingId(orderId);
    setReorderFeedback(null);
    try {
      const result = await commerceApi<{ items: Array<{ name: string; added: number; alreadyInBag: number; unavailable: number }> }>("/api/v1/cart/reorder", {
        method: "POST", body: JSON.stringify({ orderId }),
      });
      await hydrateCommerceCart();
      const added = result.items.reduce((sum, item) => sum + item.added, 0);
      const hasItems = added > 0 || result.items.some(item => item.alreadyInBag > 0);
      const missing = result.items.filter(item => item.unavailable > 0);
      const resultMessage = added > 0 ? `${added} ${added === 1 ? "item" : "items"} added to your bag.` : hasItems ? "Available items are already in your bag." : "These items are currently unavailable.";
      const unavailableMessage = hasItems && missing.length ? ` Unavailable quantities: ${missing.map(item => `${item.name} (${item.unavailable})`).join(", ")}.` : "";
      setReorderFeedback({ orderId, message: resultMessage + unavailableMessage, hasItems });
    } catch (reason) {
      setReorderFeedback({ orderId, message: reason instanceof Error ? reason.message : "This order could not be added to your bag.", error: true });
    } finally {
      setReorderingId("");
    }
  };
  return <section className={compact ? "customer-orders-workspace dashboard-section dashboard-recent-orders" : "customer-orders-workspace"}>
    <div className={compact ? "dashboard-section-heading" : "panel customer-orders-heading"}>
      <h2>{compact ? "Recent orders" : "My orders"}</h2>
      <div className={compact ? "dashboard-heading-actions" : undefined}>
        {compact && orders.length > 0 && <Link className="dashboard-text-link" to="/account" search={{ tab: "My orders" }}>View all orders</Link>}
        <button className="secondary" type="button" disabled={loading || refreshing} onClick={() => void load(true)}>
          <RefreshCw className={refreshing ? "spin" : ""} aria-hidden="true" />{refreshing ? "Refreshing…" : "Refresh"}
        </button>
      </div>
    </div>
    {loading ? <div className="panel module-empty" role="status"><RefreshCw className="spin" aria-hidden="true" /><h3>Loading your orders…</h3></div> : error ? <div className="panel module-empty"><AlertCircle aria-hidden="true" /><h3>Orders could not be loaded</h3><p>{error}</p><button className="secondary" type="button" onClick={() => void load()}>Try again</button></div> : !visibleOrders.length ? <div className="panel module-empty"><Package aria-hidden="true" /><h3>You have not placed an order yet</h3><p>Your confirmed orders and invoices will appear here.</p><a className="primary" href="/shop">Start shopping</a></div> : visibleOrders.map((order) => {
      const total = paymentMoney(order.total, order.currency || "INR");
      const items = <>
        <div className="customer-order-lines">{order.lines.map((line) => <div key={`${line.variantId}-${line.sku}`}><span><b>{line.name}</b><small>{line.sku} · Qty {line.quantity}</small></span><strong>{paymentMoney(line.unitPrice * line.quantity + line.tax, order.currency || "INR")}</strong></div>)}</div>
        <div className="customer-order-summary"><span><small>Payment</small><b>{order.payment?.status ? orderStatusText(order.payment.status) : order.payment ? "Awaiting payment status" : "Cash on delivery"}</b></span><span><small>Delivery</small><b>{order.shipment?.status ? orderStatusText(order.shipment.status) : orderStatusText(order.status)}</b></span><span><small>Total</small><b>{total}</b></span></div>
      </>;
      const actions = <>
        <RecordedCodReimbursement summary={order.manualReimbursement} />
        {order.customerNote && <section className="customer-order-note"><h4>Note from pikaanghana</h4><p>{order.customerNote}</p></section>}
        {order.returnEligibility?.eligible && order.returnEligibility.throughDate && <p className="customer-order-note">Request a return online through <time dateTime={order.returnEligibility.throughDate}>{formatStoreDate(order.returnEligibility.throughDate, presentation, true)}</time> (India time).</p>}
        {order.returnEligibility?.needsReview && <p className="customer-order-note">{order.returnEligibility.reason} <a href="/account?tab=Support">Contact order support</a></p>}
        <footer className="customer-order-actions">
          <button className="secondary" type="button" disabled={Boolean(downloadingId)} onClick={() => void download(order)}><Download aria-hidden="true" />{downloadingId === order.id ? "Downloading invoice…" : "Invoice PDF"}</button>
          <GstOrderDocuments orderId={order.id} />
          <a className="secondary" href={`/account?tab=Support&orderId=${encodeURIComponent(order.id)}`}>Contact order support</a>
          <a className="secondary" href={customerTransactionPath(order.number)}>Transaction details</a>
          {!compact && order.lines.length > 0 && <button className="secondary" type="button" disabled={Boolean(reorderingId)} onClick={() => void reorder(order.id)}>{reorderingId === order.id ? "Adding to bag…" : "Buy again"}</button>}
          {!compact && order.canCancel && <CancelCustomerOrder id={order.id} number={order.number} onCancelled={() => {
            setOrders(current => current.map(entry => entry.id === order.id ? { ...entry, status: "CANCELLED", canCancel: false } : entry));
            void load(true);
          }} />}
          {order.returnEligibility?.eligible && order.returnEligibility.remainingItems.some(item => item.quantity > 0) && <a className="primary" href={`/account?tab=Returns&orderId=${encodeURIComponent(order.id)}`}><RotateCcw aria-hidden="true" /> Request a return</a>}
        </footer>
        {reorderFeedback?.orderId === order.id && <p className="customer-reorder-feedback" role={reorderFeedback.error ? "alert" : "status"}>{reorderFeedback.message}{reorderFeedback.hasItems && <> <a href="/cart">View bag</a></>}</p>}
      </>;
      const tracking = <details className="customer-order-tracking">
        <summary>Track order</summary>
        {order.shippingSelection?.pickup && <p><strong>Pickup at {order.shippingSelection.pickup.label}</strong><br />{order.shippingSelection.pickup.address}<br />{order.shippingSelection.pickup.hours}</p>}
        {order.estimatedDelivery && <p>Estimated delivery <time dateTime={order.estimatedDelivery.earliest}>{formatStoreDate(order.estimatedDelivery.earliest, presentation, true)}</time>{order.estimatedDelivery.latest !== order.estimatedDelivery.earliest && <> to <time dateTime={order.estimatedDelivery.latest}>{formatStoreDate(order.estimatedDelivery.latest, presentation, true)}</time></>}</p>}
        <OrderTrackingDetails history={order.history} shipment={order.shipment} parcels={order.parcels} fulfillment={order.fulfillment} />
      </details>;
      return <article className="panel customer-order-card" key={order.id}>
        <header>
          <div>
            {compact ? <h3>Order #{order.number}</h3> : <><small>Order</small><h3>#{order.number}</h3></>}
            <time dateTime={order.createdAt}>{formatStoreDate(order.createdAt, presentation)}</time>
          </div>
          <div className="customer-order-at-a-glance">
            <span className={`status ${order.status.toLowerCase()}`}>{orderStatusText(order.status)}</span>
            {compact && <strong>{total}</strong>}
          </div>
        </header>
        {compact ? <>
          {tracking}
          <details className="dashboard-order-details">
            <summary>Order details</summary>
            <div className="dashboard-order-details-body">{items}{actions}</div>
          </details>
        </> : <>{items}{tracking}{actions}</>}
      </article>;
    })}
  </section>;
}

type WishlistProduct = {
  slug: string;
  id: string;
  name: string;
  category: string;
  taxRate?: number; priceIncludesTax?: boolean;
  media?: Array<{ url: string; alt?: string; type: string }>;
  variants: Array<{ id: string; title?: string; price: number; mrp: number; stock: number }>;
};

export function WishlistPanel() {
  const [items, setItems] = useState<WishlistProduct[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [removing, setRemoving] = useState("");
  const [choices, setChoices] = useState<Record<string, string>>({});
  const load = async () => {
    setError("");
    try { setItems(await commerceApi<WishlistProduct[]>("/api/v1/wishlist")); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "Wishlist could not be loaded"); }
    finally { setLoading(false); }
  };
  useEffect(() => { void load(); }, []);
  const remove = async (productId: string) => {
    setRemoving(productId);
    try {
      await removeWishlistProduct(productId);
      setItems((current) => current.filter((item) => item.id !== productId));
      toast.success("Removed from wishlist");
    } catch (reason) { toast.error(reason instanceof Error ? reason.message : "Item could not be removed"); }
    finally { setRemoving(""); }
  };
  if (loading) return <section className="panel module-empty"><RefreshCw className="spin"/><h3>Loading your wishlist…</h3></section>;
  if (error) return <section className="panel module-empty"><AlertCircle/><h3>Wishlist could not be loaded</h3><p>{error}</p><button className="secondary" type="button" onClick={() => void load()}>Try again</button></section>;
  if (!items.length) return <section className="panel module-empty"><Heart/><h3>Your wishlist is empty</h3><p>Save products from the shop to find them here.</p><a className="primary" href="/shop">Browse products</a><WishlistActions empty /></section>;
  const moveToBag = async (productId: string, variantId: string) => {
    setRemoving(productId);
    try {
      await commerceApi(`/api/v1/wishlist/${encodeURIComponent(productId)}/move-to-cart`, { method: "POST", body: JSON.stringify({ variantId }) });
      setItems(current => current.filter(item => item.id !== productId));
      await hydrateCommerceCart();
      toast.success("Moved to your bag");
    } catch (error) { toast.error(error instanceof Error ? error.message : "The product could not be moved."); }
    finally { setRemoving(""); }
  };
  return <section className="customer-wishlist">
    <div className="panel-head panel"><div><h2>Saved products</h2><p>{items.length} item{items.length === 1 ? "" : "s"} synchronized with your account</p></div><WishlistActions /></div>
    <div>{items.map(item => {
      const available = item.variants.filter(isVariantAvailable);
      const selected = available.find(entry => entry.id === choices[item.id]) || (available.length === 1 ? available[0] : undefined);
      const variant = selected || available[0] || item.variants[0];
      const image = item.media?.find(entry => entry.type === "IMAGE");
      return <article className="panel" key={item.id}>
        <a href={productPath(item)}>{image ? <img src={image.url} alt={image.alt || item.name}/> : <Heart/>}<small>{item.category}</small><h3>{item.name}</h3><b>{paymentMoney(priceIncludingTax(variant?.price || 0, item.taxRate, item.priceIncludesTax), "INR")}</b></a>
        {available.length > 1 && <label>Option<select value={selected?.id ?? ""} onChange={event => setChoices(current => ({ ...current, [item.id]: event.target.value }))}>
          <option value="">Choose an option</option>{available.map(option => <option key={option.id} value={option.id}>{option.title || "Available option"}</option>)}
        </select></label>}
        {available.length > 0 && <button type="button" disabled={!selected || !!removing} onClick={() => { if (selected) void moveToBag(item.id, selected.id); }}>Move to bag</button>}
        <button type="button" disabled={removing === item.id} onClick={() => void remove(item.id)}><Trash2/>{removing === item.id ? "Removing…" : "Remove"}</button>
      </article>;
    })}</div>
  </section>;
}

function PaymentsPanel() {
  const presentation = useStorefrontConfig();
  const [payments, setPayments] = useState<CustomerPayment[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const [signin, setSignin] = useState(false);

  const load = useCallback(async () => {
    setRefreshing(true); setError(""); setSignin(false);
    try { setPayments(await commerceApi<CustomerPayment[]>("/api/v1/account/payments")); }
    catch (reason) {
      setSignin(reason instanceof CommerceApiError && reason.status === 401);
      setError(reason instanceof Error ? reason.message : "Payment history could not be loaded");
    } finally { setLoading(false); setRefreshing(false); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  if (loading)
    return (
      <section className="panel module-empty">
        <CreditCard />
        <h3>Loading payment history…</h3>
      </section>
    );
  if (error)
    return (
      <section className="panel module-empty">
        <AlertCircle />
        <h3>Payment history is unavailable</h3>
        <p>{error}</p>
        {signin ? <a className="primary" href="/login">Continue with Google</a> : <button className="primary" onClick={() => void load()} disabled={refreshing}>{refreshing ? "Checking…" : "Try again"}</button>}
      </section>
    );
  if (!payments.length)
    return (
      <section className="panel module-empty">
        <Wallet />
        <h3>No online payments yet</h3>
        <p>Your online transaction references will appear here after payment.</p>
        <a className="primary" href="/account?tab=My%20orders">View my orders</a>
        <button className="payment-refresh" onClick={() => void load()} disabled={refreshing}><RefreshCw />Refresh</button>
      </section>
    );

  const paid = collectedPayments(payments);
  const refunded = payments.reduce(
    (sum, payment) => sum + settledRefundAmount(payment),
    0,
  );
  return (
    <>
      <div className="customer-stats payment-summary">
        <article className="panel">
          <CreditCard />
          <div>
            <b>{payments.length}</b>
            <span>Online attempts</span>
          </div>
        </article>
        <article className="panel">
          <CheckCircle2 />
          <div>
            <b>{paymentMoney(paid, payments[0]?.currency || "INR")}</b>
            <span>Collected</span>
          </div>
        </article>
        <article className="panel">
          <RotateCcw />
          <div>
            <b>{paymentMoney(refunded, payments[0]?.currency || "INR")}</b>
            <span>Refunded</span>
          </div>
        </article>
      </div>
      <section className="panel orders payment-history">
        <div className="panel-head">
          <div>
            <h2>Payment history</h2>
            <p>Provider references, transaction IDs and refund status</p>
          </div>
          <button className="payment-refresh" onClick={() => void load()} disabled={refreshing}><RefreshCw />{refreshing ? "Checking…" : "Refresh status"}</button>
        </div>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Order</th>
                <th>Date</th>
                <th>Provider</th>
                <th>Gateway reference</th>
                <th>Transaction ID</th>
                <th>Amount</th>
                <th>Refunded</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {payments.map((payment) => {
                const failure = payment.events.find(
                  (event) => event.errorDescription,
                );
                return (
                  <tr key={payment.id}>
                    <td>
                      <a href="/account?tab=My%20orders">
                        {payment.orderNumber}
                      </a>
                      <br /><a href={customerTransactionPath(payment.orderNumber)}>View transaction</a>
                    </td>
                    <td><time dateTime={payment.createdAt}>{formatStoreDate(payment.createdAt, presentation)}</time></td>
                    <td className="payment-provider">{payment.provider}</td>
                    <td>
                      <code>{payment.providerReference || "Pending"}</code>
                    </td>
                    <td>
                      <code>{payment.transactionId || "Not issued"}</code>
                    </td>
                    <td>{paymentMoney(payment.amount, payment.currency)}</td>
                    <td>
                      {settledRefundAmount(payment)
                        ? paymentMoney(settledRefundAmount(payment), payment.currency)
                        : "—"}
                    </td>
                    <td>
                      <span
                        className={`status ${payment.status.toLowerCase()}`}
                        title={failure?.errorDescription}
                      >
                        {payment.status.replaceAll("_", " ")}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}


function Addresses() {
  const [editingId, setEditingId] = useState("");
  const [postalCode, setPostalCode] = useState("");
  const [city, setCity] = useState("");
  const [state, setState] = useState("");
  const postalEdits = useRef(new Set<string>());
  const postalLookup = usePostalLookup(postalCode, location => {
    if (location.city && !postalEdits.current.has("city")) setCity(location.city);
    if (location.state && !postalEdits.current.has("state")) setState(location.state);
  });
  const [addresses, setAddresses] = useState<Array<{ id: string; label: string; line1: string; line2?: string | null; phone?: string | null; city: string; state: string; postalCode: string; country: string; isDefault?: boolean; isBillingDefault?: boolean }>>([]);
  const editing = addresses.find(address => address.id === editingId);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [removing, setRemoving] = useState("");
  const load = useCallback(async () => {
    try { setAddresses(await commerceApi<typeof addresses>("/api/v1/account/addresses")); }
    catch (reason) { toast.error(reason instanceof Error ? reason.message : "Addresses could not be loaded"); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  const beginEdit = (address?: typeof addresses[number]) => {
    setEditingId(address?.id || "");
    postalEdits.current.clear();
    if (address) { postalEdits.current.add("state"); postalEdits.current.add("city"); }
    setCity(address?.city || "");
    setState(address?.state || "");
    setPostalCode(address?.postalCode || "");
  };
  const remove = async (id: string) => {
    if (!window.confirm("Remove this saved address?")) return;
    setRemoving(id);
    try {
      await commerceApi(`/api/v1/account/addresses/${encodeURIComponent(id)}`, { method: "DELETE" });
      setAddresses((current) => current.filter((item) => item.id !== id));
      if (editingId === id) beginEdit();
      toast.success("Address removed");
    } catch (reason) { toast.error(reason instanceof Error ? reason.message : "Address could not be removed"); }
    finally { setRemoving(""); }
  };
  return (
    <>
      <form
        key={editingId || "new"}
        className="panel form-panel"
        onSubmit={async (event) => {
          event.preventDefault();
          if (saving) return;
          const form = event.currentTarget;
          const data = new FormData(form);
          setSaving(true);
          try {
            await commerceApi(editing ? `/api/v1/account/addresses/${encodeURIComponent(editing.id)}` : "/api/v1/account/addresses", {
              method: editing ? "PUT" : "POST",
              body: JSON.stringify({
                label: data.get("label"),
                line1: data.get("line1"),
                line2: data.get("line2") || "",
                phone: data.get("phone") || undefined,
                city: data.get("city"),
                state: data.get("state"),
                postalCode: data.get("postalCode"),
                country: "IN",
                isDefault: data.get("isDefault") === "on",
                isBillingDefault: data.get("isBillingDefault") === "on",
              }),
            });
            toast.success("Address saved");
            form.reset();
            beginEdit();
            await load();
          } catch (error) {
            toast.error(
              error instanceof Error
                ? error.message
                : "Address could not be saved",
            );
          } finally { setSaving(false); }
        }}
      >
        <div className="panel-head">
          <div>
            <h2>{editing ? "Edit address" : "Add an address"}</h2>
            <p>Save addresses for delivery and billing.</p>
          </div>
        </div>
        <div className="form-row">
          <label>
            Label
            <input name="label" placeholder="Home" defaultValue={editing?.label} maxLength={40} required />
          </label>
          <label>
            PIN code
            <input name="postalCode" inputMode="numeric" autoComplete="postal-code" maxLength={6} pattern="[1-9][0-9]{5}" value={postalCode} onChange={event => { postalEdits.current.clear(); setPostalCode(event.target.value.replace(/\D/g, "").slice(0, 6)); }} required />
          </label>
        </div>
        <p role="status">{postalLookup.message || "Enter your PIN code to suggest the city and state. You can edit the suggestions."}{postalLookup.message && !postalLookup.loading && !postalLookup.location ? <> <button type="button" onClick={postalLookup.retry}>Retry lookup</button></> : null}</p>
        <label>
          Street address
          <input name="line1" autoComplete="address-line1" defaultValue={editing?.line1} maxLength={200} required />
        </label>
        <label>Apartment, suite or landmark (optional)<input name="line2" autoComplete="address-line2" defaultValue={editing?.line2 || ""} maxLength={200} /></label>
        <label>
          Mobile number (optional)
          <span className="indian-phone-input"><span>+91</span><input name="phone" type="tel" inputMode="numeric" autoComplete="tel-national" pattern="[6-9][0-9]{9}" minLength={10} maxLength={20} onChange={event => { event.currentTarget.value = checkoutMobileInput(event.currentTarget.value); }} placeholder="10-digit mobile number" defaultValue={checkoutMobileInput(editing?.phone || "")} /></span>
        </label>
        <div className="form-row">
          <label>
            City
            <input name="city" autoComplete="address-level2" value={city} onChange={event => { postalEdits.current.add("city"); setCity(event.target.value); }} required />
          </label>
          <label>
            State
            <input name="state" autoComplete="address-level1" value={state} onChange={event => { postalEdits.current.add("state"); setState(event.target.value); }} required />
          </label>
        </div>
        <label className="check">
          <input name="isDefault" type="checkbox" defaultChecked={editing?.isDefault} /> Default delivery address
        </label>
        <label className="check">
          <input name="isBillingDefault" type="checkbox" defaultChecked={editing?.isBillingDefault} /> Default billing address
        </label>
        {editing && <button type="button" className="secondary" onClick={() => beginEdit()} disabled={saving}>Cancel edit</button>}
        <button className="primary" disabled={saving}>{saving ? "Saving…" : "Save address"}</button>
      </form>
      <section className="panel customer-addresses">
        <div className="panel-head"><div><h2>Saved addresses</h2><p>Choose and maintain your delivery destinations</p></div><button type="button" onClick={() => void load()}><RefreshCw/>Refresh</button></div>
        {loading ? <div className="module-empty compact"><RefreshCw className="spin"/><h3>Loading addresses…</h3></div> : addresses.length ? <div className="customer-address-grid">{addresses.map((address) => <article key={address.id}><div><MapPin/><span><b>{address.label}</b>{address.isDefault && <em>Delivery default</em>}{address.isBillingDefault && <em>Billing default</em>}</span></div><p>{address.line1}{address.line2 ? <><br/>{address.line2}</> : null}<br/>{address.city}, {address.state} {address.postalCode}<br/>{address.country}{address.phone ? <><br/>{address.phone}</> : null}</p><button type="button" disabled={saving} onClick={() => beginEdit(address)}>Edit</button><button type="button" disabled={removing === address.id || saving} onClick={() => void remove(address.id)}><Trash2/>{removing === address.id ? "Removing…" : "Remove"}</button></article>)}</div> : <div className="module-empty compact"><MapPin/><h3>No saved addresses</h3><p>Add an address above for faster checkout.</p></div>}
      </section>
    </>
  );
}

function customerAuthError(error: unknown, fallback: string) {
  if (!(error instanceof CommerceApiError))
    return error instanceof Error ? error.message : fallback;
  switch (error.code) {
    case "INVALID_GOOGLE_TOKEN":
      return "Google could not verify this account. Choose the same Google account and try again.";
    case "GOOGLE_EMAIL_MISMATCH":
      return "Choose the Google account that uses the same email as this customer account.";
    case "GOOGLE_ALREADY_LINKED":
    case "GOOGLE_ACCOUNT_ALREADY_LINKED":
      return "A Google account is already connected.";
    case "GOOGLE_IDENTITY_IN_USE":
      return "This Google account is already connected to another customer account.";
    case "GOOGLE_AUTH_NOT_CONFIGURED":
      return "Google connection is not available for this store right now.";
    case "REAUTHENTICATION_REQUIRED":
      return "Your identity could not be confirmed. Verify with a connected sign-in method and try again.";
    case "RATE_LIMITED":
      return "Too many attempts. Wait a minute and try again.";
    default:
      return error.message || fallback;
  }
}

function GoogleCredentialButton({ disabled, onCredential, onBusyChange, label = "Verify with Google" }: {
  disabled: boolean;
  onCredential: (credential: string) => Promise<void>;
  onBusyChange?: (busy: boolean) => void;
  label?: string;
}) {
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [attempt, setAttempt] = useState(0);
  const running = useRef(false);
  useEffect(() => {
    let cancelled = false;
    setReady(false);
    setMessage("");
    prepareFirebaseAuth().then(() => { if (!cancelled) setReady(true); }).catch((error) => { if (!cancelled) setMessage(firebaseAuthMessage(error)); });
    return () => { cancelled = true; };
  }, [attempt]);
  const verify = async () => {
    if (running.current || disabled) return;
    running.current = true;
    setBusy(true);
    onBusyChange?.(true);
    setMessage("");
    try { await onCredential(await firebaseGoogleCredential()); }
    catch (error) { setMessage(firebaseAuthMessage(error)); }
    finally { running.current = false; setBusy(false); onBusyChange?.(false); }
  };
  return <div className="account-google-control" aria-busy={busy}>
    <button type="button" disabled={disabled || busy || !ready} onClick={() => void verify()}>{busy ? "Verifying Google account…" : label}</button>
    {!ready && !message && <p role="status">Preparing Google verification…</p>}
    {message && <p className="account-auth-error" role="alert">{message}</p>}
    {!ready && message && <button type="button" onClick={() => setAttempt(current => current + 1)}>Retry Google verification</button>}
  </div>;
}

export function ProfileSettings({ onProfileSaved }: { onProfileSaved?: (profile: { name: string }) => void } = {}) {
  const [authMethods, setAuthMethods] = useState<AccountAuthMethods | null>(
    null,
  );
  const [methodsLoading, setMethodsLoading] = useState(true);
  const [methodsError, setMethodsError] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const confirmationRef = useRef("");
  const [deletionBusy, setDeletionBusy] = useState(false);
  const deletionBusyRef = useRef(false);
  const [deletionError, setDeletionError] = useState("");
  const [showMobileLink, setShowMobileLink] = useState(false);
  const [verificationBusy, setVerificationBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    commerceApi<AccountAuthMethods>("/api/v1/account/auth-methods")
      .then((methods) => {
        if (cancelled) return;
        setAuthMethods(methods);
      })
      .catch((error) => {
        if (cancelled) return;
        setMethodsError(
          customerAuthError(
            error,
            "Your sign-in methods could not be loaded. Refresh and try again.",
          ),
        );
      })
      .finally(() => {
        if (!cancelled) setMethodsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const removeAccount = async (credential: DeletionCredential) => {
    if (deletionBusyRef.current) return false;
    if (confirmationRef.current !== "DELETE") {
      const message = "Type DELETE before permanently deleting your account.";
      setDeletionError(message);
      toast.error(message);
      return false;
    }
    deletionBusyRef.current = true;
    setDeletionBusy(true);
    setDeletionError("");
    let deleted = false;
    try {
      const result = await commerceApi<{
        deleted: boolean;
        retainedOrders: number;
      }>("/api/v1/account", {
        method: "DELETE",
        body: JSON.stringify({ confirmation: "DELETE", ...credential }),
      });
      deleted = true;
      clearAccessToken();
      toast.success(
        `Account deleted. ${result.retainedOrders} anonymized order record${result.retainedOrders === 1 ? "" : "s"} retained by the store.`,
      );
      window.setTimeout(() => window.location.assign("/"), 900);
      return true;
    } catch (error) {
      const message = customerAuthError(
        error,
        "Your account could not be deleted. Verify your identity and try again.",
      );
      setDeletionError(message);
      toast.error(message);
      return false;
    } finally {
      if (!deleted) {
        deletionBusyRef.current = false;
        setDeletionBusy(false);
      }
    }
  };

  const canVerifyWithGoogle = Boolean(
    authMethods?.google.linked && authMethods.google.enabled,
  );
  const canVerifyWithMobile = Boolean(authMethods?.mobileOtp?.linked && authMethods.mobileOtp.enabled && authMethods.mobileOtp.mobile);
  const canVerifyWithApple = Boolean(authMethods?.apple?.linked && authMethods.apple.enabled);

  return (
    <div className="account-settings-stack">
      <CustomerContactPreferences onSaved={onProfileSaved} />
      <AccountDevices />
      <LocalPasswordAccount />
      <section className="panel form-panel account-security">
        <div className="panel-head">
          <div>
            <h2>Sign-in methods</h2>
            <p>Manage the verified methods connected to your customer account.</p>
          </div>
        </div>
        {methodsLoading ? (
          <p className="account-auth-loading" role="status">
            Loading sign-in methods…
          </p>
        ) : methodsError ? (
          <p className="account-auth-error" role="alert">
            {methodsError}
          </p>
        ) : authMethods ? (
          <>
            <div className="account-auth-methods">
              <article>
                <span className="account-google-mark" aria-hidden="true">
                  G
                </span>
                <span>
                  <strong>Google</strong>
                  <small>
                    {authMethods.google.linked
                      ? authMethods.google.enabled
                        ? "Connected and available for customer sign-in."
                        : "Connected; Google sign-in is currently paused by the store."
                      : authMethods.google.enabled
                        ? "Use your verified Google account to sign in. Contact support before combining separate accounts."
                        : "Google sign-in is not enabled for this store."}
                  </small>
                </span>
                <em
                  className={authMethods.google.linked ? "is-on" : "is-off"}
                >
                  {authMethods.google.linked ? "Connected" : "Not connected"}
                </em>
              </article>
              <article>
                <span className="account-google-mark" aria-hidden="true">SMS</span>
                <span><strong>Mobile OTP</strong><small>{authMethods.mobileOtp?.linked ? `${authMethods.mobileOtp.mobile || "Your mobile number"} is connected${authMethods.mobileOtp.enabled ? "." : "; mobile sign-in is currently unavailable."}` : "A saved contact number is not a sign-in method until you verify and connect it."}</small></span>
                <em className={authMethods.mobileOtp?.linked ? "is-on" : "is-off"}>{authMethods.mobileOtp?.linked ? "Connected" : "Not connected"}</em>
              </article>
            </div>
            {authMethods.google.enabled && !authMethods.google.linked && <GoogleCredentialButton label="Connect Google sign-in" disabled={deletionBusy || verificationBusy} onBusyChange={setVerificationBusy} onCredential={async credential => {
              await commerceApi("/api/v1/account/auth/google/link", { method: "POST", body: JSON.stringify({ credential }) });
              setAuthMethods(await commerceApi<AccountAuthMethods>("/api/v1/account/auth-methods"));
              toast.success("Google sign-in connected");
            }} />}
            {authMethods.mobileOtp?.enabled && !authMethods.mobileOtp.linked && <button type="button" className="secondary" disabled={deletionBusy || verificationBusy} onClick={() => setShowMobileLink(value => !value)}>{showMobileLink ? "Cancel mobile connection" : "Connect mobile sign-in"}</button>}
            {showMobileLink && <MobileCredentialForm disabled={deletionBusy || verificationBusy} onBusyChange={setVerificationBusy} actionLabel="Verify and connect mobile" onCredential={async credential => {
              await commerceApi("/api/v1/account/auth/mobile/link", { method: "POST", body: JSON.stringify({ credential }) });
              setAuthMethods(await commerceApi<AccountAuthMethods>("/api/v1/account/auth-methods"));
              setShowMobileLink(false);
              toast.success("Mobile sign-in connected");
            }} />}
          </>
        ) : null}
      </section>

      <section className="panel form-panel account-danger">
        <div className="panel-head">
          <div>
            <h2>Delete your account</h2>
            <p>
              Permanently removes your profile, login, addresses, wishlist and
              customer-facing history.
            </p>
          </div>
        </div>
        <div className="deletion-notice">
          <strong>What the store retains</strong>
          <p>
            Orders, payment totals, refunds and fulfilment records remain
            available to the store owner for accounting and legal operations.
            They are disconnected from your account and delivery/contact details
            are redacted.
          </p>
        </div>
        <label>
          Type DELETE to confirm
          <input
            value={confirmation}
            onChange={(event) => {
              const value = event.target.value.toUpperCase();
              setConfirmation(value);
              confirmationRef.current = value;
              setDeletionError("");
            }}
            aria-invalid={Boolean(deletionError)}
            aria-describedby={deletionError ? "account-delete-error" : undefined}
            autoComplete="off"
          />
        </label>

        {canVerifyWithApple && <AppleCredentialButton label="Verify Apple account and delete" disabled={confirmation !== "DELETE" || deletionBusy || verificationBusy} onCredential={async appleCredential => {
          if (!await removeAccount({ appleCredential })) throw new Error("Account deletion was not completed.");
        }} />}

        {canVerifyWithGoogle && authMethods && (
          <div className="account-delete-google">
            <p className="account-auth-note">
              Type DELETE above, then verify using the connected Google account.
            </p>
            <GoogleCredentialButton
              disabled={confirmation !== "DELETE" || deletionBusy || verificationBusy}
              onBusyChange={setVerificationBusy}
              onCredential={async (googleCredential) => {
                const removed = await removeAccount({ googleCredential });
                if (!removed) throw new Error("Account deletion was not completed.");
              }}
            />
          </div>
        )}

        {canVerifyWithMobile && <div className="account-delete-mobile"><p className="account-auth-note">Type DELETE above, then verify the mobile number connected to this account.</p><MobileCredentialForm lockedMobile={authMethods?.mobileOtp?.mobile} disabled={confirmation !== "DELETE" || deletionBusy || verificationBusy} onBusyChange={setVerificationBusy} actionLabel="Verify and delete account" onCredential={async mobileCredential => {
          const removed = await removeAccount({ mobileCredential });
          if (!removed) throw new Error("Account deletion was not completed.");
        }} /></div>}

        {!methodsLoading && !methodsError && !canVerifyWithGoogle && !canVerifyWithMobile && !canVerifyWithApple && (
          <p className="account-auth-error" role="alert">
            Connected identity verification is currently unavailable. Contact
            store support before deleting your account.
          </p>
        )}
        {deletionError && (
          <p className="account-auth-error" id="account-delete-error" role="alert">
            {deletionError}
          </p>
        )}
      </section>
    </div>
  );
}

function Overview() {
  const shortcuts = [
    { label: "My orders", icon: Package, description: "Track deliveries and view invoices" },
    { label: "Wishlist", icon: Heart, description: "See your saved favourites" },
    { label: "Returns", icon: RotateCcw, description: "Manage returns and exchanges" },
    { label: "Support", icon: LifeBuoy, description: "Get help with your account or order" },
    { label: "Addresses", icon: MapPin, description: "Manage your delivery addresses" },
  ];
  return (
    <div className="customer-dashboard">
      <section className="customer-dashboard-welcome" aria-labelledby="customer-dashboard-welcome-title">
        <div>
          <span className="customer-dashboard-eyebrow">Your account</span>
          <h2 id="customer-dashboard-welcome-title">Your shopping space</h2>
          <p>Keep track of orders, saved styles and account details in one place.</p>
          <Link to="/shop" className="customer-dashboard-shop-link">Explore the shop <ChevronRight aria-hidden="true" /></Link>
        </div>
        <span className="customer-dashboard-welcome-icon" aria-hidden="true"><ShoppingBag /></span>
      </section>
      <div className="customer-dashboard-orders"><CustomerOrdersPanel compact /></div>
      <section className="customer-dashboard-actions" aria-labelledby="customer-dashboard-actions-title">
        <div className="customer-dashboard-section-heading">
          <h2 id="customer-dashboard-actions-title">Account shortcuts</h2>
          <p>Jump straight to what you need.</p>
        </div>
        <div className="customer-dashboard-action-grid">
          {shortcuts.map(({ label, icon: Icon, description }) => (
            <Link className="customer-dashboard-action" key={label} to="/account" search={{ tab: label }}>
              <span className="customer-dashboard-action-icon"><Icon aria-hidden="true" /></span>
              <span><strong>{label}</strong><span>{description}</span></span>
              <ChevronRight className="customer-dashboard-arrow" aria-hidden="true" />
            </Link>
          ))}
        </div>
      </section>
      <AccountRetailBackorders />
      {import.meta.env.DEV && <div className="dashboard-partner-links">
        <Link to="/wholesale" className="dashboard-text-link">Wholesale account</Link>
        <Link to="/vendor" className="dashboard-text-link">Supplier portal</Link>
      </div>}
    </div>
  );
}

export function CustomerPortal() {
  const [account, setAccount] = useState<AccountUser | null>(null);
  const [sessionState, setSessionState] = useState<"checking" | "allowed" | "denied" | "signin" | "admin">("checking");
  const [sessionError, setSessionError] = useState("");
  const [signingOut, setSigningOut] = useState(false);
  const location = useLocation();
  const navigate = useNavigate();
  const search = new URLSearchParams(location.searchStr);
  const requested = search.get("tab");
  const active = requested && accountTabs.has(requested) ? requested : "My overview";
  const returnOrderId = search.get("orderId") || "";
  useEffect(() => {
    let active = true;
    const sessionExpired = () => {
      active = false;
      setAccount(null);
      setSessionState("signin");
    };
    window.addEventListener(sessionExpiredEvent, sessionExpired);
    loadPortalSession()
      .then((user) => {
        if (!active) return;
        if (user.role !== "CUSTOMER") {
          setSessionState("admin");
          return;
        }
        setAccount(user);
        setSessionState("allowed");
      })
      .catch((reason) => {
        if (!active) return;
        if (reason instanceof CommerceApiError && reason.status === 401) {
          setSessionState("signin");
          return;
        }
        setSessionError(reason instanceof Error ? reason.message : "Customer sign-in is required.");
        setSessionState("denied");
      });
    return () => {
      active = false;
      window.removeEventListener(sessionExpiredEvent, sessionExpired);
    };
  }, []);
  const signOut = async () => {
    setSigningOut(true);
    try {
      await logoutPortalSession();
      window.location.assign("/login");
    } catch (reason) {
      toast.error(reason instanceof Error ? reason.message : "Sign out failed");
      setSigningOut(false);
    }
  };

  if (sessionState === "signin") return <PortalRedirect to="/login" />;
  if (sessionState === "admin") return <PortalRedirect to="/admin" />;
  if (sessionState === "checking")
    return (
      <div className="portal-access" role="status" aria-live="polite">
        <ShieldCheck />
        <h1>Opening your account…</h1>
        <p>Checking your secure customer session.</p>
      </div>
    );
  if (sessionState === "denied" || !account)
    return (
      <div className="portal-access">
        <ShieldCheck />
        <h1>Customer sign-in required</h1>
        <p>{sessionError || "Sign in to view orders and manage your account."}</p>
        <a className="primary" href="/login">Sign in securely</a>
      </div>
    );
  const content =
    active === "My overview" ? (
      <div className="dashboard-overview"><Overview /></div>
    ) : active === "My orders" ? (
      <CustomerOrdersPanel />
    ) : active === "Wishlist" ? (
      <WishlistPanel />
    ) : active === "Addresses" ? (
      <Addresses />
    ) : active === "Payments" ? (
      <><PaymentsPanel /><SavedTestPayments /><AccountGiftCards /><LocalGiftPurchase /><CustomerMembership /><AccountRewardsPanel /></>

    ) : active === "Returns" ? (
      <CustomerReturnsWorkspace key={returnOrderId} initialOrderId={returnOrderId} />
    ) : active === "Support" ? (
      <CustomerSupportWorkspace key={returnOrderId} initialOrderId={returnOrderId} />
    ) : active === "Notifications" ? (
      <CustomerNotices accountId={account.id} />
    ) : active === "Profile settings" ? (
      <ProfileSettings onProfileSaved={profile => setAccount(current => current && { ...current, name: profile.name })} />
    ) : (
      <section className="panel module-empty">
        <h3>{active}</h3>
        <p>
          This section is ready for your account data and configured providers.
        </p>
      </section>
    );
  return (
    <>
      <PortalShell
        title={active === "My overview" ? `Welcome, ${account.name.split(/\s+/)[0]}` : active}
        subtitle=""
        nav={nav}
        active={active}
        onNavigate={(tab) => void navigate({ to: "/account", search: { tab } })}
        portalPath="/account"
        userName={account?.name || "Customer"}
        userRole={account?.email || account?.mobile || "Customer account"}
        onLogout={() => void signOut()}
        signingOut={signingOut}
      >
        {content}
      </PortalShell>
    </>
  );
}

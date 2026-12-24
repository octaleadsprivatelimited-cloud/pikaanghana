import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  AlertTriangle,
  BarChart3,
  Box,
  ChevronRight,
  CircleDollarSign,
  Code2,
  CreditCard,
  Download,
  FileText,
  PanelsTopLeft,
  ReceiptText,
  Globe2,
  LayoutDashboard,
  LifeBuoy,
  Package,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Settings,
  ShieldCheck,
  ShoppingCart,
  Truck,
  Users,
  Zap,
} from "lucide-react";
import { PortalShell } from "./PortalShell";
import { AdminStaffWorkspace, PersonalStaffWorkspace } from "./AdminStaffWorkspace";
import { RecordedCodReimbursement, type CodReimbursementSummary } from "./RecordedCodReimbursement";
import { AdminCouponsWorkspace } from "./AdminCouponsWorkspace";
import { AdminAutomaticOffers, AdminSearchRules } from "./AdminDiscoveryAndOffers";
import { AdminCommerceWorkflowApprovals, AdminMerchantNotifications } from "./AdminMerchantWorkflows";
import { StoreOwnership } from "./StoreOwnership";
import { AccountDevices, AdminIssueGiftCard } from "./AccountCommerceTools";
import { AdminReviewModeration } from "../store/ProductReviews";
import { AdminProductQuestions } from "../store/ProductQuestions";
import { AdminRewardsPanel } from "./CustomerRewards";
import { AdminContentWorkspace } from "./AdminContentWorkspace";
import { AdminNewsletterWorkspace } from "./AdminNewsletterWorkspace";
import { AdminCommerceReport } from "./AdminCommerceReport";
import { AdminPaymentSettlements } from "./AdminPaymentSettlements";
import { AdminFinanceLedger, AdminReceipts } from "./AdminFinanceOperations";
import { AdminLocalSettlementFeeds } from "./AdminLocalSettlementFeeds";
import { AdminSettlementReport } from "./AdminSettlementReport";
import { AdminMerchantExpenses } from "./AdminMerchantExpenses";
import { AdminFinanceSnapshots } from "./AdminFinanceSnapshots";
import { AdminFinanceSummary } from "./AdminFinanceSummary";
import { AdminPaymentReviews } from "./AdminPaymentReviews";
import { AdminOrderMessages } from "./AdminOrderMessages";
import { AdminReceivablesReport } from "./AdminReceivablesReport";
import { AdminCommerceAnalysis } from "./AdminCommerceAnalysis";
import { AdminMerchandisePerformance } from "./AdminMerchandisePerformance";
import { AdminCodRemittances } from "./AdminCodRemittances";
import { AdminDraftOrders } from "./AdminDraftOrders";
import { AdminOrderParcels, type AdminParcel } from "./AdminOrderParcels";
import { money } from "@/data/commerce";
import { CommerceApiError, commerceApi, commerceDownload, saveCommerceDownload, sessionExpiredEvent } from "@/lib/commerce-api";
import {
  hasPortalPermission,
  loadPortalSession,
  logoutPortalSession,
  type PortalSession,
} from "@/lib/portal-auth";
import { toast } from "sonner";
import { useLocation, useNavigate } from "@tanstack/react-router";
import { PortalRedirect } from "./PortalRedirect";
import { defaultStorefrontConfig, publishStorefrontConfig, type StorefrontConfig } from "@/lib/storefront-config";
import { BrandingSettingsForm, brandingFields, type BrandingKind } from "./BrandingSettingsForm";
import { AdminPromotionsWorkspace } from "./AdminPromotionsWorkspace";
import { AdminLocalCampaigns } from "./AdminLocalCampaigns";
import { localCampaignHost } from "@/lib/local-campaign-tracking";
import { AdminInventoryWorkspace, AdminProductsWorkspace } from "./AdminProductsWorkspace";
import { AdminWarehouseWorkspace } from "./AdminWarehouseWorkspace";
import { AdminRetailBackorders } from "./RetailBackorders";
import { AdminVendorPortal } from "./AdminVendorPortal";
import type { ReturnDetail } from "./customer-ops/types";
import { AdminIntegrationsWorkspace } from "./AdminIntegrationsWorkspace";
import AdminPosWorkspace from "./AdminPosWorkspace";
import { AdminTradeWorkspace } from "./AdminTradeWorkspace";
import { AdminLocalStoreAccess } from "./AdminLocalStoreAccess";
import { AdminCustomData } from "./AdminCustomData";
import { AdminRecordHistory } from "./AdminRecordHistory";
import { AdminPaymentSimulator } from "./LocalCheckoutPayments";
import { AdminAffiliatePayouts } from "./AdminAffiliatePayouts";
import { AdminMembershipPlans } from "./LocalMembership";
import { AdminLocalPriceBook } from "./AdminLocalPriceBook";
import { LocalPasswordAccount, LocalPasswordOutbox } from "./LocalPassword";
import { AdminLocalRetention } from "./AdminLocalRetention";
import { AdminLocalOperations } from "./AdminLocalOperations";
import { AdminWebhookEvidence } from "./AdminWebhookEvidence";
import { StaffPasskeyChallenge, StaffPasskeys } from "./StaffPasskeys";
import { AdminLocalApps } from "./AdminLocalApps";
import { AdminAcquisitionPanel } from "./AdminAcquisitionPanel";
import { AdminManagedCollections } from "./AdminManagedCollections";
import { AdminStoreInsights, AdminTrafficAndAudit } from "./AdminStoreInsights";
import { AdminOrderWorkspace, type AdminOrderWorkspaceData } from "./AdminOrderWorkspace";
import { AdminApprovalPolicy, AdminOrderPacking, OrderApprovalPanel, OrderApprovalQueue } from "./AdminOrderEvidence";
import { AdminPlacedOrderEdit } from "./AdminPlacedOrderEdit";
import { ManualDeliveryZones } from "./ManualDeliveryZones";
import { GstOrderDocuments } from "./GstOrderDocuments";
import { AdminInvoicing } from "./AdminInvoicing";
import { AdminStyleImages } from "./AdminStyleImages";
import { AdminHeroSlides } from "./AdminHeroSlides";
import { DeliveryServiceSettings } from "./DeliveryServiceSettings";
import { DeliveryExceptions, DeliveryOrderActions } from "./DeliveryOperations";
import type { DeliveryRateExtras } from "../../../commerce-api/src/delivery-service-contract";
import { orderChannels, orderFulfilmentViews, orderPaymentViews, type AdminOrderViews } from "../../../commerce-api/src/admin-order-view-contract";
import {
  AdminCustomerOperations,
  type CustomerOperationsTab,
} from "./customer-ops";

const navDefinitions: Array<[string, React.ReactNode, string[]]> = [
  ["Overview", <LayoutDashboard />, []],
  ["Products", <Package />, ["products:read", "products:create", "products:update"]],
  ["Orders", <ShoppingCart />, ["orders:read"]],
  ["Point of sale", <CreditCard />, ["pos:read"]],
  ["Customers", <Users />, ["customers:read", "customers:update"]],
  ["Returns", <RotateCcw />, ["returns:read"]],
  ["Support", <LifeBuoy />, ["support:read", "support:update"]],
  ["Inventory", <Box />, ["inventory:read", "inventory:update", "warehouse:read"]],
  ["Payments", <CreditCard />, ["payments:read"]],
  ["Invoicing", <ReceiptText />, ["settings:read", "orders:read"]],
  ["Shipping", <Truck />, ["orders:read"]],
  ["Marketing", <Zap />, ["marketing:update"]],
  ["Content", <FileText />, ["content:read"]],
  ["Landing pages", <PanelsTopLeft />, ["content:read"]],
  ["Analytics", <BarChart3 />, ["analytics:read"]],
  ["Integrations", <Code2 />, ["settings:read", "settings:update"]],
  ["Settings", <Settings />, ["settings:read", "settings:update"]],
];

function Dashboard({ onNavigate, can }: {
  onNavigate: (tab: string) => void;
  can: (...permissions: string[]) => boolean;
}) {
  const actions = [
    { icon: <Package />, label: "Manage products", destination: "Products", allowed: can("products:read", "products:create", "products:update") },
    { icon: <FileText />, label: "Review orders", destination: "Orders", allowed: can("orders:read") },
    { icon: <Box />, label: "Manage inventory", destination: "Inventory", allowed: can("inventory:read", "inventory:update", "warehouse:read") },
    { icon: <ReceiptText />, label: "Invoicing", destination: "Invoicing", allowed: can("settings:read", "orders:read") },
  ].filter(action => action.allowed);
  if (!actions.length) return null;
  return <section className="dashboard-section" aria-label="Quick actions">
    <h2>Quick actions</h2>
    <div className="dashboard-shortcuts">
      {actions.map(({ icon, label, destination }) => <button className="dashboard-shortcut" key={destination} type="button" onClick={() => onNavigate(destination)}>
        <span className="dashboard-shortcut-icon" aria-hidden="true">{icon}</span>
        <span>{label}</span>
        <ChevronRight className="dashboard-shortcut-arrow" aria-hidden="true" />
      </button>)}
    </div>
  </section>;
}

function WhiteLabelSettings() {
  const [form, setForm] = useState<StorefrontConfig>(defaultStorefrontConfig);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [authRequired, setAuthRequired] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const formRef = useRef(form);
  const editVersionRef = useRef(0);

  useEffect(() => {
    setLoading(true); setError(""); setAuthRequired(false);
    commerceApi<StorefrontConfig>("/api/v1/admin/storefront-config")
      .then((saved) => {
        formRef.current = saved;
        setForm(saved);
        setLoaded(true);
      })
      .catch((reason) => {
        if (reason instanceof CommerceApiError && reason.status === 401) setAuthRequired(true);
        setError(
          reason instanceof Error
            ? reason.message
            : "Settings could not be loaded",
        );
      })
      .finally(() => setLoading(false));
  }, [loadAttempt]);

  const updateForm = (patch: Partial<StorefrontConfig>) => {
    editVersionRef.current += 1;
    setForm((current) => {
      const next = { ...current, ...patch };
      formRef.current = next;
      return next;
    });
  };

  const save = async (successMessage: string) => {
    const snapshot = formRef.current;
    const submittedVersion = editVersionRef.current;
    setSaving(true);
    setError("");
    try {
      const saved = await commerceApi<StorefrontConfig>(
        "/api/v1/admin/storefront-config",
        { method: "PUT", body: JSON.stringify(snapshot) },
      );

      // Keep edits made while the request was in flight instead of replacing
      // them with the older server response. The next save will publish them.
      if (editVersionRef.current === submittedVersion) {
        formRef.current = saved;
        setForm(saved);
      }
      publishStorefrontConfig(saved);
      toast.success(successMessage);
    } catch (reason) {
      const message =
        reason instanceof Error
          ? reason.message
          : "Settings could not be saved";
      setError(message);
      toast.error(message);
    } finally {
      setSaving(false);
    }
  };

  const uploadBranding = async (kind: BrandingKind, file: File) => {
    if (file.size > 10 * 1024 * 1024) { toast.error("Image must be 10 MB or smaller"); return; }
    setSaving(true);
    setError("");
    try {
      const body = new FormData();
      body.append("image", file);
      const saved = await commerceApi<StorefrontConfig>(`/api/v1/admin/storefront-config/assets/${kind}`, { method: "POST", body });
      updateForm({ [brandingFields[kind]]: saved[brandingFields[kind]] });
      publishStorefrontConfig(saved);
      toast.success("Image published. Previous published files are retained.");
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : "Logo could not be uploaded";
      setError(message); toast.error(message);
    } finally { setSaving(false); }
  };

  if (loading) {
    return (
      <div className="module-empty">
        <RefreshCw />
        <h3>Loading store configuration…</h3>
      </div>
    );
  }

  if (authRequired) {
    return (
      <div className="module-empty">
        <ShieldCheck />
        <h3>Administrator sign-in required</h3>
        <p>{error}</p>
        <a className="primary" href="/login?staff=1">
          Sign in
        </a>
      </div>
    );
  }
  if (!loaded) return <div className="module-empty"><AlertTriangle /><h3>Settings could not be loaded</h3><p>{error}</p><button className="primary" onClick={() => setLoadAttempt(value => value + 1)}>Try again</button></div>;

  return (
    <>
      <section className="panel form-panel" id="delivery-rules">
        <div className="panel-head"><div><h2>Checkout &amp; delivery</h2><p>One delivery policy for the top bar, product pages, bag and checkout</p></div></div>
        <label className="website-setting-switch"><input type="checkbox" role="switch" checked={form.requireCheckoutAccount} onChange={event => updateForm({ requireCheckoutAccount: event.target.checked })} /><span><b>Require a customer account at checkout</b><small>Shoppers must sign in before placing an order.</small></span></label>
        <label className="website-setting-switch"><input type="checkbox" role="switch" checked={form.manualDeliveryEnabled} onChange={event => updateForm({ manualDeliveryEnabled: event.target.checked })} /><span><b>Use manual delivery rates</b><small>Arrange dispatch yourself. Checkout also needs at least one available payment method.</small></span></label>
        <div className="form-row">
          <label>Delivery charge (₹)<input type="number" min="0" max="100000" step="0.01" value={form.deliveryCharge} onChange={event => updateForm({ deliveryCharge: Number(event.target.value) })} /></label>
          <label>Free delivery from (₹)<input type="number" min="0" max="100000000" step="0.01" value={form.freeShippingThreshold} onChange={event => updateForm({ freeShippingThreshold: Number(event.target.value) })} /></label>
        </div>
        <div className="form-row">
          <label>Earliest delivery (business days)<input type="number" min="1" max="60" value={form.deliveryMinDays} onChange={event => updateForm({ deliveryMinDays: Number(event.target.value) })} /></label>
          <label>Latest delivery (business days)<input type="number" min="1" max="60" value={form.deliveryMaxDays} onChange={event => updateForm({ deliveryMaxDays: Number(event.target.value) })} /></label>
        </div>
        <ManualDeliveryZones config={form} disabled={saving} change={updateForm} />
        <label>Catalog weight units<select value={form.weightUnit ?? "g"} onChange={event => updateForm({ weightUnit: event.target.value === "kg" ? "kg" : "g" })}>
          <option value="g">Grams (g)</option><option value="kg">Kilograms (kg)</option>
        </select></label>
        <DeliveryServiceSettings value={form.configuredDelivery} disabled={saving} weightUnit={form.weightUnit} lengthUnit={form.lengthUnit} onChange={configuredDelivery => updateForm({ configuredDelivery })} />
        <p className="delivery-rules-help">The free-delivery threshold applies to the item subtotal before GST. A threshold of 0 makes delivery free to every serviceable PIN code. Orders keep their confirmed charges.</p>
        <button className="primary" type="button" disabled={saving || !Number.isFinite(form.deliveryCharge) || form.deliveryMaxDays < form.deliveryMinDays} onClick={() => void save("Delivery pricing and checkout availability updated")}><Save />{saving ? "Saving…" : "Save delivery settings"}</button>
      </section>
      <section className="panel form-panel" id="payment-rules">
        <div className="panel-head"><div><h2>Payments &amp; online offers</h2><p>Choose payment methods and optionally reward customers who pay online</p></div></div>
        <label>Online gateway for new orders
          <select value={form.onlineGateway} onChange={event => updateForm({ onlineGateway: event.target.value as StorefrontConfig["onlineGateway"] })}>
            <option value="cashfree">Cashfree</option>
            <option value="razorpay">Razorpay</option>
            <option value="off">Online payments off</option>
          </select>
        </label>
        <p className="delivery-rules-help">Enable the gateway in Integrations before switching. If it isn’t configured, online payment will be unavailable. Keep previous gateways connected for pending orders and refunds.</p>
        <label className="website-setting-switch"><input type="checkbox" role="switch" checked={form.codEnabled} onChange={event => updateForm({ codEnabled: event.target.checked })} /><span><b>Enable cash on delivery</b><small>Switch off to accept online payments only. If no live online provider is configured, checkout stays closed.</small></span></label>
        <div className="form-row"><label>Cash-on-delivery fee (₹)<input type="number" min="0" max="100000" step="0.01" value={form.codFee} onChange={event => updateForm({ codFee: Number(event.target.value) })} /></label>
          <label className="website-setting-switch"><input type="checkbox" role="switch" checked={form.requireCodConfirmation} onChange={event => updateForm({ requireCodConfirmation: event.target.checked })} /><span><b>Verify COD before fulfilment</b><small>Store staff record confirmation in Payments.</small></span></label>
        </div>
        {import.meta.env.DEV && <>
          <label className="website-setting-switch"><input type="checkbox" role="switch" checked={form.manualBankTransferEnabled} onChange={event => updateForm({ manualBankTransferEnabled: event.target.checked })} /><span><b>Allow local bank transfer testing</b><small>Use synthetic bank feed records and test payment instructions.</small></span></label>
          {form.manualBankTransferEnabled && <label>Local bank transfer instructions<textarea rows={3} maxLength={500} value={form.manualBankInstructions} onChange={event => updateForm({ manualBankInstructions: event.target.value })} /></label>}
        </>}
        <label className="website-setting-switch"><input type="checkbox" role="switch" checked={form.onlinePaymentDiscountEnabled} onChange={event => updateForm({ onlinePaymentDiscountEnabled: event.target.checked })} /><span><b>Enable online-payment discount</b><small>Optional. Cash-on-delivery orders never receive this offer.</small></span></label>
        <div className="form-row">
          <label>Online discount format<select value={form.onlinePaymentDiscountType} onChange={event => updateForm({ onlinePaymentDiscountType: event.target.value as StorefrontConfig["onlinePaymentDiscountType"], onlinePaymentDiscountValue: 0 })}><option value="PERCENTAGE">Percentage (%)</option><option value="FIXED_AMOUNT">Fixed amount (₹)</option></select></label>
          <label>{form.onlinePaymentDiscountType === "PERCENTAGE" ? "Online discount (%)" : "Online discount (₹)"}<input type="number" min="0" max={form.onlinePaymentDiscountType === "PERCENTAGE" ? 100 : 100000} step="0.01" value={form.onlinePaymentDiscountValue} onChange={event => updateForm({ onlinePaymentDiscountValue: Number(event.target.value) })} /></label>
        </div>
        <p className="delivery-rules-help">{form.onlinePaymentDiscountEnabled && form.onlinePaymentDiscountValue > 0 ? `Offer: ${form.onlinePaymentDiscountType === "PERCENTAGE" ? `${form.onlinePaymentDiscountValue}%` : money(form.onlinePaymentDiscountValue)} off when paying online.` : "No online discount is active."} The offer applies to the item subtotal after coupons, excluding GST and delivery, and is capped at the remaining item value with at least ₹1 payable online. Set 0 or switch it off to remove the offer. Saving replaces the active offer; existing orders keep their confirmed totals.</p>
        <button className="primary" type="button" disabled={saving || !Number.isFinite(form.onlinePaymentDiscountValue) || form.onlinePaymentDiscountValue < 0 || form.onlinePaymentDiscountValue > (form.onlinePaymentDiscountType === "PERCENTAGE" ? 100 : 100000)} onClick={() => void save("Payment methods and online offer updated")}><Save />{saving ? "Saving…" : "Save payment settings"}</button>
      </section>
      <section className="panel form-panel" id="return-window">
        <div className="panel-head"><div><h2>Online return window</h2><p>Set the number of calendar days after delivery for new orders. Existing orders keep their saved window.</p></div></div>
        <label>Days after delivery<input type="number" min={0} max={365} step={1} value={form.returnRequestWindowDays ?? 0} onChange={event => updateForm({ returnRequestWindowDays: Number(event.target.value) })} /></label>
        <p className="delivery-rules-help">Set 0 to leave the online form open. After the window closes, the customer can contact support and staff can record a reviewed request.</p>
        <button className="primary" type="button" disabled={saving || !Number.isInteger(form.returnRequestWindowDays ?? 0) || (form.returnRequestWindowDays ?? 0) < 0 || (form.returnRequestWindowDays ?? 0) > 365} onClick={() => void save("Online return window updated")}><Save /> Save return settings</button>
      </section>
      <BrandingSettingsForm
        form={form}
        error={error}
        saving={saving}
        onChange={updateForm}
        onSave={() => void save("White-label storefront updated")}
        onUpload={uploadBranding}
      />
    </>
  );
}

function MarketingWorkspace() {
  const location = useLocation();
  const [local, setLocal] = useState(false);
  useEffect(() => { setLocal(localCampaignHost()); }, []);
  const [view, setView] = useState<"coupons" | "campaigns" | "newsletter" | "automations">(() => {
    const selected = new URLSearchParams(location.searchStr).get("view");
    return selected === "campaigns" || selected === "newsletter" || selected === "automations" ? selected : "coupons";
  });
  const selected = view === "automations" && !local ? "coupons" : view;
  return <div><div className="marketing-tabs" role="tablist">
    <button role="tab" aria-selected={selected === "coupons"} className={selected === "coupons" ? "active" : ""} onClick={() => setView("coupons")}>Coupons</button>
    <button role="tab" aria-selected={selected === "campaigns"} className={selected === "campaigns" ? "active" : ""} onClick={() => setView("campaigns")}>Banners &amp; popups</button>
    <button role="tab" aria-selected={selected === "newsletter"} className={selected === "newsletter" ? "active" : ""} onClick={() => setView("newsletter")}>Newsletter</button>
    {local && <button role="tab" aria-selected={selected === "automations"} className={selected === "automations" ? "active" : ""} onClick={() => setView("automations")}>Local campaigns</button>}
  </div>{selected === "coupons" ? <AdminCouponsWorkspace /> : selected === "campaigns" ? <AdminPromotionsWorkspace /> : selected === "newsletter" ? <AdminNewsletterWorkspace /> : <AdminLocalCampaigns />}</div>;
}

export function AdminPortal() {
  const [session, setSession] = useState<PortalSession | null>(null);
  const [sessionState, setSessionState] = useState<"checking" | "allowed" | "denied" | "signin" | "customer" | "passkey" | "passkey-enroll">("checking");
  const [sessionError, setSessionError] = useState("");
  const [signingOut, setSigningOut] = useState(false);
  const location = useLocation();
  const navigate = useNavigate();

  useEffect(() => {
    let active = true;
    const sessionExpired = () => {
      active = false;
      setSession(null);
      setSessionState("signin");
    };
    window.addEventListener(sessionExpiredEvent, sessionExpired);
    loadPortalSession()
      .then((value) => {
        if (!active) return;
        if (value.role === "CUSTOMER") {
          setSessionState("customer");
          return;
        }
        setSession(value);
        setSessionState("allowed");
      })
      .catch((reason) => {
        if (!active) return;
        if (reason instanceof CommerceApiError && ["STAFF_PASSKEY_REQUIRED", "STAFF_PASSKEY_ENROLLMENT_REQUIRED"].includes(reason.code)) {
          setSessionState(reason.code === "STAFF_PASSKEY_ENROLLMENT_REQUIRED" ? "passkey-enroll" : "passkey");
          return;
        }
        if (reason instanceof CommerceApiError && reason.status === 401) {
          setSessionState("signin");
          return;
        }
        setSessionError(
          reason instanceof Error ? reason.message : "Administrator sign-in is required.",
        );
        setSessionState("denied");
      });
    return () => {
      active = false;
      window.removeEventListener(sessionExpiredEvent, sessionExpired);
    };
  }, []);

  const can = (...permissions: string[]) =>
    Boolean(session && hasPortalPermission(session, ...permissions));
  const availableNav = useMemo(
    () =>
      session
        ? navDefinitions
            .filter(([label, , permissions]) =>
              (label !== "Point of sale" || import.meta.env.DEV) && (!permissions.length || hasPortalPermission(session, ...permissions)),
            )
            .map(([label, icon]) => [label, icon] as [string, React.ReactNode])
        : [],
    [session],
  );
  const requestedSection = location.pathname.startsWith("/admin/")
    ? location.pathname.slice(7).replace(/\/$/, "")
    : new URLSearchParams(location.searchStr).get("tab")?.toLowerCase().replaceAll(" ", "-") || "overview";
  const active = availableNav.find(([label]) => label.toLowerCase().replaceAll(" ", "-") === requestedSection)?.[0]
    ?? availableNav[0]?.[0] ?? "Overview";
  const handleNavigate = (label: string) => {
    void navigate({
      to: "/admin/$section",
      params: { section: label.toLowerCase().replaceAll(" ", "-") },
    });
  };
  const signOut = async () => {
    setSigningOut(true);
    try {
      await logoutPortalSession();
      window.location.assign("/login?staff=1");
    } catch (reason) {
      toast.error(reason instanceof Error ? reason.message : "Sign out failed");
      setSigningOut(false);
    }
  };

  if (sessionState === "passkey" || sessionState === "passkey-enroll") return <StaffPasskeyChallenge enroll={sessionState === "passkey-enroll"} onVerified={() => window.location.reload()} onSignOut={() => void signOut()} />;
  if (sessionState === "signin") return <PortalRedirect to="/login" staff />;
  if (sessionState === "customer") return <PortalRedirect to="/account" />;
  if (sessionState === "checking")
    return (
      <div className="portal-access" role="status" aria-live="polite">
        <RefreshCw className="spin" />
        <h1>Checking administrator access…</h1>
        <p>Verifying your secure session and permissions.</p>
      </div>
    );
  if (sessionState === "denied" || !session)
    return (
      <div className="portal-access">
        <ShieldCheck />
        <h1>Administrator sign-in required</h1>
        <p>{sessionError || "Sign in with an authorized staff account to continue."}</p>
        <a className="primary" href="/login?staff=1">Sign in securely</a>
      </div>
    );

  const customerOperations = ["Customers", "Returns", "Support"].includes(active);
  return (
    <>
      <PortalShell
        title={active === "Overview" ? `Welcome, ${session.name.split(/\s+/)[0]}` : active}
        subtitle={
          active === "Overview"
            ? ""
            : active === "Invoicing"
              ? "Manage seller details, GST settings and order documents."
              : active === "Products"
              ? "Manage catalog, product types, pricing and variants."
              : active === "Integrations"
                ? "Connect and secure every external service."
                : customerOperations
                  ? "Serve customers with live, connected store records."
                : "Manage your commerce operations."
        }
        nav={availableNav}
        active={active}
        onNavigate={handleNavigate}
        userName={session.name}
        userRole={session.role.replaceAll("_", " ").toLowerCase()}
        onLogout={() => void signOut()}
        signingOut={signingOut}
      >
        {["Products", "Marketing", "Content", "Landing pages", "Inventory", "Settings"].includes(active) && <AdminCommerceWorkflowApprovals editPolicy={active === "Settings" && session.permissions.includes("*")} />}
        {active === "Settings" && can("settings:read") && <AdminMerchantNotifications editable={can("settings:update")} />}
        {active === "Settings" && can("settings:read") && can("audit:read") && <><AdminLocalOperations /><AdminWebhookEvidence /></>}
        {active === "Products" ? (
          <>
            {can("products:read", "products:update") && <AdminSearchRules />}
            {can("products:read", "content:read") && <AdminReviewModeration editable={can("content:publish")} />}
            {can("products:read") && can("content:read") && <AdminProductQuestions editable={can("content:publish")} />}
            <AdminManagedCollections canEdit={can("products:update")} canCreate={can("products:create")} canDelete={can("products:delete")} />
            <AdminProductsWorkspace canQueueCatalog={import.meta.env.DEV && session.role === "ADMIN" && can("*")} canImport={can("products:create") || can("products:update")} canCreate={can("products:create")} canUpdate={can("products:update")} canDelete={can("products:delete")} />
          </>
        ) : active === "Point of sale" ? (
          <AdminPosWorkspace />
        ) : active === "Integrations" ? (
          <><AdminIntegrationsWorkspace />{session.role === "ADMIN" && can("*") && <><AdminLocalApps /><AdminCustomData /></>}</>
        ) : active === "Overview" ? (
          <>
            <div className="dashboard-overview">
              <AdminStoreInsights canReadAnalytics={can("analytics:read")} quickActions={<Dashboard onNavigate={handleNavigate} can={can} />} />
            </div>
            {session.role === "STAFF" && <><StaffPasskeys /><PersonalStaffWorkspace onNameChange={name => setSession(current => current ? { ...current, name } : current)} /><AccountDevices /><LocalPasswordAccount /></>}
          </>
        ) : active === "Invoicing" ? (
          <AdminInvoicing
            canReadSettings={can("settings:read")}
            canEditSettings={can("settings:update")}
            canReadExemptions={can("settings:read") && can("customers:read")}
            canEditExemptions={can("settings:update") && can("customers:update")}
            canReadOrders={can("orders:read")}
            canIssueCreditNotes={can("orders:read") && can("orders:refund")}
          />
        ) : active === "Settings" ? (
          <>{can("settings:read") && <><AdminHeroSlides editable={can("settings:update")} /><AdminStyleImages editable={can("settings:update")} /></>}{session.role === "ADMIN" && can("*") && <StoreOwnership admin />}<WhiteLabelSettings /><AccountDevices />{session.role === "ADMIN" && can("*") && <><AdminStaffWorkspace /><StaffPasskeys /><AdminLocalStoreAccess /><AdminLocalRetention /><AdminLocalPriceBook /><LocalPasswordOutbox /></>}{can("settings:read", "settings:update") && <AdminApprovalPolicy />}</>
        ) : active === "Marketing" ? (
          <>{can("marketing:update") && <><AdminAutomaticOffers /><AdminMembershipPlans canRunBilling={can("payments:review")} /></>}{can("marketing:update") && can("payments:read") && <><AdminRewardsPanel /><AdminAffiliatePayouts canPay={can("settlements:update")} /></>}<MarketingWorkspace /></>
        ) : active === "Content" || active === "Landing pages" ? (
          <AdminContentWorkspace key={active} landingOnly={active === "Landing pages"} canEdit={can("content:update")} canPublish={can("content:publish")} />
        ) : active === "Payments" ? (
          <>
            {can("orders:refund", "payments:read") && <AdminIssueGiftCard />}
            <AdminReceipts canReview={can("payments:review")} canSettle={can("settlements:update")} />
            <AdminFinanceLedger canExport={can("payments:export")} canReadOrders={can("orders:read")} />
            <AdminCommerceReport key="payments" kind="payments" canExport={can("payments:export")} />
            <AdminSettlementReport canExport={can("payments:export")} />
            <AdminMerchantExpenses canExport={can("payments:export")} canRecord={can("orders:read", "settlements:update")} />
            {can("payments:read") && <AdminFinanceSummary canExport={can("payments:export")} canEdit={can("settlements:update")} />}
            <AdminReceivablesReport canExport={can("payments:export")} />
            <AdminFinanceSnapshots canExport={can("payments:export")} />
            <AdminPaymentReviews canEdit={can("payments:review")} />
            <AdminLocalSettlementFeeds canUpdate={can("settlements:update")} />
            <AdminPaymentSettlements canUpdate={can("settlements:update")} />
            <AdminPaymentSimulator canUpdate={can("payments:review")} />
            <AdminCodRemittances canUpdate={can("settlements:update")} />
            {can("orders:read") && <OrderApprovalQueue finance />}
            <PaymentsRecords />
          </>
        ) : active === "Orders" || active === "Shipping" ? (
          <>
            {active === "Orders" && can("orders:read") && can("orders:create") && <AdminDraftOrders />}
            {active === "Orders" && can("orders:read") && <OrderApprovalQueue />}
            {active === "Shipping" && <AdminCommerceReport key="shipping" kind="shipping" canExport={can("shipping:export")} />}
            {active === "Shipping" && can("shipping:create") && <DeliveryExceptions />}
            <AdminOrdersPanel
              canExport={can("orders:export")}
              canNotify={can("orders:notify")}
              canCreateDraft={active === "Orders" && can("orders:read") && can("orders:create")}
              key={active}
              shippingQueue={active === "Shipping"}
              canRefund={can("orders:refund")}
              canRequestRefund={can("payments:read")}
              canUpdate={can("orders:update")}
              canDiscount={can("orders:discount")}
              canDispatch={can("shipping:create")}
              canReadReturns={can("returns:read")}
            />
          </>
        ) : active === "Inventory" ? (
          <>
            {can("warehouse:read") && <AdminWarehouseWorkspace canWrite={can("warehouse:update")} />}
            {can("inventory:read") && <AdminRetailBackorders canWrite={can("inventory:update", "products:read")} />}
            {session.role === "ADMIN" && can("*") && <AdminVendorPortal />}
            {can("inventory:read") && <AdminInventoryWorkspace canUpdate={can("inventory:update")} canExport={can("inventory:export")} />}
          </>
        ) : customerOperations ? (
          <>
            <AdminCustomerOperations
              module={active as CustomerOperationsTab}
              canManageCustomers={can("customers:update")}
              canRefund={can("orders:refund")}
              canUpdateReturns={can("returns:update")}
              canDispatchReplacement={can("returns:update") && can("shipping:create")}
              canExportReturns={can("returns:export")}
              canEditReturnReasons={can("settings:update")}
              canReadReturnStock={can("inventory:read")}
              canUpdateReturnStock={can("inventory:update")}
              canReadRefundDocuments={can("payments:read")}
              returnSearch={(new URLSearchParams(location.searchStr).get("search") || "").slice(0, 200)}
            />
            {active === "Customers" && session.role === "ADMIN" && can("*") && <AdminTradeWorkspace />}
          </>
        ) : active === "Analytics" ? (
          <>
            <AdminCommerceAnalysis canExport={can("analytics:export")} canReadCustomers={can("customers:read")} canReadInventory={can("inventory:read")} />
            <AdminMerchandisePerformance />
            <AdminTrafficAndAudit canReadAudit={can("audit:read")} canExportAudit={can("audit:export")} />
            <AdminAcquisitionPanel onNavigate={handleNavigate} />
            <AdminLocalCampaigns analyticsOnly />
          </>
        ) : null}
      </PortalShell>
    </>
  );
}

type AdminOrderContact = {
  id?: string | null;
  name?: string | null;
  email?: string | null;
  phone?: string | null;
};

type AdminOrderAddress = {
  line1?: string | null;
  line2?: string | null;
  city?: string | null;
  state?: string | null;
  postalCode?: string | null;
  country?: string | null;
  gstin?: string | null;
};

type AdminOrderRefund = {
  id?: string;
  amount?: number;
  status?: string;
  reason?: string;
  reference?: string | null;
  createdAt?: string;
};

type AdminOrderDTO = {
  id: string;
  number: string;
  status: string;
  orderView?: AdminOrderViews;
  workspace?: AdminOrderWorkspaceData;
  workspaceRedacted?: boolean;
  fiscalPricing?: boolean;
  manualReimbursement?: CodReimbursementSummary | null;
  createdAt?: string;
  customer: AdminOrderContact;
  address: AdminOrderAddress;
  billingAddress?: AdminOrderAddress | null;
  lineItems: Array<{
    orderItemId?: string;
    variantId?: string;
    name?: string;
    sku?: string;
    quantity: number;
    unitPrice: number;
    tax?: number;
    lineSubtotal?: number;
    lineTotal?: number;
  }>;
  totals: {
    codFee?: number;
    subtotal: number;
    tax: number;
    shipping: number;
    discount: number;
    total: number;
    currency: string;
  };
  payment: {
    id?: string;
    provider?: string;
    status?: string;
    transactionReference?: string | null;
    amount?: number;
    currency?: string;
    refundedAmount: number;
    refundableAmount: number;
    refunds: AdminOrderRefund[];
  };
  shipping: {
    parcels?: AdminParcel[];
    selection?: DeliveryRateExtras & {
      provider?: string;
      service?: string;
      label?: string;
      etaDays?: number;
      quotedAmount?: number;
      chargedAmount?: number;
      currency?: string;
      quotedAt?: string;
    } | null;
    shipment?: {
      id?: string;
      reference?: string | null;
      provider?: string;
      courier?: string | null;
      status?: string;
      awb?: string | null;
      trackingUrl?: string | null;
      createdAt?: string;
      events?: Array<{
        status: string;
        location?: string;
        occurredAt: string;
      }>;
    } | null;
  };
  history?: Array<{
    id?: string;
    from?: string;
    to?: string;
    status?: string;
    label?: string;
    source?: string;
    actor?: string;
    at?: string;
    createdAt?: string;
  }>;
};

type AdminOrdersResponse = {
  items: AdminOrderDTO[];
  pagination: {
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
  };
  summary: {
    totalOrders: number;
    activeCount: number;
    readyToShip: number;
    orderValue: number;
    currency: string;
  };
};

const adminOrderTransitions: Record<string, string[]> = {
  PENDING: ["CANCELLED"],
  PAYMENT_PENDING: ["CANCELLED"],
  PAID: ["CONFIRMED", "CANCELLED"],
  CONFIRMED: ["PROCESSING", "CANCELLED"],
  PROCESSING: ["PACKED", "CANCELLED"],
  PACKED: ["CANCELLED"],
  SHIPPED: ["OUT_FOR_DELIVERY", "DELIVERED"],
  OUT_FOR_DELIVERY: ["DELIVERED", "SHIPPED"],
  REFUND_PENDING: [],
  FAILED: [],
};

const orderActionLabels: Record<string, string> = {
  CONFIRMED: "Confirm order",
  PROCESSING: "Start processing",
  PACKED: "Mark packed",
  SHIPPED: "Return to in transit",
  OUT_FOR_DELIVERY: "Mark out for delivery",
  DELIVERED: "Mark delivered",
  CANCELLED: "Cancel order",
};

const adminOrderFilterStatuses = [
  "PENDING",
  "PAYMENT_PENDING",
  "PAID",
  "CONFIRMED",
  "PROCESSING",
  "PACKED",
  "SHIPPED",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
  "RETURN_REQUESTED",
  "RETURN_APPROVED",
  "RETURNED",
  "REFUND_PENDING",
  "REFUNDED",
  "FAILED",
  "CANCELLED",
];
const shippingQueueStatuses = ["PROCESSING", "PACKED", "SHIPPED", "OUT_FOR_DELIVERY", "DELIVERED"];

const adminOrdersPageSize = 20;

function orderContact(order: AdminOrderDTO) {
  return order.customer || {};
}

function orderAddress(order: AdminOrderDTO) {
  return order.address || {};
}

function orderRefunds(order: AdminOrderDTO) {
  return order.payment.refunds || [];
}

function refundedTotal(order: AdminOrderDTO) {
  return Number(order.payment.refundedAmount || 0);
}

function orderStatusLabel(value?: string) {
  if (!value) return "Not available";
  return value.replaceAll("_", " ").toLowerCase().replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function orderDate(value?: string) {
  if (!value) return "Not recorded";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat("en-IN", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}

function addressText(address: AdminOrderAddress) {
  return [
    address.line1,
    address.line2,
    address.city,
    address.state,
    address.postalCode,
    address.country,
  ]
    .filter(Boolean)
    .join(", ");
}

function newOperationKey() {
  return `admin-${Date.now()}-${crypto.randomUUID()}`;
}

export function AdminOrdersPanel({ canRefund = false, canRequestRefund = false, canUpdate = false, canDiscount = false, canDispatch = false, canReadReturns = false, shippingQueue = false, canExport = false, canCreateDraft = false, canNotify = false }: {
  canRefund?: boolean;
  canRequestRefund?: boolean;
  canUpdate?: boolean;
  canDiscount?: boolean;
  canDispatch?: boolean;
  canReadReturns?: boolean;
  shippingQueue?: boolean;
  canExport?: boolean;
  canCreateDraft?: boolean;
  canNotify?: boolean;
}) {
  const location = useLocation();
  const navigate = useNavigate();
  const linkedParams = new URLSearchParams(location.searchStr);
  const linkedOrderId = linkedParams.get("orderId") || "";
  const requestedReturnId = linkedParams.get("returnRequestId") || "";
  const [orders, setOrders] = useState<AdminOrderDTO[]>([]);
  const [selectedId, setSelectedId] = useState(linkedOrderId);
  const [linkedOrder, setLinkedOrder] = useState<AdminOrderDTO | null>(null);
  const [linkedOrderError, setLinkedOrderError] = useState("");
  const [linkedReturn, setLinkedReturn] = useState<ReturnDetail | null>(null);
  const [returnError, setReturnError] = useState("");
  const [returnLoading, setReturnLoading] = useState(Boolean(requestedReturnId));
  const [returnVersion, setReturnVersion] = useState(0);
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState(shippingQueue ? "PACKED" : "ALL");
  const [paymentFilter, setPaymentFilter] = useState("");
  const [fulfilmentFilter, setFulfilmentFilter] = useState("");
  const [channelFilter, setChannelFilter] = useState("");
  const [customerFilter, setCustomerFilter] = useState("");
  const [debouncedCustomer, setDebouncedCustomer] = useState("");
  const [archiveView, setArchiveView] = useState("active");
  const [orderTag, setOrderTag] = useState("");
  const [debouncedTag, setDebouncedTag] = useState("");
  const [orderSort, setOrderSort] = useState("latest");
  const [placedFrom, setPlacedFrom] = useState("");
  const [placedTo, setPlacedTo] = useState("");
  const invalidDates = Boolean(placedFrom && placedTo && placedFrom > placedTo);
  const [workspaceOverrides, setWorkspaceOverrides] = useState<Record<string, AdminOrderWorkspaceData>>({});
  const [exporting, setExporting] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [exportFrom, setExportFrom] = useState("");
  const [exportTo, setExportTo] = useState("");
  const [exportError, setExportError] = useState("");
  const [page, setPage] = useState(1);
  const [pagination, setPagination] = useState<AdminOrdersResponse["pagination"]>({
    page: 1,
    pageSize: adminOrdersPageSize,
    total: 0,
    totalPages: 0,
  });
  const [summary, setSummary] = useState<AdminOrdersResponse["summary"]>({
    totalOrders: 0,
    activeCount: 0,
    readyToShip: 0,
    orderValue: 0,
    currency: "INR",
  });
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [actionError, setActionError] = useState("");
  const [actionSuccess, setActionSuccess] = useState("");
  const [busyAction, setBusyAction] = useState("");
  const [bulkOrders, setBulkOrders] = useState<Record<string, { id: string; revision: number; number: string }>>({});
  const [bulkAction, setBulkAction] = useState("");
  const [bulkResult, setBulkResult] = useState<Array<{ id: string; number: string; success: boolean; message?: string }>>([]);
  const [refundMode, setRefundMode] = useState<"PARTIAL" | "FULL">("PARTIAL");
  const [refundAmount, setRefundAmount] = useState("");
  const [refundReason, setRefundReason] = useState("");
  const [refundConfirmed, setRefundConfirmed] = useState(false);
  const [refundKey, setRefundKey] = useState(newOperationKey);
  const orderRequestSequence = useRef(0);

  const runOrderBulkAction = async () => {
    const chosen = Object.values(bulkOrders);
    if (!chosen.length || !bulkAction || busyAction) return;
    setBusyAction("bulk"); setBulkResult([]); setActionError("");
    try {
      const { results } = await commerceApi<{ results: Array<{ id: string; success: boolean; message?: string }> }>("/api/v1/admin/orders/bulk/actions", {
        method: "PATCH", body: JSON.stringify({ action: bulkAction, orders: chosen.map(({ id, revision }) => ({ id, revision })) }),
      });
      setBulkResult(results.map(result => ({ ...result, number: chosen.find(item => item.id === result.id)?.number ?? result.id })));
      setBulkOrders({});
      setWorkspaceOverrides(current => Object.fromEntries(Object.entries(current).filter(([id]) => !results.some(result => result.success && result.id === id))));
      await loadOrders(selectedId);
    } catch (reason) { setActionError(reason instanceof Error ? reason.message : "Could not apply the bulk order action."); }
    finally { setBusyAction(""); }
  };

  const exportOrders = async () => {
    if (exporting) return;
    setExporting(true);
    setExportError("");
    const params = new URLSearchParams({ archive: archiveView });
    if (statusFilter === "NEW") params.set("queue", "new");
    else if (statusFilter !== "ALL") params.set("status", statusFilter);
    if (exportFrom) params.set("from", exportFrom);
    if (exportTo) params.set("to", exportTo);
    try {
      const blob = await commerceDownload(`/api/v1/admin/orders/export?${params}`);
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = "pikaanghana-orders.csv";
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast.success("Orders exported");
    } catch (reason) {
      setExportError(reason instanceof Error ? reason.message : "Orders could not be exported.");
    } finally {
      setExporting(false);
    }
  };

  const loadOrders = async (preferredId?: string, keepSelected = false) => {
    if (invalidDates) { setLoading(false); return; }
    const requestId = ++orderRequestSequence.current;
    setLoading(true);
    setLoadError("");
    setLinkedOrderError("");
    try {
      const query = new URLSearchParams({
        page: String(page),
        pageSize: String(adminOrdersPageSize),
        archive: archiveView,
        sort: orderSort,
      });
      if (debouncedTag) query.set("tag", debouncedTag);
      if (placedFrom) query.set("from", placedFrom);
      if (placedTo) query.set("to", placedTo);
      if (debouncedSearch) query.set("search", debouncedSearch);
      if (statusFilter === "NEW") query.set("queue", "new");
      else if (statusFilter !== "ALL") query.set("status", statusFilter);
      if (paymentFilter) query.set("payment", paymentFilter);
      if (fulfilmentFilter) query.set("fulfilment", fulfilmentFilter);
      if (channelFilter) query.set("channel", channelFilter);
      if (debouncedCustomer) query.set("customer", debouncedCustomer);
      const response = await commerceApi<AdminOrdersResponse>(
        `/api/v1/admin/orders?${query.toString()}`,
      );
      const exactId = (keepSelected && preferredId) || linkedOrderId;
      let exactOrder = response.items.find((order) => order.id === exactId) || null;
      if (exactId && !exactOrder) {
        try {
          exactOrder = await commerceApi<AdminOrderDTO>(`/api/v1/admin/orders/${encodeURIComponent(exactId)}`);
        } catch (error) {
          if (requestId !== orderRequestSequence.current) return;
          setLinkedOrderError(error instanceof Error ? error.message : "The linked order could not be loaded");
        }
      }
      if (requestId !== orderRequestSequence.current) return;

      const totalPages = Math.max(0, Number(response.pagination.totalPages || 0));
      if (response.pagination.total > 0 && page > Math.max(1, totalPages)) {
        setPage(Math.max(1, totalPages));
        return;
      }

      setOrders(response.items);
      setLinkedOrder(exactOrder);
      setPagination(response.pagination);
      setSummary(response.summary);
      setSelectedId((current) => {
        const wanted = preferredId || current || linkedOrderId;
        return response.items.some((order) => order.id === wanted) || exactOrder?.id === wanted
          ? wanted
          : response.items[0]?.id || "";
      });
    } catch (error) {
      if (requestId !== orderRequestSequence.current) return;
      setLoadError(error instanceof Error ? error.message : "Orders could not be loaded");
      setOrders([]);
      setLinkedOrder(null);
      setSelectedId("");
    } finally {
      if (requestId === orderRequestSequence.current) setLoading(false);
    }
  };

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(search.trim());
      setDebouncedTag(orderTag.trim());
      setDebouncedCustomer(customerFilter.trim());
      setPage(1);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [search, orderTag, customerFilter]);

  useEffect(() => {
    void loadOrders();
    return () => {
      orderRequestSequence.current += 1;
    };
    // loadOrders intentionally reads the current server query state.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debouncedSearch, debouncedTag, debouncedCustomer, paymentFilter, fulfilmentFilter, channelFilter, page, statusFilter, linkedOrderId, archiveView, orderSort, placedFrom, placedTo]);

  useEffect(() => { if (linkedOrderId) setSelectedId(linkedOrderId); }, [linkedOrderId]);
  useEffect(() => {
    let active = true;
    setLinkedReturn(null); setReturnError(""); setReturnLoading(Boolean(requestedReturnId));
    if (requestedReturnId) commerceApi<ReturnDetail>(`/api/v1/admin/returns/${encodeURIComponent(requestedReturnId)}`)
      .then(value => { if (active) setLinkedReturn(value); })
      .catch(error => { if (active) setReturnError(error instanceof Error ? error.message : "Return could not be checked"); })
      .finally(() => { if (active) setReturnLoading(false); });
    return () => { active = false; };
  }, [requestedReturnId, returnVersion]);

  useEffect(() => {
    setRefundMode("PARTIAL");
    setRefundAmount("");
    setRefundReason("");
    setRefundConfirmed(false);
    setRefundKey(newOperationKey());
    setActionError("");
    setActionSuccess("");
  }, [selectedId]);

  const selectedOrder = orders.find((order) => order.id === selectedId) || (linkedOrder?.id === selectedId ? linkedOrder : undefined);
  const selectedWorkspace = selectedOrder ? workspaceOverrides[selectedOrder.id] : undefined;
  const workspace = selectedWorkspace && selectedWorkspace.revision >= (selectedOrder?.workspace?.revision ?? 0) ? selectedWorkspace : selectedOrder?.workspace;
  const returnBindingError = !requestedReturnId ? "" : returnLoading ? "Checking the linked return…" : returnError || (!linkedReturn ? "The linked return is unavailable." : linkedReturn.id !== requestedReturnId || linkedReturn.order?.id !== selectedOrder?.id ? "This return does not belong to the selected order. Select its matching order before refunding." : linkedReturn.exchange && linkedReturn.exchange.status !== "CANCELLED" ? "This return is assigned to a replacement. Open Returns to manage it." : linkedReturn.status !== "RECEIVED" ? "This return must be received and awaiting refund before a refund can be submitted." : linkedReturn.refund?.status === "PENDING" || linkedReturn.refund?.status === "SUCCEEDED" ? "A refund is already recorded for this return. Check its status before continuing." : "");
  const boundReturnId = requestedReturnId && !returnBindingError ? linkedReturn?.id : undefined;
  const resultStart = pagination.total
    ? (pagination.page - 1) * pagination.pageSize + 1
    : 0;
  const resultEnd = pagination.total
    ? Math.min(pagination.page * pagination.pageSize, pagination.total)
    : 0;
  const visiblePage = Math.max(1, pagination.page || page);
  const visibleTotalPages = Math.max(1, pagination.totalPages || 0);

  const runStatusAction = async (status: string) => {
    if (!selectedOrder || !canUpdate || busyAction) return;
    if (status === "CANCELLED" && !window.confirm(`Cancel order ${selectedOrder.number}? Reserved or committed stock will be released.`)) return;
    const action = `status:${status}`;
    setBusyAction(action);
    setActionError("");
    setActionSuccess("");
    try {
      await commerceApi(`/api/v1/admin/orders/${selectedOrder.id}/status`, {
        method: "PATCH",
        body: JSON.stringify({ status }),
      });
      const message = `${selectedOrder.number} moved to ${orderStatusLabel(status)}`;
      setActionSuccess(message);
      toast.success(message);
      await loadOrders(selectedOrder.id);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Order status could not be updated";
      setActionError(message);
      toast.error(message);
    } finally {
      setBusyAction("");
    }
  };

  const createShipment = async (details?: { courier: string; awb?: string; trackingUrl?: string }) => {
    if (!selectedOrder || selectedOrder.status !== "PACKED" || !canDispatch || busyAction) return;
    setBusyAction("shipment");
    setActionError("");
    setActionSuccess("");
    try {
      await commerceApi(`/api/v1/admin/orders/${selectedOrder.id}/shipment`, {
        method: "POST",
        body: JSON.stringify({
          service: selectedOrder.shipping.selection?.service || "STANDARD",
          ...details,
        }),
      });
      const message = details ? `Dispatch recorded for ${selectedOrder.number}` : `Shipment created for ${selectedOrder.number}`;
      setActionSuccess(message);
      toast.success(message);
      await loadOrders(selectedOrder.id);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Shipment could not be created";
      setActionError(message);
      toast.error(message);
      await loadOrders(selectedOrder.id);
    } finally {
      setBusyAction("");
    }
  };

  const changeRefundForm = (patch: {
    mode?: "PARTIAL" | "FULL";
    amount?: string;
    reason?: string;
  }) => {
    if (patch.mode) setRefundMode(patch.mode);
    if (patch.amount !== undefined) setRefundAmount(patch.amount);
    if (patch.reason !== undefined) setRefundReason(patch.reason);
    setRefundConfirmed(false);
    setRefundKey(newOperationKey());
    setActionError("");
    setActionSuccess("");
  };

  const submitRefund = async () => {
    if (!selectedOrder || busyAction) return;
    if (!canRefund) { setActionError("Your staff account does not have permission to issue refunds."); return; }
    if (requestedReturnId && !boundReturnId) { setActionError(returnBindingError || "Check the linked return before refunding."); return; }
    const refundable = Math.max(0, selectedOrder.payment.refundableAmount || 0);
    const amount = refundMode === "FULL" ? refundable : Number(refundAmount);
    if (!Number.isFinite(amount) || amount < 0.01 || amount > refundable || Math.abs(Math.round(amount * 100) - amount * 100) > 0.000001) {
      setActionError(`Enter an amount between ₹0.01 and ${money(refundable)}.`);
      return;
    }
    if (refundReason.trim().length < 3) {
      setActionError("Add a short reason for the refund.");
      return;
    }
    if (!refundConfirmed) {
      setActionError("Confirm the refund amount before submitting.");
      return;
    }
    setBusyAction("refund");
    setActionError("");
    setActionSuccess("");
    try {
      const result = await commerceApi<{ refund: { status: string } }>(`/api/v1/admin/orders/${selectedOrder.id}/refunds`, {
        method: "POST",
        headers: { "Idempotency-Key": refundKey },
        body: JSON.stringify({ amount, reason: refundReason.trim(), ...(boundReturnId ? { returnRequestId: boundReturnId } : {}) }),
      });
      const message = result.refund.status === "SUCCEEDED" ? `${money(amount)} refunded for ${selectedOrder.number}` : result.refund.status === "FAILED" ? "The refund was rejected by the payment provider" : `${money(amount)} refund submitted; awaiting gateway confirmation`;
      if (result.refund.status === "FAILED") { setActionError(message); toast.error(message); }
      else { setActionSuccess(message); toast.success(message); }
      setRefundConfirmed(false);
      setRefundAmount("");
      setRefundReason("");
      setRefundKey(newOperationKey());
      setReturnVersion(value => value + 1);
      await loadOrders(selectedOrder.id);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Refund could not be processed";
      setActionError(message);
      toast.error(message);
    } finally {
      setBusyAction("");
    }
  };

  if (loading && !orders.length)
    return (
      <div className="module-empty admin-orders-state">
        <RefreshCw className="spin" />
        <h3>Loading live orders…</h3>
        <p>Fetching order, payment and fulfilment details.</p>
      </div>
    );

  if (loadError && !orders.length)
    return (
      <div className="module-empty admin-orders-state" role="alert">
        <AlertTriangle />
        <h3>Orders could not be loaded</h3>
        <p>{loadError}</p>
        <div>
          <button className="primary" type="button" onClick={() => void loadOrders()}>
            <RefreshCw /> Retry
          </button>
          <a className="secondary" href="/login?staff=1">Sign in</a>
        </div>
      </div>
    );

  if (
    !orders.length && !linkedOrder && !linkedOrderError &&
    !loading &&
    !search.trim() &&
    statusFilter === "ALL" &&
    summary.totalOrders === 0
  )
    return (
      <div className="module-empty admin-orders-state">
        <ShoppingCart />
        <h3>No orders yet</h3>
        <p>Customer orders will appear here automatically after checkout.</p>
        <a className="secondary" href="/shop">View storefront</a>
      </div>
    );

  return (
    <div className="admin-orders-workspace">
      <div className="editor-top admin-orders-heading">
        <div>
          <h2>{shippingQueue ? "Shipping queue" : "Orders"}</h2>
          <span>{shippingQueue ? "Dispatch packed orders and follow deliveries through to receipt." : "Review customers, payments, delivery and refunds from one place."}</span>
        </div>
        <button
          className="secondary"
          type="button"
          onClick={() => void loadOrders(selectedId)}
          disabled={loading || Boolean(busyAction)}
        >
          <RefreshCw className={loading ? "spin" : ""} /> Refresh
        </button>
      </div>

      {canExport && !shippingQueue && <section className="panel admin-order-export">
        <button className="secondary" type="button" aria-expanded={exportOpen} onClick={() => { if (!exportOpen) { setExportFrom(placedFrom); setExportTo(placedTo); } setExportOpen(!exportOpen); }}>{exportOpen ? "Close order export" : "Export orders"}</button>
        {exportOpen && <form onSubmit={event => { event.preventDefault(); void exportOrders(); }}>
          <p>Download order totals for {archiveView === "all" ? "all orders" : `${archiveView} orders`}, filtered by status and date. Dates use India time. Customer contact details are excluded.</p>
          <label>Start date<input type="date" value={exportFrom} max={exportTo || undefined} onChange={event => setExportFrom(event.target.value)} /></label>
          <label>End date<input type="date" value={exportTo} min={exportFrom || undefined} onChange={event => setExportTo(event.target.value)} /></label>
          <button className="primary" type="submit" disabled={exporting}>{exporting ? "Preparing CSV…" : "Download CSV"}</button>
          {exportError && <p className="admin-order-alert error" role="alert">{exportError}</p>}
        </form>}
      </section>}

      {linkedOrderError && <p className="admin-order-alert error" role="alert"><AlertTriangle /> Linked order unavailable. {linkedOrderError}</p>}

      <div className="admin-order-metrics">
        <article className="panel"><ShoppingCart /><span><small>Total orders</small><b>{summary.totalOrders}</b></span></article>
        <article className="panel"><Activity /><span><small>Active</small><b>{summary.activeCount}</b></span></article>
        <article className="panel"><Package /><span><small>Ready to ship</small><b>{summary.readyToShip}</b></span></article>
        <article className="panel"><CircleDollarSign /><span><small>Order value</small><b>{money(summary.orderValue)}</b></span></article>
      </div>

      <section className="panel admin-order-browser">
        <div className="admin-order-toolbar">
          <label>
            <Search />
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              disabled={Boolean(busyAction)}
              placeholder="Search order, customer or SKU"
              aria-label="Search orders"
            />
          </label>
          <select
            value={statusFilter}
            disabled={Boolean(busyAction)}
            onChange={(event) => {
              setStatusFilter(event.target.value);
              setPage(1);
            }}
            aria-label="Filter orders by status"
          >
            {!shippingQueue && <option value="ALL">All statuses</option>}
            {!shippingQueue && <option value="NEW">New orders</option>}
            {(shippingQueue ? shippingQueueStatuses : adminOrderFilterStatuses).map((status) => <option key={status} value={status}>{orderStatusLabel(status)}</option>)}
          </select>
          <small aria-live="polite">
            {loading ? "Updating… · " : ""}
            {pagination.total ? `${resultStart}–${resultEnd} of ${pagination.total}` : "0 orders"}
          </small>
        </div>

        {!shippingQueue && <div className="admin-order-view-filters">
          <label>Order view<select value={archiveView} disabled={Boolean(busyAction)} onChange={event => { setArchiveView(event.target.value); setPage(1); }}><option value="active">Unarchived</option><option value="archived">Archived</option><option value="all">All orders</option></select></label>
          <label>Payment<select value={paymentFilter} disabled={Boolean(busyAction)} onChange={event => { setPaymentFilter(event.target.value); setPage(1); }}><option value="">Any payment status</option>{Object.entries(orderPaymentViews).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
          <label>Fulfilment<select value={fulfilmentFilter} disabled={Boolean(busyAction)} onChange={event => { setFulfilmentFilter(event.target.value); setPage(1); }}><option value="">Any fulfilment status</option>{Object.entries(orderFulfilmentViews).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
          <label>Sales channel<select value={channelFilter} disabled={Boolean(busyAction)} onChange={event => { setChannelFilter(event.target.value); setPage(1); }}><option value="">Any sales channel</option>{Object.entries(orderChannels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
          <label>Customer<input value={customerFilter} maxLength={120} onChange={event => setCustomerFilter(event.target.value)} disabled={Boolean(busyAction)} placeholder="Name, email or phone" /></label>
          <label>Order tag<input value={orderTag} maxLength={40} onChange={event => setOrderTag(event.target.value)} disabled={Boolean(busyAction)} /></label>
          <label>Order sort<select value={orderSort} disabled={Boolean(busyAction)} onChange={event => { setOrderSort(event.target.value); setPage(1); }}><option value="latest">Newest first</option><option value="oldest">Oldest first</option></select></label>
          <label>Placed from (India time)<input type="date" value={placedFrom} max={placedTo || undefined} disabled={Boolean(busyAction)} onChange={event => { setPlacedFrom(event.target.value); setPage(1); }} /></label>
          <label>Placed to (India time)<input type="date" value={placedTo} min={placedFrom || undefined} disabled={Boolean(busyAction)} onChange={event => { setPlacedTo(event.target.value); setPage(1); }} /></label>
        </div>}
        {invalidDates && <p className="admin-order-alert error" role="alert">Choose an end date on or after the start date. Showing the previous results.</p>}

        <div className="admin-order-layout">
          <div className="admin-order-list-column">
            <div className="admin-order-list" aria-label="Order list" aria-busy={loading}>
              {canUpdate && !shippingQueue && (orders.length > 0 || bulkResult.length > 0) && <div className="admin-bulk-orders">
                <label>Bulk action<select aria-label="Bulk order action" value={bulkAction} onChange={event => setBulkAction(event.target.value)} disabled={Boolean(busyAction)}>
                  <option value="">Choose an action</option><option value="PROCESSING">Start processing</option><option value="PACKED">Mark packed</option>
                  <option value="ARCHIVE">Archive completed orders</option><option value="RESTORE">Restore archived orders</option>
                </select></label>
                <button className="secondary" type="button" onClick={() => void runOrderBulkAction()} disabled={!bulkAction || !Object.keys(bulkOrders).length || Boolean(busyAction) || loading}>
                  {busyAction === "bulk" ? "Applying action…" : `Apply to ${Object.keys(bulkOrders).length} selected orders`}
                </button>
                {Object.keys(bulkOrders).length > 0 && <button className="secondary" type="button" disabled={Boolean(busyAction)} onClick={() => setBulkOrders({})}>Clear selection</button>}
                {bulkResult.length > 0 && <ul aria-label="Bulk order results" aria-live="polite">{bulkResult.map(result => <li key={result.id}>#{result.number} · {result.success ? "Applied" : result.message}</li>)}</ul>}
              </div>}
              {orders.length ? orders.map((order) => {
                const contact = orderContact(order);
                const itemCount = order.lineItems.reduce((total, line) => total + line.quantity, 0);
                return (
                  <Fragment key={order.id}>
                  {canUpdate && !shippingQueue && order.workspace && <label className="bulk-order-row">
                    <input type="checkbox" checked={Boolean(bulkOrders[order.id])} disabled={Boolean(busyAction) || (!bulkOrders[order.id] && Object.keys(bulkOrders).length >= 25)} onChange={event => {
                      const checked = event.target.checked;
                      setBulkOrders(current => {
                        const next = { ...current };
                        if (checked) next[order.id] = { id: order.id, revision: (workspaceOverrides[order.id] ?? order.workspace!).revision, number: order.number };
                        else delete next[order.id];
                        return next;
                      });
                    }} /> Select #{order.number}
                  </label>}
                  <button
                    type="button"
                    className={order.id === selectedId ? "active" : ""}
                    key={order.id}
                    onClick={() => setSelectedId(order.id)}
                    disabled={Boolean(busyAction)}
                    aria-pressed={order.id === selectedId}
                  >
                    <span><b>{order.number}</b><small>{orderDate(order.createdAt)}</small>{order.orderView && <small>{orderChannels[order.orderView.channel]}</small>}</span>
                    <span><strong>{contact.name || contact.email || "Guest customer"}</strong><small>{itemCount} item{itemCount === 1 ? "" : "s"}</small>{order.orderView && <small>{orderPaymentViews[order.orderView.payment]} · {orderFulfilmentViews[order.orderView.fulfilment]}</small>}</span>
                    <span><b>{money(order.totals.total)}</b><em className={`status ${order.status.toLowerCase()}`}>{orderStatusLabel(order.status)}</em></span>
                    <ChevronRight />
                  </button>
                  </Fragment>
                );
              }) : (
                <div className="admin-order-no-results">
                  <Search />
                  <b>No matching orders</b>
                  <small>Clear the search or try different filters.</small>
                </div>
              )}
            </div>
            <nav className="admin-order-pagination" aria-label="Order list pages">
              <button
                className="secondary"
                type="button"
                onClick={() => setPage((current) => Math.max(1, current - 1))}
                disabled={loading || Boolean(busyAction) || visiblePage <= 1}
                aria-label="Previous orders page"
              >
                Previous
              </button>
              <span aria-live="polite">
                Page {visiblePage} of {visibleTotalPages}
                <small>{pagination.total ? `${resultStart}–${resultEnd} of ${pagination.total} orders` : "No orders"}</small>
              </span>
              <button
                className="secondary"
                type="button"
                onClick={() => setPage((current) => Math.min(visibleTotalPages, current + 1))}
                disabled={loading || Boolean(busyAction) || visiblePage >= visibleTotalPages}
                aria-label="Next orders page"
              >
                Next
              </button>
            </nav>
          </div>

          {selectedOrder ? (
            <AdminOrderDetail
              order={selectedOrder}
              workspace={workspace}
              onWorkspaceSaved={data => {
                setWorkspaceOverrides(current => ({ ...current, [selectedOrder.id]: data }));
                if (Boolean(data.archivedAt) !== Boolean(workspace?.archivedAt)) void loadOrders(selectedOrder.id);
              }}
              busyAction={busyAction || (loading ? "loading-order" : "")}
              actionError={actionError}
              actionSuccess={actionSuccess}
              refundMode={refundMode}
              refundAmount={refundAmount}
              refundReason={refundReason}
              refundConfirmed={refundConfirmed}
              canIssueRefund={canRefund}
              canRequestRefund={canRequestRefund}
              canUpdate={canUpdate}
              canDiscount={canDiscount}
              onOrderRevised={async () => {
                setWorkspaceOverrides(current => Object.fromEntries(Object.entries(current).filter(([id]) => id !== selectedOrder.id)));
                await loadOrders(selectedOrder.id, true);
              }}
              canDispatch={canDispatch}
              canReadReturns={canReadReturns}
              canNotify={canNotify}
              onCopyDraft={canCreateDraft && !selectedOrder.workspaceRedacted ? async () => {
                if (busyAction) return;
                setBusyAction("draft-copy");
                setActionError("");
                try {
                  const draft = await commerceApi<{ id: string }>(`/api/v1/admin/orders/${encodeURIComponent(selectedOrder.id)}/draft-copy`, { method: "POST" });
                  void navigate({ href: `/admin/orders?draftId=${encodeURIComponent(draft.id)}` });
                } catch (reason) {
                  setActionError(reason instanceof Error ? reason.message : "This order could not be copied to a draft");
                } finally { setBusyAction(""); }
              } : undefined}
              linkedReturnId={requestedReturnId}
              returnBindingError={returnBindingError}
              onStatus={runStatusAction}
              onShipment={createShipment}
              onRefreshParcels={() => loadOrders(selectedOrder.id, true)}
              onRefundMode={(mode) => changeRefundForm({ mode })}
              onRefundAmount={(amount) => changeRefundForm({ amount })}
              onRefundReason={(reason) => changeRefundForm({ reason })}
              onRefundConfirmed={setRefundConfirmed}
              onRefund={submitRefund}
              onRefundReconcile={async (id) => {
                if (!canRefund || busyAction) return;
                setBusyAction("refund-status");
                try {
                  const result = await commerceApi<{ status: string }>(`/api/v1/admin/refunds/${id}/reconcile`, { method: "POST" });
                  toast.info(`Refund status: ${orderStatusLabel(result.status)}`);
                  setReturnVersion(value => value + 1);
                  await loadOrders(selectedOrder.id);
                } catch (error) { toast.error(error instanceof Error ? error.message : "Could not check refund"); }
                finally { setBusyAction(""); }
              }}
            />
          ) : (
            <div className="admin-order-no-selection"><FileText /><p>Select an order to review its details.</p></div>
          )}
        </div>
      </section>
    </div>
  );
}

type AdminOrderDetailProps = {
  order: AdminOrderDTO;
  workspace?: AdminOrderWorkspaceData;
  onWorkspaceSaved: (data: AdminOrderWorkspaceData) => void;
  busyAction: string;
  actionError: string;
  actionSuccess: string;
  refundMode: "PARTIAL" | "FULL";
  refundAmount: string;
  refundReason: string;
  refundConfirmed: boolean;
  canIssueRefund: boolean;
  canRequestRefund: boolean;
  canUpdate: boolean;
  canDiscount: boolean;
  onOrderRevised: () => Promise<void>;
  canDispatch: boolean;
  canReadReturns: boolean;
  canNotify: boolean;
  linkedReturnId: string;
  returnBindingError: string;
  onStatus: (status: string) => Promise<void>;
  onShipment: (details?: { courier: string; awb?: string; trackingUrl?: string }) => Promise<void>;
  onRefreshParcels: () => Promise<void>;
  onCopyDraft?: () => Promise<void>;
  onRefundMode: (mode: "PARTIAL" | "FULL") => void;
  onRefundAmount: (amount: string) => void;
  onRefundReason: (reason: string) => void;
  onRefundConfirmed: (confirmed: boolean) => void;
  onRefund: () => Promise<void>;
  onRefundReconcile: (id: string) => Promise<void>;
};

function AdminOrderDetail({
  order,
  workspace,
  onWorkspaceSaved,
  busyAction,
  actionError,
  actionSuccess,
  refundMode,
  refundAmount,
  refundReason,
  refundConfirmed,
  canIssueRefund,
  canRequestRefund,
  canUpdate,
  canDiscount,
  onOrderRevised,
  canDispatch,
  canReadReturns,
  canNotify,
  linkedReturnId,
  returnBindingError,
  onStatus,
  onShipment,
  onRefreshParcels,
  onCopyDraft,
  onRefundMode,
  onRefundAmount,
  onRefundReason,
  onRefundConfirmed,
  onRefund,
  onRefundReconcile,
}: AdminOrderDetailProps) {
  const [manualDispatch, setManualDispatch] = useState({ courier: order.shipping.selection?.courier || "", awb: "", trackingUrl: "" });
  const [downloading, setDownloading] = useState<"invoice" | "packing-slip" | null>(null);
  const downloadDocument = async (kind: "invoice" | "packing-slip") => {
    setDownloading(kind);
    try {
      const id = encodeURIComponent(order.id);
      const endpoint = kind === "invoice" ? `/api/v1/orders/${id}/invoice` : `/api/v1/admin/orders/${id}/packing-slip`;
      await saveCommerceDownload(endpoint, `${kind}-${order.number.replace(/[^A-Za-z0-9_-]/g, "")}.pdf`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "The order document could not be downloaded.");
    } finally {
      setDownloading(null);
    }
  };
  useEffect(() => { setManualDispatch({ courier: "", awb: "", trackingUrl: "" }); }, [order.id]);
  const contact = orderContact(order);
  const address = orderAddress(order);
  const refunds = orderRefunds(order);
  const refunded = refundedTotal(order);
  const refundable = Math.max(0, Number(order.payment.refundableAmount || 0));
  const manualShipping = order.shipping.selection?.provider === "manual";
  const pickupShipping = order.shipping.selection?.fulfillment === "PICKUP";
  const paymentStatus = order.payment.status;
  const isGiftPayment = order.payment.provider === "gift_card";
  const hasOutstandingCapture = !isGiftPayment && (paymentStatus === "CAPTURED" || paymentStatus === "PARTIALLY_REFUNDED");
  const fullyRefunded = paymentStatus === "REFUNDED";
  const shipment = order.shipping.shipment;
  const parcels = order.shipping.parcels || [];
  const hasParcels = parcels.length > 0;
  const possibleStatuses = adminOrderTransitions[order.status] || [];
  const shipmentPreventsCancellation = order.status === "PACKED" && Boolean(shipment);
  const refundBeforeCancellation = canUpdate && hasOutstandingCapture && !shipmentPreventsCancellation && possibleStatuses.includes("CANCELLED");
  const nextStatuses = canUpdate ? possibleStatuses.filter((status) => {
    if (hasParcels && ["DELIVERED", "OUT_FOR_DELIVERY", "SHIPPED", "CANCELLED"].includes(status)) return false;
    if (pickupShipping && ["DELIVERED", "OUT_FOR_DELIVERY", "SHIPPED"].includes(status)) return false;
    if (status === "SHIPPED" && manualShipping) return false;
    if (status === "CANCELLED") return !shipmentPreventsCancellation && !hasOutstandingCapture && (order.status !== "PAID" || fullyRefunded);
    return !fullyRefunded || !["CONFIRMED", "PROCESSING", "PACKED"].includes(status);
  }) : [];
  const paymentReference = order.payment.transactionReference;
  const dispatchReady = canDispatch && order.status === "PACKED" && !fullyRefunded;
  const needsAwb = shipment?.status === "AWAITING_AWB";
  const showReturns = canReadReturns && ["DELIVERED", "RETURN_REQUESTED", "RETURN_APPROVED", "RETURNED", "REFUND_PENDING", "REFUNDED"].includes(order.status);
  const shippingSelection = order.shipping.selection;
  const trackingNumber = shipment?.awb;
  const canRefund = canIssueRefund && refundable > 0 && !returnBindingError;
  const hasPendingRefund = refunds.some(refund => refund.status === "PENDING");
  const refundUnavailableReason = !canIssueRefund ? "Your staff account does not have permission to issue refunds."
    : order.payment.provider === "manual_bank" ? "This is a recorded local bank transfer. Gateway refunds are unavailable for this payment method."
    : returnBindingError ? returnBindingError
    : fullyRefunded ? "This order has been fully refunded."
    : hasPendingRefund ? "The remaining balance is reserved by a pending refund. Check its status before submitting another refund."
    : "A captured online payment with a refundable balance is required before a gateway refund can be issued.";
  const timeline = [
    ...(order.history || []).map((event, index) => ({
        id: event.id || `${event.to || event.status}-${index}`,
        label: event.label || (event.source === "ADMIN_ORDER_EDIT" ? "Order revised" : orderStatusLabel(event.to || event.status)),
        description: [event.from ? `From ${orderStatusLabel(event.from)}` : "Order created", event.source, event.actor ? `by ${event.actor}` : ""].filter(Boolean).join(" · "),
        at: event.at || event.createdAt,
      })),
    ...(shipment?.events || []).map((event, index) => ({
      id: `shipment-${event.status}-${index}`,
      label: orderStatusLabel(event.status),
      description: event.location ? `Shipment update · ${event.location}` : "Shipment update",
      at: event.occurredAt,
    })),
    ...refunds.map((refund, index) => ({
      id: refund.id || `refund-${index}`,
      label: `${orderStatusLabel(refund.status)} refund · ${money(Number(refund.amount || 0))}`,
      description: refund.reason || "Refund update",
      at: refund.createdAt,
    })),
  ].sort((left, right) => new Date(left.at || 0).getTime() - new Date(right.at || 0).getTime());

  return (
    <article className="admin-order-detail" aria-busy={Boolean(busyAction)}>
      <header>
        <div>
          <p className="portal-eyebrow">Order detail</p>
          <h2>{order.number}</h2>
          <small>Placed {orderDate(order.createdAt)}</small>
          {order.orderView && <small className="admin-order-view-summary">{orderChannels[order.orderView.channel]} · {orderPaymentViews[order.orderView.payment]} · {orderFulfilmentViews[order.orderView.fulfilment]}</small>}
        </div>
        <span className={`status ${order.status.toLowerCase()}`}>{orderStatusLabel(order.status)}</span>
      </header>

      {(actionError || actionSuccess) && (
        <p className={actionError ? "admin-order-alert error" : "admin-order-alert success"} role={actionError ? "alert" : "status"}>
          {actionError ? <AlertTriangle /> : <ShieldCheck />}
          {actionError || actionSuccess}
        </p>
      )}

      <section className="admin-order-actions">
        <div><h3>Next action</h3><p>Only valid transitions for this order are available.</p></div>
        <div>
          {nextStatuses.map((status) => (
            <button
              className={status === "CANCELLED" || status === "FAILED" ? "secondary danger" : "secondary"}
              type="button"
              key={status}
              disabled={Boolean(busyAction)}
              onClick={() => void onStatus(status)}
            >
              {busyAction === `status:${status}` ? <RefreshCw className="spin" /> : <ChevronRight />}
              {orderActionLabels[status] || orderStatusLabel(status)}
            </button>
          ))}
          {dispatchReady && !manualShipping && !pickupShipping && (
            <button className="primary" type="button" disabled={Boolean(busyAction)} onClick={() => void onShipment()}>
              {busyAction === "shipment" ? <RefreshCw className="spin" /> : <Truck />}
              {busyAction === "shipment" ? "Saving dispatch…" : needsAwb ? "Retry AWB assignment" : "Create shipment"}
            </button>
          )}
          {showReturns && <a className="secondary" href={`/admin/returns?search=${encodeURIComponent(order.number)}`}><RotateCcw /> Find returns for this order</a>}
          {refundBeforeCancellation && <small>To cancel this order, complete the online refund first.</small>}
          {fullyRefunded && order.status === "PACKED" && <small>Dispatch is unavailable after a full refund.{shipmentPreventsCancellation ? " Review the existing shipment with the courier before continuing." : ""}</small>}
          {!nextStatuses.length && !dispatchReady && !showReturns && !refundBeforeCancellation && !(fullyRefunded && order.status === "PACKED") && <small>{order.status === "PACKED" ? "A staff member with shipping permission can dispatch this order." : "No manual status action is available."}</small>}
        </div>
      </section>

      <section className="admin-order-actions">
        <div><h3>Order documents</h3></div>
        <div>
          <button className="secondary" type="button" disabled={Boolean(busyAction || downloading)} onClick={() => void downloadDocument("invoice")}>
            <Download />{downloading === "invoice" ? "Downloading invoice…" : "Invoice PDF"}
          </button>
          <button className="secondary" type="button" disabled={Boolean(busyAction || downloading)} onClick={() => void downloadDocument("packing-slip")}>
            <Download />{downloading === "packing-slip" ? "Downloading packing slip…" : "Packing slip PDF"}
          </button>
        </div>
      </section>
      {!order.workspaceRedacted && <GstOrderDocuments key={order.id} orderId={order.id} finance={canIssueRefund} />}
      {canNotify && !order.workspaceRedacted && order.customer.email && !["PENDING", "PAYMENT_PENDING", "FAILED", "CANCELLED"].includes(order.status) && <AdminOrderMessages key={`messages:${order.id}`} orderId={order.id} email={order.customer.email} disabled={Boolean(busyAction)} />}
      {onCopyDraft && <section className="admin-order-actions">
        <div><h3>Copy items</h3><p>Start a draft using current catalog items.</p></div>
        <div><button className="secondary" type="button" disabled={Boolean(busyAction)} onClick={() => void onCopyDraft()}>{busyAction === "draft-copy" ? "Copying…" : "Copy to draft"}</button></div>
      </section>}
      {workspace && <AdminOrderWorkspace key={`${order.id}:${workspace.revision}`} order={{ id: order.id, status: order.status, hasAccount: Boolean(order.customer.id), redacted: order.workspaceRedacted }} workspace={workspace} editable={canUpdate} disabled={Boolean(busyAction)} onSaved={onWorkspaceSaved} />}
      <OrderApprovalPanel key={`approval:${order.id}:${linkedReturnId}`} orderId={order.id} canCancel={canUpdate} canRefund={canIssueRefund}
        canRequestRefund={canRequestRefund} returnId={linkedReturnId || undefined} onChanged={() => void onOrderRevised()} />
      <AdminOrderPacking key={`packing:${order.id}:${order.status}:${workspace?.revision}`} orderId={order.id} canCheck={canDispatch}
        canComplete={canUpdate && canDispatch} onChanged={() => void onOrderRevised()} />
      {workspace && !workspace.archivedAt && canUpdate && !order.workspaceRedacted && !shipment && !hasParcels &&
        order.payment.provider === "cod" && ["CONFIRMED", "PROCESSING"].includes(order.status) &&
        ["manual", "development"].includes(order.shipping.selection?.provider || "") && order.lineItems.every(item => Boolean(item.variantId)) &&
        (order.fiscalPricing ? <p>Use the refund and GST documents to record an adjustment to this invoiced order.</p> : <AdminPlacedOrderEdit key={`${order.id}:${workspace.revision}`} id={order.id} revision={workspace.revision} initialContact={order.customer}
          initialShipping={order.address} initialBilling={order.billingAddress} initialLines={order.lineItems.map(item => ({ variantId: item.variantId!, quantity: item.quantity, name: item.name || "Item", sku: item.sku || item.variantId! }))}
          initialDiscount={order.totals.discount} canDiscount={canDiscount} disabled={Boolean(busyAction)} onSaved={onOrderRevised} />)}

      {canDispatch && <DeliveryOrderActions key={`delivery:${order.id}`} orderId={order.id} orderStatus={order.status} selection={shippingSelection} shipments={hasParcels ? parcels : shipment ? [shipment] : []} reload={onRefreshParcels} />}

      {manualShipping && !pickupShipping && dispatchReady && !hasParcels ? <form className="manual-shipment-fields" onSubmit={event => {
        event.preventDefault();
        void onShipment({ courier: manualDispatch.courier.trim(), awb: manualDispatch.awb.trim() || undefined, trackingUrl: manualDispatch.trackingUrl.trim() || undefined });
      }}>
        <p>Arrange delivery with your courier, then record the dispatch. Leave tracking blank if the service does not issue a tracking number.</p>
        <label>Courier / delivery partner<input value={manualDispatch.courier} onChange={event => setManualDispatch(current => ({ ...current, courier: event.target.value }))} minLength={2} maxLength={100} required disabled={Boolean(busyAction)} /></label>
        <label>Tracking number (optional)<input value={manualDispatch.awb} onChange={event => setManualDispatch(current => ({ ...current, awb: event.target.value }))} pattern="[a-zA-Z0-9_\-]{3,80}" title="3–80 letters, numbers, underscores or dashes" maxLength={80} disabled={Boolean(busyAction)} /></label>
        <label>Courier tracking URL (optional)<input type="url" placeholder="https://…" pattern="https://.*" title="Enter an HTTPS tracking URL" maxLength={1000} value={manualDispatch.trackingUrl} onChange={event => setManualDispatch(current => ({ ...current, trackingUrl: event.target.value }))} disabled={Boolean(busyAction)} /></label>
        <button className="primary" type="submit" disabled={Boolean(busyAction) || manualDispatch.courier.trim().length < 2}>
          {busyAction === "shipment" ? <RefreshCw className="spin" /> : <Truck />}
          {busyAction === "shipment" ? "Saving dispatch…" : "Record dispatch"}
        </button>
      </form> : null}

      {!pickupShipping && ((manualShipping && dispatchReady) || hasParcels) && <AdminOrderParcels
        key={`parcels:${order.id}`}
        orderId={order.id}
        lines={order.lineItems.flatMap(line => line.orderItemId ? [{ ...line, orderItemId: line.orderItemId }] : [])}
        parcels={parcels}
        canDispatch={manualShipping && dispatchReady && !order.workspaceRedacted}
        canUpdate={canDispatch && ["PACKED", "SHIPPED"].includes(order.status)}
        disabled={Boolean(busyAction)}
        onRefresh={onRefreshParcels}
      />}

      <div className="admin-order-info-grid">
        <section>
          <h3><Users /> Customer</h3>
          <b>{contact.name || "Guest customer"}</b>
          <p>{contact.email || "No email recorded"}</p>
          <p>{contact.phone || "No mobile recorded"}</p>
          {address.gstin && <p>GSTIN: {address.gstin}</p>}
        </section>
        <section>
          <AdminRecordHistory key={order.id} kind="order" id={order.id} />
          <h3><Globe2 /> Delivery address</h3>
          <p>{addressText(address) || "No delivery address recorded"}</p>
          {order.billingAddress && addressText(order.billingAddress) !== addressText(address) && <><b>Billing address</b><p>{addressText(order.billingAddress)}</p></>}
        </section>
        <section>
          <h3><CreditCard /> Payment</h3>
          <b>{orderStatusLabel(order.payment.status || "NOT_RECORDED")}</b>
          <p>{orderStatusLabel(order.payment.provider || "Provider not recorded")}</p>
          <p className="admin-order-reference">{paymentReference || "No gateway transaction ID"}</p>
          <p>{money(Number(order.payment.amount || 0))} {order.payment.currency || order.totals.currency}</p>
          {order.payment.id && <AdminRecordHistory key={order.payment.id} kind="payment" id={order.payment.id} />}
        </section>
        <section>
          <h3><Truck /> Shipping</h3>
          <b>{hasParcels ? `${parcels.length} ${parcels.length === 1 ? "parcel" : "parcels"}` : shipment?.courier || shipment?.provider || shippingSelection?.provider || "Not booked"}</b>
          <p>{shippingSelection?.label || shippingSelection?.service || "Service not selected"}</p>
          {shippingSelection?.package && <p>{shippingSelection.package.label} · {shippingSelection.package.lengthMm} × {shippingSelection.package.widthMm} × {shippingSelection.package.heightMm} mm</p>}
          {shippingSelection?.chargeableWeightGrams !== undefined && <p>Billable weight {shippingSelection.chargeableWeightGrams} g</p>}
          {!hasParcels && <p>{trackingNumber ? `Tracking: ${trackingNumber}` : "No tracking number yet"}</p>}
          {!hasParcels && shipment?.trackingUrl && <p><a href={shipment.trackingUrl} target="_blank" rel="noreferrer">Open courier tracking</a></p>}
          {!hasParcels && shipment?.status && <span className={`status ${shipment.status.toLowerCase()}`}>{orderStatusLabel(shipment.status)}</span>}
        </section>
      </div>

      <RecordedCodReimbursement summary={order.manualReimbursement} />

      <section className="admin-order-lines">
        <div className="admin-order-section-title"><h3>Items</h3><small>{order.lineItems.length} line{order.lineItems.length === 1 ? "" : "s"}</small></div>
        <div className="table-wrap">
          <table>
            <thead><tr><th>Product / variant</th><th>SKU</th><th>Qty</th><th>Unit price</th><th>Total</th></tr></thead>
            <tbody>
              {order.lineItems.map((line, index) => (
                <tr key={line.variantId || `${line.sku}-${index}`}>
                  <td><b>{line.name || "Product"}</b><small>{line.variantId || "Variant not recorded"}</small></td>
                  <td>{line.sku || "—"}</td>
                  <td>{line.quantity}</td>
                  <td>{money(line.unitPrice)}</td>
                  <td>{money(Number(line.lineTotal ?? line.unitPrice * line.quantity))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <div className="admin-order-lower-grid">
        <section className="admin-order-totals">
          <h3>Order totals</h3>
          <dl>
            <div><dt>Subtotal</dt><dd>{money(order.totals.subtotal)}</dd></div>
            <div><dt>GST</dt><dd>{money(Number(order.totals.tax || 0))}</dd></div>
            <div><dt>Shipping</dt><dd>{money(Number(order.totals.shipping || 0))}</dd></div>
            {!!order.totals.codFee && <div><dt>Cash-on-delivery fee</dt><dd>{money(order.totals.codFee)}</dd></div>}
            <div><dt>Discount</dt><dd>−{money(Number(order.totals.discount || 0))}</dd></div>
            {refunded > 0 && <div className="refund-row"><dt>Refunded</dt><dd>−{money(refunded)}</dd></div>}
            <div className="total-row"><dt>Total</dt><dd>{money(order.totals.total)}</dd></div>
          </dl>
        </section>
        <section className="admin-order-timeline">
          <h3>Timeline</h3>
          {timeline.length ? timeline.slice().reverse().map((event, index) => (
            <div key={event.id}>
              <i className={index === 0 ? "current" : ""}><Activity /></i>
              <span><b>{event.label}</b>{event.description && <p>{event.description}</p>}<small>{orderDate(event.at)}</small></span>
            </div>
          )) : <p className="admin-order-muted">No timeline events recorded.</p>}
        </section>
      </div>

      <section className="admin-order-refund">
        <div className="admin-order-section-title">
          <div><h3>Refunds</h3><p>Refundable balance: {money(refundable)}</p></div>
          <RefreshCw />
        </div>
        {linkedReturnId && <p className="admin-order-muted" role="status">{returnBindingError || `Refund linked to received return ${linkedReturnId}. Review the amount and reason before confirming.`}</p>}
        {refunds.length > 0 && (
          <div className="admin-refund-history">
            {refunds.map((refund, index) => (
              <span key={refund.id || index}><b>{money(Number(refund.amount || 0))}</b><small>{orderStatusLabel(refund.status)} · {orderDate(refund.createdAt)}</small>{canIssueRefund && refund.status === "PENDING" && refund.id && <button type="button" disabled={Boolean(busyAction)} onClick={() => void onRefundReconcile(refund.id!)}>Check refund status</button>}</span>
            ))}
          </div>
        )}
        {canRefund ? (
          <div className="admin-refund-form">
            <div className="admin-refund-mode" role="group" aria-label="Refund type">
              <button type="button" className={refundMode === "PARTIAL" ? "active" : ""} aria-pressed={refundMode === "PARTIAL"} disabled={Boolean(busyAction)} onClick={() => onRefundMode("PARTIAL")}>Partial refund</button>
              <button type="button" className={refundMode === "FULL" ? "active" : ""} aria-pressed={refundMode === "FULL"} disabled={Boolean(busyAction)} onClick={() => onRefundMode("FULL")}>Remaining balance</button>
            </div>
            <label>
              Refund amount
              <span className="admin-refund-amount"><i>₹</i><input type="number" min="0.01" max={refundable} step="0.01" value={refundMode === "FULL" ? refundable : refundAmount} disabled={refundMode === "FULL" || Boolean(busyAction)} onChange={(event) => onRefundAmount(event.target.value)} /></span>
            </label>
            <label>
              Reason
              <textarea value={refundReason} disabled={Boolean(busyAction)} maxLength={500} onChange={(event) => onRefundReason(event.target.value)} placeholder="Reason shown in the refund audit record" />
            </label>
            <label className="admin-refund-confirm">
              <input type="checkbox" checked={refundConfirmed} disabled={Boolean(busyAction)} onChange={(event) => onRefundConfirmed(event.target.checked)} />
              <span>{isGiftPayment ? "I confirm that this refund will credit the original gift card." : "I confirm this refund. This sends money through the payment gateway and cannot be undone here."}</span>
            </label>
            <button className="primary admin-refund-submit" type="button" disabled={!refundConfirmed || Boolean(busyAction)} onClick={() => void onRefund()}>
              {busyAction === "refund" ? <RefreshCw className="spin" /> : <CreditCard />}
              {busyAction === "refund" ? "Processing securely…" : `Refund ${refundMode === "FULL" ? money(refundable) : refundAmount ? money(Number(refundAmount)) : "amount"}`}
            </button>
          </div>
        ) : (
          <p className="admin-order-muted">{refundUnavailableReason}</p>
        )}
      </section>
    </article>
  );
}

function PaymentsRecords() {
  const [records, setRecords] = useState<Record<string, unknown>[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [reconcilingId, setReconcilingId] = useState("");
  const load = useCallback(async () => {
    setLoading(true);
    setLoadError("");
    try { setRecords(await commerceApi<Record<string, unknown>[]>("/api/v1/admin/payments")); }
    catch (error) { setLoadError(error instanceof Error ? error.message : "Payments could not be loaded"); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  const reconcilePayment = async (paymentId: string) => {
    setReconcilingId(paymentId);
    setLoadError("");
    try {
      await commerceApi("/api/v1/admin/payments/reconcile", {
        method: "POST",
        body: JSON.stringify({ paymentId }),
      });
      toast.success("Payment reconciled with the gateway");
      await load();
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : "Payment could not be reconciled";
      setLoadError(message);
      toast.error(message);
    } finally {
      setReconcilingId("");
    }
  };
  return (
    <div>
      {loadError ? <p className="settings-error" role="alert"><AlertTriangle />{loadError}<button type="button" onClick={() => void load()}>Try again</button></p> : null}
      <section className="panel orders">
        <div className="panel-head">
          <div>
            <h2>Payment records</h2>
          </div>
          <button className="secondary" type="button" onClick={() => void load()} disabled={loading}>Refresh records</button>
        </div>
        {loading ? <div className="module-empty"><RefreshCw className="spin" /><h3>Loading live records…</h3></div> : records.length ? <div className="table-wrap"><table><thead><tr>{Object.keys(records[0]).slice(0, 7).map(key => <th key={key}>{key.replace(/([A-Z])/g, " $1")}</th>)}<th>Action</th></tr></thead><tbody>{records.map((record, index) => {
          const paymentId = String(record.id || "");
          return <tr key={String(record.id || record.variantId || index)}>{Object.entries(record).slice(0, 7).map(([key, value]) => <td key={key}>{formatAdminCell(key, value)}</td>)}<td><button className="secondary" type="button" disabled={!paymentId || !record.externalId || Boolean(reconcilingId)} onClick={() => void reconcilePayment(paymentId)}>{reconcilingId === paymentId ? <RefreshCw className="spin" /> : <RefreshCw />}{reconcilingId === paymentId ? "Checking…" : "Reconcile"}</button></td></tr>;
        })}</tbody></table></div> : <div className="module-empty"><Search /><h3>No payment records</h3></div>}
      </section>
    </div>
  );
}

function formatAdminCell(key: string, value: unknown) {
  if (value === null || value === undefined || value === "") return "—";
  if (typeof value === "object") return JSON.stringify(value);
  if (typeof value === "number" && ["amount", "total", "refundedAmount"].includes(key)) {
    return money(value);
  }
  if (typeof value === "string" && /(?:At|Date)$/.test(key)) {
    const date = new Date(value);
    if (!Number.isNaN(date.getTime())) return orderDate(value);
  }
  return String(value);
}

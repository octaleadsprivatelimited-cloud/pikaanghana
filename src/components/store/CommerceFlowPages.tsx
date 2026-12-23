import { CheckoutCoupons } from "./CheckoutCoupons";
import { Link, useLocation, useNavigate, useSearch } from "@tanstack/react-router";
import { loadPortalSession } from "@/lib/portal-auth";
import { AccountGiftCards, chooseGiftCard, chosenGiftCard } from "../portal/AccountCommerceTools";
import { TestPaymentConfirmation } from "../portal/LocalCheckoutPayments";
import { LocalPasswordLogin } from "../portal/LocalPassword";
import { simulatedPaymentMethod, simulatedPaymentMethods, type SimulatedPaymentMethod } from "../../../commerce-api/src/local-checkout-payment-contract";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Clock3,
  LockKeyhole,
  Minus,
  Plus,
  ShieldCheck,
  ShoppingBag,
  Trash2,
  Truck,
} from "lucide-react";
import { trackCommerceEvent } from "@/lib/analytics";
import { readLocalCampaignToken, trackCampaignCheckoutStart, useCampaignCartRecovery } from "@/lib/local-campaign-tracking";
import { analyticsItemsForCart, analyticsPurchase, commerceAmount, discountedCommerceItems, purchaseIsConfirmed, type AnalyticsOrder } from "@/lib/commerce-analytics";
import { useCommerceImpression } from "@/lib/commerce-analytics-hooks";
import { money } from "@/data/commerce";
import { useCommerceCart } from "@/lib/commerce-cart";
import { purchaseLimitLabel, variantPurchaseLimit } from "@/lib/variant-availability";
import { storefrontPreview } from "@/lib/storefront-preview";
import { commerceApi, saveCommerceDownload, CommerceApiError, saveAccessToken } from "@/lib/commerce-api";
import { canAutofillDelivery, checkoutAutofill, checkoutMobileInput, defaultCheckoutAddress, defaultCheckoutBillingAddress, deliveryFields, fillUntouchedFields, type CheckoutAddress, type CheckoutContact, type CheckoutProfile, type SavedCheckoutAddress } from "@/lib/checkout-autofill";
import { prepareFirebaseAuth, firebaseGoogleCredential, firebaseAuthMessage } from "@/lib/firebase-auth";
import { SocialLogin } from "./SocialLogin";
import { EmailLogin } from "./EmailLogin";
import { StoreBrand, useStorefrontConfig } from "@/lib/storefront-config";
import { StorePage } from "./StoreHeader";
import { OrderTrackingDetails, orderStatusText, type FulfillmentTotals, type OrderHistoryEvent, type OrderShipmentDetails } from "./OrderTrackingDetails";
import { customerTransactionPath, loginReturnPath } from "@/lib/transactions";
import { toast } from "sonner";
import { usePostalLookup } from "@/lib/postal-lookup";
import { freeDeliveryQualifies, hasManualDeliveryZones } from "@/lib/delivery-policy";
import type { GstPublicQuote } from "../../../commerce-api/src/gst-contract";
import type { DeliveryRateExtras, PickupLocation } from "../../../commerce-api/src/delivery-service-contract";
import { CartNote, CartRecommendations, CartSavedItems, useCartWorkspace } from "./CartExtras";

type AppliedCoupon = { code: string; discount: number; freeShipping: boolean; appliesTo: "ALL_PRODUCTS" | "SELECTED_PRODUCTS" | "SELECTED_COLLECTIONS" };
type DeliveryRate = DeliveryRateExtras & {
  service: string;
  label: string;
  etaDays: number;
  etaMinDays?: number;
  baseAmount: number;
  shipping: number;
  currency: string;
  total: number;
};
type CheckoutQuote = {
  provider: string;
  rates: DeliveryRate[];
  selectedShipping: DeliveryRateExtras & {
    service: string;
    label: string;
    etaDays: number;
    etaMinDays?: number;
    quotedAmount: number;
    chargedAmount: number;
    currency: string;
  };
  subtotal: number;
  tax: number;
  gst?: GstPublicQuote;
  discount: number;
  couponDiscount: number;
  automaticDiscount?: { label: string; discount: number; freeShipping: boolean } | null;
  giftCard?: { id: string; suffix: string; amountMinor: number } | null;
  onlinePaymentDiscount: number;
  onlinePaymentOffer: { type: "PERCENTAGE" | "FIXED_AMOUNT"; value: number } | null;
  shipping: number;
  codFee?: number;
  total: number;
  currency: string;
  freeShipping: boolean;
};
type PendingPayment = {
  provider: string;
  analytics: ReturnType<typeof analyticsPurchase>;
  orderNumber: string;
  total: number;
  etaDays: number;
  message: string;
  attemptToken: string;
};
type LocalPayment = { id: string; number: string; total: number; etaDays: number; mode: "AUTO" | "MANUAL"; method: SimulatedPaymentMethod };
const newCheckoutKey = () =>
  typeof window === "undefined"
    ? crypto.randomUUID()
    : sessionStorage.getItem("pikaanghana_commerce_checkout_key") || crypto.randomUUID();
function useCoupon(lines: ReturnType<typeof useCommerceCart>["lines"]) {
  const cartKey = JSON.stringify(lines.map(({ variant, entry, unitPrice, unresolved }) => ({ variantId: variant?.id, quantity: entry.quantity, unitPrice, unresolved })));
  const [input, setInput] = useState("");
  const [result, setResult] = useState<{ coupon: AppliedCoupon; cartKey: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const sequence = useRef(0);
  const invalidate = useCallback(() => { sequence.current++; }, []);
  const apply = useCallback(async (code: string, announce = true) => {
    const normalized = code.trim().toUpperCase();
    const currentLines = JSON.parse(cartKey) as Array<{ variantId?: string; quantity: number; unresolved: boolean }>;
    if (!normalized || !currentLines.length || currentLines.some(line => !line.variantId || line.unresolved)) {
      if (announce) toast.error(!normalized ? "Enter a coupon code" : "Wait for your bag to load before applying a coupon");
      return;
    }
    const request = ++sequence.current;
    setBusy(true); setError(""); setResult(null);
    try {
      const coupon = await commerceApi<AppliedCoupon>("/api/v1/coupons/validate", {
        method: "POST",
        body: JSON.stringify({ code: normalized, lines: currentLines.map(({ variantId, quantity }) => ({ variantId, quantity })) }),
      });
      if (request !== sequence.current) return;
      setResult({ coupon, cartKey }); setInput(coupon.code);
      sessionStorage.setItem("pikaanghana_commerce_coupon", coupon.code);
      if (announce) toast.success(`${coupon.code} applied`);
    } catch (reason) {
      if (request !== sequence.current) return;
      setResult(null); sessionStorage.removeItem("pikaanghana_commerce_coupon");
      const message = reason instanceof Error ? reason.message : "Coupon could not be applied";
      setError(message);
      if (announce) toast.error(message);
    } finally { if (request === sequence.current) setBusy(false); }
  }, [cartKey]);
  const remove = () => {
    sequence.current++; setResult(null); setInput(""); setError(""); setBusy(false);
    sessionStorage.removeItem("pikaanghana_commerce_coupon");
  };
  useEffect(() => {
    setResult(null); setBusy(false); setError("");
    const saved = sessionStorage.getItem("pikaanghana_commerce_coupon");
    if (saved) void apply(saved, false);
    return invalidate;
  }, [apply, invalidate]);
  return { cartKey, input, setInput, applied: result?.cartKey === cartKey ? result.coupon : null, busy, error, apply: (code = input) => apply(code), remove };
}
function CouponEntry({ coupon }: { coupon: ReturnType<typeof useCoupon> }) {
  return <div className="store-coupon-entry">
    <form onSubmit={event => { event.preventDefault(); if (!coupon.busy) { if (coupon.applied) coupon.remove(); else void coupon.apply(); } }}>
      <input aria-label="Coupon code" placeholder="Coupon code" value={coupon.input} onChange={event => coupon.setInput(event.target.value.toUpperCase())} disabled={coupon.busy || !!coupon.applied} maxLength={40} />
      <button className={coupon.applied ? undefined : "primary"} disabled={coupon.busy}>{coupon.busy ? "Checking…" : coupon.applied ? "Remove" : "Apply"}</button>
    </form>
    {coupon.error && <small role="alert">{coupon.error}</small>}
    {coupon.applied && coupon.applied.appliesTo !== "ALL_PRODUCTS" && <small>Discount applies to eligible products only.</small>}
    {coupon.applied?.freeShipping && <small>Free shipping coupon applied.</small>}
  </div>;
}
export function CartPage() {
  useCampaignCartRecovery();
  const cart = useCommerceCart();
  const workspace = useCartWorkspace();
  useCommerceImpression("view_cart", analyticsItemsForCart(cart.lines));
  const storefront = useStorefrontConfig();
  const coupon = useCoupon(cart.lines);
  const fixedDelivery = storefront.manualDeliveryEnabled && !hasManualDeliveryZones(storefront) && !storefront.configuredDeliveryEnabled;
  const qualifiesForFreeShipping =
    storefront.settingsLoaded !== false && (coupon.applied?.freeShipping ||
    freeDeliveryQualifies(storefront, cart.subtotal));
  const estimatedShipping = qualifiesForFreeShipping ? 0 : fixedDelivery ? storefront.deliveryCharge : 0;
  const estimatedTotal = Math.max(
    0,
    cart.subtotal - (coupon.applied?.discount || 0) + estimatedShipping,
  );
  return (
    <StorePage>
      <main className="cart-page">
        <div className="flow-title">
          <h1 className="sr-only">Cart</h1>
          <span>
            {cart.count} {cart.count === 1 ? "item" : "items"}
          </span>
        </div>
        {!cart.lines.length ? (
          <div className="empty-cart">
            <ShoppingBag />
            <h2>Your bag is waiting.</h2>
            <p>Explore clothing for everyday moments and special occasions.</p>
            <Link className="purchase-cta" to="/shop">
              Discover the collection <ArrowRight />
            </Link>
          </div>
        ) : (
          <div className="cart-layout">
            <section className="cart-page-lines">
              {cart.lines.map(
                ({ product, entry, index, variant, unitPrice, available, unresolved }) => (
                <article key={entry.variantId || `${entry.productId}-${index}`}>
                  <div
                    className="line-art"
                    style={{ background: product.tone }}
                  >
                    {variant?.image || product.image ? (
                      <img
                        src={variant?.image || product.image}
                        alt={variant?.imageAlt || product.imageAlt || product.name}
                      />
                    ) : (
                      product.glyph
                    )}
                  </div>
                  <div className="bag-item-info">
                    <h2>{product.name}</h2>
                    {purchaseLimitLabel(product) && <small>{purchaseLimitLabel(product)}</small>}
                    {variant && (!workspace.loaded || (product.variants?.length ?? 0) < 2) && (
                      <p>
                        {variant.title || Object.entries(variant.options)
                          .map(([k, v]) => `${k}: ${v}`)
                          .join(" · ")}
                      </p>
                    )}
                    {unresolved && (
                      <p role="alert">This option changed. Remove it and select an available option again.</p>
                    )}
                    {workspace.loaded && variant && (product.variants?.length || 0) > 1 && <label className="bag-option">
                      <select value={variant.id} aria-label={`Change option for ${product.name}`} disabled={cart.pending || workspace.busy} onChange={event => void workspace.update({ action: "replace", variantId: variant.id, nextVariantId: event.target.value, quantity: entry.quantity })}>
                        {product.variants?.map(option => <option key={option.id} value={option.id} disabled={option.id !== variant.id && variantPurchaseLimit(option) < entry.quantity}>{option.title || Object.values(option.options).join(" / ")}</option>)}
                      </select>
                    </label>}
                  </div>
                  <div className="line-qty">
                    <button
                      disabled={cart.pending}
                      onClick={() => { void cart.update(index, entry.quantity - 1); }}
                      aria-label={`Decrease ${product.name} quantity`}
                    >
                      <Minus />
                    </button>
                    <span>{entry.quantity}</span>
                    <button
                      onClick={() => { void cart.update(index, entry.quantity + 1); }}
                      disabled={cart.pending || unresolved || entry.quantity >= available}
                      aria-label={`Increase ${product.name} quantity`}
                    >
                      <Plus />
                    </button>
                  </div>
                  <div className="bag-item-actions">
                    {workspace.loaded && entry.variantId && <button type="button" disabled={cart.pending || workspace.busy} onClick={() => void workspace.update({ action: "save", variantId: entry.variantId!, quantity: entry.quantity })}>Save for later</button>}
                    <button disabled={cart.pending} onClick={() => { void cart.update(index, 0); }}>
                      Remove
                    </button>
                  </div>
                  <strong>{money(unitPrice * entry.quantity)}</strong>
                </article>
                ),
              )}
            </section>
            <aside className="order-summary">
              <h2>Order summary</h2>
              <div>
                <span>{storefront.gstPricing === "INCLUSIVE" ? "Subtotal including GST" : "Subtotal before GST"}</span>
                <b>{money(cart.subtotal)}</b>
              </div>
              <div>
                <span>Shipping</span>
                <b>
                  {qualifiesForFreeShipping
                    ? "Complimentary"
                    : fixedDelivery ? money(storefront.deliveryCharge) : "Calculated at checkout"}
                </b>
              </div>
              <div>
                <span>{storefront.gstPricing === "INCLUSIVE" ? "GST on delivery and fees" : "Estimated GST"}</span>
                <b>Calculated at checkout</b>
              </div>
              {coupon.applied&&<div className="coupon-saving"><span>Coupon {coupon.applied.code}</span><b>−{money(coupon.applied.discount)}</b></div>}
              <hr />
              <div className="summary-total">
                <span>{storefront.gstPricing === "INCLUSIVE" ? "Estimated total" : !qualifiesForFreeShipping && !fixedDelivery ? "Estimated total before delivery and GST" : "Estimated total before GST"}</span>
                <b>{money(estimatedTotal)}</b>
              </div>
              {storefrontPreview ? <p>Sample prices for this website preview.</p> : <>
                <CouponEntry coupon={coupon} />
                <CheckoutCoupons lines={cart.lines} applied={coupon.applied?.code}
                  disabled={cart.loading || cart.pending || workspace.busy || coupon.busy}
                  apply={code => void coupon.apply(code)} />
              </>}
              {storefront.settingsLoaded !== false && storefront.freeShippingThreshold > 0 && <p className="bag-progress">{qualifiesForFreeShipping ? "Free delivery reached" : `${money(Math.max(0, storefront.freeShippingThreshold - cart.subtotal))} more in items for free delivery`}<progress aria-label="Progress toward free delivery" max={storefront.freeShippingThreshold} value={qualifiesForFreeShipping ? storefront.freeShippingThreshold : Math.min(cart.subtotal, storefront.freeShippingThreshold)} /></p>}
              {workspace.loaded && <details className="order-extra">
                <summary>{workspace.note ? "Edit delivery note" : "Add delivery note"}</summary>
                <CartNote key={workspace.note} savedNote={workspace.note} disabled={workspace.busy} save={workspace.saveNote} />
              </details>}
              <Link className="purchase-cta" to="/checkout">
                {storefrontPreview ? "Ordering opens soon" : "Proceed to checkout"} <ArrowRight />
              </Link>
              <p>
                {storefrontPreview ? "Items are saved only on this device." : <><LockKeyhole /> Secure and encrypted checkout</>}
              </p>
            </aside>
          </div>
        )}
        {!storefrontPreview && cart.lines.length > 0 && <details className="panel cart-gift-cards"><summary>Have a gift card?</summary><AccountGiftCards guestPrompt /></details>}
        <CartSavedItems workspace={workspace} />
        {cart.lines.length > 0 && <CartRecommendations excluded={cart.lines.map(line => line.product.id)} />}
      </main>
    </StorePage>
  );
}

export function CheckoutPage() {
  const cart = useCommerceCart();
  const { backorder: backorderId } = useSearch({ from: "/checkout" });
  const [backorder, setBackorder] = useState<{ id: string; variantId: string; quantity: number; name: string; title: string; price: number }>();
  const [backorderError, setBackorderError] = useState("");
  useEffect(() => {
    if (!backorderId) return;
    const controller = new AbortController();
    void commerceApi<NonNullable<typeof backorder>>(`/api/v1/account/retail-backorders/${encodeURIComponent(backorderId)}/checkout`, { signal: controller.signal })
      .then(result => { if (!controller.signal.aborted) { setBackorder(result); setBackorderError(""); } })
      .catch(reason => { if (!controller.signal.aborted) setBackorderError(reason instanceof Error ? reason.message : "The approved backorder could not be loaded."); });
    return () => controller.abort();
  }, [backorderId]);
  const checkoutCount = backorderId ? Number(backorder?.id === backorderId) : cart.lines.length;
  const workspace = useCartWorkspace();
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [giftCards, setGiftCards] = useState<Array<{ id: string; suffix: string; balanceMinor: number; disabledAt: string | null; expiresAt: string }>>([]);
  const [giftId, setGiftId] = useState("");
  const [testPayment, setTestPayment] = useState<{ mode: "AUTO" | "MANUAL"; methods: SimulatedPaymentMethod[] }>();
  const [testOrder, setTestOrder] = useState<LocalPayment>();
  const storefront = useStorefrontConfig();
  const coupon = useCoupon(backorderId ? [] : cart.lines);
  const checkoutKey = useRef(newCheckoutKey());
  const editedDetails = useRef(new Set<string>());
  const checkoutProfile = useRef<(CheckoutProfile & { role: string }) | null>(null);
  const [savedAddresses, setSavedAddresses] = useState<SavedCheckoutAddress[]>([]);
  const [savingAddress, setSavingAddress] = useState(false);
  const [makePrimary, setMakePrimary] = useState(false);
  const [phoneTouched, setPhoneTouched] = useState(false);
  const streetInput = useRef<HTMLInputElement>(null);
  const phoneInput = useRef<HTMLInputElement>(null);
  const [selectedAddressId, setSelectedAddressId] = useState("");
  const [savedDetailsStatus, setSavedDetailsStatus] = useState<"loading" | "ready" | "guest" | "error">("loading");
  const [savedDetailsAttempt, setSavedDetailsAttempt] = useState(0);
  const quoteRequestSequence = useRef(0);
  const [areaIndex, setAreaIndex] = useState("");
  const [lookupPin, setLookupPin] = useState("");
  const [sameBillingAddress, setSameBillingAddress] = useState(true);
  const [billingAddress, setBillingAddress] = useState<CheckoutAddress & { postalCode: string }>({ line1: "", line2: "", city: "", state: "", postalCode: "", country: "IN" });
  const postalEdits = useRef(new Set<string>());
  const [step, setStep] = useState(1),
    [placed, setPlaced] = useState(false),
    [orderNumber, setOrderNumber] = useState(""),
    [confirmedTotal, setConfirmedTotal] = useState(0),
    [estimatedDelivery, setEstimatedDelivery] = useState(""),
    [postalCode, setPostalCode] = useState(""),
    [gstin,setGstin]=useState(""),
    [contact, setContact] = useState<CheckoutContact>({ name: "", email: "", phone: "" }),
    [address, setAddress] = useState<CheckoutAddress>({ line1: "", line2: "", city: "", state: "", country: "IN" }),
    [paymentProvider, setPaymentProvider] = useState("cod"),
    [onlineGateway, setOnlineGateway] = useState<"cashfree" | "razorpay" | "">(""),
    [manualBankEnabled, setManualBankEnabled] = useState(false),
    [manualPayment, setManualPayment] = useState<{ instructions: string; number: string; total: number } | null>(null),
    [codEnabled, setCodEnabled] = useState(false),
    [checkoutAvailability, setCheckoutAvailability] = useState<"loading" | "ready" | "unavailable" | "error">("loading"),
    [selectedService, setSelectedService] = useState(""),
    [quoted, setQuote] = useState<{ cartKey: string; value: CheckoutQuote } | null>(null),
    [quoteBusy, setQuoteBusy] = useState(false),
    [quoteError, setQuoteError] = useState(""),
    [pendingPayment, setPendingPayment] = useState<PendingPayment | null>(null),
    [paymentSubmitted, setPaymentSubmitted] = useState<PendingPayment | null>(null),
    [busy, setBusy] = useState(false);
  const quote = quoted?.cartKey === coupon.cartKey ? quoted.value : null;
  const cartUpdating = !backorderId && (cart.pending || cart.loading || workspace.busy);
  const quantityLocked = cartUpdating || busy || quoteBusy || coupon.busy;
  useCommerceImpression("begin_checkout", analyticsItemsForCart(cart.lines), undefined, !backorderId && checkoutAvailability === "ready");
  const postalLookup = usePostalLookup(lookupPin, location => {
    const suggestion = { ...(location.city ? { city: location.city } : {}), ...(location.state ? { state: location.state } : {}) };
    setAddress(current => fillUntouchedFields(current, suggestion, postalEdits.current));
    for (const field of Object.keys(suggestion)) editedDetails.current.add(field);
  });

  const canSaveAddress = savedDetailsStatus === "ready" && checkoutProfile.current?.role === "CUSTOMER";
  const selectedAddress = savedAddresses.find(item => item.id === selectedAddressId);
  const validPhone = /^[6-9]\d{9}$/.test(contact.phone);
  const selectedArea = areaIndex ? postalLookup.location?.areas[Number(areaIndex)] : undefined;
  const deliveryLine2 = [address.line2.trim(), selectedArea?.name].filter(Boolean).join(", ");

  const checkCheckoutAvailability = useCallback(async () => {
    setCheckoutAvailability(current => current === "ready" ? current : "loading");
    try {
      const result = await commerceApi<{ onlineGateway?: "cashfree" | "razorpay" | null; cashfree: { enabled: boolean }; cod: { enabled: boolean }; manualBank?: { enabled: boolean }; giftCard?: { enabled: boolean };
        testPayment?: { mode: "AUTO" | "MANUAL"; methods: SimulatedPaymentMethod[] }; checkout: { enabled: boolean } }>("/api/v1/payments/providers");
      const gateway = backorderId ? "" : result.onlineGateway ?? (result.cashfree.enabled ? "cashfree" : "");
      setOnlineGateway(gateway);
      setCodEnabled(result.cod.enabled);
      setManualBankEnabled(result.manualBank?.enabled === true);
      setTestPayment(result.testPayment);
      setPaymentProvider(current => {
        if (!backorderId && current === "gift_card" && result.giftCard?.enabled || current === "cod" && result.cod.enabled || gateway && current === gateway || current === "manual_bank" && result.manualBank?.enabled ||
          result.testPayment?.methods.some(method => method === current)) return current;
        return gateway ? gateway : result.cod.enabled ? "cod" : result.manualBank?.enabled ? "manual_bank" : !backorderId && result.giftCard?.enabled ? "gift_card" : result.testPayment?.methods[0] ?? "";
      });
      setCheckoutAvailability(result.checkout?.enabled && (!backorderId || result.cod.enabled || result.manualBank?.enabled || result.testPayment?.methods.length) ? "ready" : "unavailable");
    } catch {
      setOnlineGateway("");
      setCodEnabled(false);
      setManualBankEnabled(false);
      setTestPayment(undefined);
      setCheckoutAvailability("error");
    }
  }, [backorderId]);

  useEffect(() => {
    if (!backorderId) sessionStorage.setItem("pikaanghana_commerce_checkout_key", checkoutKey.current);
    void checkCheckoutAvailability();
    const refresh = () => { void checkCheckoutAvailability(); };
    window.addEventListener("focus", refresh);
    const timer = setInterval(() => { if (document.visibilityState === "visible") refresh(); }, 30_000);
    return () => { window.removeEventListener("focus", refresh); clearInterval(timer); };
  }, [checkCheckoutAvailability, backorderId, storefront.manualDeliveryEnabled, storefront.codEnabled, storefront.manualBankTransferEnabled]);

  useEffect(() => {
    // Delivery setup must be ready before opening the checkout form or loading
    // saved personal details. This does not bypass the store's readiness gate.
    if (checkoutAvailability !== "ready") return;
    let cancelled = false;
    setSavedDetailsStatus("loading");
    const loadSavedDetails = async () => {
      try {
        const profile = await loadPortalSession();
        if (cancelled) return;
        checkoutProfile.current = profile;
        if (profile.role === "CUSTOMER") void commerceApi<typeof giftCards>("/api/v1/account/gift-cards").then(cards => {
          if (cancelled || !Array.isArray(cards)) return;
          const active = cards.filter(card => !card.disabledAt && new Date(card.expiresAt).getTime() > Date.now() && card.balanceMinor > 0);
          setGiftCards(active);
          const selection = chosenGiftCard();
          if (!backorderId && active.some(card => card.id === selection)) { setGiftId(selection); setPaymentProvider("gift_card"); }
        }).catch(() => {});
        setContact((current) => fillUntouchedFields(current, checkoutAutofill(profile).contact, editedDetails.current));
        const addresses = await commerceApi<SavedCheckoutAddress[]>("/api/v1/account/addresses");
        if (cancelled) return;
        const available = addresses.filter((item) => item.country.toUpperCase() === "IN");
        setSavedAddresses(available);
        const preferred = defaultCheckoutAddress(available);
        const billing = defaultCheckoutBillingAddress(available);
        if (billing && billing.id !== preferred?.id && !editedDetails.current.has("billing")) {
          setBillingAddress({ line1: billing.line1, line2: billing.line2 || "", city: billing.city, state: billing.state, postalCode: billing.postalCode, country: billing.country });
          setSameBillingAddress(false);
        }
        if (preferred && canAutofillDelivery(editedDetails.current)) {
          const values = checkoutAutofill(profile, preferred);
          setAddress((current) => canAutofillDelivery(editedDetails.current) ? values.address! : current);
          setPostalCode((current) => canAutofillDelivery(editedDetails.current) ? values.postalCode! : current);
          setContact((current) => fillUntouchedFields(current, values.contact, editedDetails.current));
          setSelectedAddressId(preferred.id);
        }
        setSavedDetailsStatus("ready");
      } catch (error) {
        if (cancelled) return;
        setSavedDetailsStatus(error instanceof CommerceApiError && error.status === 401 ? "guest" : "error");
      }
    };
    void loadSavedDetails();
    return () => { cancelled = true; };
  }, [backorderId, checkoutAvailability, savedDetailsAttempt]);

  useEffect(() => {
    if (paymentProvider === "gift_card" && !giftId && giftCards[0]) setGiftId(giftCards[0].id);
  }, [giftCards, giftId, paymentProvider]);

  const changeContact = (field: keyof CheckoutContact, value: string) => {
    editedDetails.current.add(field);
    setContact((current) => ({ ...current, [field]: value }));
  };
  const changeAddress = (field: keyof CheckoutAddress, value: string) => {
    postalEdits.current.add(field);
    editedDetails.current.add(field);
    setSelectedAddressId("");
    setAddress((current) => ({ ...current, [field]: value }));
  };
  const chooseSavedAddress = (id: string) => {
    setMakePrimary(false);
    setPhoneTouched(false);
    setAreaIndex("");
    setLookupPin("");
    setSelectedAddressId(id);
    for (const field of deliveryFields) editedDetails.current.add(field);
    const selected = savedAddresses.find((item) => item.id === id);
    if (!selected) {
      setAddress({ line1: "", line2: "", city: "", state: "", country: "IN" });
      setPostalCode("");
      return;
    }
    const values = checkoutAutofill(checkoutProfile.current || contact, selected);
    setAddress(values.address!);
    setPostalCode(values.postalCode!);
    editedDetails.current.add("phone");
    setContact((current) => ({ ...current, phone: values.contact.phone }));
  };

  const checkoutLines = () => {
    if (backorderId) {
      if (!backorder || backorder.id !== backorderId) throw new Error("Load the approved backorder to continue.");
      return [{ variantId: backorder.variantId, quantity: backorder.quantity }];
    }
    return cart.lines.map(({ product, entry, variant, available, unresolved }) => {
      if (unresolved || !variant)
        throw new Error(
          `${product.name} has changed. Remove it from your bag and select an available option again.`,
        );
      if (entry.quantity > available && available < variantPurchaseLimit(variant))
        throw new Error(`${product.name}: ${purchaseLimitLabel(product)}. Reduce the quantity in your bag.`);
      if (entry.quantity > available)
        throw new Error(
          `Only ${available} of ${product.name} (${variant.title || Object.values(variant.options).join(" / ")}) is available.`,
        );
      return { variantId: variant.id, quantity: entry.quantity };
    });
  };

  const requestQuote = async (
    provider = paymentProvider,
    service = selectedService,
    showError = true,
  ) => {
    const sequence = ++quoteRequestSequence.current;
    setQuoteBusy(true);
    setQuoteError("");
    try {
      const body = {
        lines: checkoutLines(),
        contact: { email: contact.email.trim() },
        retailBackorderId: backorderId,
        postalCode,
        paymentProvider: provider,
        couponCode: coupon.applied?.code,
        giftCardId: provider === "gift_card" ? giftId : undefined,
        shippingService: service || undefined,
        shippingAddress: { city: address.city, state: address.state, country: address.country },
        billingAddress: sameBillingAddress ? undefined : { state: billingAddress.state },
        gstin: gstin.trim() || undefined,
      };
      let nextQuote: CheckoutQuote;
      try {
        nextQuote = await commerceApi<CheckoutQuote>("/api/v1/checkout/quote", {
          method: "POST",
          body: JSON.stringify(body),
        });
      } catch (error) {
        if (
          service &&
          error instanceof CommerceApiError &&
          error.code === "SHIPPING_SERVICE_UNAVAILABLE"
        ) {
          nextQuote = await commerceApi<CheckoutQuote>(
            "/api/v1/checkout/quote",
            {
              method: "POST",
              body: JSON.stringify({ ...body, shippingService: undefined }),
            },
          );
        } else {
          throw error;
        }
      }
      if (sequence !== quoteRequestSequence.current) return null;
      setQuote({ cartKey: coupon.cartKey, value: nextQuote });
      setSelectedService(!service && step === 1 && nextQuote.selectedShipping.fulfillment === "PICKUP" ? "" : nextQuote.selectedShipping.service);
      return nextQuote;
    } catch (error) {
      if (sequence !== quoteRequestSequence.current) return null;
      const message =
        error instanceof CommerceApiError && error.code === "SHIPPING_NOT_CONFIGURED"
          ? "Delivery is temporarily unavailable. Please try again later or contact the store."
          : error instanceof Error
          ? error.message
          : "Delivery rates could not be calculated";
      setQuote(null);
      setQuoteError(message);
      if (showError) toast.error(message);
      return null;
    } finally {
      if (sequence === quoteRequestSequence.current) setQuoteBusy(false);
    }
  };

  const validateDeliveryDetails = (deliveryOnly = false) => {
    if (deliveryLine2.length > 200) { toast.error("Shorten the apartment or area details to 200 characters."); return false; }
    if (!/^[1-9]\d{5}$/.test(postalCode)) {
      toast.error("Enter a valid 6-digit PIN code");
      return false;
    }
    if (!validPhone) {
      setPhoneTouched(true);
      phoneInput.current?.focus();
      toast.error("Enter a valid 10-digit Indian mobile number. The +91 country code is already selected.");
      return false;
    }
    if (
      contact.name.trim().length < 2 ||
      !/^\S+@\S+\.\S+$/.test(contact.email) ||
      address.line1.trim().length < 3 ||
      address.city.trim().length < 2 ||
      address.state.trim().length < 2
    ) {
      toast.error("Complete your contact and delivery address");
      return false;
    }
    if (!deliveryOnly && !sameBillingAddress && (billingAddress.line1.trim().length < 3 || billingAddress.city.trim().length < 2 || billingAddress.state.trim().length < 2 || !/^[1-9]\d{5}$/.test(billingAddress.postalCode))) {
      toast.error("Complete the billing address and enter a valid PIN code.");
      return false;
    }
    return true;
  };

  const saveDeliveryAddress = async (existing?: SavedCheckoutAddress) => {
    if (!canSaveAddress || savingAddress || (!existing && !validateDeliveryDetails(true))) return;
    setSavingAddress(true);
    try {
      const payload = existing
        ? { ...existing, line2: existing.line2 ?? undefined, phone: existing.phone || undefined, isDefault: true }
        : { ...address, line2: deliveryLine2, postalCode, label: "Delivery", phone: normalizeMobile(contact.phone), isDefault: makePrimary };
      const saved = await commerceApi<SavedCheckoutAddress>(
        existing ? `/api/v1/account/addresses/${encodeURIComponent(existing.id)}` : "/api/v1/account/addresses",
        { method: existing ? "PUT" : "POST", body: JSON.stringify(payload) },
      );
      setSavedAddresses(current => [saved, ...current.filter(item => item.id !== saved.id)
        .map(item => saved.isDefault ? { ...item, isDefault: false } : item)]);
      if (!existing) {
        setAddress(current => ({ ...current, line2: deliveryLine2 }));
        setAreaIndex("");
        setLookupPin("");
        setMakePrimary(false);
      }
      setSelectedAddressId(saved.id);
      toast.success(saved.isDefault ? "Primary delivery address saved" : "Delivery address saved");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not save the address. Please try again.");
    } finally {
      setSavingAddress(false);
    }
  };

  const continueToDelivery = async () => {
    if (!validateDeliveryDetails()) return;
    if (!backorderId) trackCampaignCheckoutStart();
    const defaultProvider = onlineGateway ? onlineGateway : manualBankEnabled ? "manual_bank" : codEnabled ? "cod" : testPayment?.methods[0] ?? "";
    const alternative = paymentProvider === "cod" && defaultProvider !== "cod" || paymentProvider === "gift_card" ? defaultProvider : "";
    if (await requestQuote(paymentProvider, "", !alternative)) { setStep(2); return; }
    if (!alternative) return;
    if (await requestQuote(alternative, "")) {
      if (paymentProvider === "gift_card") {
        setGiftId(""); chooseGiftCard("");
        toast.info("Gift card could not cover this delivery total. Review the available payment options.");
      }
      setPaymentProvider(alternative); setStep(2);
    }
  };

  const chooseDelivery = async (service: string) => {
    setSelectedService(service);
    await requestQuote(paymentProvider, service);
  };

  const choosePayment = (provider: string) => {
    if (provider !== "gift_card") { setGiftId(""); chooseGiftCard(""); }
    setPaymentProvider(provider);
  };

  useEffect(() => {
    if (step >= 2 && checkoutCount && !cartUpdating && !coupon.busy && !busy && !pendingPayment && !paymentSubmitted)
      void requestQuote(paymentProvider, selectedService);
  // A changed bag needs fresh delivery rates even when no coupon is applied.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [coupon.cartKey, cartUpdating, coupon.applied?.code, coupon.applied?.discount, coupon.applied?.freeShipping, coupon.busy]);
  useEffect(() => {
    if (step >= 2 && paymentProvider) void requestQuote(paymentProvider, selectedService);
  // An admin pricing update replaces the displayed quote; placement also revalidates it.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paymentProvider, giftId, storefront.deliveryCharge, storefront.freeShippingThreshold, storefront.deliveryMinDays, storefront.deliveryMaxDays, storefront.onlinePaymentDiscountEnabled, storefront.onlinePaymentDiscountType, storefront.onlinePaymentDiscountValue]);

  const continueToPayment = () => {
    if (!quote || quoteBusy || coupon.busy || !selectedService) return;
    if (!backorderId) trackCommerceEvent("add_shipping_info", {
      items: discountedCommerceItems(analyticsItemsForCart(cart.lines), quote.discount),
      currency: quote.currency,
      value: commerceAmount(Math.max(0, quote.subtotal - quote.discount)),
      shipping_tier: quote.selectedShipping.service,
    });
    setStep(3);
  };

  const subtotal = quote?.subtotal ?? (backorderId ? (backorder?.price ?? 0) * (backorder?.quantity ?? 0) : cart.subtotal),
    tax = quote?.tax ?? 0,
    discount = quote?.discount ?? coupon.applied?.discount ?? 0,
    shipping = quote?.shipping,
    total = quote?.total ?? Math.max(0, subtotal - discount);
  const completeOrder = (number: string, orderTotal: number, etaDays: number, analytics: ReturnType<typeof analyticsPurchase>) => {
    trackCommerceEvent("purchase", analytics, { dedupeKey: `purchase:${number}` });
    setOrderNumber(number);
    setConfirmedTotal(orderTotal);
    setEstimatedDelivery(
      new Date(Date.now() + etaDays * 86_400_000).toLocaleDateString(
        storefront.locale,
        { day: "numeric", month: "long", year: "numeric" },
      ),
    );
    setPendingPayment(null);
    setPaymentSubmitted(null);
    setPlaced(true);
  };
  const openGateway = async (payment: { externalId: string; clientToken?: string; environment?: "TEST" | "LIVE" }, provider: string) => {
    if (!payment.clientToken) throw new Error("Payment session is unavailable. Please retry.");
    if (provider === "razorpay") {
      const browser = window as Window & { Razorpay?: new (options: {
        key: string; order_id: string; name: string; handler: () => void; modal: { ondismiss: () => void };
      }) => { open: () => void } };
      if (!browser.Razorpay) await new Promise<void>((resolve, reject) => {
        const script = document.createElement("script");
        script.src = "https://checkout.razorpay.com/v1/checkout.js";
        script.onload = () => resolve();
        script.onerror = () => { script.remove(); reject(new Error("Unable to load Razorpay. Please retry.")); };
        document.head.appendChild(script);
      });
      const Razorpay = browser.Razorpay;
      if (!Razorpay) throw new Error("Razorpay is unavailable.");
      return new Promise<void>((resolve, reject) => {
        new Razorpay({
          key: payment.clientToken!, order_id: payment.externalId, name: "pikaanghana",
          handler: () => resolve(),
          modal: { ondismiss: () => reject(new Error("Payment window closed. You can retry this order.")) },
        }).open();
      });
    }
    if (provider !== "cashfree") throw new Error("Unsupported payment method.");
    if (!(window as any).Cashfree) await new Promise<void>((resolve, reject) => {
      const script = document.createElement("script");
      script.src = "https://sdk.cashfree.com/js/v3/cashfree.js";
      script.async = true;
      script.onload = () => resolve();
      script.onerror = () => { script.remove(); reject(new Error("Cashfree checkout could not be loaded")); };
      document.head.appendChild(script);
    });
    const gateway = (window as any).Cashfree({ mode: payment.environment === "LIVE" ? "production" : "sandbox" });
    const result = await gateway.checkout({ paymentSessionId: payment.clientToken, redirectTarget: "_modal" });
    if (result?.error) throw new Error(result.error.message || "Payment was not completed. You can retry safely.");
  };
  const placeOrder = async () => {
    if (coupon.busy || cartUpdating) return;
    if (!acceptedTerms) { toast.error("Accept the store terms and returns policy to continue."); return; }
    if (!validateDeliveryDetails()) {
      setStep(1);
      return;
    }
    setBusy(true);
    try {
      const reviewedTotal = quote?.total;
      const latestQuote = await requestQuote(
        paymentProvider,
        selectedService,
        false,
      );
      if (!latestQuote)
        throw new Error(
          quoteError || "Please refresh the delivery quote before paying",
        );
      if (selectedService && latestQuote.selectedShipping.service !== selectedService) {
        setSelectedService("");
        setStep(2);
        toast.info("The selected service changed. Choose your delivery option again.");
        return;
      }
      if (reviewedTotal !== undefined && Math.abs(reviewedTotal - latestQuote.total) > 0.001) {
        toast.info("Order pricing has changed. Review the updated total and place your order again.");
        return;
      }
      const submittedLines = checkoutLines();
      const consumeCheckout = backorderId ? undefined : cart.prepareCheckout();
      const result = await commerceApi<{ order: AnalyticsOrder & { id: string }; payment: { externalId: string; clientToken?: string; environment?: "TEST" | "LIVE" } | null; paymentAttemptToken:string|null; shipping?: { etaDays: number }; paymentFailure?:{message:string;fallbackOptions:string[]}; manualPayment?: { instructions: string }; localPayment?: { mode: "AUTO" | "MANUAL" } }>(
        "/api/v1/checkout",
        {
          method: "POST",
          headers: { "idempotency-key": backorderId ? `retail-backorder:${backorderId}` : checkoutKey.current },
          body: JSON.stringify({ lines: submittedLines, retailBackorderId: backorderId, postalCode, paymentProvider, shippingService: latestQuote.selectedShipping.service, expectedTotal: latestQuote.total, contact: { ...contact, phone: normalizeMobile(contact.phone) }, shippingAddress: { ...address, line2: deliveryLine2 }, billingAddress: sameBillingAddress ? undefined : billingAddress, couponCode: coupon.applied?.code, giftCardId: paymentProvider === "gift_card" ? giftId : undefined, gstin:gstin||undefined, deliveryInstructions: backorderId ? undefined : workspace.note || undefined, acceptedTerms: "2026-12-07", campaignToken: backorderId ? undefined : readLocalCampaignToken() }),
        },
      );
      // An accepted order consumes only its submitted quantities. Later bag
      // additions and payment confirmation must leave the remaining bag alone.
      void consumeCheckout?.();
      const orderAnalytics = analyticsPurchase(result.order);
      if (!result.localPayment && !backorderId) trackCommerceEvent("add_payment_info", {
        items: orderAnalytics.items,
        currency: orderAnalytics.currency,
        value: orderAnalytics.value,
        payment_type: paymentProvider === "cod" ? "Cash on delivery" : paymentProvider === "manual_bank" ? "Manual bank transfer" : paymentProvider === "gift_card" ? "Gift card" : paymentProvider === "razorpay" ? "Razorpay" : "Cashfree",
      }, { dedupeKey: `payment-info:${result.order.number}` });
      setOrderNumber(result.order.number);
      const etaDays = result.shipping?.etaDays ?? latestQuote.selectedShipping.etaDays;
      if (!backorderId) sessionStorage.removeItem("pikaanghana_commerce_checkout_key");
      const localMethod = simulatedPaymentMethod(paymentProvider);
      if (result.localPayment && localMethod) {
        setTestOrder({ method: localMethod, mode: result.localPayment.mode, id: result.order.id, number: result.order.number, total: result.order.total, etaDays });
        return;
      }
      if (result.manualPayment) {
        setManualPayment({ ...result.manualPayment, number: result.order.number, total: result.order.total });
        return;
      }
      if (result.paymentFailure) {
        const message =
          "The selected payment gateway is temporarily unavailable. Your saved order can be retried safely below.";
        setPendingPayment({
          provider: paymentProvider, analytics: orderAnalytics,
          orderNumber: result.order.number,
          total: result.order.total,
          etaDays,
          message,
          attemptToken: result.paymentAttemptToken!,
        });
        toast.error(message);
        return;
      }
      if (paymentProvider !== "cod" && paymentProvider !== "gift_card") {
        if (!result.payment) {
          setPendingPayment({
            provider: paymentProvider, analytics: orderAnalytics,
            orderNumber: result.order.number,
            total: result.order.total,
            etaDays,
            message:
              "The payment attempt could not be opened. Your order is saved and can be retried safely below.",
            attemptToken: result.paymentAttemptToken!,
          });
          return;
        }
        try {
          await openGateway(result.payment, paymentProvider);
        } catch (error) {
          const message =
            error instanceof Error
              ? error.message
              : "The payment attempt could not be completed.";
          setPendingPayment({
            provider: paymentProvider, analytics: orderAnalytics,
            orderNumber: result.order.number,
            total: result.order.total,
            etaDays,
            message,
            attemptToken: result.paymentAttemptToken!,
          });
          toast.error(message);
          return;
        }
        const submitted = {
          provider: paymentProvider, analytics: orderAnalytics,
          orderNumber: result.order.number,
          total: result.order.total,
          etaDays,
          message:
            "Your payment was submitted and is awaiting secure gateway confirmation.",
          attemptToken: result.paymentAttemptToken!,
        };
        setPaymentSubmitted(submitted);
        await verifySubmittedPayment(submitted);
        return;
      }
      if (purchaseIsConfirmed("cod", result.order.status)) completeOrder(result.order.number, result.order.total, etaDays, orderAnalytics);
    } catch (error) {
      if (error instanceof CommerceApiError && error.code === "CHECKOUT_PRICE_CHANGED")
        await requestQuote(paymentProvider, selectedService, false);
      toast.error(
        error instanceof Error
          ? error.message
          : "Checkout could not be completed",
      );
    } finally {
      setBusy(false);
    }
  };
  const verifySubmittedPayment = async (submitted: PendingPayment) => {
    setBusy(true);
    try {
      const result = await commerceApi<{ status: string; orderStatus: string }>("/api/v1/payments/verify", { method: "POST", body: JSON.stringify({ orderNumber: submitted.orderNumber, provider: submitted.provider, attemptToken: submitted.attemptToken }) });
      if (purchaseIsConfirmed(submitted.provider, result.orderStatus, result.status)) completeOrder(submitted.orderNumber, submitted.total, submitted.etaDays, submitted.analytics);
      else toast.info("Payment is still awaiting confirmation. Please check again shortly.");
    } catch (error) { toast.error(error instanceof Error ? error.message : "Payment verification is temporarily unavailable"); }
    finally { setBusy(false); }
  };
  const retryPayment = async () => {
    if (!pendingPayment) return;
    setBusy(true);
    try {
      const result = await commerceApi<{
        order: { number: string; status: string };
        payment: { externalId: string; clientToken?: string; environment?: "TEST" | "LIVE" };
        paymentAttemptToken: string;
      }>("/api/v1/payments/retry", {
        method: "POST",
        body: JSON.stringify({
          orderNumber: pendingPayment.orderNumber,
          provider: pendingPayment.provider,
          attemptToken: pendingPayment.attemptToken,
        }),
      });
      await openGateway(result.payment, pendingPayment.provider);
      setPendingPayment(null);
      const submitted = {
        ...pendingPayment,
        attemptToken: result.paymentAttemptToken,
        orderNumber: result.order.number,
        message:
          "Your payment was submitted and is awaiting secure gateway confirmation.",
      };
      setPaymentSubmitted(submitted);
      await verifySubmittedPayment(submitted);
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : "The payment retry could not be completed",
      );
    } finally {
      setBusy(false);
    }
  };
  if (testOrder)
    return <StorePage><TestPaymentConfirmation {...testOrder} onPaid={() => {
      setEstimatedDelivery(new Date(Date.now() + testOrder.etaDays * 86_400_000).toLocaleDateString(storefront.locale, { day: "numeric", month: "long", year: "numeric" }));
      setConfirmedTotal(testOrder.total); setOrderNumber(testOrder.number); setTestOrder(undefined); setPlaced(true);
    }} /></StorePage>;
  if (backorderId && !checkoutCount && !placed)
    return <StorePage><main className="confirmation"><div role={backorderError ? "alert" : "status"}><h1>{backorderError || "Loading approved backorder…"}</h1><Link to="/account">Return to My account</Link></div></main></StorePage>;
  if (!placed && !pendingPayment && !paymentSubmitted && !manualPayment && !testOrder && checkoutAvailability !== "ready")
    return (
      <StorePage>
        <main className="confirmation">
          <div role="status">
            <ShoppingBag />
            <h1>{checkoutAvailability === "loading" ? "Checking checkout…" : checkoutAvailability === "error" ? "Checkout could not be loaded." : "Checkout is temporarily unavailable."}</h1>
            <p>{checkoutAvailability === "loading" ? "Checking payment and delivery availability for your order." : checkoutAvailability === "error" ? "Please check your connection and try again. Your bag is unchanged." : "Ordering is temporarily paused while payment or delivery options are unavailable. Your items will stay in your bag."}</p>
            {checkoutAvailability === "error" ? <button type="button" onClick={() => void checkCheckoutAvailability()}>Try again</button> : null}
            {checkoutAvailability !== "loading" ? <Link to="/cart">Return to your bag <ArrowRight /></Link> : null}
          </div>
        </main>
      </StorePage>
    );
  if (placed)
    return (
      <StorePage>
        <main className="confirmation">
          <div>
            <Check />
            <p className="eyebrow">Order confirmed</p>
            <h1>Thank you, {contact.name.split(" ")[0] || "there"}.</h1>
            <p>
              Your order <b>#{orderNumber}</b> has been received. You can follow
              its progress on the order tracking page.
            </p>
            <div>
              <span>
                Order total <b>{money(confirmedTotal)}</b>
              </span>
              {quote?.selectedShipping.pickup ? <span>Store pickup <b>{quote.selectedShipping.pickup.label}</b><small>{quote.selectedShipping.pickup.address} · {quote.selectedShipping.pickup.hours}</small></span> : <span>
                Estimated delivery <b>{estimatedDelivery}</b>
              </span>}
            </div>
            <Link to="/track" search={{ orderNumber }}>
              Track your order <ArrowRight />
            </Link>
            {checkoutProfile.current ? <a href={customerTransactionPath(orderNumber)}>View transaction &amp; invoice</a> : <p>Track your order with your order number and email or phone. <a href="/login">Sign in with your checkout email</a> for invoices and returns.</p>}
          </div>
        </main>
      </StorePage>
    );
  if (paymentSubmitted)
    return (
      <StorePage>
        <main className="confirmation">
          <div>
            <Clock3 />
            <p className="eyebrow">Verification in progress</p>
            <h1>Payment submitted.</h1>
            <p>
              Order <b>#{paymentSubmitted.orderNumber}</b> is saved and the
              payment gateway is confirming the transaction. We will update
              the order as soon as the verified result arrives.
            </p>
            <div>
              <span>
                Submitted amount <b>{money(paymentSubmitted.total)}</b>
              </span>
              <span>
                Status <b>Pending verification</b>
              </span>
            </div>
            <button disabled={busy} onClick={() => void verifySubmittedPayment(paymentSubmitted)}>{busy ? "Verifying…" : "Verify payment status"}</button>
            <Link to="/track" search={{ orderNumber: paymentSubmitted.orderNumber }}>
              Check order status <ArrowRight />
            </Link>
            <a href={customerTransactionPath(paymentSubmitted.orderNumber)}>View transaction details</a>
          </div>
        </main>
      </StorePage>
    );
  if (manualPayment)
    return <StorePage><main className="information-page">
      <h1>Awaiting bank payment</h1>
      <p>Order #{manualPayment.number} · {money(manualPayment.total)}</p>
      <p style={{ whiteSpace: "pre-wrap" }}>{manualPayment.instructions}</p>
      <p>The store verifies the bank credit before preparing the order. Include the order number when contacting the store.</p>
      <Link to="/track" search={{ orderNumber: manualPayment.number }}>Track this order</Link>
    </main></StorePage>;
  if (pendingPayment)
    return (
      <StorePage>
        <main className="confirmation">
          <div>
            <Clock3 />
            <p className="eyebrow">Payment pending</p>
            <h1>Your order is safely saved.</h1>
            <p>
              Order <b>#{pendingPayment.orderNumber}</b> was created, but payment
              has not completed. Retrying below adds a new payment attempt to
              this same order—it does not create a duplicate order.
            </p>
            <p role="alert">{pendingPayment.message}</p>
            <button disabled={busy} onClick={() => void verifySubmittedPayment(pendingPayment)}>Already paid? Verify payment</button>
            <div>
              <span>
                Amount due <b>{money(pendingPayment.total)}</b>
              </span>
              <span>
                Contact <b>{contact.email}</b>
              </span>
            </div>
            <button className="continue" onClick={retryPayment} disabled={busy}>
              {busy ? "Opening secure payment…" : "Retry secure payment"}{" "}
              <LockKeyhole />
            </button>
            <Link to="/track" search={{ orderNumber: pendingPayment.orderNumber }}>
              Track saved order <ArrowRight />
            </Link>
            <a href={customerTransactionPath(pendingPayment.orderNumber)}>View transaction details</a>
          </div>
        </main>
      </StorePage>
    );
  if (!backorderId && !checkoutCount && !cartUpdating && !busy) {
    return <StorePage><main className="information-page">
      <h1>Your bag is empty</h1>
      <Link to="/shop">Continue shopping <ArrowRight /></Link>
    </main></StorePage>;
  }
  if (storefront.requireCheckoutAccount && checkoutProfile.current?.role !== "CUSTOMER") {
    return <StorePage><main className="information-page">
      <h1>Sign in to check out</h1>
      {savedDetailsStatus === "loading" ? <p role="status">Checking your account…</p> : <p><a href="/login">Sign in as a customer</a> to place your order.</p>}
      <Link to="/cart">Return to bag</Link>
    </main></StorePage>;
  }
  return (
    <div className="checkout-shell">
      <header>
        <StoreBrand />
        <span>
          <LockKeyhole /> Secure checkout
        </span>
      </header>
      <main>
        <section>
          {backorderId ? <Link to="/account" className="back-link"><ArrowLeft /> Return to My account</Link> :
            <Link to="/cart" className="back-link"><ArrowLeft /> Return to bag</Link>}
          <div className="checkout-steps">
            {["Contact", "Delivery", "Payment"].map((x, i) => (
              <button
                className={
                  step === i + 1 ? "active" : step > i + 1 ? "done" : ""
                }
                onClick={() => i + 1 < step && setStep(i + 1)}
                disabled={i + 1 > step}
                key={x}
              >
                <i>{step > i + 1 ? <Check /> : i + 1}</i>
                <span>{x}</span>
              </button>
            ))}
          </div>
          {step === 1 && (
            <fieldset className="checkout-form" disabled={savingAddress} style={{ border: 0, margin: 0, minWidth: 0, padding: 0 }}>
              <h1>Delivery details</h1>
              {savedDetailsStatus === "loading" ? <p role="status">Loading your saved details… You can also enter them below.</p> : null}
              {savedDetailsStatus === "error" ? <p role="status">Your saved details could not be loaded. Enter them below or <button type="button" onClick={() => setSavedDetailsAttempt((attempt) => attempt + 1)}>try again</button>.</p> : null}
              {savedDetailsStatus === "ready" && <small>We autofill saved account details. You can edit them for this order.</small>}
              {savedAddresses.length ? <label>
                Delivery address
                <select value={selectedAddressId} onChange={(event) => chooseSavedAddress(event.target.value)} autoComplete="off">
                  <option value="">Enter a different address</option>
                  {savedAddresses.map((item) => <option value={item.id} key={item.id}>{item.label}{item.isDefault ? " (primary)" : ""} — {item.line1}, {item.city} {item.postalCode}</option>)}
                </select>
              </label> : null}
              {selectedAddress && (
                <div className="checkout-address-actions">
                  <button type="button" onClick={() => { chooseSavedAddress(""); streetInput.current?.focus(); }}>Add new address</button>
                  {canSaveAddress && !selectedAddress.isDefault &&
                    <button type="button" onClick={() => void saveDeliveryAddress(selectedAddress)}>Make primary</button>}
                </div>
              )}
              <div className="checkout-pair">
              <label>
                Email address
                <input value={contact.email} onChange={(event) => changeContact("email", event.target.value)} type="email" autoComplete="email" required />
                {savedDetailsStatus === "guest" && <small>We’ll create an account if you’re new. Verify this email at sign-in to see your orders.</small>}
              </label>
              <label>
                Full name
                <input value={contact.name} onChange={(event) => changeContact("name", event.target.value)} autoComplete="name" required />
              </label>
              </div>
              <div className="checkout-pair">
              <label>
                Address
                <input ref={streetInput} maxLength={200} value={address.line1} onChange={(event) => changeAddress("line1", event.target.value)} placeholder="House number and street" autoComplete="address-line1" required />
              </label>
              <label>
                Apartment / suite (optional)
                <input value={address.line2} onChange={(event) => changeAddress("line2", event.target.value)} autoComplete="address-line2" />
              </label>
              </div>
              <div className="three-fields">
                <label>
                  City
                  <input maxLength={100} value={address.city} onChange={(event) => changeAddress("city", event.target.value)} autoComplete="address-level2" required />
                </label>
                <label>
                  State
                  <input maxLength={100} value={address.state} onChange={(event) => changeAddress("state", event.target.value)} autoComplete="address-level1" placeholder="State or union territory" required />
                </label>
                <label>
                  PIN code
                  <input
                    inputMode="numeric"
                    value={postalCode}
                    onChange={(event) => {
                      editedDetails.current.add("postalCode");
                      setSelectedAddressId("");
                      const pin = event.target.value.replace(/\D/g, "").slice(0, 6);
                      setAreaIndex("");
                      postalEdits.current.clear();
                      setPostalCode(pin); setLookupPin(pin);
                    }}
                    maxLength={6}
                    autoComplete="postal-code"
                    pattern="[1-9][0-9]{5}"
                    required
                  />
                </label>
              </div>
              {postalLookup.location?.areas.length ? (
                <label>Postal area (optional)
                  <select value={areaIndex} onChange={event => {
                    const index = event.target.value;
                    setAreaIndex(index);
                    const area = index && postalLookup.location?.areas[Number(index)];
                    if (area) {
                      changeAddress("city", area.district);
                      changeAddress("state", area.state);
                    }
                  }}>
                    <option value="">Select your area</option>
                    {postalLookup.location.areas.map((area, i) => (
                      <option key={i} value={i}>{area.name} — {area.district}</option>
                    ))}
                  </select>
                  <small>Area selection autofills city and state. Both are editable.</small>
                </label>
              ) : <small role="status">{postalLookup.message || "Enter your PIN to autofill city and state."}
                {postalLookup.message && !postalLookup.loading && !postalLookup.location && <button type="button" onClick={postalLookup.retry}>Retry lookup</button>}
              </small>}
              <label>
                Mobile number
                <div className="indian-phone-input"><span>+91</span>
                  <input ref={phoneInput} aria-label="10-digit mobile number" type="tel" inputMode="numeric"
                    autoComplete="tel-national" pattern="[6-9][0-9]{9}" value={contact.phone}
                    aria-invalid={phoneTouched && !validPhone} aria-describedby="delivery-phone-help"
                    onBlur={() => setPhoneTouched(true)}
                    onChange={event => {
                      const raw = event.target.value;
                      const digits = raw.replace(/\D/g, "");
                      const phone = digits.length > 10 && !(digits.length === 12 && digits.startsWith("91"))
                        ? digits : checkoutMobileInput(raw);
                      changeContact("phone", phone);
                      if (phone.length >= 10) setPhoneTouched(true);
                    }} placeholder="9876543210" required />
                </div>
                <small id="delivery-phone-help" aria-live="polite" style={phoneTouched && !validPhone ? { color: "#922c26" } : undefined}>
                  {phoneTouched && !validPhone ? "Enter 10 digits starting with 6, 7, 8 or 9. +91 is already included." : null}
                </small>
              </label>
              {canSaveAddress && !selectedAddress && <>
                <div className="checkout-address-options">
                  <label><input type="checkbox" checked={makePrimary} onChange={event => setMakePrimary(event.target.checked)} /> Make this my primary delivery address</label>
                </div>
                <div className="checkout-address-actions">
                  <button type="button" onClick={() => void saveDeliveryAddress()}>{savingAddress ? "Saving…" : "Save new address"}</button>
                </div>
                <small>Continue without saving to use this address for this order only.</small>
              </>}
              <details className="order-extra"><summary>{gstin || "Add GSTIN for invoice"}</summary><label>GSTIN<input value={gstin} onChange={event=>setGstin(event.target.value.toUpperCase())} maxLength={15} placeholder="22AAAAA0000A1Z5" /></label></details>
              <label className="checkout-billing-checkbox"><input type="checkbox" checked={sameBillingAddress} onChange={event => { editedDetails.current.add("billing"); setSameBillingAddress(event.target.checked); }} /> Billing address is the same as delivery</label>
              {!sameBillingAddress && <fieldset className="checkout-billing">
                <legend>Billing address</legend>
                <label>Street address<input autoComplete="billing address-line1" required maxLength={200} value={billingAddress.line1} onChange={event => setBillingAddress({ ...billingAddress, line1: event.target.value })} /></label>
                <label>Apartment or suite <small>(optional)</small><input autoComplete="billing address-line2" maxLength={200} value={billingAddress.line2} onChange={event => setBillingAddress({ ...billingAddress, line2: event.target.value })} /></label>
                <div className="three-fields">
                  <label>Billing city<input autoComplete="billing address-level2" required maxLength={100} value={billingAddress.city} onChange={event => setBillingAddress({ ...billingAddress, city: event.target.value })} /></label>
                  <label>Billing state<input autoComplete="billing address-level1" required maxLength={100} value={billingAddress.state} onChange={event => setBillingAddress({ ...billingAddress, state: event.target.value })} /></label>
                  <label>Billing PIN code<input autoComplete="billing postal-code" inputMode="numeric" required pattern="[1-9][0-9]{5}" maxLength={6} value={billingAddress.postalCode} onChange={event => setBillingAddress({ ...billingAddress, postalCode: event.target.value.replace(/\D/g, "").slice(0, 6) })} /></label>
                </div>
              </fieldset>}
              <button className="continue purchase-cta" onClick={continueToDelivery} disabled={cartUpdating || quoteBusy || coupon.busy || !checkoutCount}>
                {quoteBusy ? "Checking delivery…" : "Continue to delivery"} <ArrowRight />
              </button>
            </fieldset>
          )}
          {step === 2 && (
            <div className="checkout-form">
              <p className="eyebrow">Step 2 of 3</p>
              <h1>Choose your delivery.</h1>
              {quoteBusy && !quote && <p>Checking delivery services…</p>}
              {quoteError && <p role="alert">{quoteError}</p>}
              {quote?.rates.map((rate) => (
                <label className="delivery-choice" key={rate.service}>
                  <input
                    type="radio"
                    name="delivery"
                    checked={selectedService === rate.service}
                    onChange={() => void chooseDelivery(rate.service)}
                    disabled={quoteBusy}
                  />
                  <Truck />
                  <span>
                    <b>{rate.label}</b>
                    {rate.courier && <small>{rate.courier}</small>}
                    {rate.pickup ? <small>{rate.pickup.address} · {rate.pickup.hours}</small> : <small>
                      {rate.etaDays === 0 ? "Same-day delivery" : <>
                      Estimated in {rate.etaMinDays && rate.etaMinDays !== rate.etaDays ? `${rate.etaMinDays}–${rate.etaDays}` : rate.etaDays}{" "}
                      {rate.etaDays === 1 ? "business day" : "business days"}
                      </>}
                    </small>}
                  </span>
                  <strong>{rate.shipping ? money(rate.shipping) : "Free"}</strong>
                </label>
              ))}
              <button className="continue purchase-cta" onClick={continueToPayment} disabled={cartUpdating || quoteBusy || coupon.busy || !quote || !selectedService}>
                {quoteBusy ? "Updating total…" : "Continue to payment"} <ArrowRight />
              </button>
            </div>
          )}
          {step === 3 && (
            <div className="checkout-form">
              <p className="eyebrow">Step 3 of 3</p>
              <h1>Payment.</h1>
              {quoteError && <p role="alert">{quoteError}</p>}
              <div className="payment-choice">
                <label>
                  <input
                    type="radio"
                    name="pay"
                    checked={Boolean(onlineGateway) && paymentProvider === onlineGateway}
                    onChange={() => void choosePayment(onlineGateway)}
                    disabled={quoteBusy || !onlineGateway}
                  />
                  <span>
                    <b>Cards, UPI & Netbanking</b>
                    <small>{onlineGateway ? `Processed securely by ${onlineGateway === "razorpay" ? "Razorpay" : "Cashfree"}` : "Online payment is currently unavailable."}</small>
                    {onlineGateway && storefront.onlinePaymentDiscountEnabled && storefront.onlinePaymentDiscountValue > 0 && <small className="online-offer-note">Save up to {storefront.onlinePaymentDiscountType === "PERCENTAGE" ? `${storefront.onlinePaymentDiscountValue}%` : money(storefront.onlinePaymentDiscountValue)} on items after coupons when paying online. Minimum ₹1 payable.</small>}
                  </span>
                </label>
                <label>
                  <input
                    type="radio"
                    name="pay"
                    checked={paymentProvider === "cod"}
                    onChange={() => void choosePayment("cod")}
                    disabled={quoteBusy || !codEnabled}
                  />
                  <span>
                    <b>Cash on delivery</b>
                    <small>{codEnabled ? "Pay when your order arrives" : "Cash on delivery is currently unavailable"}</small>
                    {codEnabled && storefront.codFee > 0 && <small>{money(storefront.codFee)} cash-on-delivery fee</small>}
                  </span>
                </label>
                {manualBankEnabled && <label><input type="radio" name="pay" checked={paymentProvider === "manual_bank"} onChange={() => choosePayment("manual_bank")} disabled={quoteBusy} />
                  <span><b>Manual bank transfer</b><small>Local test method. The order stays unpaid until a bank record is verified.</small></span>
                </label>}
                {testPayment?.methods.map(method => <label key={method}><input type="radio" name="pay" checked={paymentProvider === method} onChange={() => void choosePayment(method)} disabled={quoteBusy} />
                  <span><b>{simulatedPaymentMethods[method]}</b><small>Local test payment · {testPayment.mode === "MANUAL" ? "Staff capture" : "Automatic capture"}</small></span>
                </label>)}
              </div>
              {!backorderId && giftCards.length > 0 && <label className="checkout-billing-checkbox"><span>Gift card <select value={paymentProvider === "gift_card" ? giftId : ""} onChange={event => {
                const next = event.target.value;
                setGiftId(next);
                chooseGiftCard(next);
                if (next) choosePayment("gift_card");
                else if (paymentProvider === "gift_card") choosePayment(codEnabled ? "cod" : onlineGateway ? onlineGateway : manualBankEnabled ? "manual_bank" : testPayment?.methods[0] ?? "");
              }}><option value="">Choose a card</option>{giftCards.map(card => <option key={card.id} value={card.id}>Ending {card.suffix} · {money(card.balanceMinor / 100)}</option>)}</select></span></label>}
              <div className="payment-note">
                <ShieldCheck />
                <span>
                  <b>Your payment is protected</b>
                  <small>We never store full card or UPI credentials.</small>
                </span>
              </div>
              <p className="checkout-policy-note">
                No change-of-mind returns, exchanges or refunds. Damaged, defective, wrong, missing or undelivered orders can be reported for review; statutory remedies remain available. Read our <Link to="/shipping-returns">returns and refund policy</Link> before placing your order.
              </p>
              <label className="checkout-billing-checkbox"><input type="checkbox" checked={acceptedTerms} onChange={event => setAcceptedTerms(event.target.checked)} /> <span>I accept the <Link to="/terms">terms and conditions</Link> and <Link to="/shipping-returns">returns and refund policy</Link>.</span></label>
              <button
                className="continue purchase-cta"
                onClick={placeOrder}
                disabled={cartUpdating || busy || quoteBusy || coupon.busy || !acceptedTerms || !quote || !checkoutCount || (paymentProvider === "cod" ? !codEnabled : paymentProvider === "manual_bank" ? !manualBankEnabled : paymentProvider === "gift_card" ? quote.giftCard?.id !== giftId : simulatedPaymentMethod(paymentProvider) ? !testPayment?.methods.some(method => method === paymentProvider) : !onlineGateway)}
              >
                {busy || quoteBusy
                  ? "Confirming current total…"
                  : paymentProvider === "gift_card" ? "Place order with gift card" : (paymentProvider === onlineGateway ? "Pay " : "Place order ") +
                    money(total)}{" "}
                <LockKeyhole />
              </button>
            </div>
          )}
        </section>
        <aside>
          <h2>Your order</h2>
          {backorderId && backorder ? <p>{backorder.quantity} × {backorder.name} · {backorder.title}</p> : cart.lines.map(({ product, entry, variant, unitPrice, index, available, unresolved }) => (
            <div className="checkout-line" key={entry.variantId || index}>
              <div style={{ background: product.tone }}>
                {variant?.image || product.image ? (
                  <img
                    src={variant?.image || product.image}
                    alt={variant?.imageAlt || product.imageAlt || product.name}
                  />
                ) : (
                  product.glyph
                )}
              </div>
              <span>
                <b>{product.name}</b>
                {purchaseLimitLabel(product) && <small>{purchaseLimitLabel(product)}</small>}
                {(product.variants?.length ?? 0) <= 1 && <small>
                  {variant?.title || (variant && Object.values(variant.options).join(" / "))}
                </small>}
              </span>
              <strong>{money(unitPrice * entry.quantity)}</strong>
              {variant && entry.variantId && (product.variants?.length ?? 0) > 1 && (
                <label className="checkout-variant">
                  <span className="sr-only">{Object.keys(variant.options).join(" / ") || "Product option"}</span>
                  <select value={variant.id} aria-label={`Change size or colour for ${product.name}`}
                    disabled={quantityLocked || !workspace.loaded}
                    onChange={event => void workspace.update({
                      action: "replace", variantId: variant.id, nextVariantId: event.target.value, quantity: entry.quantity,
                    })}>
                    {product.variants?.map(option => {
                      const existing = cart.lines.find(line => line.variant?.id === option.id && line.index !== index);
                      const unavailable = option.id !== variant.id &&
                        entry.quantity + (existing?.entry.quantity ?? 0) > variantPurchaseLimit(option);
                      const title = Object.values(option.options).join(" / ") || option.title || option.sku;
                      return <option key={option.id} value={option.id} disabled={unavailable}>
                        {title}{option.price !== variant.price ? ` · ${money(option.price)}` : ""}
                        {unavailable ? " · Unavailable" : existing ? ` · Combine to ${existing.entry.quantity + entry.quantity}` : ""}
                      </option>;
                    })}
                  </select>
                </label>
              )}
              <div className="checkout-quantity" role="group" aria-label={`Quantity for ${product.name} ${variant?.title || ""}`}>
                <button type="button" aria-label={`Decrease ${product.name} quantity`}
                  disabled={quantityLocked || unresolved || entry.quantity <= 1 || !variantPurchaseLimit(variant)}
                  onClick={() => void cart.update(index, entry.quantity - 1)}><Minus size={15} /></button>
                <output aria-live="polite">{entry.quantity}</output>
                <button type="button" aria-label={`Increase ${product.name} quantity`}
                  disabled={quantityLocked || unresolved || entry.quantity >= available}
                  onClick={() => void cart.update(index, entry.quantity + 1)}><Plus size={15} /></button>
              </div>
              <button type="button" className="checkout-remove" disabled={quantityLocked}
                aria-label={`Remove ${product.name} ${variant?.title || ""} from order`}
                onClick={async () => {
                  if (await cart.update(index, 0)) {
                    if (cart.lines.length === 1) coupon.remove();
                    toast.success(`${product.name} removed from your bag`);
                  }
                }}>
                <Trash2 size={15} aria-hidden="true" /> Remove
              </button>
            </div>
          ))}
          <hr />
          <p>
            <span>{storefront.gstPricing === "INCLUSIVE" ? "Subtotal including GST" : "Subtotal before GST"}</span>
            <b>{money(subtotal)}</b>
          </p>
          <p>
            <span>Shipping</span>
            <b>
              {shipping === undefined
                ? "Calculated after address"
                : shipping
                  ? money(shipping)
                  : "Free"}
            </b>
          </p>
          {quote && <p><span>{quote.gst ? "GST added" : "GST"}</span><b>{money(tax)}</b></p>}
          {!!quote?.gst?.includedTaxMinor && <p><span>GST included in prices</span><b>{money(quote.gst.includedTaxMinor / 100)}</b></p>}
          {quote?.gst && <details><summary>GST breakdown</summary>
            {(["cgst", "sgst", "utgst", "igst"] as const).map(key => !!quote.gst?.[key] && <p key={key}><span>{key.toUpperCase()}</span><b>{money(quote.gst[key] / 100)}</b></p>)}
          </details>}
          {quote && Boolean(quote.codFee) && <p><span>Cash on delivery fee</span><b>{money(quote.codFee || 0)}</b></p>}
          {coupon.applied&&<p className="coupon-saving"><span>Coupon {coupon.applied.code}</span><b>−{money(quote?.couponDiscount ?? coupon.applied.discount)}</b></p>}
          {quote?.automaticDiscount && <p className="coupon-saving"><span>{quote.automaticDiscount.label}</span><b>{quote.automaticDiscount.discount > 0 ? `−${money(quote.automaticDiscount.discount)}` : "Free delivery"}</b></p>}
          {quote && quote.onlinePaymentDiscount > 0 && <p className="coupon-saving"><span>Online-payment discount</span><b>−{money(quote.onlinePaymentDiscount)}</b></p>}
          {!backorderId && <>
            <CouponEntry coupon={coupon} />
            <CheckoutCoupons lines={cart.lines} applied={coupon.applied?.code} disabled={quantityLocked}
              apply={code => void coupon.apply(code)} />
          </>}
          <p className="checkout-total">
            <span>Total</span>
            <b>{money(total)}</b>
          </p>
          {quote?.giftCard && <p><span>Gift card ending {quote.giftCard.suffix}</span><b>{money(quote.giftCard.amountMinor / 100)}</b></p>}
        </aside>
      </main>
    </div>
  );
}

const normalizeMobile = (value: string) => { const clean = value.trim().replace(/[\s()-]/g, ""); return /^\d{10}$/.test(clean) ? `+91${clean}` : clean; };
function staffDestination() {
  const target = new URLSearchParams(window.location.search).get("returnTo");
  return target === "/admin/landing-pages" || target === "/admin/settings#find-your-style" ? target : "/admin";
}
function finishCustomerLogin(result: {
  accessToken: string;
  user?: { role: string };
}) {
  if (!result.accessToken)
    throw new Error("The sign-in session could not be created.");
  saveAccessToken(result.accessToken);
  window.location.assign(result.user?.role === "CUSTOMER" ? loginReturnPath(window.location.search) || "/account" : staffDestination());
}

function authErrorMessage(
  error: unknown,
  fallback: string,
): { message: string } {
  if (!(error instanceof CommerceApiError))
    return { message: error instanceof Error ? error.message : fallback };

  switch (error.code) {
    case "INVALID_GOOGLE_TOKEN":
      return {
        message:
          "Google could not verify this sign-in. Choose your Google account and try again.",
      };
    case "GOOGLE_AUTH_UNAVAILABLE":
      return {
        message:
          "Google sign-in is temporarily unavailable. Please try again shortly.",
      };
    case "GOOGLE_AUTH_NOT_CONFIGURED":
      return {
        message:
          "Google sign-in is not configured for this store. Contact the administrator.",
      };
    case "ACCOUNT_DISABLED":
      return {
        message: "This account is disabled. Contact store support for help.",
      };
    case "RATE_LIMITED":
      return {
        message: "Too many attempts. Please wait a minute before trying again.",
      };
    case "VALIDATION_ERROR":
      return {
        message: "Some details are not valid. Review the highlighted fields.",
      };
    default:
      return { message: error.message || fallback };
  }
}

function StaffGoogleLogin() {
  const [googleStatus, setGoogleStatus] = useState<
    "loading" | "ready" | "authenticating" | "unavailable"
  >("loading");
  const [googleMessage, setGoogleMessage] = useState(
    "Preparing secure Google sign-in…",
  );
  const [googleRetryable, setGoogleRetryable] = useState(false);
  const [googleAttempt, setGoogleAttempt] = useState(0);
  const googleSigningIn = useRef(false);

  useEffect(() => {
    let cancelled = false;
    setGoogleStatus("loading");
    setGoogleMessage("Preparing secure Google sign-in…");
    setGoogleRetryable(false);
    prepareFirebaseAuth().then(() => {
      if (cancelled) return;
      setGoogleStatus("ready");
      setGoogleMessage("");
    }).catch((error) => {
      if (cancelled) return;
      setGoogleStatus("unavailable");
      setGoogleMessage(firebaseAuthMessage(error));
      setGoogleRetryable(true);
    });
    return () => { cancelled = true; };
  }, [googleAttempt]);

  const signIn = async () => {
    if (googleSigningIn.current) return;
    googleSigningIn.current = true;
    setGoogleStatus("authenticating");
    setGoogleMessage("Verifying your Google account…");
    try {
      const credential = await firebaseGoogleCredential();
      const result = await commerceApi<{ accessToken: string; user: { role: string } }>("/api/v1/auth/google", {
        method: "POST",
        body: JSON.stringify({ credential }),
      });
      finishCustomerLogin(result);
    } catch (error) {
      const message = error instanceof CommerceApiError ? authErrorMessage(error, "Google sign-in failed.").message : firebaseAuthMessage(error);
      setGoogleStatus("ready");
      setGoogleMessage(message);
      toast.error(message);
    } finally {
      googleSigningIn.current = false;
    }
  };

  return (
    <div className="quick-login">
      <div
        className={`google-login-shell is-${googleStatus}`}
        aria-busy={googleStatus === "loading" || googleStatus === "authenticating"}
      >
        <button
          type="button"
          className="google-login-button"
          disabled={googleStatus !== "ready"}
          aria-describedby={googleMessage ? "google-sign-in-status" : undefined}
          onClick={() => void signIn()}
        >
          <img src="/images/google-g.png" width="20" height="20.4" alt="" aria-hidden="true" />
          <span>Continue with Google</span>
        </button>
      </div>
      {googleMessage && (
        <p
          id="google-sign-in-status"
          className={`auth-provider-note${googleStatus === "ready" || googleStatus === "unavailable" ? " is-error" : ""}`}
          role={googleStatus === "ready" || googleStatus === "unavailable" ? "alert" : "status"}
        >
          {googleMessage}
        </p>
      )}
      {googleRetryable && (
        <button
          type="button"
          className="google-login-retry"
          onClick={() => setGoogleAttempt((current) => current + 1)}
        >
          Retry Google sign-in
        </button>
      )}
    </div>
  );
}

export function LoginPage() {
  const staff = useLocation({ select: location => new URLSearchParams(location.searchStr).get("staff") === "1" });
  const navigate = useNavigate();
  useEffect(() => {
    let cancelled = false;
    loadPortalSession().then((session) => {
      if (cancelled) return;
      const returnPath = session.role === "CUSTOMER" ? loginReturnPath(window.location.search) : staffDestination();
      if (returnPath) window.location.replace(returnPath);
      else void navigate({ to: session.role === "CUSTOMER" ? "/account" : "/admin", replace: true });
    }).catch(reason => {
      if (!cancelled && reason instanceof CommerceApiError && ["STAFF_PASSKEY_REQUIRED", "STAFF_PASSKEY_ENROLLMENT_REQUIRED"].includes(reason.code))
        void navigate({ to: "/admin", replace: true });
    });
    return () => { cancelled = true; };
  }, [navigate]);
  return (
    <StorePage>
      <main className="auth-page">
        <section>
          <p className="eyebrow">Welcome to pikaanghana</p>
          {staff ? <>
            <h1>Staff sign-in</h1>
            <StaffGoogleLogin />
          </> : <>
            <h1>Sign in to your account</h1>
            <p>Use the email address you entered at checkout to see your orders and manage returns.</p>
            <SocialLogin onSignedIn={finishCustomerLogin} />
            <EmailLogin onSignedIn={finishCustomerLogin} />
          </>}
          <LocalPasswordLogin onSignedIn={finishCustomerLogin} />
        </section>
        <aside>
          <span>“</span>
          <blockquote>
            Your wardrobe should feel like you—easy to wear,
            full of character and ready for every kind of day.
          </blockquote>
          <p>pikaanghana promise</p>
        </aside>
      </main>
    </StorePage>
  );
}

export function TrackPage() {
  const location = useLocation();
  const orderNumber = (new URLSearchParams(location.searchStr).get("orderNumber") || "").slice(0, 40);
  return <StorePage><TrackingForm key={orderNumber} initialOrderNumber={orderNumber} /></StorePage>;
}

function TrackingForm({ initialOrderNumber }: { initialOrderNumber: string }) {
  const [order, setOrder] = useState(initialOrderNumber),
    [contact, setContact] = useState(""),
    [tracking, setTracking] = useState<{
      number: string;
      status: string;
      history: OrderHistoryEvent[];
      shipment?: OrderShipmentDetails | null;
      parcels?: OrderShipmentDetails[];
      fulfillment?: FulfillmentTotals;
      estimatedDelivery?: { earliest: string; latest: string } | null;
      pickup?: PickupLocation;
      invoiceId?: string;
      supportOrderId?: string;
    } | null>(null),
    [busy, setBusy] = useState(false),
    [errorMessage, setErrorMessage] = useState("");
  const [accountSignIn, setAccountSignIn] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const track = async (account: boolean) => {
    if (busy || order.trim().length < 3) return;
    setTracking(null); setErrorMessage(""); setAccountSignIn(false); setBusy(true);
    try {
      const orderNumber = order.trim();
      const result = await commerceApi<NonNullable<typeof tracking>>(account ? "/api/v1/account/orders/track" : "/api/v1/orders/track", {
        method: "POST", body: JSON.stringify(account ? { orderNumber } : { orderNumber, contact: contact.trim() }),
      });
      setTracking(result);
    } catch (error) {
      if (account && error instanceof CommerceApiError && error.status === 401) {
        setAccountSignIn(true); setErrorMessage("Sign in to view an order from your account.");
      } else setErrorMessage(error instanceof Error ? error.message : "Order was not found");
    } finally { setBusy(false); }
  };
  const downloadInvoice = async () => {
    if (!tracking?.invoiceId || downloading) return;
    setDownloading(true);
    try {
      await saveCommerceDownload(`/api/v1/orders/${encodeURIComponent(tracking.invoiceId)}/invoice`, `invoice-${tracking.number.replace(/[^A-Za-z0-9_-]/g, "")}.pdf`);
    } catch (reason) { toast.error(reason instanceof Error ? reason.message : "The invoice could not be downloaded."); }
    finally { setDownloading(false); }
  };
  const returnToTracking = `/track?${new URLSearchParams({ orderNumber: order.trim() })}`;
  return (
      <main className="track-page">
        <section>
          <p className="eyebrow">Delivery updates</p>
          <h1>Track your order.</h1>
          <p>
            Enter your order number and email or phone number for the latest
            status.
          </p>
          <form onSubmit={event => { event.preventDefault(); void track(false); }}>
            <label>
              Order number
              <input
                value={order}
                onChange={(event) => { setOrder(event.target.value); setTracking(null); setErrorMessage(""); setAccountSignIn(false); }}
                minLength={3}
                maxLength={40}
                disabled={busy}
                required
              />
            </label>
            <label>
              Email or phone
              <input value={contact} onChange={(event) => { setContact(event.target.value); setTracking(null); setErrorMessage(""); }} minLength={3} maxLength={254} disabled={busy} required />
            </label>
            <button disabled={busy}>
              {busy ? "Checking…" : "Track order"} <ArrowRight />
            </button>
          </form>
          <div className="tracking-account-actions">
            <button type="button" disabled={busy || order.trim().length < 3} onClick={() => void track(true)}>Track from my account</button>
            {accountSignIn && <a href={`/login?${new URLSearchParams({ returnTo: returnToTracking })}`}>Sign in to track this order</a>}
          </div>
          {errorMessage && <p role="alert" className="tracking-form-error">{errorMessage}</p>}
        </section>
        {tracking && (
          <section className="tracking-result" aria-label="Tracking result" aria-live="polite">
            <div>
              <span className={`status ${tracking.status.toLowerCase()}`}>
                {orderStatusText(tracking.status)}
              </span>
              <h2>Order #{tracking.number}</h2>
            </div>
            <OrderTrackingDetails history={tracking.history} shipment={tracking.shipment} parcels={tracking.parcels} fulfillment={tracking.fulfillment} />
            {tracking.pickup && <p><strong>Pickup at {tracking.pickup.label}</strong><br />{tracking.pickup.address}<br />{tracking.pickup.hours}</p>}
            {tracking.estimatedDelivery && <p>Estimated {tracking.pickup ? "pickup" : "delivery"} <time dateTime={tracking.estimatedDelivery.earliest}>{new Date(tracking.estimatedDelivery.earliest).toLocaleDateString("en-IN", { dateStyle: "medium", timeZone: "UTC" })}</time>{tracking.estimatedDelivery.latest !== tracking.estimatedDelivery.earliest && <> to <time dateTime={tracking.estimatedDelivery.latest}>{new Date(tracking.estimatedDelivery.latest).toLocaleDateString("en-IN", { dateStyle: "medium", timeZone: "UTC" })}</time></>}</p>}
            <div className="tracking-account-actions">
              <a href={tracking.supportOrderId ? `/account?${new URLSearchParams({ tab: "Support", orderId: tracking.supportOrderId })}` : "/contact"}>Contact customer support</a>
              {tracking.invoiceId && <button type="button" disabled={downloading} onClick={() => void downloadInvoice()}>{downloading ? "Downloading…" : "Download invoice PDF"}</button>}
            </div>
          </section>
        )}
      </main>
  );
}

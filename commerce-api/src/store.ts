import { validateMediaColour } from "./media-colours.js";
import crypto from "node:crypto";
import { AppError } from "./errors.js";
import { refundMinorUnits, requireRefundAmount } from "./refund-amounts.js";
import { assertOrderTransition } from "./order-state.js";
import type { CampaignAttribution } from "./local-campaigns-contract.js";
import { manualReimbursementSource, newReimbursement, noReimbursementCompletions, noReimbursementCompletionSource, orderReimbursementSummary, reimbursementRecords, validateNoReimbursementCompletion, validateReimbursement, type ManualReimbursementInput, type NoReimbursementCompletionInput } from "./manual-reimbursements.js";
export type StoredUser = {
  id: string;
  name: string;
  email: string | null;
  mobile?: string;
  contactMobile?: string | null;
  contactEmail?: string | null;
  role: string;
  permissions: string[];
  totpSecretEncrypted?: string;
  totpEnabled?: boolean;
  tags?: string[];
  note?: string;
  marketingConsent?: boolean;
  marketingConsentUpdatedAt?: string;
  smsMarketingConsent?: boolean;
  smsMarketingConsentUpdatedAt?: string;
  profileImage?: string | null;
  customerMetafields?: Record<string, string>;
  disabledAt?: string;
  authVersion?: number;
  createdAt?: string;
  updatedAt?: string;
};
export type StoredVariant = {
  id: string;
  sku: string;
  title: string;
  active: boolean;
  price: number;
  mrp: number;
  stock: number;
  reserved: number;
  attributes: Record<string, string>;
  weightGrams: number;
  barcode?: string | null;
  dimensions?: { lengthMm: number; widthMm: number; heightMm: number } | null;
  unitCost?: number | null;
  lowStockAt?: number;
  inventoryVersion?: number;
  inventoryTracked?: boolean;
};
export type StoredProduct = import("./product-presentation-contract.js").ProductPresentationFields & {
  id: string;
  name: string;
  slug: string;
  description: string;
  category: string;
  brand?: string;
  status: "DRAFT" | "ACTIVE" | "ARCHIVED";
  taxRate: number;
  hsnCode?: string;
  specifications: Record<string, string>;
  seoTitle?: string;
  seoDescription?: string;
  media: Array<{ id: string; url: string; alt: string; type: import("./product-presentation-contract.js").ProductAssetKind; position: number; variantId?: string; colour?: string | null }>;
  variants: StoredVariant[];
  createdAt: string;
  updatedAt: string;
};
export type StoredShippingSelection = import("./delivery-service-contract.js").DeliveryRateExtras & {
  provider: string;
  service: string;
  label: string;
  etaDays: number;
  etaMinDays?: number;
  quotedAmount: number;
  chargedAmount: number;
  currency: string;
  quotedAt: string;
};
export type StoredRefund = {
  id: string;
  returnRequestId?: string;
  amount: number;
  status: "PENDING" | "SUCCEEDED" | "FAILED";
  reason: string;
  externalId?: string;
  idempotencyKey: string;
  createdAt: string;
};
export type StoredShipment = {
  id: string;
  provider: string;
  externalId?: string;
  awb?: string;
  courier?: string;
  trackingUrl?: string;
  status: string;
  createdAt: string;
  codExpectedMinor?: number;
  items?: Array<{ orderItemId: string; name: string; sku: string; quantity: number }>;
  events: Array<{
    status: string;
    location?: string;
    occurredAt: string;
  }>;
};
export type StoredPayment = {
  id?: string;
  externalId?: string;
  clientToken?: string;
  provider?: string;
  status?: string;
  gatewayTransactionId?: string;
  amount?: number;
  currency?: string;
  refundedAmount?: number;
  refunds?: StoredRefund[];
  lastError?: { code?: string; description?: string };
};
export type StoredOrder = {
  id: string;
  number: string;
  userId?: string;
  couponCode?: string;
  status: string;
  workspace?: import("./order-workspace.js").OrderWorkspace;
  lines: Array<{
    orderItemId?: string;
    variantId: string;
    name: string;
    sku: string;
    quantity: number;
    unitPrice: number;
    tax: number;
    inventoryTracked?: boolean;
  }>;
  subtotal: number;
  tax: number;
  shipping: number;
  discount: number;
  total: number;
  idempotencyKey: string;
  trackingVerificationHash?: string;
  shippingSelection?: StoredShippingSelection;
  shipment?: StoredShipment;
  parcels?: StoredShipment[];
  invoiceSnapshot?: {
    campaign?: CampaignAttribution;
    redacted?: boolean;
    returnRequestWindowDays?: number;
    contact?: { name?: string; email?: string; phone?: string };
    shipping?: {
      line1?: string;
      line2?: string;
      city?: string;
      state?: string;
      postalCode?: string;
      country?: string;
    };
    billing?: {
      line1?: string;
      line2?: string;
      city?: string;
      state?: string;
      postalCode?: string;
      country?: string;
    };
    gstin?: string;
    gst?: import("./gst-contract.js").GstSnapshot;
    invoiceIdentity?: import("./gst-contract.js").FiscalIdentity;
    deliveryInstructions?: string;
    termsAccepted?: { version: string; at: string };
    paymentMethod?: string;
    giftCard?: { id: string; suffix: string; amountMinor: number };
    codFee?: number;
    codConfirmationRequired?: boolean;
    codConfirmation?: { at: string; method: string };
    manualPaymentInstructions?: string;
    shippingWeightGrams?: number;
    discounts?: { coupon: number; couponFreeShipping?: boolean; couponCombinesWithOnlineOffer?: boolean; onlinePayment: number; onlineOffer?: { type: "PERCENTAGE" | "FIXED_AMOUNT"; value: number }; automatic?: import("./automatic-discounts.js").AutomaticDiscount | null; automaticShippingBasis?: number };
    shippingSelection?: StoredShippingSelection;
    manualReimbursement?: ReturnType<typeof orderReimbursementSummary>;
  };
  payment?: StoredPayment | null;
  inventoryState?: "RESERVED" | "COMMITTED" | "RELEASED";
  history: Array<{
    from?: string;
    to: string;
    at: string;
    actor?: string;
    source?: string;
    metadata?: Record<string, unknown>;
  }>;
  createdAt: string;
};
export type StoredIntegration = {
  id: string;
  kind: string;
  provider: string;
  enabled: boolean;
  priority: number;
  environment: string;
  encryptedCredentials: string;
  publicConfig: Record<string, unknown>;
  updatedAt: string;
};
export type StoredCoupon = {
  code: string;
  type: "PERCENTAGE" | "FIXED_AMOUNT" | "FREE_SHIPPING" | "BUY_X_GET_Y";
  value: number;
  minimumSpend: number;
  minimumQuantity?: number;
  maximumDiscount?: number;
  startsAt: number;
  endsAt: number;
  enabled: boolean;
  usageLimit?: number;
  perUserLimit: number;
  used: number;
  appliesTo?: "ALL_PRODUCTS" | "SELECTED_PRODUCTS" | "SELECTED_COLLECTIONS";
  productIds?: string[];
  collectionIds?: string[];
  customerIds?: string[];
  customerTags?: string[];
  firstOrderOnly?: boolean;
  combinesWithOnlineOffer?: boolean;
  buyQuantity?: number;
  rewardQuantity?: number;
  rewardCycleLimit?: number;
};
export class CommerceStore {
  users = new Map<string, StoredUser>();
  products = new Map<string, StoredProduct>();
  orders = new Map<string, StoredOrder>();
  integrations = new Map<string, StoredIntegration>();
  webhookIds = new Set<string>();
  sessions = new Map<string, { userId: string; expiresAt: number; familyId?: string; device?: string }>();
  auditLogs: Array<Record<string, unknown>> = [];
  carts = new Map<string, Map<string, number>>();
  wishlists = new Map<string, Set<string>>();
  coupons = new Map<string, StoredCoupon>();
  returns = new Map<
    string,
    {
      id: string;
      orderId: string;
      userId?: string;
      reason: string;
      reasonCode?: string | null;
      reasonLabel?: string | null;
      notes?: string;
      status: string;
      createdAt: string;
      updatedAt?: string;
      items?: Array<{
        id: string;
        orderItemId?: string;
        variantId: string;
        name: string;
        sku: string;
        quantity: number;
        condition?: string;
      }>;
    }
  >();
  addresses = new Map<string, Array<Record<string, unknown>>>();
  supportTickets = new Map<string, { id: string; number: string; userId?: string; subject: string; priority: string; status: string; createdAt: string; updatedAt?: string; messages: Array<{ id: string; authorId?: string; body: string; internal: boolean; createdAt: string }> }>();
  inventoryMovements = new Map<
    string,
    Array<{
      id: string;
      variantId: string;
      quantity: number;
      reason: string;
      referenceId: string;
      actorId: string;
      createdAt: string;
    }>
  >();
  findUser(email: string | null) {
    if (!email) return undefined;
    return [...this.users.values()].find(
      (x) => x.email?.toLowerCase() === email.toLowerCase(),
    );
  }
  findUserByMobile(mobile:string){return [...this.users.values()].find(user=>user.mobile===mobile)}
  createUser<T extends Omit<StoredUser, "id">>(input: T) {
    if (this.findUser(input.email))
      throw new AppError(
        409,
        "EMAIL_EXISTS",
        "An account already exists for this email",
      );
    if (input.mobile && this.findUserByMobile(input.mobile))
      throw new AppError(409, "MOBILE_EXISTS", "An account already exists for this mobile number");
    const now = new Date().toISOString();
    const user: StoredUser & Pick<T, "email"> = {
      ...input,
      tags: input.tags || [],
      marketingConsent: input.marketingConsent || false,
      createdAt: input.createdAt || now,
      updatedAt: input.updatedAt || now,
      id: crypto.randomUUID(),
    };
    this.users.set(user.id, user);
    return user;
  }
  listProducts() {
    return [...this.products.values()];
  }
  getProduct(id: string) {
    const product = this.products.get(id);
    if (!product)
      throw new AppError(404, "PRODUCT_NOT_FOUND", "Product not found");
    return product;
  }
  saveProduct(
    input: Omit<StoredProduct, "id" | "createdAt" | "updatedAt">,
    id?: string,
  ) {
    const variantIds = new Set<string>();
    const skus = new Set<string>();
    const barcodes = new Set<string>();
    for (const variant of input.variants) {
      const normalizedSku = variant.sku.trim().toLowerCase();
      if (variantIds.has(variant.id) || skus.has(normalizedSku))
        throw new AppError(
          409,
          "DUPLICATE_VARIANT",
          "Each product variant must have a unique id and SKU",
        );
      variantIds.add(variant.id);
      skus.add(normalizedSku);
      if (variant.barcode) {
        const barcode = variant.barcode.toLowerCase();
        if (barcodes.has(barcode) || [...this.products.values()].some(product => product.id !== id && product.variants.some(candidate => candidate.barcode?.toLowerCase() === barcode)))
          throw new AppError(409, "BARCODE_EXISTS", "Each variant barcode must be unique");
        barcodes.add(barcode);
      }
      const idOwner = [...this.products.values()].find(
        (product) =>
          product.id !== id &&
          product.variants.some((candidate) => candidate.id === variant.id),
      );
      if (idOwner)
        throw new AppError(
          409,
          "VARIANT_ID_EXISTS",
          "A product variant with this id already exists",
        );
      const owner = [...this.products.values()].find(
        (product) =>
          product.id !== id &&
          product.variants.some(
            (candidate) => candidate.sku.trim().toLowerCase() === normalizedSku,
          ),
      );
      if (owner)
        throw new AppError(
          409,
          "SKU_EXISTS",
          `SKU ${variant.sku} is already assigned to another product`,
        );
    }
    const mediaIds = new Set<string>();
    for (const media of input.media) {
      validateMediaColour(input.variants, media);
      if (mediaIds.has(media.id))
        throw new AppError(
          409,
          "DUPLICATE_MEDIA",
          "Each product media record must have a unique id",
        );
      mediaIds.add(media.id);
      if (
        media.variantId &&
        !input.variants.some((variant) => variant.id === media.variantId)
      )
        throw new AppError(
          400,
          "MEDIA_VARIANT_INVALID",
          "Product media can only be assigned to a variant in this product",
        );
      const mediaOwner = [...this.products.values()].find(
        (product) =>
          product.id !== id &&
          product.media.some((candidate) => candidate.id === media.id),
      );
      if (mediaOwner)
        throw new AppError(
          409,
          "MEDIA_ID_EXISTS",
          "A product media record with this id already exists",
        );
    }
    if (
      [...this.products.values()].some(
        (x) => x.slug === input.slug && x.id !== id,
      )
    )
      throw new AppError(409, "SLUG_EXISTS", "Product slug already exists");
    const old = id ? this.products.get(id) : undefined,
      now = new Date().toISOString();
    const product = {
      ...input,
      id: id || crypto.randomUUID(),
      createdAt: old?.createdAt || now,
      updatedAt: now,
    };
    this.products.set(product.id, product);
    return product;
  }
  deleteProduct(id: string) {
    const p = this.getProduct(id);
    this.products.set(id, {
      ...p,
      status: "ARCHIVED",
      updatedAt: new Date().toISOString(),
    });
    return this.products.get(id)!;
  }
  findOrderByKey(keyPrefix: string) {
    return [...this.orders.values()].find((x) => x.idempotencyKey.startsWith(`${keyPrefix}.`));
  }
  createOrder(
    order: Omit<StoredOrder, "id" | "number" | "createdAt" | "history">,
    prefix = "PG",
  ) {
    const createdAt = new Date().toISOString(), id = crypto.randomUUID();
    const result = {
      ...order,
      id,
      number: `${prefix}-${id.replaceAll("-", "").slice(0, 20).toUpperCase()}`,
      createdAt,
      history: [{ to: order.status, at: createdAt }],
    };
    this.orders.set(result.id, result);
    return result;
  }
  transitionOrder(id: string, to: string, actor?: string, source = "ADMIN") {
    const order = this.orders.get(id);
    if (!order) throw new AppError(404, "ORDER_NOT_FOUND", "Order not found");
    if (order.status === to) return order;
    assertOrderTransition(order.status, to);
    const from = order.status;
    if (to === "PAID") this.commitOrderInventory(order);
    else if (to === "CANCELLED") this.cancelOrderInventory(order);
    else if (to === "FAILED") this.releaseOrderInventory(order);
    else if (from === "FAILED" && to === "PAYMENT_PENDING")
      this.reserveOrderInventory(order);
    const receivedReturn =
      from === "RETURN_APPROVED" && to === "RETURNED"
        ? [...this.returns.values()].find(
            (item) => item.orderId === id && item.status === "APPROVED",
          )
        : undefined;
    if (from === "RETURN_APPROVED" && to === "RETURNED" && !receivedReturn)
      throw new AppError(
        409,
        "RETURN_REQUEST_MISSING",
        "An approved return request is required before receiving a return",
      );
    const changedAt = new Date().toISOString();
    order.status = to;
    if (order.shipment?.provider === "manual" && ["SHIPPED", "OUT_FOR_DELIVERY", "DELIVERED", "CANCELLED", "RETURNED"].includes(to)) {
      order.shipment.status = to;
      order.shipment.events.push({ status: to, occurredAt: changedAt });
    }
    if (receivedReturn) {
      receivedReturn.status = "RECEIVED";
      receivedReturn.updatedAt = changedAt;
    }
    order.history.push({
      from,
      to,
      at: changedAt,
      actor,
      source,
    });
    this.auditLogs.push({
      id: crypto.randomUUID(),
      action: "order.status_changed",
      resource: "order",
      resourceId: id,
      actor,
      source,
      before: { status: from },
      after: { status: to },
      createdAt: changedAt,
    });
    return order;
  }
  private orderInventoryLines(order: StoredOrder) {
    return order.lines.filter(line => line.inventoryTracked !== false);
  }
  reserveOrderInventory(order: StoredOrder) {
    if (order.inventoryState === "RESERVED" || order.inventoryState === "COMMITTED") return;
    this.reserveMany(this.orderInventoryLines(order));
    order.inventoryState = "RESERVED";
  }
  releaseOrderInventory(order: StoredOrder) {
    if (order.inventoryState !== "RESERVED") return;
    this.releaseMany(this.orderInventoryLines(order));
    order.inventoryState = "RELEASED";
  }
  commitOrderInventory(order: StoredOrder) {
    if (order.inventoryState !== "RESERVED") return;
    const totals = new Map<string, number>();
    for (const line of this.orderInventoryLines(order))
      totals.set(line.variantId, (totals.get(line.variantId) || 0) + line.quantity);
    const resolved = [...totals].map(([variantId, quantity]) => ({
      ...this.getVariant(variantId),
      quantity,
    }));
    for (const { variant, quantity } of resolved)
      if (variant.reserved < quantity || variant.stock < quantity)
        throw new AppError(409, "INVENTORY_RESERVATION_MISSING", `Reserved stock is unavailable for ${variant.sku}`);
    for (const { variant, quantity } of resolved) {
      variant.reserved -= quantity;
      variant.stock -= quantity;
    }
    order.inventoryState = "COMMITTED";
  }
  cancelOrderInventory(order: StoredOrder) {
    if (order.inventoryState === "RESERVED") {
      this.releaseOrderInventory(order);
      return;
    }
    if (order.inventoryState !== "COMMITTED") return;
    const totals = new Map<string, number>();
    for (const line of this.orderInventoryLines(order))
      totals.set(line.variantId, (totals.get(line.variantId) || 0) + line.quantity);
    for (const [variantId, quantity] of totals)
      this.getVariant(variantId).variant.stock += quantity;
    order.inventoryState = "RELEASED";
  }
  recordManualReimbursement(returnId: string, input: ManualReimbursementInput, key: string, actorId: string) {
    const request = this.returns.get(returnId);
    if (!request) throw new AppError(404, "RETURN_NOT_FOUND", "Return request not found");
    const order = this.orders.get(request.orderId);
    if (!order) throw new AppError(404, "ORDER_NOT_FOUND", "Order not found");
    const records = reimbursementRecords(order.history);
    const decision = validateReimbursement(order, request, records, newReimbursement(order.id, request.id, key, input, actorId));
    if (decision.duplicate) return { duplicate: true, orderId: order.id };
    const before = order.status;
    if (decision.returnComplete) { request.status = "REFUNDED"; request.updatedAt = decision.record.recordedAt; }
    if (decision.orderComplete) order.status = "REFUNDED";
    order.invoiceSnapshot = { ...order.invoiceSnapshot, manualReimbursement: orderReimbursementSummary(order.total, [...records, decision.record]) };
    order.history.push({ from: before, to: order.status, source: manualReimbursementSource, at: decision.record.recordedAt, actor: actorId, metadata: { ...decision.record } });
    this.auditLogs.push({ id: crypto.randomUUID(), actor: actorId, action: "return.manual_reimbursement_recorded", resource: "return_request", resourceId: request.id,
      after: { recordId: decision.record.id, amount: input.amount, currency: "INR", reference: input.reference, reason: input.reason, confirmedReimbursed: true }, createdAt: decision.record.recordedAt });
    return { duplicate: false, orderId: order.id };
  }
  completeReturnWithoutReimbursement(returnId: string, input: NoReimbursementCompletionInput, key: string, actorId: string) {
    const request = this.returns.get(returnId);
    if (!request) throw new AppError(404, "RETURN_NOT_FOUND", "Return request not found");
    const order = this.orders.get(request.orderId);
    if (!order) throw new AppError(404, "ORDER_NOT_FOUND", "Order not found");
    const decision = validateNoReimbursementCompletion(order, request, reimbursementRecords(order.history), noReimbursementCompletions(order.history), input, key, actorId);
    if (decision.duplicate) return { duplicate: true, orderId: order.id };
    request.status = "COMPLETED"; request.updatedAt = decision.record.recordedAt;
    order.history.push({ from: order.status, to: order.status, source: noReimbursementCompletionSource, at: decision.record.recordedAt, actor: actorId, metadata: { ...decision.record } });
    this.auditLogs.push({ id: crypto.randomUUID(), actor: actorId, action: "return.completed_no_reimbursement", resource: "return_request", resourceId: request.id,
      after: { recordId: decision.record.id, reason: input.reason, confirmedNoReimbursementDue: true }, createdAt: decision.record.recordedAt });
    return { duplicate: false, orderId: order.id };
  }
  beginRefund(
    orderId: string,
    amount: number,
    idempotencyKey: string,
    reason: string,
    actor?: string,
    requestedReturnId?: string,
  ) {
    const amountMinor = requireRefundAmount(amount);
    amount = amountMinor / 100;
    const order = this.orders.get(orderId);
    if (!order) throw new AppError(404, "ORDER_NOT_FOUND", "Order not found");
    const payment = order.payment;
    if (!payment?.externalId)
      throw new AppError(
        409,
        "PAYMENT_NOT_REFUNDABLE",
        "No captured provider payment is available for refund",
      );
    payment.refunds ||= [];
    const existing = payment.refunds.find(
      (refund) => refund.idempotencyKey === idempotencyKey,
    );
    if (existing) {
      if (
        existing.amount !== amount ||
        existing.reason !== reason ||
        (requestedReturnId !== undefined &&
          existing.returnRequestId !== requestedReturnId)
      )
        throw new AppError(
          409,
          "IDEMPOTENCY_CONFLICT",
          "This idempotency key was already used for a different refund request",
        );
      if (existing.status === "SUCCEEDED")
        return {
          duplicate: true,
          process: false,
          refund: existing,
          provider: payment.provider || "development",
          externalId: payment.externalId,
        };
      if (existing.status === "PENDING") {
        if (existing.returnRequestId && order.status === "RETURNED")
          this.transitionOrder(order.id, "REFUND_PENDING", actor, "REFUND");
        return {
          duplicate: true,
          process: true,
          refund: existing,
          provider: payment.provider || "development",
          externalId: payment.externalId,
        };
      }
    }
    const linkedReturn = existing?.returnRequestId
      ? this.returns.get(existing.returnRequestId)
      : requestedReturnId
        ? this.returns.get(requestedReturnId)
      : [...this.returns.values()].find(
          (item) => item.orderId === orderId && item.status === "RECEIVED",
        );
    if (
      requestedReturnId &&
      (!linkedReturn ||
        linkedReturn.orderId !== orderId ||
        linkedReturn.status !== "RECEIVED")
    )
      throw new AppError(
        409,
        "RETURN_NOT_RECEIVED",
        "The selected return is not received and ready for refund",
      );
    if (
      !linkedReturn &&
      [...this.returns.values()].some(
        (item) => item.orderId === orderId && item.status === "APPROVED",
      )
    )
      throw new AppError(
        409,
        "RETURN_NOT_RECEIVED",
        "Mark the approved return as received before starting its refund",
      );
    if (!["CAPTURED", "PARTIALLY_REFUNDED"].includes(payment.status || ""))
      throw new AppError(
        409,
        "PAYMENT_NOT_REFUNDABLE",
        "No captured provider payment is available for refund",
      );
    const capturedAmount = payment.amount ?? order.total;
    const committed = payment.refunds
      .filter((refund) => ["PENDING", "SUCCEEDED"].includes(refund.status))
      .reduce((sum, refund) => sum + refundMinorUnits(refund.amount), 0);
    if (amountMinor > refundMinorUnits(capturedAmount) - committed)
      throw new AppError(
        422,
        "REFUND_AMOUNT_INVALID",
        "Refund exceeds the remaining captured amount",
      );
    const refund: StoredRefund = existing || {
      id: crypto.randomUUID(),
      returnRequestId: linkedReturn?.id,
      amount,
      status: "PENDING",
      reason,
      idempotencyKey,
      createdAt: new Date().toISOString(),
    };
    if (existing) {
      existing.status = "PENDING";
      existing.returnRequestId ||= linkedReturn?.id;
    }
    else payment.refunds.push(refund);
    if (refund.returnRequestId && order.status === "RETURNED")
      this.transitionOrder(order.id, "REFUND_PENDING", actor, "REFUND");
    return {
      duplicate: Boolean(existing),
      process: true,
      refund,
      provider: payment.provider || "development",
      externalId: payment.externalId,
    };
  }
  completeRefund(
    orderId: string,
    refundId: string,
    externalId: string,
    actor?: string,
  ) {
    const order = this.orders.get(orderId);
    const payment = order?.payment;
    const refund = payment?.refunds?.find((item) => item.id === refundId);
    if (!order || !payment || !refund)
      throw new AppError(404, "REFUND_NOT_FOUND", "Refund was not found");
    if (refund.status === "SUCCEEDED") {
      if (refund.externalId && refund.externalId !== externalId)
        throw new AppError(
          409,
          "REFUND_REFERENCE_CONFLICT",
          "Refund was already completed with another provider reference",
        );
      return refund;
    }
    refund.externalId = externalId;
    refund.status = "SUCCEEDED";
    const capturedAmount = payment.amount ?? order.total;
    const refundedMinor = (payment.refunds || [])
      .filter((item) => item.status === "SUCCEEDED")
      .reduce((sum, item) => sum + refundMinorUnits(item.amount), 0);
    payment.refundedAmount = Math.min(refundMinorUnits(capturedAmount), refundedMinor) / 100;
    payment.status =
      payment.refundedAmount >= capturedAmount
        ? "REFUNDED"
        : "PARTIALLY_REFUNDED";
    if (refund.returnRequestId) {
      const linkedReturn = this.returns.get(refund.returnRequestId);
      if (linkedReturn) {
        linkedReturn.status = "REFUNDED";
        linkedReturn.updatedAt = new Date().toISOString();
      }
    }
    this.reconcileRefundOrder(order, refund, actor);
    this.auditLogs.unshift({
      id: crypto.randomUUID(),
      action: "payment.refunded",
      resource: "refund",
      resourceId: refund.id,
      actor,
      after: {
        amount: refund.amount,
        reason: refund.reason,
        externalId,
        paymentStatus: payment.status,
      },
      createdAt: new Date().toISOString(),
    });
    return refund;
  }
  failRefund(orderId: string, refundId: string) {
    const order = this.orders.get(orderId);
    const refund = order?.payment?.refunds?.find((item) => item.id === refundId);
    if (refund?.status === "PENDING") {
      refund.status = "FAILED";
      if (order) this.reconcileRefundOrder(order, refund);
    }
  }
  private reconcileRefundOrder(order: StoredOrder, refund: StoredRefund, actor?: string) {
    const refunds = order.payment?.refunds || [];
    const returnedFlow = Boolean(refund.returnRequestId) || refunds.some(item => item.returnRequestId);
    if (!returnedFlow || !["RETURNED", "REFUND_PENDING", "REFUNDED"].includes(order.status)) return;
    const next = refunds.some(item => item.status === "PENDING") ? "REFUND_PENDING" : order.payment?.status === "REFUNDED" ? "REFUNDED" : "RETURNED";
    if (next === order.status) return;
    if (order.status === "RETURNED" && next === "REFUNDED") {
      this.transitionOrder(order.id, "REFUND_PENDING", actor, "REFUND");
    }
    this.transitionOrder(order.id, next, actor, "REFUND");
  }
  reserveMany(lines: Array<{ variantId: string; quantity: number; inventoryTracked?: boolean }>) {
    const totals = new Map<string, number>();
    for (const line of lines.filter(line => line.inventoryTracked !== false))
      totals.set(
        line.variantId,
        (totals.get(line.variantId) || 0) + line.quantity,
      );
    const resolved = [...totals].map(([variantId, quantity]) => ({
      ...this.getVariant(variantId),
      quantity,
    }));
    for (const { variant, quantity } of resolved)
      if (variant.stock - variant.reserved < quantity)
        throw new AppError(
          409,
          "INSUFFICIENT_STOCK",
          `Insufficient stock for ${variant.sku}`,
        );
    for (const { variant, quantity } of resolved) variant.reserved += quantity;
  }
  releaseMany(lines: Array<{ variantId: string; quantity: number; inventoryTracked?: boolean }>) {
    const totals = new Map<string, number>();
    for (const line of lines.filter(line => line.inventoryTracked !== false))
      totals.set(
        line.variantId,
        (totals.get(line.variantId) || 0) + line.quantity,
      );
    for (const [variantId, quantity] of totals) {
      const { variant } = this.getVariant(variantId);
      variant.reserved = Math.max(0, variant.reserved - quantity);
    }
  }
  getVariant(id: string) {
    for (const product of this.products.values()) {
      const variant = product.variants.find((x) => x.id === id);
      if (variant) return { product, variant };
    }
    throw new AppError(404, "VARIANT_NOT_FOUND", "Product variant not found");
  }
  adjustInventory(
    variantId: string,
    quantity: number,
    reason: string,
    referenceId: string,
    actorId: string,
  ) {
    for (const movements of this.inventoryMovements.values()) {
      const duplicate = movements.find(
        (movement) => movement.referenceId === referenceId,
      );
      if (!duplicate) continue;
      if (
        duplicate.variantId !== variantId ||
        duplicate.quantity !== quantity ||
        duplicate.reason !== reason
      )
        throw new AppError(
          409,
          "IDEMPOTENCY_CONFLICT",
          "This idempotency key was already used for another inventory adjustment",
        );
      const { variant } = this.getVariant(variantId);
      return { variant, movement: duplicate, replayed: true };
    }
    const { variant } = this.getVariant(variantId);
    if (variant.stock + quantity < variant.reserved)
      throw new AppError(
        409,
        "INVENTORY_ADJUSTMENT_INVALID",
        "Adjustment would reduce stock below reserved quantity",
      );
    variant.stock += quantity;
    const movement = {
      id: crypto.randomUUID(),
      variantId,
      quantity,
      reason,
      referenceId,
      actorId,
      createdAt: new Date().toISOString(),
    };
    const movements = this.inventoryMovements.get(variantId) || [];
    movements.unshift(movement);
    this.inventoryMovements.set(variantId, movements);
    this.auditLogs.unshift({
      id: crypto.randomUUID(),
      userId: actorId,
      action: "inventory.adjusted",
      resource: "variant",
      resourceId: variantId,
      after: { onHand: variant.stock, quantity, reason, referenceId },
      createdAt: movement.createdAt,
    });
    return { variant, movement, replayed: false };
  }
}
export function seedStore(store: CommerceStore) {
  if (store.products.size) return;
  const now = new Date().toISOString();
  store.coupons.set("WELCOME10", {
    code: "WELCOME10",
    type: "PERCENTAGE",
    value: 10,
    minimumSpend: 1000,
    maximumDiscount: 1500,
    startsAt: Date.now() - 86_400_000,
    endsAt: Date.now() + 30 * 86_400_000,
    enabled: true,
    usageLimit: 1000,
    perUserLimit: 1,
    used: 0,
  });
  const definitions: Array<{name: string; slug: string; category: string; price: number; colors: string[]; sizes: string[]; style: string; material: string; fit: string; care: string}> = [
  {
    "name": "Rose Cotton Kurta Set",
    "slug": "rose-cotton-kurta-set",
    "category": "Kurtas & Sets",
    "price": 1499,
    "colors": [
      "Rose",
      "Ivory"
    ],
    "style": "kurta",
    "material": "Cotton",
    "fit": "Relaxed",
    "care": "Gentle cold wash; dry in shade",
    "sizes": [
      "XS",
      "S",
      "M",
      "L",
      "XL"
    ]
  },
  {
    "name": "Indigo Everyday Kurta",
    "slug": "indigo-everyday-kurta",
    "category": "Kurtas & Sets",
    "price": 899,
    "colors": [
      "Indigo",
      "Ivory"
    ],
    "style": "kurta",
    "material": "Cotton",
    "fit": "Straight",
    "care": "Gentle cold wash; wash dark colours separately",
    "sizes": [
      "XS",
      "S",
      "M",
      "L",
      "XL"
    ]
  },
  {
    "name": "Sage Midi Dress",
    "slug": "sage-midi-dress",
    "category": "Dresses",
    "price": 1299,
    "colors": [
      "Sage",
      "Black"
    ],
    "style": "dress",
    "material": "Cotton blend",
    "fit": "Relaxed midi",
    "care": "Gentle cold wash; dry in shade",
    "sizes": [
      "XS",
      "S",
      "M",
      "L",
      "XL"
    ]
  },
  {
    "name": "Blush Wrap Dress",
    "slug": "blush-wrap-dress",
    "category": "Dresses",
    "price": 1599,
    "colors": [
      "Blush",
      "Ink"
    ],
    "style": "wrap",
    "material": "Viscose blend",
    "fit": "Wrap silhouette",
    "care": "Gentle cold wash; reshape while damp",
    "sizes": [
      "XS",
      "S",
      "M",
      "L",
      "XL"
    ]
  },
  {
    "name": "Sand Linen Co-ord Set",
    "slug": "sand-linen-co-ord-set",
    "category": "Co-ords",
    "price": 1899,
    "colors": [
      "Sand",
      "Olive"
    ],
    "style": "coord",
    "material": "Linen blend",
    "fit": "Relaxed two-piece",
    "care": "Gentle cold wash; warm iron",
    "sizes": [
      "XS",
      "S",
      "M",
      "L",
      "XL"
    ]
  },
  {
    "name": "Plum Relaxed Co-ord Set",
    "slug": "plum-relaxed-co-ord-set",
    "category": "Co-ords",
    "price": 1699,
    "colors": [
      "Plum",
      "Black"
    ],
    "style": "coord",
    "material": "Cotton blend",
    "fit": "Relaxed two-piece",
    "care": "Gentle cold wash; dry in shade",
    "sizes": [
      "XS",
      "S",
      "M",
      "L",
      "XL"
    ]
  },
  {
    "name": "Ivory Cotton Saree",
    "slug": "ivory-cotton-saree",
    "category": "Sarees",
    "price": 1199,
    "colors": [
      "Ivory"
    ],
    "style": "saree",
    "material": "Cotton",
    "fit": "One size \u00b7 sample length 5.5 m",
    "care": "Gentle hand wash separately",
    "sizes": [
      "One size"
    ]
  },
  {
    "name": "Rose Festive Saree",
    "slug": "rose-festive-saree",
    "category": "Sarees",
    "price": 2199,
    "colors": [
      "Rose",
      "Maroon"
    ],
    "style": "saree",
    "material": "Silk blend",
    "fit": "One size \u00b7 sample length 5.5 m",
    "care": "Professional dry clean",
    "sizes": [
      "One size"
    ]
  }
];
  for (const p of definitions) {
    const id = crypto.randomUUID();
    store.products.set(id, {
      id, name: p.name, slug: p.slug, brand: "pikaanghana", category: p.category,
      description: `${p.name}: a ${p.fit.toLowerCase()} style for your wardrobe. Client sample: fabric, fit, measurements, care, stock, tax rate and prices are illustrative and must be approved before launch.`,
      status: "ACTIVE", taxRate: 5,
      specifications: { "Catalog purpose": "Sample", Material: p.material, Fit: p.fit, Care: p.care, "Size guide": p.style === "saree" ? "One size; sample measurements require client confirmation." : "Sample body-bust guide (inches): XS 32, S 34, M 36, L 38, XL 40. Confirm actual garment measurements before launch.", "Product type": "Women's clothing", Pricing: "Illustrative — confirm before launch" },
      media: ["", "-detail"].map((suffix, position) => ({ id: crypto.randomUUID(), url: `${process.env.APP_URL || "http://localhost:5190"}/images/clothing/${p.slug}${suffix}.svg`, alt: `${p.name} — ${suffix ? "detail view of sample illustration" : "sample style illustration"}`, type: "IMAGE" as const, position })),
      createdAt: now, updatedAt: now,
      variants: p.sizes.flatMap((size, sizeIndex) => p.colors.map((color, colorIndex) => ({
        id: crypto.randomUUID(), sku: `PKG-${p.slug.toUpperCase()}-${sizeIndex + 1}-${colorIndex + 1}`,
        title: `${size} / ${color}`, active: true, price: p.price, mrp: p.price,
        stock: 25, reserved: 0, attributes: { Size: size, Color: color }, weightGrams: p.style === "saree" ? 700 : p.style === "coord" ? 650 : 500,
      }))),
    });
  }
}

import { checkCartLimit, checkLimits, productLimits } from "./product-limits.js";
import { claimProviderReceipt, type ProviderReceipt } from "./provider-webhook-receipts.js";
import { loadCatalogIndexPage, selectCatalogExportIds } from "./catalog-index-page.js";
import { removeLocalGiftPurchaseReceipts } from "./local-gift-purchase.js";
import { eraseLocalPassword } from "./local-password.js";
import { eraseLocalVendorMembership } from "./vendor-portal.js";
import { finishRetailBackorder, lockRetailBackorderConversion } from "./retail-backorders.js";
import { assertLocalMarketOrder } from "./local-markets.js";
import { eraseLocalMembership } from "./local-membership.js";
import { productSummary, type AdminProductQuery } from "./admin-products.js";
import { assertAssignedReturn, type AssignedReturnScope } from "./staff-assignment-boundary.js";
import { assertStandardOrder } from "./pos-order-boundary.js";
import crypto from "node:crypto";
import { readWorkflowCouponRevision } from "./commerce-workflow-approval.js";
import { queueOrderConfirmation } from "./order-confirmation.js";
import { draftAudit, missingDraftOrder, requireCurrentDraftOrder, type DraftFinalizeGuard } from "./draft-orders.js";
import { queueOrderLifecycleEmail, queueSupportLifecycleEmail } from "./lifecycle-notifications.js";
import { assertDeliveryExceptionResolved } from "./delivery-operations.js";
import { assertRefundApproval, markApprovedRefundExecuted, markCancellationExecuted, requireCancellationApproval } from "./order-approvals.js";
import { verifyAutomaticDiscount } from "./automatic-discounts.js";
import { productGst, verifyGstRevision } from "./gst.js";
import { creditGiftCardRefund, debitGiftCard, restoreGiftCardOnCancellation } from "./store-gift.js";
import type { StorefrontConfig } from "./storefront-config.js";
import {
  Prisma,
  PrismaClient,
  type OrderStatus,
  type UserRole,
} from "@prisma/client";
import { AppError } from "./errors.js";
import { refundMinorUnits, requireRefundAmount } from "./refund-amounts.js";
import { isCurrentShiprocketTracking, shiprocketOrderStatus, type ShiprocketTrackingEvent } from "./shiprocket-tracking.js";
import { assertCancellationPayment, assertFulfillablePayment } from "./payment-lifecycle.js";
import { assertConfirmedCod } from "./cod-confirmation.js";
import { assertOrderTransition, assertCustomerCancellation } from "./order-state.js";
import { assertWholeShipment, recordSplitDelivery, recordSplitDispatch, splitParcelLimit, splitShipmentWhere, type SplitDeliveryStatus, type SplitDispatch } from "./split-fulfilment.js";
import { checkReturnDeadline, deliveryHistorySources } from "./return-deadline.js";
import { assertReturnNotExchange, createExchange, decideExchange, exchangeDto } from "./return-exchanges.js";
import { assertAdminReturnOrder, getReturnReplay, type ReturnRequestActor, type ReturnRequestInput } from "./admin-return-requests.js";
import { snapshotReturnReason } from "./return-reasons.js";
import { assertPersistedCouponCustomer, couponColumns, couponTargetList, evaluateCoupon, validateCouponTargets } from "./discount-policies.js";
import { couponClosedStatuses, couponReport, couponReportLimit, couponUnpaidStatuses, type CouponReportQuery, type CouponReportRow } from "./coupon-report.js";
import { googleAccountRole, isStoreAdminEmail, lockOwnership } from "./auth-policy.js";
import { newsletterExportLimit, newsletterPage, type NewsletterQuery } from "./newsletter.js";
import { assertCatalogCsvPermissions, catalogCsvExportRows, catalogCsvPreview, planCatalogCsv, validateCatalogCsvApply, type CatalogCsvInput } from "./catalog-csv.js";
import { isStorefrontProduct, storefrontProductWhere } from "./catalog-publication.js";
import { presentationFromMetadata, productRelationshipIds, validateProductRelationships } from "./product-presentation.js";
import { customerProfileDto, normalizedProfileImage, type CustomerProfileUpdate } from "./customer-profile.js";
import { planReorder } from "./reorder.js";
import { exportOrdersCsv, orderExportDates, orderExportLimit, type OrderExportQuery } from "./orders-export.js";
import { newOrderStatuses, orderViewWhere, readAdminOrderViewBadges } from "./admin-order-views.js";
import type { AdminOrderViewFilters } from "./admin-order-view-contract.js";
import { orderWorkspace, updateOrderWorkspace, type ArchiveView, type OrderArchiveUpdate, type OrderWorkspaceUpdate } from "./order-workspace.js";
import { manualReimbursementDetail, manualReimbursementSource, newReimbursement, noReimbursementCompletions, noReimbursementCompletionSource, orderReimbursementSummary, reimbursementRecords, validateNoReimbursementCompletion, validateReimbursement, type ManualReimbursementInput, type NoReimbursementCompletionInput } from "./manual-reimbursements.js";
import type {
  CommerceStore,
  StoredCoupon,
  StoredIntegration,
  StoredOrder,
  StoredProduct,
  StoredUser,
} from "./store.js";
import {
  customerSegmentDefinitions,
  normalizeCustomerTags,
  pagination,
  type AdminCustomerQuery,
} from "./admin-customer-operations.js";

function jsonArray(value: unknown): unknown[] {
  if (Array.isArray(value)) return value;
  if (typeof value === "string") {
    try { const parsed: unknown = JSON.parse(value); return Array.isArray(parsed) ? parsed : []; } catch { return []; }
  }
  return [];
}
const number = (value: Prisma.Decimal | number) => Number(value);
const hash = (value: string) =>
  crypto.createHash("sha256").update(value).digest("hex");
const couponInclude = { _count: { select: { orders: true } } } satisfies Prisma.CouponInclude;
type PersistedCoupon = Prisma.CouponGetPayload<{ include: typeof couponInclude }>;
function toStoredCoupon(coupon: Omit<PersistedCoupon, "_count">, used: number): StoredCoupon {
  return {
    code: coupon.code, type: coupon.type, value: number(coupon.value), minimumSpend: number(coupon.minimumSpend), minimumQuantity: coupon.minimumQuantity,
    maximumDiscount: coupon.maximumDiscount === null ? undefined : number(coupon.maximumDiscount),
    startsAt: coupon.startsAt.getTime(), endsAt: coupon.endsAt.getTime(), enabled: coupon.enabled,
    usageLimit: coupon.usageLimit ?? undefined, perUserLimit: coupon.perUserLimit,
    appliesTo: coupon.appliesTo === "SELECTED_PRODUCTS" || coupon.appliesTo === "SELECTED_COLLECTIONS" ? coupon.appliesTo : "ALL_PRODUCTS",
    productIds: couponTargetList(coupon.productIds), collectionIds: couponTargetList(coupon.collectionIds),
    customerIds: couponTargetList(coupon.customerIds), customerTags: couponTargetList(coupon.customerTags),
    firstOrderOnly: coupon.firstOrderOnly, combinesWithOnlineOffer: coupon.combinesWithOnlineOffer,
    buyQuantity: coupon.buyQuantity ?? undefined, rewardQuantity: coupon.rewardQuantity ?? undefined, rewardCycleLimit: coupon.rewardCycleLimit ?? undefined,
    used,
  };
}
const orderOperationsInclude = {
  items: true,
  history: { orderBy: { createdAt: "desc" as const }, take: 200 },
  payments: {
    orderBy: { createdAt: "desc" as const },
    take: 1,
    include: {
      refunds: { orderBy: { createdAt: "desc" as const }, take: 100 },
    },
  },
  shipments: {
    orderBy: [{ createdAt: "desc" as const }, { id: "desc" as const }],
    take: splitParcelLimit,
    include: {
      events: { orderBy: { occurredAt: "desc" as const }, take: 200 },
      allocations: { include: { orderItem: { select: { name: true, sku: true } } } },
    },
  },
} satisfies Prisma.OrderInclude;
type PersistedOrder = Prisma.OrderGetPayload<{
  include: typeof orderOperationsInclude;
}>;
const productInclude = {
  category: true, brand: true,
  variants: { include: { inventory: true } },
  media: { orderBy: { position: "asc" as const } },
} satisfies Prisma.ProductInclude;
type PersistedProduct = Prisma.ProductGetPayload<{ include: typeof productInclude }>;

function toStoredProduct(product: PersistedProduct): StoredProduct {
  return {
    id: product.id, name: product.name, slug: product.slug, description: product.description,
    category: product.category.name, brand: product.brand?.name,
    status: product.status as StoredProduct["status"], taxRate: number(product.taxRate),
    hsnCode: product.hsnCode || undefined, specifications: product.specifications as Record<string, string>,
    seoTitle: product.seoTitle || undefined, seoDescription: product.seoDescription || undefined,
    storefrontEnabled: product.storefrontEnabled, publishAt: product.publishAt?.toISOString() ?? null,
    ...productLimits(product.metadata),
    presentation: presentationFromMetadata(product.metadata),
    media: product.media.map(item => ({ id: item.id, url: item.url, alt: item.alt, type: item.type as StoredProduct["media"][number]["type"], position: item.position, colour: item.colour || undefined, variantId: item.variantId || undefined })),
    createdAt: product.createdAt.toISOString(), updatedAt: product.updatedAt.toISOString(),
    variants: product.variants.map(variant => ({
      id: variant.id, sku: variant.sku, title: variant.title, active: variant.active,
      price: number(variant.price), mrp: number(variant.mrp), stock: variant.inventory?.onHand || 0,
      reserved: variant.inventory?.reserved || 0, attributes: variant.attributes as Record<string, string>, weightGrams: variant.weightGrams,
      barcode: variant.barcode,
      dimensions: variant.packageLengthMm === null || variant.packageWidthMm === null || variant.packageHeightMm === null ? null : { lengthMm: variant.packageLengthMm, widthMm: variant.packageWidthMm, heightMm: variant.packageHeightMm },
      unitCost: variant.unitCost === null ? null : number(variant.unitCost),
      lowStockAt: variant.inventory?.lowStockAt ?? 5,
      inventoryVersion: variant.inventory?.version ?? 0,
      inventoryTracked: variant.inventory?.tracked,
    })),
  };
}

function toStoredOrder(order: PersistedOrder): StoredOrder {
  const snapshot = order.addressSnapshot as NonNullable<
    StoredOrder["invoiceSnapshot"]
  >;
  const trackingValue = snapshot.contact?.email || snapshot.contact?.phone;
  const payment = order.payments[0];
  const refunds = payment?.refunds.slice().reverse().map((refund) => ({
    id: refund.id,
    amount: number(refund.amount),
    status: refund.status as "PENDING" | "SUCCEEDED" | "FAILED",
    reason: refund.reason || "Not provided",
    externalId: refund.externalId || undefined,
    idempotencyKey: refund.idempotencyKey,
    createdAt: refund.createdAt.toISOString(),
  }));
  const shipments = order.shipments.map(shipment => ({
    id: shipment.id,
    provider: shipment.provider,
    externalId: shipment.allocations?.length ? undefined : shipment.externalId || undefined,
    awb: shipment.awb || undefined,
    courier: shipment.courier || undefined,
    trackingUrl: shipment.trackingUrl || undefined,
    status: shipment.status,
    createdAt: shipment.createdAt.toISOString(),
    codExpectedMinor: shipment.codExpectedMinor === null ? undefined : Number(shipment.codExpectedMinor),
    events: shipment.events.slice().reverse().map(event => ({
      status: event.status, location: event.location || undefined, occurredAt: event.occurredAt.toISOString(),
    })),
    items: shipment.allocations?.map(item => ({ orderItemId: item.orderItemId, name: item.orderItem.name, sku: item.orderItem.sku, quantity: item.quantity })),
  }));
  return {
    id: order.id,
    number: order.number,
    userId: order.userId || undefined,
    status: order.status,
    workspace: orderWorkspace(order.workspace, order.workspaceRevision, order.archivedAt?.toISOString()),
    payment: payment
      ? {
          externalId: payment.externalId || undefined,
          id: payment.id,
          provider: payment.provider,
          status: payment.status,
          gatewayTransactionId: payment.gatewayTransactionId || undefined,
          amount: number(payment.amount),
          currency: payment.currency,
          refundedAmount: (refunds || [])
            .filter((refund) => refund.status === "SUCCEEDED")
            .reduce((sum, refund) => sum + refund.amount, 0),
          refunds,
        }
      : null,
    trackingVerificationHash: trackingValue
      ? hash(trackingValue.trim().toLowerCase())
      : undefined,
    shippingSelection: snapshot.shippingSelection,
    shipment: shipments[0],
    parcels: shipments.filter(shipment => shipment.items?.length).reverse(),
    invoiceSnapshot: snapshot,
    lines: order.items.map((item) => ({
      orderItemId: item.id,
      variantId: item.variantId,
      name: item.name,
      sku: item.sku,
      quantity: item.quantity,
      unitPrice: number(item.unitPrice),
      tax: number(item.tax),
      inventoryTracked: item.inventoryTracked,
    })),
    subtotal: number(order.subtotal),
    tax: number(order.tax),
    shipping: number(order.shipping),
    discount: number(order.discount),
    total: number(order.total),
    idempotencyKey: order.idempotencyKey,
    history: order.history.slice().reverse().map((entry) => ({
      from: entry.fromStatus || undefined,
      to: entry.toStatus,
      at: entry.createdAt.toISOString(),
      actor: entry.actorId || undefined,
      source: entry.source,
      metadata: entry.metadata && typeof entry.metadata === "object" && !Array.isArray(entry.metadata) ? entry.metadata as Record<string, unknown> : undefined,
    })),
    createdAt: order.createdAt.toISOString(),
  };
}

export class PrismaPersistence {
  readonly db: PrismaClient;
  constructor(db?: PrismaClient, databaseUrl?: string) {
    this.db = db || new PrismaClient(databaseUrl ? { datasourceUrl: databaseUrl } : undefined);
  }

  async connect() {
    await this.db.$connect();
  }

  async disconnect() {
    await this.db.$disconnect();
  }

  async getSetting<T>(key: string): Promise<T | null> {
    const setting = await this.db.setting.findUnique({ where: { key } });
    return setting ? (setting.value as T) : null;
  }

  async saveSetting(key: string, value: Prisma.InputJsonValue) {
    await this.db.setting.upsert({
      where: { key },
      update: { value },
      create: { key, value },
    });
  }

  async saveSettings(entries: Array<{ key: string; value: Prisma.InputJsonValue }>) {
    await this.db.$transaction(entries.map(({ key, value }) => this.db.setting.upsert({
      where: { key }, update: { value }, create: { key, value },
    })));
  }

  async listSettings<T>(prefix: string) {
    const settings = await this.db.setting.findMany({ where: { key: { startsWith: prefix } } });
    return settings.map(setting => ({ key: setting.key, value: setting.value as T }));
  }

  async subscribeNewsletter(email: string) {
    // One atomic insert also makes concurrent first-time sign-ups idempotent.
    // Existing consent timestamps are preserved rather than renewed by retries.
    await this.db.newsletterSubscription.createMany({
      data: [{ email, source: "homepage", consentedAt: new Date() }],
      skipDuplicates: true,
    });
  }

  async listNewsletterSubscriptions(query: NewsletterQuery) {
    const where = query.search ? { email: { contains: query.search } } : {};
    const [items, total] = await this.db.$transaction([
      this.db.newsletterSubscription.findMany({
        where, orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip: (query.page - 1) * query.limit, take: query.limit,
      }),
      this.db.newsletterSubscription.count({ where }),
    ]);
    return newsletterPage(items, total, query);
  }

  async removeNewsletterSubscription(id: string, actorId?: string) {
    await this.db.$transaction(async tx => {
      const result = await tx.newsletterSubscription.deleteMany({ where: { id } });
      if (actorId && result.count) await tx.auditLog.create({ data: { userId: actorId, action: "newsletter.subscriber_removed",
        resource: "newsletter", resourceId: id } });
    });
  }

  async exportNewsletterSubscriptions(search: string) {
    return this.db.newsletterSubscription.findMany({
      where: search ? { email: { contains: search } } : {},
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: newsletterExportLimit + 1,
    });
  }

  async readStorefrontProducts(productIds?: string[]) {
    const products = await this.db.product.findMany({
      where: { ...storefrontProductWhere(), ...(productIds ? { id: { in: productIds } } : {}) },
      include: productInclude,
    });
    return products.map(toStoredProduct);
  }

  async readStorefrontProduct(key: string) {
    const product = await this.db.product.findFirst({
      where: { ...storefrontProductWhere(), OR: [{ id: key }, { slug: key }] },
      include: productInclude,
    });
    return product ? toStoredProduct(product) : null;
  }

  async readAdminProducts() {
    return (await this.db.product.findMany({ where: { deletedAt: null }, include: productInclude })).map(toStoredProduct);
  }

  async readAdminCatalogPage(query: AdminProductQuery) {
    const { products, pagination, facets } = await loadCatalogIndexPage(this.db, query);
    return { items: products.map(product => productSummary(toStoredProduct(product))), pagination, facets };
  }

  async readAdminCatalogExport(query: AdminProductQuery) {
    return this.db.$transaction(async tx => {
      const rows = await selectCatalogExportIds(tx, query, catalogCsvExportRows);
      if (rows.length > catalogCsvExportRows)
        throw new AppError(422, "CATALOG_EXPORT_LIMIT", "The export is too large. Filter the product list and try again.");
      const ids = [...new Set(rows.map(row => row.id))];
      const products: StoredProduct[] = [];
      for (let start = 0; start < ids.length; start += 100) {
        const batch = await tx.product.findMany({ where: { id: { in: ids.slice(start, start + 100) } }, include: productInclude, orderBy: { id: "asc" } });
        products.push(...batch.map(toStoredProduct));
      }
      return products;
    }, { isolationLevel: "RepeatableRead", timeout: 30_000 });
  }

  async readCatalogCsvCandidates(input: CatalogCsvInput, db: Prisma.TransactionClient = this.db) {
    const handles = input.groups.map(group => group.product.slug);
    const skus = input.groups.flatMap(group => group.variants.map(entry => entry.variant.sku));
    if (!handles.length) return [];
    const products = await db.product.findMany({
      where: { OR: [{ slug: { in: handles } }, { variants: { some: { sku: { in: skus } } } }] },
      include: productInclude,
    });
    if (products.some(product => product.deletedAt))
      throw new AppError(409, "CATALOG_CSV_ARCHIVED_CONFLICT", "A handle or SKU is reserved by a removed product. Use a different identifier.");
    return products.map(toStoredProduct);
  }

  async applyCatalogCsv(input: CatalogCsvInput, csv: string, token: string, actor: { id: string; permissions: string[] }, secret: string, job?: { id: string; digest: string }) {
    const slug = (label: string) => label.toLowerCase().replace(/[^a-z0-9]+/g, "-");
    try {
      return await this.db.$transaction(async tx => {
        if (job) {
          const policy = await tx.setting.findUnique({ where: { key: "commerce:local-approval-policy" }, select: { value: true } });
          const kinds = policy?.value && typeof policy.value === "object" && "kinds" in policy.value && policy.value.kinds;
          if (Array.isArray(kinds) && (kinds.includes("PRODUCT") || kinds.includes("PRICE")))
            throw new AppError(409, "WORKFLOW_CSV_REQUIRES_MANUAL_EDIT", "Use the product editor to submit changes for approval.");
          const claim = await tx.localCatalogJob.updateMany({ where: { id: job.id, ownerId: actor.id, status: "QUEUED" },
            data: { status: "RUNNING", attempts: { increment: 1 } } });
          if (!claim.count) return { ids: [], products: [] };
        }
        const plan = planCatalogCsv(input, await this.readCatalogCsvCandidates(input, tx));
        assertCatalogCsvPermissions(plan, actor.permissions);
        validateCatalogCsvApply(catalogCsvPreview(plan, csv, actor.id, secret), token);
        const ids: string[] = [];
        for (const { data, existing, variants } of [...plan.operations].sort((a, b) => a.data.slug.localeCompare(b.data.slug))) {
          const category = await tx.category.upsert({ where: { slug: slug(data.category) }, update: {}, create: { slug: slug(data.category), name: data.category } });
          const brand = data.brand
            ? await tx.brand.upsert({ where: { slug: slug(data.brand) }, update: {}, create: { slug: slug(data.brand), name: data.brand } })
            : null;
          const fields = {
            name: data.name, slug: data.slug, description: data.description, categoryId: category.id, brandId: brand?.id ?? null,
            taxRate: data.taxRate, hsnCode: data.hsnCode ?? null, seoTitle: data.seoTitle ?? null,
            seoDescription: data.seoDescription ?? null, specifications: data.specifications,
          };
          const saved = existing
            ? await tx.product.update({ where: { id: existing.id, deletedAt: null }, data: { ...fields, updatedAt: new Date() } })
            : await tx.product.create({ data: { ...fields, status: "DRAFT" } });
          for (const entry of variants) {
            if (entry.existing) await tx.productVariant.update({ where: { id: entry.existing.id, productId: saved.id }, data: entry.data });
            else await tx.productVariant.create({ data: { ...entry.data, productId: saved.id, inventory: { create: {} } } });
          }
          ids.push(saved.id);
        }
        if (ids.length) await tx.auditLog.createMany({ data: ids.map(id => ({ userId: actor.id, action: "product.csv_saved",
          resource: "product", resourceId: id, after: { fieldNames: ["catalog_csv"] } })) });
        await tx.auditLog.create({ data: {
          userId: actor.id, action: "catalog.csv_imported", resource: "catalog",
          after: { rows: plan.rows, products: ids },
        } });
        const products = await tx.product.findMany({ where: { id: { in: ids } }, include: productInclude });
        if (job) await tx.localCatalogJob.update({ where: { id: job.id },
          data: { status: "DONE", result: { count: ids.length }, payload: { digest: job.digest }, completedAt: new Date() } });
        return { ids, products: products.map(toStoredProduct) };
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 20_000 });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && ["P2002", "P2025", "P2034"].includes(error.code))
        throw new AppError(409, "CATALOG_CSV_CONFLICT", "The catalog changed while importing. Preview the CSV again before retrying.");
      throw error;
    }
  }

  async readAdminProduct(id: string) {
    const product = await this.db.product.findFirst({ where: { id, deletedAt: null }, include: productInclude });
    if (!product) throw new AppError(404, "PRODUCT_NOT_FOUND", "Product not found");
    return toStoredProduct(product);
  }

  async refreshAdminProduct(store: CommerceStore, id: string) {
    const product = await this.readAdminProduct(id);
    store.products.set(product.id, product);
    return product;
  }

  async readProductsByVariantIds(variantIds: string[]) {
    const products = await this.db.product.findMany({
      where: { deletedAt: null, variants: { some: { id: { in: variantIds } } } },
      include: productInclude,
    });
    return products.map(toStoredProduct);
  }

  async hydrate(store: CommerceStore) {
    const [
      users,
      products,
      orders,
      coupons,
      integrations,
      carts,
      wishlistItems,
      returns,
    ] = await Promise.all([
      this.db.user.findMany({
        include: {
          roleAssignments: {
            include: {
              role: {
                include: { permissions: { include: { permission: true } } },
              },
            },
          },
        },
      }),
      this.db.product.findMany({
        where: { deletedAt: null },
        include: productInclude,
      }),
      this.db.order.findMany({ include: orderOperationsInclude }),
      this.db.coupon.findMany({
        include: couponInclude,
      }),
      this.db.integrationConfig.findMany(),
      this.db.cart.findMany({ include: { items: true } }),
      this.db.wishlistItem.findMany(),
      this.db.returnRequest.findMany({
        include: {
          items: {
            include: {
              orderItem: { select: { variantId: true, name: true, sku: true } },
            },
          },
        },
      }),
    ]);
    for (const user of users) {
      const permissions = [
        ...new Set(
          user.roleAssignments.flatMap((assignment) =>
            assignment.role.permissions.map((entry) => entry.permission.key),
          ),
        ),
      ];
      store.users.set(user.id, {
        id: user.id,
        name: user.name,
        email: user.email,
        mobile: user.mobile || undefined,
        role: user.role,
        permissions,
        totpEnabled: user.totpEnabled,
        totpSecretEncrypted: user.totpSecret
          ? Buffer.from(user.totpSecret).toString("base64")
          : undefined,
        tags: normalizeCustomerTags(user.tags),
        note: user.note || undefined,
        marketingConsent: user.marketingConsent,
        marketingConsentUpdatedAt:
          user.marketingConsentUpdatedAt?.toISOString(),
        disabledAt: user.disabledAt?.toISOString(),
        authVersion: user.authVersion,
        createdAt: user.createdAt.toISOString(),
        updatedAt: user.updatedAt.toISOString(),
      });
    }
    for (const product of products) store.products.set(product.id, toStoredProduct(product));
    for (const order of orders) store.orders.set(order.id, toStoredOrder(order));
    for (const coupon of coupons) store.coupons.set(coupon.code, toStoredCoupon(coupon, coupon._count.orders));
    for (const integration of integrations)
      store.integrations.set(integration.id, {
        id: integration.id,
        kind: integration.kind,
        provider: integration.provider,
        enabled: integration.enabled,
        priority: integration.priority,
        environment: integration.environment,
        encryptedCredentials: Buffer.from(
          integration.encryptedCredentials,
        ).toString("base64"),
        publicConfig: integration.publicConfig as Record<string, unknown>,
        updatedAt: integration.updatedAt.toISOString(),
      });
    for (const cart of carts) {
      const key = cart.userId
        ? `user:${cart.userId}`
        : cart.guestToken
          ? `guest:${cart.guestToken}`
          : undefined;
      if (key)
        store.carts.set(
          key,
          new Map(cart.items.map((item) => [item.variantId, item.quantity])),
        );
    }
    for (const item of wishlistItems) {
      const list = store.wishlists.get(item.userId) || new Set<string>();
      list.add(item.productId);
      store.wishlists.set(item.userId, list);
    }
    for (const request of returns)
      store.returns.set(request.id, {
        id: request.id,
        orderId: request.orderId,
        userId: request.userId || undefined,
        reason: request.reason,
        reasonCode: request.reasonCode,
        reasonLabel: request.reasonLabel,
        notes: request.notes || undefined,
        status: request.status,
        createdAt: request.createdAt.toISOString(),
        updatedAt: request.updatedAt.toISOString(),
        items: request.items.map((item) => ({
          id: item.id,
          orderItemId: item.orderItemId,
          variantId: item.orderItem.variantId,
          name: item.orderItem.name,
          sku: item.orderItem.sku,
          quantity: item.quantity,
          condition: item.condition || undefined,
        })),
      });
  }

  async saveUser(user: StoredUser) {
    try {
      await this.db.user.create({
        data: {
          id: user.id,
          name: user.name,
          email: user.email,
          mobile: user.mobile,
          role: user.role as UserRole,
        },
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002"
      )
        throw new AppError(
          409,
          "EMAIL_EXISTS",
          "An account already exists for this email or mobile number",
        );
      throw error;
    }
  }

  async findAuthUserByIdentity(
    provider: string,
    subject: string,
    email?: string,
    audience?: string,
  ) {
    const identity = await this.db.authIdentity.findUnique({
      where: { provider_subject: { provider, subject } },
      select: { id: true, userId: true, user: { select: { role: true } } },
    });
    if (!identity) return null;
    if (identity.user.role === "STAFF") return this.findAuthUser({ id: identity.userId });
    await this.db.authIdentity.update({
      where: { id: identity.id },
      data: {
        lastAuthenticatedAt: new Date(),
        ...(email ? { email } : {}),
        ...(audience ? { audience } : {}),
      },
    });
    return this.findAuthUser({ id: identity.userId });
  }

  async saveGoogleUser(
    user: StoredUser,
    subject: string,
    email: string,
    audience: string,
  ) {
    try {
      await this.db.$transaction(async (tx) => {
        await tx.user.create({
          data: {
            id: user.id,
            name: user.name,
            email: user.email,
            mobile: user.mobile,
            role: user.role as UserRole,
            verifiedAt: new Date(),
          },
        });
        await tx.authIdentity.create({
          data: {
            userId: user.id,
            provider: "google",
            subject,
            audience,
            email,
            lastAuthenticatedAt: new Date(),
          },
        });
      });
      return user;
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002"
      ) {
        const racedIdentity = await this.findAuthUserByIdentity(
          "google",
          subject,
          email,
          audience,
        );
        if (racedIdentity) return racedIdentity;
        throw new AppError(
          409,
          "GOOGLE_ACCOUNT_LINK_REQUIRED",
          "An account already exists with this email. Contact the store administrator to connect Google.",
        );
      }
      throw error;
    }
  }

  async signInSocialCustomer(provider: import("./firebase-auth.js").SocialProvider, claims: { subject: string; email: string; name?: string; audience: string }) {
    const acceptExisting = async () => {
      const identity = await this.db.authIdentity.findUnique({ where: { provider_subject: { provider, subject: claims.subject } },
        select: { id: true, userId: true, audience: true, user: { select: { role: true, disabledAt: true } } } });
      if (!identity) return null;
      if (identity.audience !== claims.audience || identity.user.role !== "CUSTOMER" || identity.user.disabledAt)
        throw new AppError(403, `${provider.toUpperCase()}_CUSTOMER_ONLY`, "This account cannot open a customer session.");
      await this.db.authIdentity.update({ where: { id: identity.id }, data: { lastAuthenticatedAt: new Date() } });
      return this.findAuthUser({ id: identity.userId });
    };
    const existing = await acceptExisting();
    if (existing) return existing;
    try {
      const id = await this.db.$transaction(async tx => {
        const record = await tx.user.create({ data: { email: claims.email, name: claims.name?.trim().slice(0, 100) || "Customer",
          verifiedAt: new Date(), role: "CUSTOMER" }, select: { id: true } });
        await tx.authIdentity.create({ data: { provider, subject: claims.subject, audience: claims.audience, email: claims.email,
          userId: record.id, lastAuthenticatedAt: new Date() } });
        return record.id;
      });
      const user = await this.findAuthUser({ id });
      if (user) return user;
    } catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== "P2002") throw error;
      const raced = await acceptExisting();
      if (raced) return raced;
    }
    throw new AppError(409, `${provider.toUpperCase()}_IDENTITY_CONFLICT`, "Use the original sign-in method for this email address.");
  }

  async findPhoneAuthUser(subject: string, audience: string, mobile: string) {
    const identity = await this.db.authIdentity.findUnique({ where: { provider_subject: { provider: "firebase-phone", subject } } });
    if (!identity) return null;
    if (identity.audience !== audience)
      throw new AppError(401, "INVALID_MOBILE_TOKEN", "Mobile identity belongs to another sign-in configuration");
    const user = await this.findAuthUser({ id: identity.userId });
    if (!user || user.role !== "CUSTOMER")
      throw new AppError(403, "MOBILE_CUSTOMER_ONLY", "Use the verified administrator Google account for staff access");
    if (identity.mobile !== mobile)
      throw new AppError(409, "MOBILE_ACCOUNT_LINK_REQUIRED", "Sign in with your original method and contact support to review the linked number");
    await this.db.authIdentity.update({ where: { id: identity.id }, data: { lastAuthenticatedAt: new Date() } });
    return user;
  }

  async savePhoneUser(user: StoredUser, subject: string, audience: string, mobile: string) {
    try {
      await this.db.$transaction(async tx => {
        await tx.user.create({ data: { id: user.id, name: user.name, email: null, mobile, role: "CUSTOMER", verifiedAt: new Date() } });
        await tx.authIdentity.create({ data: { userId: user.id, provider: "firebase-phone", subject, audience, email: null, mobile, lastAuthenticatedAt: new Date() } });
      });
      return user;
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        const raced = await this.findPhoneAuthUser(subject, audience, mobile);
        if (raced) return raced;
        throw new AppError(409, "MOBILE_ACCOUNT_LINK_REQUIRED", "Sign in with your original method to connect this number. Contact support if you cannot access that account.");
      }
      throw error;
    }
  }

  async linkPhoneIdentity(userId: string, subject: string, audience: string, mobile: string, expectedAuthVersion: number) {
    try {
      await this.db.$transaction(async tx => {
        await tx.$queryRaw`SELECT id FROM User WHERE id = ${userId} FOR UPDATE`;
        const current = await tx.user.findUnique({ where: { id: userId } });
        if (!current || current.disabledAt || current.role !== "CUSTOMER")
          throw new AppError(403, "CUSTOMER_ACCOUNT_REQUIRED", "An active customer account is required");
        if (current.authVersion !== expectedAuthVersion)
          throw new AppError(401, "INVALID_TOKEN", "Session is invalid or expired");
        const [byUser, bySubject, phoneOwner] = await Promise.all([
          tx.authIdentity.findUnique({ where: { userId_provider: { userId, provider: "firebase-phone" } } }),
          tx.authIdentity.findUnique({ where: { provider_subject: { provider: "firebase-phone", subject } } }),
          tx.user.findUnique({ where: { mobile }, select: { id: true } }),
        ]);
        if ((byUser && (byUser.subject !== subject || byUser.audience !== audience || byUser.mobile !== mobile)) ||
            (bySubject && (bySubject.userId !== userId || bySubject.audience !== audience || bySubject.mobile !== mobile)) ||
            (phoneOwner && phoneOwner.id !== userId))
          throw new AppError(409, "MOBILE_ACCOUNT_LINK_REQUIRED", "This mobile identity cannot be connected to this account. Contact support for help.");
        await tx.user.update({ where: { id: userId }, data: { mobile } });
        if (bySubject) await tx.authIdentity.update({ where: { id: bySubject.id }, data: { lastAuthenticatedAt: new Date() } });
        else await tx.authIdentity.create({ data: { userId, provider: "firebase-phone", subject, audience, email: null, mobile } });
        await tx.auditLog.create({ data: { userId, action: "auth.mobile_linked", resource: "user", resourceId: userId, after: { provider: "firebase-phone" } } });
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002")
        throw new AppError(409, "MOBILE_ACCOUNT_LINK_REQUIRED", "This mobile identity cannot be connected to this account. Contact support for help.");
      throw error;
    }
    const user = await this.findAuthUser({ id: userId });
    if (!user) throw new AppError(401, "INVALID_TOKEN", "Account no longer exists");
    return user;
  }

  async userHasAuthIdentity(
    userId: string,
    provider: string,
    subject: string,
  ) {
    const identity = await this.db.authIdentity.findUnique({
      where: { provider_subject: { provider, subject } },
      select: { userId: true },
    });
    return identity?.userId === userId;
  }

  async linkGoogleCustomerIdentity(userId: string, subject: string, audience: string, email: string, expectedAuthVersion: number) {
    if (isStoreAdminEmail(email))
      throw new AppError(403, "ADMIN_GOOGLE_LOGIN_REQUIRED", "Use Google sign-in directly with the designated administrator account");
    try {
      await this.db.$transaction(async tx => {
        await tx.$queryRaw`SELECT id FROM User WHERE id = ${userId} FOR UPDATE`;
        const current = await tx.user.findUnique({ where: { id: userId } });
        if (!current || current.disabledAt || current.role !== "CUSTOMER")
          throw new AppError(403, "CUSTOMER_ACCOUNT_REQUIRED", "An active customer account is required");
        if (current.authVersion !== expectedAuthVersion)
          throw new AppError(401, "INVALID_TOKEN", "Session is invalid or expired");
        const [byUser, bySubject, emailOwner] = await Promise.all([
          tx.authIdentity.findUnique({ where: { userId_provider: { userId, provider: "google" } } }),
          tx.authIdentity.findUnique({ where: { provider_subject: { provider: "google", subject } } }),
          tx.user.findUnique({ where: { email }, select: { id: true } }),
        ]);
        if ((current.email && current.email.toLowerCase() !== email.toLowerCase()) ||
            (byUser && (byUser.subject !== subject || byUser.audience !== audience)) ||
            (bySubject && (bySubject.userId !== userId || bySubject.audience !== audience)) ||
            (emailOwner && emailOwner.id !== userId))
          throw new AppError(409, "GOOGLE_ACCOUNT_LINK_REQUIRED", "This Google identity cannot be connected to this account. Contact support for help.");
        await tx.user.update({ where: { id: userId }, data: { email } });
        if (bySubject) await tx.authIdentity.update({ where: { id: bySubject.id }, data: { email, lastAuthenticatedAt: new Date() } });
        else await tx.authIdentity.create({ data: { userId, provider: "google", subject, audience, email } });
        await tx.auditLog.create({ data: { userId, action: "auth.google_linked", resource: "user", resourceId: userId, after: { provider: "google" } } });
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002")
        throw new AppError(409, "GOOGLE_ACCOUNT_LINK_REQUIRED", "This Google identity cannot be connected to this account. Contact support for help.");
      throw error;
    }
    const user = await this.findAuthUser({ id: userId });
    if (!user) throw new AppError(401, "INVALID_TOKEN", "Account no longer exists");
    return user;
  }

  async getUserAuthIdentity(userId: string, provider: string) {
    return this.db.authIdentity.findUnique({
      where: { userId_provider: { userId, provider } },
      select: {
        userId: true,
        provider: true,
        subject: true,
        audience: true,
        email: true,
        mobile: true,
      },
    });
  }

  async linkAuthIdentity(input: {
    userId: string;
    provider: string;
    subject: string;
    audience: string;
    email: string;
  }) {
    const touch = (id: string) =>
      this.db.authIdentity.update({
        where: { id },
        data: {
          audience: input.audience,
          email: input.email,
          lastAuthenticatedAt: new Date(),
        },
        select: {
          userId: true,
          provider: true,
          subject: true,
          audience: true,
          email: true,
        },
      });
    const resolveExisting = async () => {
      const bySubject = await this.db.authIdentity.findUnique({
        where: {
          provider_subject: {
            provider: input.provider,
            subject: input.subject,
          },
        },
        select: { id: true, userId: true },
      });
      if (bySubject) {
        if (bySubject.userId !== input.userId)
          throw new AppError(
            409,
            "GOOGLE_IDENTITY_IN_USE",
            "This Google account is already connected to another customer",
          );
        return touch(bySubject.id);
      }
      const byUser = await this.db.authIdentity.findUnique({
        where: {
          userId_provider: {
            userId: input.userId,
            provider: input.provider,
          },
        },
        select: { id: true, subject: true },
      });
      if (byUser) {
        if (byUser.subject !== input.subject)
          throw new AppError(
            409,
            "GOOGLE_ACCOUNT_ALREADY_LINKED",
            "A different Google account is already connected to this customer",
          );
        return touch(byUser.id);
      }
      return null;
    };

    const existing = await resolveExisting();
    if (existing) return existing;
    try {
      return await this.db.authIdentity.create({
        data: {
          userId: input.userId,
          provider: input.provider,
          subject: input.subject,
          audience: input.audience,
          email: input.email,
          lastAuthenticatedAt: new Date(),
        },
        select: {
          userId: true,
          provider: true,
          subject: true,
          audience: true,
          email: true,
        },
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002"
      ) {
        const raced = await resolveExisting();
        if (raced) return raced;
      }
      throw error;
    }
  }

  async deleteCustomerAccount(userId: string) {
    return this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM User WHERE id = ${userId} FOR UPDATE`;
      const user = await tx.user.findUnique({
        where: { id: userId },
        select: { role: true, email: true, mobile: true },
      });
      if (!user)
        throw new AppError(404, "ACCOUNT_NOT_FOUND", "Account not found");
      if (user.role !== "CUSTOMER")
        throw new AppError(
          403,
          "CUSTOMER_ACCOUNT_REQUIRED",
          "Staff accounts cannot be deleted here",
        );
      const orders = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM \`Order\` WHERE userId = ${userId} ORDER BY id FOR UPDATE`;
      const deletedAt = new Date().toISOString();
      for (const order of orders) {
        await tx.order.update({
          where: { id: order.id },
          data: {
            userId: null,
            workspace: Prisma.DbNull,
            workspaceRevision: { increment: 1 },
            addressSnapshot: {
              redacted: true,
              deletedAt,
              retentionReason: "financial_and_fulfilment_record",
            },
          },
        });
        const pending = await tx.$queryRaw<Array<{ returnId: string; replacementVariantId: string; quantity: number; status: string }>>`
          SELECT e.returnId, e.replacementVariantId, e.quantity, e.status
          FROM \`ReturnExchange\` e JOIN \`ReturnRequest\` r ON r.id = e.returnId
          WHERE r.orderId = ${order.id} AND e.status IN ('REQUESTED', 'APPROVED', 'RECEIVED')
          ORDER BY e.replacementVariantId FOR UPDATE`;
        for (const exchange of pending) {
          if (exchange.status === "APPROVED" || exchange.status === "RECEIVED") {
            const released = await tx.$executeRaw`UPDATE \`Inventory\` SET reserved = reserved - ${exchange.quantity}, version = version + 1 WHERE variantId = ${exchange.replacementVariantId} AND reserved >= ${exchange.quantity}`;
            if (released !== 1) throw new AppError(409, "EXCHANGE_STOCK_CONFLICT", "Contact support to resolve the open replacement before closing the account");
            const inventory = await tx.inventory.findUniqueOrThrow({ where: { variantId: exchange.replacementVariantId }, select: { id: true } });
            await tx.inventoryMovement.create({ data: { inventoryId: inventory.id, quantity: exchange.quantity, reason: "EXCHANGE_RESERVATION_RELEASED", referenceId: exchange.returnId, idempotencyKey: `EXCHANGE_RESERVATION_RELEASED:${exchange.returnId}` } });
          }
          await tx.returnExchange.update({ where: { returnId: exchange.returnId }, data: { status: "CANCELLED", externalReference: null } });
        }
        await tx.returnExchange.updateMany({ where: { request: { orderId: order.id } }, data: { trackingNumber: null, trackingUrl: null, externalReference: null } });
      }
      await tx.supportTicket.deleteMany({ where: { userId } });
      await tx.setting.deleteMany({ where: { key: `store-notice-preferences:${userId}` } });
      await removeLocalGiftPurchaseReceipts(tx, userId);
      await eraseLocalPassword(tx, { id: userId, email: user.email });
      await eraseLocalVendorMembership(tx, userId);
      await eraseLocalMembership(tx, userId);
      await tx.returnPhoto.deleteMany({ where: { request: { userId } } });
      await tx.notification.deleteMany({
        where: {
          OR: [
            { userId },
            {
              userId: null,
              destination: {
                in: [...(user.email ? [user.email] : []), ...(user.mobile ? [user.mobile] : [])],
              },
            },
          ],
        },
      });
      await tx.returnRequest.updateMany({
        where: { userId },
        data: {
          userId: null,
          reason: "Personal details removed",
          reasonCode: null,
          reasonLabel: null,
          notes: null,
          pickup: Prisma.DbNull,
        },
      });
      await tx.auditLog.create({
        data: {
          userId,
          action: "customer.account_deleted",
          resource: "user",
          resourceId: userId,
          after: { retainedOrders: orders.length, personalDataRedacted: true },
        },
      });
      if (user.email && await this.customerNewsletterPreference(tx, userId, user.email) === true)
        await tx.newsletterSubscription.deleteMany({ where: { email: user.email } });
      const helpful = await tx.reviewFeedback.findMany({ where: { userId, kind: "HELPFUL" }, orderBy: { reviewId: "asc" }, select: { reviewId: true } });
      for (const vote of helpful) {
        await tx.$queryRaw`SELECT id FROM \`Review\` WHERE id = ${vote.reviewId} FOR UPDATE`;
        const removed = await tx.reviewFeedback.deleteMany({ where: { userId, kind: "HELPFUL", reviewId: vote.reviewId } });
        if (removed.count) await tx.review.updateMany({ where: { id: vote.reviewId, helpfulCount: { gt: 0 } }, data: { helpfulCount: { decrement: 1 } } });
      }
      await tx.storeGiftCard.updateMany({ where: { userId, disabledAt: null }, data: { disabledAt: new Date() } });
      await tx.user.delete({ where: { id: userId } });
      return { deleted: true, retainedOrders: orders.length };
    });
  }
  async saveTotp(userId: string, encryptedSecret: string, enabled: boolean) {
    await this.db.user.update({
      where: { id: userId },
      data: {
        totpSecret: Buffer.from(encryptedSecret, "base64"),
        totpEnabled: enabled,
      },
    });
  }

  async queueNotification(input: {
    userId?: string;
    channel: string;
    template: string;
    destination: string;
    payload: Prisma.InputJsonValue;
  }) {
    return this.db.notification.create({
      data: { ...input, status: "QUEUED" },
    });
  }

  async reserveMobileOtpChallenge(input: { mobile: string; codeHash: string; expiresAt: number; resendAt: number; now: number }): Promise<{ created: true } | { created: false; retryAfterSeconds: number }> {
    return this.db.$transaction(async (tx) => {
      await tx.$executeRaw`INSERT IGNORE INTO \`Setting\` (\`key\`, \`value\`, \`encrypted\`, \`updatedAt\`) VALUES (${`otp-lock:${input.mobile}`}, '{}', false, NOW())`;
      await tx.$queryRaw`SELECT \`key\` FROM \`Setting\` WHERE \`key\` = ${`otp-lock:${input.mobile}`} FOR UPDATE`;
      const existing = await tx.$queryRaw<Array<{ resendAt: Date }>>`SELECT \`resendAt\` FROM \`MobileOtpChallenge\` WHERE \`mobile\` = ${input.mobile} FOR UPDATE`;
      const resendAt = existing[0]?.resendAt.getTime();
      if (resendAt && resendAt > input.now)
        return { created: false as const, retryAfterSeconds: Math.max(1, Math.ceil((resendAt - input.now) / 1000)) };
      await tx.mobileOtpChallenge.upsert({
        where: { mobile: input.mobile },
        create: { mobile: input.mobile, codeHash: input.codeHash, attempts: 0, expiresAt: new Date(input.expiresAt), resendAt: new Date(input.resendAt) },
        update: { codeHash: input.codeHash, attempts: 0, expiresAt: new Date(input.expiresAt), resendAt: new Date(input.resendAt) },
      });
      return { created: true as const };
    });
  }

  async consumeMobileOtpChallenge(input: { mobile: string; submittedHash: string; now: number; maxAttempts: number }): Promise<
    | { outcome: "VERIFIED" | "NOT_FOUND" | "EXPIRED" }
    | { outcome: "INVALID" | "ATTEMPTS_EXCEEDED"; attemptsRemaining: number; resendAt: number }
  > {
    return this.db.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<Array<{ codeHash: string; attempts: number; expiresAt: Date; resendAt: Date }>>`SELECT \`codeHash\`, \`attempts\`, \`expiresAt\`, \`resendAt\` FROM \`MobileOtpChallenge\` WHERE \`mobile\` = ${input.mobile} FOR UPDATE`;
      const challenge = rows[0];
      if (!challenge) return { outcome: "NOT_FOUND" as const };
      if (challenge.expiresAt.getTime() <= input.now) {
        await tx.$executeRaw`DELETE FROM \`MobileOtpChallenge\` WHERE \`mobile\` = ${input.mobile}`;
        return { outcome: "EXPIRED" as const };
      }
      const attemptsRemaining = Math.max(0, input.maxAttempts - challenge.attempts);
      if (attemptsRemaining === 0)
        return { outcome: "ATTEMPTS_EXCEEDED" as const, attemptsRemaining: 0, resendAt: challenge.resendAt.getTime() };
      const expected = Buffer.from(challenge.codeHash), submitted = Buffer.from(input.submittedHash);
      const matches = expected.length === submitted.length && crypto.timingSafeEqual(expected, submitted);
      if (!matches) {
        const nextAttempts = challenge.attempts + 1, remaining = Math.max(0, input.maxAttempts - nextAttempts);
        await tx.$executeRaw`UPDATE \`MobileOtpChallenge\` SET \`attempts\` = ${nextAttempts}, \`updatedAt\` = ${new Date(input.now)} WHERE \`mobile\` = ${input.mobile}`;
        return { outcome: remaining === 0 ? "ATTEMPTS_EXCEEDED" as const : "INVALID" as const, attemptsRemaining: remaining, resendAt: challenge.resendAt.getTime() };
      }
      await tx.$executeRaw`DELETE FROM \`MobileOtpChallenge\` WHERE \`mobile\` = ${input.mobile}`;
      return { outcome: "VERIFIED" as const };
    });
  }

  async deleteMobileOtpChallenge(mobile: string, codeHash?: string) {
    if (codeHash)
      return this.db.$executeRaw`DELETE FROM \`MobileOtpChallenge\` WHERE \`mobile\` = ${mobile} AND \`codeHash\` = ${codeHash}`;
    return this.db.$executeRaw`DELETE FROM \`MobileOtpChallenge\` WHERE \`mobile\` = ${mobile}`;
  }

  async saveSession(jti: string, userId: string, expiresAt: number, familyId?: string, userAgent?: string) {
    await this.db.session.create({
      data: {
        id: crypto.randomUUID(),
        userId,
        tokenHash: hash(jti),
        familyId,
        userAgent,
        expiresAt: new Date(expiresAt),
      },
    });
  }

  async getSession(jti: string) {
    return this.db.session.findFirst({
      where: {
        tokenHash: hash(jti),
        revokedAt: null,
        expiresAt: { gt: new Date() },
      },
    });
  }

  async revokeSession(jti: string) {
    await this.db.session.updateMany({
      where: { tokenHash: hash(jti), revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  async consumeSession(jti: string) {
    const changed = await this.db.session.updateMany({
      where: {
        tokenHash: hash(jti),
        revokedAt: null,
        expiresAt: { gt: new Date() },
      },
      data: { revokedAt: new Date() },
    });
    return changed.count === 1;
  }

  async rotateDeviceSession(userId: string, previous: string, next: { jti: string; expiresAt: Date; familyId: string; userAgent?: string }) {
    return this.db.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM \`User\` WHERE id = ${userId} FOR UPDATE`;
      const changed = await tx.session.updateMany({ where: { userId, tokenHash: hash(previous), revokedAt: null, expiresAt: { gt: new Date() } }, data: { revokedAt: new Date() } });
      if (changed.count !== 1) return false;
      await tx.session.create({ data: { userId, tokenHash: hash(next.jti), expiresAt: next.expiresAt, familyId: next.familyId, userAgent: next.userAgent } });
      return true;
    });
  }

  async saveProduct(product: StoredProduct, expectedUpdatedAt?: string, actorId?: string) {
    const category = await this.db.category.upsert({
      where: {
        slug: product.category.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
      },
      update: { name: product.category },
      create: {
        name: product.category,
        slug: product.category.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
      },
    });
    const brand = product.brand
      ? await this.db.brand.upsert({
          where: {
            slug: product.brand.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
          },
          update: { name: product.brand },
          create: {
            name: product.brand,
            slug: product.brand.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
          },
        })
      : undefined;
    const save = () => this.db.$transaction(async (tx) => {
      const relatedIds = productRelationshipIds(product.presentation);
      if (relatedIds.length) {
        const targets = await tx.product.findMany({ where: { id: { in: relatedIds }, deletedAt: null }, select: { id: true } });
        validateProductRelationships(relatedIds, new Set(targets.map(target => target.id)), product.id);
      }
      const current = actorId || expectedUpdatedAt || product.maxPerOrder !== undefined || product.maxPerCustomer !== undefined ? await tx.product.findUnique({ where: { id: product.id },
        select: { name: true, description: true, status: true, categoryId: true, storefrontEnabled: true, metadata: true, publishAt: true,
          variants: { select: { id: true, price: true, mrp: true, active: true } } } }) : null;
      const fields = {
          name: product.name,
          slug: product.slug,
          description: product.description,
          status: product.status,
          categoryId: category.id,
          brandId: brand?.id,
          hsnCode: product.hsnCode,
          taxRate: product.taxRate,
          specifications: product.specifications,
          seoTitle: product.seoTitle,
          seoDescription: product.seoDescription,
          storefrontEnabled: product.storefrontEnabled,
          publishAt: product.publishAt === undefined ? undefined : product.publishAt ? new Date(product.publishAt) : null,
          metadata: product.presentation === undefined && product.maxPerOrder === undefined && product.maxPerCustomer === undefined ? undefined : {
            ...(current?.metadata && typeof current.metadata === "object" && !Array.isArray(current.metadata) ? current.metadata : {}),
            ...(product.presentation !== undefined && { productPresentation: product.presentation }),
            ...(product.maxPerOrder !== undefined && { maxPerOrder: product.maxPerOrder }),
            ...(product.maxPerCustomer !== undefined && { maxPerCustomer: product.maxPerCustomer }),
          },
      };
      if (expectedUpdatedAt) {
        const previous = new Date(expectedUpdatedAt);
        const updated = await tx.product.updateMany({ where: { id: product.id, deletedAt: null, updatedAt: previous },
          data: { ...fields, updatedAt: new Date(Math.max(Date.now(), previous.getTime() + 1)) },
        });
        if (!updated.count) throw new AppError(409, "CATALOG_CHANGED", "This product changed or was deleted. Reopen it before retrying.");
      } else {
        await tx.product.upsert({ where: { id: product.id }, update: { ...fields, deletedAt: null }, create: { ...fields, id: product.id } });
      }
      const variantIds = product.variants.map((variant) => variant.id);
      await tx.productVariant.updateMany({
        where: {
          productId: product.id,
          ...(variantIds.length ? { id: { notIn: variantIds } } : {}),
        },
        data: { active: false },
      });
      for (const variant of product.variants) {
        const existingVariant = await tx.productVariant.findFirst({
          where: { id: variant.id, productId: product.id },
          select: { id: true },
        });
        const variantData = {
          sku: variant.sku,
          title: variant.title,
          price: variant.price,
          mrp: variant.mrp,
          weightGrams: variant.weightGrams,
          barcode: variant.barcode,
          ...(variant.dimensions === undefined ? {} : {
            packageLengthMm: variant.dimensions?.lengthMm ?? null,
            packageWidthMm: variant.dimensions?.widthMm ?? null,
            packageHeightMm: variant.dimensions?.heightMm ?? null,
          }),
          unitCost: variant.unitCost,
          attributes: variant.attributes,
          active: variant.active,
        };
        if (existingVariant) {
          await tx.productVariant.update({
            where: { id: variant.id },
            data: variantData,
          });
        } else {
          await tx.productVariant.create({
            data: {
              id: variant.id,
              productId: product.id,
              ...variantData,
            },
          });
        }
        await tx.inventory.upsert({
          where: { variantId: variant.id },
          // Existing stock changes only through audited inventory operations.
          // An editor snapshot must not restore sold units or erase reservations.
          update: {},
          create: {
            variantId: variant.id,
            onHand: variant.stock,
            reserved: variant.reserved,
          },
        });
      }
      const mediaIds = product.media.map((item) => item.id);
      await tx.productMedia.deleteMany({
        where: {
          productId: product.id,
          ...(mediaIds.length ? { id: { notIn: mediaIds } } : {}),
        },
      });
      const allowedVariantIds = new Set(
        product.variants.map((variant) => variant.id),
      );
      for (const item of product.media) {
        const existingMedia = await tx.productMedia.findFirst({
          where: { id: item.id, productId: product.id },
          select: { id: true },
        });
        const mediaData = {
          colour: item.colour ?? null,
          variantId:
            item.variantId && allowedVariantIds.has(item.variantId)
              ? item.variantId
              : null,
          url: item.url,
          alt: item.alt,
          type: item.type,
          position: item.position,
        };
        if (existingMedia) {
          await tx.productMedia.update({
            where: { id: item.id },
            data: mediaData,
          });
        } else {
          await tx.productMedia.create({
            data: {
              id: item.id,
              productId: product.id,
              ...mediaData,
            },
          });
        }
      }
      if (actorId) {
        const previousVariants = new Map(current?.variants.map(item => [item.id, item]));
        const fieldNames = current ? [
          current.name !== fields.name && "name", current.description !== fields.description && "description",
          current.categoryId !== fields.categoryId && "category", current.status !== fields.status && "status",
          fields.storefrontEnabled !== undefined && current.storefrontEnabled !== fields.storefrontEnabled && "storefrontEnabled",
          fields.publishAt !== undefined && (current.publishAt?.getTime() ?? null) !== (fields.publishAt?.getTime() ?? null) && "publishAt",
          current.variants.length !== product.variants.length && "variants",
          product.variants.some(item => {
            const prior = previousVariants.get(item.id);
            return prior && (!prior.price.eq(item.price) || !prior.mrp.eq(item.mrp));
          }) && "pricing",
        ].filter((value): value is string => Boolean(value)) : ["created"];
        await tx.auditLog.create({ data: { userId: actorId, action: "product.saved", resource: "product", resourceId: product.id,
          ...(current && { before: { status: current.status, storefrontEnabled: current.storefrontEnabled, variantCount: current.variants.length } }),
          after: { status: product.status, storefrontEnabled: product.storefrontEnabled ?? current?.storefrontEnabled ?? true,
            variantCount: product.variants.length, fieldNames } } });
      }
    });
    try {
      for (let attempt = 0; ; attempt++) {
        try { await save(); break; }
        catch (error) {
          if (attempt >= 2 || !(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== "P2034") throw error;
          await new Promise(resolve => setTimeout(resolve, 15 * (attempt + 1)));
        }
      }
    } catch (error) {
      if ((error as { code?: string }).code !== "P2002") throw error;
      const target = JSON.stringify(
        (error as { meta?: { target?: unknown } }).meta?.target || "",
      ).toLowerCase();
      if (target.includes("slug"))
        throw new AppError(409, "SLUG_EXISTS", "Product slug already exists");
      if (target.includes("barcode"))
        throw new AppError(409, "BARCODE_EXISTS", "Each variant barcode must be unique");
      if (target.includes("sku"))
        throw new AppError(
          409,
          "SKU_EXISTS",
          "A product variant with this SKU already exists",
        );
      throw new AppError(
        409,
        "CATALOG_CONFLICT",
        "The product conflicts with an existing catalog record",
      );
    }
  }

  async addProductMedia(input: {
    id: string;
    productId: string;
    url: string;
    alt: string;
    position: number;
    variantId?: string;
    colour?: string;
  }, orderedIds?: string[]) {
    return this.db.$transaction(async (tx) => {
      const media = await tx.productMedia.create({
        data: { ...input, variantId: input.variantId || null, type: "IMAGE" },
      });
      for (const [position, id] of (orderedIds || [input.id]).entries())
        await tx.productMedia.updateMany({
          where: { id, productId: input.productId },
          data: { position },
        });
      await tx.product.update({
        where: { id: input.productId },
        data: { updatedAt: new Date() },
      });
      return media;
    });
  }

  async getCustomerAccountState(userId: string) {
    const user = await this.db.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        name: true,
        email: true,
        mobile: true,
        contactMobile: true,
        contactEmail: true,
        role: true,
        disabledAt: true,
        authVersion: true,
      },
    });
    return user
      ? {
          exists: true,
          customer: user.role === "CUSTOMER",
          disabled: Boolean(user.disabledAt),
          disabledAt: user.disabledAt,
          authVersion: user.authVersion,
          user,
        }
      : {
          exists: false,
          customer: false,
          disabled: true,
          disabledAt: null,
          authVersion: -1,
          user: null,
        };
  }

  async readCustomerProfile(userId: string) {
    const user = await this.db.user.findFirst({ where: { id: userId, role: "CUSTOMER", disabledAt: null }, select: {
      name: true, email: true, contactMobile: true, contactEmail: true, marketingConsent: true, marketingConsentUpdatedAt: true, smsMarketingConsent: true, smsMarketingConsentUpdatedAt: true, profileImage: true,
    } });
    if (!user) throw new AppError(403, "CUSTOMER_ACCOUNT_REQUIRED", "An active customer account is required");
    const newsletterSubscribed = await this.customerNewsletterPreference(this.db, userId, user.email);
    return customerProfileDto({ ...user, newsletterSubscribed });
  }

  private async customerNewsletterPreference(db: Prisma.TransactionClient, userId: string, email: string | null) {
    if (!email || !await db.authIdentity.count({ where: { userId, provider: "google", email } })) return null;
    return Boolean(await db.newsletterSubscription.count({ where: { email } }));
  }

  async updateCustomerProfile(userId: string, authVersion: number, input: CustomerProfileUpdate) {
    const image = input.profileImage ? await normalizedProfileImage(input.profileImage) : input.profileImage;
    return this.db.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM \`User\` WHERE id = ${userId} FOR UPDATE`;
      const user = await tx.user.findFirst({ where: { id: userId, role: "CUSTOMER", disabledAt: null, authVersion } });
      if (!user) throw new AppError(401, "INVALID_TOKEN", "Session is invalid or expired");
      const nameChanged = input.name !== undefined && input.name !== user.name;
      const mobileChanged = input.contactMobile !== undefined && input.contactMobile !== user.contactMobile;
      const consentChanged = input.marketingConsent !== undefined && input.marketingConsent !== user.marketingConsent;
      const contactEmailChanged = input.contactEmail !== undefined && input.contactEmail !== user.contactEmail;
      const imageChanged = image !== undefined && image !== user.profileImage;
      const mobile = input.contactMobile !== undefined ? input.contactMobile : user.contactMobile;
      if (input.smsMarketingConsent === true && !mobile)
        throw new AppError(422, "SMS_CONTACT_REQUIRED", "Add a delivery contact before saving your SMS preference.");
      const nextSmsConsent = mobileChanged ? input.smsMarketingConsent ?? false : input.smsMarketingConsent ?? user.smsMarketingConsent;
      let newsletterSubscribed = await this.customerNewsletterPreference(tx, userId, user.email);
      const newsletterChanged = input.newsletterSubscribed !== undefined && input.newsletterSubscribed !== newsletterSubscribed;
      if (newsletterChanged) {
        if (!user.email || newsletterSubscribed === null)
          throw new AppError(422, "NEWSLETTER_EMAIL_NOT_VERIFIED", "Verify your sign-in email to manage its newsletter subscription.");
        if (input.newsletterSubscribed)
          await tx.newsletterSubscription.createMany({ data: { email: user.email, source: "account", consentedAt: new Date() }, skipDuplicates: true });
        else await tx.newsletterSubscription.deleteMany({ where: { email: user.email } });
        newsletterSubscribed = input.newsletterSubscribed!;
      }
      const smsChanged = nextSmsConsent !== user.smsMarketingConsent || (mobileChanged && nextSmsConsent);
      if (!nameChanged && !mobileChanged && !consentChanged && !contactEmailChanged && !imageChanged && !smsChanged && !newsletterChanged)
        return customerProfileDto({ ...user, newsletterSubscribed });
      const result = await tx.user.update({ where: { id: userId }, data: {
        ...(nameChanged ? { name: input.name } : {}),
        ...(mobileChanged ? { contactMobile: input.contactMobile } : {}),
        ...(imageChanged ? { profileImage: image } : {}),
        ...(contactEmailChanged ? { contactEmail: input.contactEmail } : {}),
        ...(consentChanged ? { marketingConsent: input.marketingConsent, marketingConsentUpdatedAt: new Date() } : {}),
        ...(smsChanged ? { smsMarketingConsent: nextSmsConsent, smsMarketingConsentUpdatedAt: new Date() } : {}),
      } });
      await tx.auditLog.create({ data: {
        userId, action: "account.profile_updated", resource: "user", resourceId: userId,
        after: { nameChanged, contactMobileChanged: mobileChanged, contactEmailChanged, imageChanged, ...(newsletterChanged ? { newsletterSubscribed } : {}), ...(consentChanged ? { marketingConsent: input.marketingConsent } : {}), ...(smsChanged ? { smsMarketingConsent: nextSmsConsent } : {}) },
      } });
      return customerProfileDto({ ...result, newsletterSubscribed });
    });
  }

  async downloadCustomerAccountData(userId: string, authVersion: number) {
    return this.db.$transaction(async tx => {
      const user = await tx.user.findFirst({ where: { id: userId, role: "CUSTOMER", disabledAt: null, authVersion }, select: {
        name: true, email: true, contactMobile: true, contactEmail: true, marketingConsent: true, marketingConsentUpdatedAt: true, smsMarketingConsent: true, smsMarketingConsentUpdatedAt: true, profileImage: true, createdAt: true,
        addresses: { select: { label: true, line1: true, line2: true, city: true, state: true, postalCode: true, country: true, phone: true, isDefault: true, isBillingDefault: true } },
        wishlistItems: { select: { product: { select: { name: true, slug: true } }, createdAt: true } },
        orders: { select: { number: true, status: true, total: true, currency: true, createdAt: true, workspace: true, items: { select: { name: true, sku: true, quantity: true, unitPrice: true, tax: true } } } },
        returnRequests: { select: { order: { select: { number: true } }, status: true, reason: true, createdAt: true } },
        supportTickets: { select: { number: true, status: true, subject: true, createdAt: true, messages: { where: { internal: false }, select: { body: true, createdAt: true }, orderBy: { createdAt: "asc" } } } },
        reviews: { select: { title: true, body: true, rating: true, status: true, createdAt: true, product: { select: { slug: true, name: true } } } },
        productQuestions: { select: { question: true, answer: true, status: true, createdAt: true, product: { select: { slug: true, name: true } } } },
        rewardMember: { select: { createdAt: true } },
        referralClaim: { select: { createdAt: true } },
        rewardCredits: { select: { kind: true, points: true, createdAt: true }, orderBy: { createdAt: "desc" }, take: 10000 },
        rewardRedemptions: { select: { points: true, valueMinor: true, createdAt: true }, orderBy: { createdAt: "desc" }, take: 10000 },
        giftCards: { select: { suffix: true, balanceMinor: true, expiresAt: true, disabledAt: true } },
      } });
      if (!user) throw new AppError(401, "INVALID_TOKEN", "Session is invalid or expired");
      await tx.auditLog.create({ data: { userId, action: "account.data_exported", resource: "user", resourceId: userId } });
      return {
        formatVersion: 1, exportedAt: new Date().toISOString(), profile: { ...customerProfileDto({ ...user, newsletterSubscribed: await this.customerNewsletterPreference(tx, userId, user.email) }), createdAt: user.createdAt },
        addresses: user.addresses, orders: user.orders.map(({ workspace, ...order }) => ({ ...order, customerNote: orderWorkspace(workspace).details.customerNote || null, total: Number(order.total), items: order.items.map(item => ({ ...item, unitPrice: Number(item.unitPrice), tax: Number(item.tax) })) })),
        wishlist: user.wishlistItems, returns: user.returnRequests.map(({ order, ...request }) => ({ orderNumber: order.number, ...request })), support: user.supportTickets,
        reviews: user.reviews, productQuestions: user.productQuestions, giftCards: user.giftCards,
        rewards: { joinedAt: user.rewardMember?.createdAt, referralAppliedAt: user.referralClaim?.createdAt, credits: user.rewardCredits, redemptions: user.rewardRedemptions },
      };
    });
  }

  async reconcileGoogleRole(userId: string, verifiedEmail: string) {
    await this.db.$transaction(async (tx) => {
      const ownership = await lockOwnership(tx);
      const role = googleAccountRole(verifiedEmail, userId, ownership);
      if (ownership.ownerId === userId && role !== "ADMIN")
        throw new AppError(403, "OWNER_EMAIL_CHANGED", "Use the registered administrator Google account.");
      await tx.$queryRaw`SELECT id FROM User WHERE id = ${userId} FOR UPDATE`;
      const current = await tx.user.findUnique({ where: { id: userId } });
      if (!current || current.disabledAt)
        throw new AppError(403, "ACCOUNT_DISABLED", "This account is disabled. Contact store support for assistance");
      if (role === "ADMIN" && !isStoreAdminEmail(current.email, ownership))
        throw new AppError(409, "GOOGLE_ACCOUNT_LINK_REQUIRED", "The administrator Google account must match its store account.");
      const changed = current.role !== role;
      await tx.userRoleAssignment.deleteMany({ where: { userId } });
      if (role === "ADMIN") {
        const admin = await tx.role.upsert({ where: { name: "ADMIN" }, update: {}, create: { name: "ADMIN" } });
        const permission = await tx.permission.upsert({ where: { key: "*" }, update: {}, create: { key: "*" } });
        await tx.rolePermission.upsert({ where: { roleId_permissionId: { roleId: admin.id, permissionId: permission.id } }, update: {}, create: { roleId: admin.id, permissionId: permission.id } });
        await tx.userRoleAssignment.create({ data: { userId, roleId: admin.id } });
      }
      await tx.user.update({ where: { id: userId }, data: { role, totpEnabled: false, totpSecret: null, ...(changed ? { authVersion: { increment: 1 } } : {}) } });
      if (changed) {
        await tx.session.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } });
        await tx.auditLog.create({ data: { userId, action: "auth.google_role_applied", resource: "user", resourceId: userId, before: { role: current.role }, after: { role } } });
      }
    });
    const user = await this.findAuthUser({ id: userId });
    if (!user) throw new AppError(401, "INVALID_TOKEN", "Account no longer exists");
    return user;
  }

  async findAuthUser(input: { id?: string; email?: string; mobile?: string }) {
    if (!input.id && !input.email && !input.mobile) return null;
    const user = await this.db.user.findFirst({
      where: input.id
        ? { id: input.id }
        : input.email
          ? { email: { equals: input.email } }
          : { mobile: input.mobile },
      include: {
        roleAssignments: {
          include: {
            role: {
              include: { permissions: { include: { permission: true } } },
            },
          },
        },
      },
    });
    if (!user) return null;
    const permissions = [
      ...new Set(
        user.roleAssignments.flatMap((assignment) =>
          assignment.role.permissions.map((entry) => entry.permission.key),
        ),
      ),
    ];
    return {
      id: user.id,
      name: user.name,
      email: user.email,
      mobile: user.mobile || undefined,
      role: user.role,
      permissions,
      totpEnabled: user.totpEnabled,
      totpSecretEncrypted: user.totpSecret
        ? Buffer.from(user.totpSecret).toString("base64")
        : undefined,
      tags: normalizeCustomerTags(user.tags),
      note: user.note || undefined,
      marketingConsent: user.marketingConsent,
      marketingConsentUpdatedAt:
        user.marketingConsentUpdatedAt?.toISOString(),
      disabledAt: user.disabledAt?.toISOString(),
      authVersion: user.authVersion,
      createdAt: user.createdAt.toISOString(),
      updatedAt: user.updatedAt.toISOString(),
    } satisfies StoredUser;
  }

  async reorderProductMedia(productId: string, mediaIds: string[]) {
    await this.db.$transaction(async (tx) => {
      for (const [position, id] of mediaIds.entries())
        await tx.productMedia.updateMany({
          where: { id, productId },
          data: { position },
        });
      await tx.product.update({
        where: { id: productId },
        data: { updatedAt: new Date() },
      });
    });
  }

  async updateProductMedia(
    productId: string,
    mediaId: string,
    data: { alt?: string; variantId?: string | null; colour?: string | null },
  ) {
    const updated = await this.db.productMedia.updateMany({
      where: { id: mediaId, productId },
      data,
    });
    if (!updated.count)
      throw new AppError(404, "MEDIA_NOT_FOUND", "Product media not found");
    await this.db.product.update({
      where: { id: productId },
      data: { updatedAt: new Date() },
    });
  }

  async deleteProductMedia(productId: string, mediaId: string) {
    const deleted = await this.db.productMedia.deleteMany({
      where: { id: mediaId, productId },
    });
    if (!deleted.count)
      throw new AppError(404, "MEDIA_NOT_FOUND", "Product media not found");
    await this.db.product.update({
      where: { id: productId },
      data: { updatedAt: new Date() },
    });
  }

  async archiveProduct(id: string) {
    await this.db.product.update({
      where: { id },
      data: { status: "ARCHIVED", deletedAt: null },
    });
  }

  async adjustInventory(
    variantId: string,
    quantity: number,
    reason: string,
    actorId: string,
    idempotencyKey: string,
    approvedVersion?: number,
  ) {
    const execute = async () =>
      this.db.$transaction(
        async (tx) => {
          const duplicate = await tx.inventoryMovement.findUnique({
            where: { idempotencyKey },
            include: { inventory: true },
          });
          if (duplicate) {
            if (
              duplicate.inventory.variantId !== variantId ||
              duplicate.quantity !== quantity ||
              duplicate.reason !== reason
            )
              throw new AppError(
                409,
                "IDEMPOTENCY_CONFLICT",
                "This idempotency key was already used for another inventory adjustment",
              );
            return {
              inventory: duplicate.inventory,
              movement: duplicate,
              replayed: true,
            };
          }
          await tx.$queryRaw`SELECT id FROM \`Inventory\` WHERE variantId = ${variantId} FOR UPDATE`;
          const inventory = await tx.inventory.findUnique({
            where: { variantId },
          });
          if (approvedVersion !== undefined && inventory?.version !== approvedVersion)
            throw new AppError(409, "WORKFLOW_APPROVAL_STALE", "Stock changed since the adjustment was approved.");
          if (inventory?.tracked === false) throw new AppError(409, "INVENTORY_NOT_TRACKED", "Enable inventory tracking before adjusting physical stock.");
          if (!inventory || inventory.onHand + quantity < inventory.reserved)
            throw new AppError(
              409,
              "INVENTORY_ADJUSTMENT_INVALID",
              "Adjustment would reduce stock below reserved quantity",
            );
          const updated = await tx.inventory.update({
            where: { variantId },
            data: {
              onHand: { increment: quantity },
              version: { increment: 1 },
            },
          });
          const movement = await tx.inventoryMovement.create({
            data: {
              inventoryId: inventory.id,
              quantity,
              reason,
              referenceId: idempotencyKey,
              idempotencyKey,
            },
          });
          await tx.auditLog.create({
            data: {
              userId: actorId,
              action: "inventory.adjusted",
              resource: "variant",
              resourceId: variantId,
              before: { onHand: inventory.onHand },
              after: {
                onHand: updated.onHand,
                quantity,
                reason,
                referenceId: idempotencyKey,
              },
            },
          });
          return { inventory: updated, movement, replayed: false };
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      );
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        return await execute();
      } catch (error) {
        const code = (error as { code?: string }).code;
        if (code === "P2034") {
          if (attempt < 2) continue;
          throw new AppError(
            503,
            "INVENTORY_CONFLICT_RETRY",
            "Inventory changed concurrently; retry the same request",
          );
        }
        if (code !== "P2002") throw error;
        const duplicate = await this.db.inventoryMovement.findUnique({
          where: { idempotencyKey },
          include: { inventory: true },
        });
        if (
          !duplicate ||
          duplicate.inventory.variantId !== variantId ||
          duplicate.quantity !== quantity ||
          duplicate.reason !== reason
        )
          throw new AppError(
            409,
            "IDEMPOTENCY_CONFLICT",
            "This idempotency key was already used for another inventory adjustment",
          );
        return {
          inventory: duplicate.inventory,
          movement: duplicate,
          replayed: true,
        };
      }
    }
    throw new AppError(
      503,
      "INVENTORY_CONFLICT_RETRY",
      "Inventory changed concurrently; retry the same request",
    );
  }

  listInventoryMovements(variantId: string) {
    return this.db.inventoryMovement.findMany({
      where: { inventory: { variantId } },
      orderBy: { createdAt: "desc" },
    });
  }

  listAddresses(userId: string) {
    return this.db.address.findMany({
      where: { userId },
      orderBy: [{ isDefault: "desc" }, { isBillingDefault: "desc" }, { id: "asc" }],
    });
  }

  async saveAddress(userId: string, input: {
    label: string; line1: string; line2?: string; phone?: string; city: string; state: string;
    postalCode: string; country: string; isDefault: boolean; isBillingDefault?: boolean;
  }, addressId?: string) {
    return this.db.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM \`User\` WHERE id = ${userId} AND role = 'CUSTOMER' AND disabledAt IS NULL FOR UPDATE`;
      if (!await tx.user.count({ where: { id: userId, role: "CUSTOMER", disabledAt: null } }))
        throw new AppError(403, "CUSTOMER_ACCOUNT_REQUIRED", "An active customer account is required");
      const edits = addressId ? await tx.address.findFirst({ where: { id: addressId, userId } }) : null;
      if (addressId && !edits)
        throw new AppError(404, "ADDRESS_NOT_FOUND", "Address not found");
      if (!addressId && await tx.address.count({ where: { userId } }) >= 30)
        throw new AppError(422, "ADDRESS_LIMIT", "Keep at most 30 saved addresses.");
      const other = { userId, ...(addressId ? { id: { not: addressId } } : {}) };
      if (input.isDefault) await tx.address.updateMany({ where: { ...other, isDefault: true }, data: { isDefault: false } });
      if (input.isBillingDefault) await tx.address.updateMany({ where: { ...other, isBillingDefault: true }, data: { isBillingDefault: false } });
      return edits ? tx.address.update({ where: { id: edits.id }, data: { ...input, line2: input.line2 || null, phone: input.phone || null } })
        : tx.address.create({ data: { userId, ...input } });
    });
  }
  async deleteAddress(userId: string, id: string) {
    const deleted = await this.db.address.deleteMany({ where: { id, userId } });
    if (!deleted.count)
      throw new AppError(404, "ADDRESS_NOT_FOUND", "Address not found");
  }
  async refreshOrders(store: CommerceStore) {
    const orders = await this.db.order.findMany({
      include: orderOperationsInclude,
      orderBy: { createdAt: "desc" },
    });
    const persistedIds = new Set(orders.map((order) => order.id));
    for (const id of store.orders.keys())
      if (!persistedIds.has(id)) store.orders.delete(id);
    for (const order of orders) store.orders.set(order.id, toStoredOrder(order));
  }

  async refreshOrder(store: CommerceStore, orderId: string) {
    const order = await this.db.order.findUnique({
      where: { id: orderId },
      include: orderOperationsInclude,
    });
    if (!order) {
      store.orders.delete(orderId);
      return null;
    }
    const stored = toStoredOrder(order);
    store.orders.set(order.id, stored);
    return stored;
  }

  async refreshOrderByNumber(store: CommerceStore, orderNumber: string) {
    const order = await this.db.order.findUnique({ where: { number: orderNumber }, include: orderOperationsInclude });
    if (!order) {
      for (const [id, candidate] of store.orders) if (candidate.number === orderNumber) store.orders.delete(id);
      return null;
    }
    const stored = toStoredOrder(order);
    store.orders.set(order.id, stored);
    return stored;
  }

  async findCheckoutOrderByKey(store: CommerceStore, keyPrefix: string) {
    const order = await this.db.order.findFirst({ where: { idempotencyKey: { startsWith: `${keyPrefix}.` } }, include: orderOperationsInclude });
    if (!order) return null;
    const stored = toStoredOrder(order);
    store.orders.set(order.id, stored);
    return stored;
  }

  async readCustomerOrders(userId: string, orderIds?: string[]) {
    return (await this.db.order.findMany({ where: { userId, ...(orderIds ? { id: { in: orderIds } } : {}) }, include: orderOperationsInclude, orderBy: { createdAt: "desc" } })).map(toStoredOrder);
  }

  async saveOrderWorkspace(orderId: string, actorId: string, input: OrderWorkspaceUpdate | OrderArchiveUpdate) {
    return this.db.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM \`Order\` WHERE id = ${orderId} FOR UPDATE`;
      const order = await tx.order.findUnique({ where: { id: orderId }, select: { status: true, userId: true, addressSnapshot: true, workspace: true, workspaceRevision: true, archivedAt: true } });
      if (!order) throw new AppError(404, "ORDER_NOT_FOUND", "Order not found");
      const current = orderWorkspace(order.workspace, order.workspaceRevision, order.archivedAt?.toISOString());
      const redacted = (order.addressSnapshot as StoredOrder["invoiceSnapshot"])?.redacted === true;
      const next = updateOrderWorkspace(current, order.status, input, Boolean(order.userId), redacted);
      if (next === current) return current;
      await tx.order.update({ where: { id: orderId }, data: {
        workspace: next.details, workspaceRevision: next.revision, archivedAt: next.archivedAt ? new Date(next.archivedAt) : null,
      } });
      await tx.auditLog.create({ data: { userId: actorId, action: "details" in input ? "order.workspace_updated" : input.archived ? "order.archived" : "order.unarchived", resource: "order", resourceId: orderId, after: { revision: next.revision } } });
      return next;
    });
  }

  async readReturnSelectionsForOrders(orderIds: string[], userId?: string) {
    const requests = await this.db.returnRequest.findMany({ where: { orderId: { in: orderIds }, ...(userId ? { order: { userId } } : {}) },
      select: { id: true, orderId: true, status: true, items: { select: { quantity: true, orderItem: { select: { variantId: true } } } } } });
    return requests.map(request => ({ id: request.id, orderId: request.orderId, status: request.status, items: request.items.map(item => ({ variantId: item.orderItem.variantId, quantity: item.quantity })) }));
  }

  async readFirstDeliveries(orderIds: string[], userId?: string) {
    if (!orderIds.length) return new Map<string, string>();
    const dates = await this.db.orderHistory.groupBy({
      by: ["orderId"], where: { orderId: { in: orderIds }, ...(userId ? { order: { userId } } : {}),
        toStatus: "DELIVERED", fromStatus: { in: [...deliveryHistorySources] } }, _min: { createdAt: true },
    });
    return new Map(dates.flatMap(date => date._min.createdAt ? [[date.orderId, date._min.createdAt.toISOString()] as const] : []));
  }

  async readManualReimbursementHistory(orderIds: string[]) {
    return this.db.orderHistory.findMany({ where: { orderId: { in: orderIds }, source: manualReimbursementSource }, orderBy: { createdAt: "asc" } });
  }

  async getManualReimbursementDetail(returnId: string) {
    const request = await this.db.returnRequest.findUnique({ where: { id: returnId }, include: {
      order: { include: orderOperationsInclude }, items: { include: { orderItem: { select: { variantId: true } } } },
    } });
    if (!request) throw new AppError(404, "RETURN_NOT_FOUND", "Return request not found");
    const [history, captured] = await Promise.all([
      this.readManualReimbursementHistory([request.orderId]),
      this.db.payment.count({ where: { orderId: request.orderId, status: { in: ["CAPTURED", "PARTIALLY_REFUNDED", "REFUNDED"] } } }),
    ]);
    return manualReimbursementDetail(toStoredOrder(request.order), { ...request, items: request.items.map(item => ({ variantId: item.orderItem.variantId, quantity: item.quantity })) }, reimbursementRecords(history), captured > 0);
  }

  async recordManualReimbursement(returnId: string, input: ManualReimbursementInput, key: string, actorId: string) {
    const target = await this.db.returnRequest.findUnique({ where: { id: returnId }, select: { orderId: true } });
    if (!target) throw new AppError(404, "RETURN_NOT_FOUND", "Return request not found");
    for (let attempt = 0; ; attempt++) {
      try {
        return await this.db.$transaction(async tx => {
          // Lock the order before any snapshot reads. All reimbursements and
          // later return requests serialize against the same existing row.
          await tx.$queryRaw`SELECT id FROM \`Order\` WHERE id = ${target.orderId} FOR UPDATE`;
          const request = await tx.returnRequest.findUnique({ where: { id: returnId }, include: { exchange: { select: { status: true } }, items: { include: { orderItem: { select: { variantId: true } } } } } });
          const order = await tx.order.findUnique({ where: { id: target.orderId }, include: orderOperationsInclude });
          if (!request || !order || request.orderId !== order.id) throw new AppError(404, "RETURN_NOT_FOUND", "Return request not found");
          assertReturnNotExchange(request.exchange);
          const history = await tx.orderHistory.findMany({ where: { orderId: order.id, source: manualReimbursementSource } });
          const captured = await tx.payment.count({ where: { orderId: order.id, status: { in: ["CAPTURED", "PARTIALLY_REFUNDED", "REFUNDED"] } } });
          const selection = { ...request, items: request.items.map(item => ({ variantId: item.orderItem.variantId, quantity: item.quantity })) };
          const proposed = newReimbursement(order.id, returnId, key, input, actorId);
          const records = reimbursementRecords(history);
          const decision = validateReimbursement(toStoredOrder(order), selection, records, proposed, captured > 0);
          if (decision.duplicate) return { duplicate: true, orderId: order.id };
          if (decision.returnComplete) await tx.returnRequest.update({ where: { id: returnId }, data: { status: "REFUNDED" } });
          const toStatus = decision.orderComplete ? "REFUNDED" as const : order.status;
          const snapshot = order.addressSnapshot && typeof order.addressSnapshot === "object" && !Array.isArray(order.addressSnapshot) ? order.addressSnapshot : {};
          await tx.order.update({ where: { id: order.id }, data: { status: toStatus, addressSnapshot: { ...snapshot, manualReimbursement: orderReimbursementSummary(number(order.total), [...records, decision.record]) } } });
          await tx.orderHistory.create({ data: { id: decision.record.id, orderId: order.id, fromStatus: order.status, toStatus, source: manualReimbursementSource,
            actorId, metadata: { ...decision.record }, createdAt: new Date(decision.record.recordedAt) } });
          await tx.auditLog.create({ data: { userId: actorId, action: "return.manual_reimbursement_recorded", resource: "return_request", resourceId: returnId,
            after: { recordId: decision.record.id, amount: input.amount, currency: "INR", reference: input.reference, reason: input.reason, confirmedReimbursed: true } } });
          await queueOrderLifecycleEmail(tx, order.id, "refund.succeeded", decision.record.id, {
            status: "RECORDED", amount: decision.record.amount, refundMethod: "MANUAL_COD", confirmedReimbursed: true,
          });
          return { duplicate: false, orderId: order.id };
        });
      } catch (error) {
        if (attempt >= 2 || !(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== "P2034") throw error;
      }
    }
  }

  async completeReturnWithoutReimbursement(returnId: string, input: NoReimbursementCompletionInput, key: string, actorId: string) {
    const target = await this.db.returnRequest.findUnique({ where: { id: returnId }, select: { orderId: true } });
    if (!target) throw new AppError(404, "RETURN_NOT_FOUND", "Return request not found");
    for (let attempt = 0; ; attempt++) {
      try {
        return await this.db.$transaction(async tx => {
          await tx.$queryRaw`SELECT id FROM \`Order\` WHERE id = ${target.orderId} FOR UPDATE`;
          const request = await tx.returnRequest.findUnique({ where: { id: returnId }, include: { exchange: { select: { status: true } }, items: { include: { orderItem: { select: { variantId: true } } } } } });
          const order = await tx.order.findUnique({ where: { id: target.orderId }, include: orderOperationsInclude });
          if (!request || !order || request.orderId !== order.id) throw new AppError(404, "RETURN_NOT_FOUND", "Return request not found");
          assertReturnNotExchange(request.exchange);
          const history = await tx.orderHistory.findMany({ where: { orderId: order.id, source: { in: [manualReimbursementSource, noReimbursementCompletionSource] } } });
          const captured = await tx.payment.count({ where: { orderId: order.id, status: { in: ["CAPTURED", "PARTIALLY_REFUNDED", "REFUNDED"] } } });
          const selection = { ...request, items: request.items.map(item => ({ variantId: item.orderItem.variantId, quantity: item.quantity })) };
          const decision = validateNoReimbursementCompletion(toStoredOrder(order), selection, reimbursementRecords(history), noReimbursementCompletions(history), input, key, actorId, captured > 0);
          if (decision.duplicate) return { duplicate: true, orderId: order.id };
          await tx.returnRequest.update({ where: { id: returnId }, data: { status: "COMPLETED" } });
          await tx.orderHistory.create({ data: { id: decision.record.id, orderId: order.id, fromStatus: order.status, toStatus: order.status, source: noReimbursementCompletionSource,
            actorId, metadata: { ...decision.record }, createdAt: new Date(decision.record.recordedAt) } });
          await tx.auditLog.create({ data: { userId: actorId, action: "return.completed_no_reimbursement", resource: "return_request", resourceId: returnId,
            after: { recordId: decision.record.id, reason: input.reason, confirmedNoReimbursementDue: true } } });
          await queueOrderLifecycleEmail(tx, order.id, "return.completed_no_due", returnId, { status: "COMPLETED", returnNumber: returnId });
          return { duplicate: false, orderId: order.id };
        });
      } catch (error) {
        if (attempt >= 2 || !(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== "P2034") throw error;
      }
    }
  }

  async exportAdminOrders(userId: string, query: OrderExportQuery) {
    const { from, until } = orderExportDates(query);
    return this.db.$transaction(async tx => {
      const orders = await tx.order.findMany({
        where: { status: query.status, AND: query.queue ? { status: { in: newOrderStatuses } } : undefined, createdAt: from || until ? { gte: from, lt: until } : undefined,
          archivedAt: query.archive === "active" ? null : query.archive === "archived" ? { not: null } : undefined },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: orderExportLimit + 1,
        select: { number: true, status: true, createdAt: true, subtotal: true, discount: true, tax: true, shipping: true, total: true, currency: true },
      });
      const csv = exportOrdersCsv(orders);
      await tx.auditLog.create({ data: { userId, action: "orders.csv_exported", resource: "order", after: { count: orders.length, ...query } } });
      return csv;
    });
  }

  async readAdminOrderView(id: string) {
    const [view] = await readAdminOrderViewBadges(this.db, [id]);
    return view && { channel: view.channel, payment: view.payment, fulfilment: view.fulfilment };
  }

  async listAdminOrdersPage(input: {
    page: number;
    pageSize: number;
    search?: string;
    status?: OrderStatus;
    archive?: ArchiveView;
    tag?: string;
    sort?: "latest" | "oldest";
    from?: Date;
    until?: Date;
    queue?: "new";
  } & AdminOrderViewFilters) {
    const search = input.search?.trim();
    const where: Prisma.OrderWhereInput = {
      ...(input.status ? { status: input.status } : {}),
      ...(input.archive === "active" ? { archivedAt: null } : input.archive === "archived" ? { archivedAt: { not: null } } : {}),
      ...(input.tag ? { workspace: { path: "$.tags", array_contains: input.tag } } : {}),
      ...(input.from || input.until ? { createdAt: { gte: input.from, lt: input.until } } : {}),
      ...(search
        ? {
            OR: [
              { number: { contains: search } },
              {
                addressSnapshot: {
                  path: "$.contact.name",
                  string_contains: search,
                },
              },
              {
                addressSnapshot: {
                  path: "$.contact.email",
                  string_contains: search,
                },
              },
              {
                addressSnapshot: {
                  path: "$.contact.phone",
                  string_contains: search,
                },
              },
              {
                user: {
                  is: {
                    OR: [
                      { name: { contains: search } },
                      { email: { contains: search } },
                      { mobile: { contains: search } },
                    ],
                  },
                },
              },
              {
                items: {
                  some: {
                    OR: [
                      { name: { contains: search } },
                      { sku: { contains: search } },
                    ],
                  },
                },
              },
            ],
          }
        : {}),
    };
    const terminalStatuses: OrderStatus[] = ["CANCELLED", "FAILED", "REFUNDED"];
    const orderBy: Prisma.OrderOrderByWithRelationInput[] = input.sort === "oldest" ? [{ createdAt: "asc" }, { id: "asc" }] : [{ createdAt: "desc" }, { id: "desc" }];
    const skip = (input.page - 1) * input.pageSize;
    const { orders, views, filteredTotal, totalOrders, activeCount, readyToShip, orderValue } = await this.db.$transaction(async tx => {
      const [totalOrders, activeCount, readyToShip, orderValue] = await Promise.all([
        tx.order.count(),
        tx.order.count({ where: { status: { notIn: terminalStatuses }, archivedAt: null } }),
        tx.order.count({ where: { status: "PACKED", archivedAt: null } }),
        tx.order.aggregate({
          where: { status: { notIn: ["CANCELLED", "FAILED"] } },
          _sum: { total: true },
        }),
      ]);
      let orders: PersistedOrder[];
      let filteredTotal: number;
      if (input.payment || input.fulfilment || input.channel || input.customer || input.queue) {
        const predicates = orderViewWhere(input);
        const direction = input.sort === "oldest" ? Prisma.sql`ASC` : Prisma.sql`DESC`;
        const [ids, [count]] = await Promise.all([
          tx.$queryRaw<Array<{ id: string }>>`SELECT o.id FROM \`Order\` o WHERE ${predicates}
            ORDER BY o.createdAt ${direction}, o.id ${direction} LIMIT ${input.pageSize} OFFSET ${skip}`,
          tx.$queryRaw<Array<{ total: bigint }>>`SELECT COUNT(*) AS total FROM \`Order\` o WHERE ${predicates}`,
        ]);
        orders = ids.length ? await tx.order.findMany({ where: { id: { in: ids.map(row => row.id) } }, include: orderOperationsInclude, orderBy }) : [];
        filteredTotal = Number(count?.total ?? 0);
      } else {
        [orders, filteredTotal] = await Promise.all([
          tx.order.findMany({ where, include: orderOperationsInclude, orderBy, skip, take: input.pageSize }),
          tx.order.count({ where }),
        ]);
      }
      const views = await readAdminOrderViewBadges(tx, orders.map(order => order.id));
      return { orders, views: new Map(views.map(({ id, ...view }) => [id, view])), filteredTotal, totalOrders, activeCount, readyToShip, orderValue };
    }, { isolationLevel: "RepeatableRead" });
    return {
      orders: orders.map(toStoredOrder),
      views,
      filteredTotal,
      summary: {
        totalOrders,
        activeCount,
        readyToShip,
        orderValue: number(orderValue._sum.total || 0),
        currency: "INR",
      },
    };
  }
  async listAdminCustomersPage(input: AdminCustomerQuery) {
    const searchedConditions: Prisma.Sql[] = [];
    if (input.search)
      searchedConditions.push(Prisma.sql`
        CONCAT_WS(' ', m.\`name\`, m.\`email\`, COALESCE(m.\`mobile\`, ''),
          CAST(m.\`tags\` AS CHAR) COLLATE utf8mb4_unicode_ci) LIKE ${`%${input.search}%`}
      `);
    const conditions = [...searchedConditions];
    if (input.status)
      conditions.push(
        input.status === "ACTIVE"
          ? Prisma.sql`m.\`disabledAt\` IS NULL`
          : Prisma.sql`m.\`disabledAt\` IS NOT NULL`,
      );
    if (input.marketing)
      conditions.push(
        input.marketing === "SUBSCRIBED"
          ? Prisma.sql`m.\`marketingConsent\` = true`
          : Prisma.sql`m.\`marketingConsent\` = false`,
      );
    if (input.tag)
      conditions.push(Prisma.sql`JSON_CONTAINS(
        LOWER(CONVERT(m.tags USING utf8mb4)),
        JSON_QUOTE(${input.tag.toLowerCase()})
      ) = 1`);
    if (input.segment === "NEW")
      conditions.push(Prisma.sql`m.\`createdAt\` >= NOW() - INTERVAL 30 DAY`);
    if (input.segment === "REPEAT")
      conditions.push(Prisma.sql`m.\`paidOrderCount\` >= 2`);
    if (input.segment === "HIGH_VALUE")
      conditions.push(Prisma.sql`m.\`totalSpent\` >= 5000`);
    if (input.segment === "AT_RISK")
      conditions.push(Prisma.sql`
        m.\`paidOrderCount\` > 0 AND
          m.\`lastPaidOrderAt\` < NOW() - INTERVAL 90 DAY
      `);
    if (input.segment === "INACTIVE")
      conditions.push(Prisma.sql`m.createdAt < NOW() - INTERVAL 90 DAY AND (m.lastPaidOrderAt IS NULL OR m.lastPaidOrderAt < NOW() - INTERVAL 90 DAY)`);
    if (input.segment === "ABANDONED_CART") conditions.push(Prisma.sql`m.abandonedCart = 1`);
    const where = conditions.length
      ? Prisma.join(conditions, " AND ")
      : Prisma.sql`TRUE`;
    const searchedWhere = searchedConditions.length
      ? Prisma.join(searchedConditions, " AND ")
      : Prisma.sql`TRUE`;
    const sortColumn: Record<NonNullable<AdminCustomerQuery["sortBy"]>, Prisma.Sql> = {
      createdAt: Prisma.sql`m.\`createdAt\``,
      name: Prisma.sql`LOWER(m.\`name\`)`,
      orders: Prisma.sql`m.\`orderCount\``,
      spent: Prisma.sql`m.\`totalSpent\``,
      lastOrderAt: Prisma.sql`m.\`lastOrderAt\``,
    };
    const orderDirection =
      input.sortOrder === "asc" ? Prisma.sql`ASC` : Prisma.sql`DESC`;
    type CountRow = { count: number };
    type SummaryRow = {
      totalCustomers: number;
      activeCustomers: number;
      disabledCustomers: number;
      subscribedCustomers: number;
      totalSpent: Prisma.Decimal;
      spendByCurrency: Prisma.JsonValue;
    };
    type FacetRow = { facet: string; value: string; count: number };
    const [rows, countRows, summaryRows, facetRows] = await Promise.all([
      this.db.$queryRaw<PersistentCustomerRow[]>(Prisma.sql`
        WITH ${customerMetricsCte}
        SELECT m.* FROM customer_metrics m
        WHERE ${where}
        ORDER BY ${sortColumn[input.sortBy || "createdAt"]} ${orderDirection}
          , m.\`id\` ASC
        LIMIT ${input.limit} OFFSET ${(input.page - 1) * input.limit}
      `),
      this.db.$queryRaw<CountRow[]>(Prisma.sql`
        WITH ${customerMetricsCte}
        SELECT COUNT(*) AS \`count\` FROM customer_metrics m
        WHERE ${where}
      `),
      this.db.$queryRaw<SummaryRow[]>(Prisma.sql`
        WITH ${customerMetricsCte}
        SELECT
          COUNT(*) AS \`totalCustomers\`,
          COUNT(CASE WHEN m.\`disabledAt\` IS NULL THEN 1 END) AS \`activeCustomers\`,
          COUNT(CASE WHEN m.\`disabledAt\` IS NOT NULL THEN 1 END) AS \`disabledCustomers\`,
          COUNT(CASE WHEN m.\`marketingConsent\` THEN 1 END) AS \`subscribedCustomers\`,
          COALESCE(SUM(m.\`totalSpent\`), 0) AS \`totalSpent\`,
          COALESCE((
            SELECT JSON_ARRAYAGG(JSON_OBJECT(
              'currency', totals.currency,
              'totalSpent', totals.\`totalSpent\`
            ))
            FROM (
              SELECT f.currency, SUM(f.net) AS totalSpent
              FROM funded_customer_orders f INNER JOIN User customer ON customer.id = f.userId
              WHERE f.net IS NOT NULL AND customer.role = 'CUSTOMER'
              GROUP BY f.currency
            ) totals
          ), '[]') AS \`spendByCurrency\`
        FROM customer_metrics m
      `),
      this.db.$queryRaw<FacetRow[]>(Prisma.sql`
        WITH ${customerMetricsCte},
        searched AS (SELECT * FROM customer_metrics m WHERE ${searchedWhere})
        SELECT 'statuses' AS facet,
          CASE WHEN s.\`disabledAt\` IS NULL THEN 'ACTIVE' ELSE 'DISABLED' END AS value,
          COUNT(*) AS count
        FROM searched s GROUP BY value
        UNION ALL
        SELECT 'marketing',
          CASE WHEN s.\`marketingConsent\` THEN 'SUBSCRIBED' ELSE 'NOT_SUBSCRIBED' END,
          COUNT(*)
        FROM searched s GROUP BY 2
        UNION ALL
        SELECT 'tags', tag, COUNT(*)
        FROM searched s CROSS JOIN JSON_TABLE(JSON_EXTRACT(s.\`tags\`, '$'), '$[*]' COLUMNS(tag VARCHAR(40) PATH '$')) tag_values GROUP BY tag
        UNION ALL
        SELECT 'segments', 'NEW',
          COUNT(CASE WHEN s.\`createdAt\` >= NOW() - INTERVAL 30 DAY THEN 1 END)
        FROM searched s
        UNION ALL
        SELECT 'segments', 'REPEAT',
          COUNT(CASE WHEN s.\`paidOrderCount\` >= 2 THEN 1 END) FROM searched s
        UNION ALL
        SELECT 'segments', 'HIGH_VALUE',
          COUNT(CASE WHEN s.\`totalSpent\` >= 5000 THEN 1 END) FROM searched s
        UNION ALL
        SELECT 'segments', 'AT_RISK',
          COUNT(CASE WHEN s.\`paidOrderCount\` > 0 AND
            s.\`lastPaidOrderAt\` < NOW() - INTERVAL 90 DAY THEN 1 END) FROM searched s
        UNION ALL SELECT 'segments', 'INACTIVE', COUNT(CASE WHEN
          s.createdAt < NOW() - INTERVAL 90 DAY AND (s.lastPaidOrderAt IS NULL OR s.lastPaidOrderAt < NOW() - INTERVAL 90 DAY) THEN 1 END) FROM searched s
        UNION ALL SELECT 'segments', 'ABANDONED_CART', COUNT(CASE WHEN s.abandonedCart = 1 THEN 1 END) FROM searched s
        ORDER BY facet, value
      `),
    ]);
    const facets: Record<string, Array<{ value: string; count: number }>> = {
      statuses: [],
      marketing: [],
      tags: [],
      segments: [],
    };
    for (const facet of facetRows)
      facets[facet.facet]?.push({ value: facet.value, count: Number(facet.count) });
    const total = Number(countRows[0]?.count || 0);
    const summary = summaryRows[0];
    return {
      items: rows.map(persistentCustomerDto),
      pagination: pagination(input.page, input.limit, total),
      summary: {
        totalCustomers: Number(summary?.totalCustomers || 0),
        activeCustomers: Number(summary?.activeCustomers || 0),
        disabledCustomers: Number(summary?.disabledCustomers || 0),
        subscribedCustomers: Number(summary?.subscribedCustomers || 0),
        totalSpent: summary ? number(summary.totalSpent) : 0,
        currency: "INR" as const,
        spendByCurrency: jsonArray(summary?.spendByCurrency),
      },
      facets,
    };
  }

  async listAdminCustomerSegments() {
    const rows = await this.db.$queryRaw<Array<{ id: string; count: number }>>(
      Prisma.sql`
        WITH ${customerMetricsCte}
        SELECT 'NEW' AS id,
          COUNT(CASE WHEN \`createdAt\` >= NOW() - INTERVAL 30 DAY THEN 1 END) AS count
        FROM customer_metrics
        UNION ALL SELECT 'REPEAT', COUNT(CASE WHEN \`paidOrderCount\` >= 2 THEN 1 END)
          FROM customer_metrics
        UNION ALL SELECT 'HIGH_VALUE', COUNT(CASE WHEN \`totalSpent\` >= 5000 THEN 1 END)
          FROM customer_metrics
        UNION ALL SELECT 'AT_RISK', COUNT(CASE WHEN \`paidOrderCount\` > 0 AND
          \`lastPaidOrderAt\` < NOW() - INTERVAL 90 DAY THEN 1 END) FROM customer_metrics
        UNION ALL SELECT 'INACTIVE', COUNT(CASE WHEN createdAt < NOW() - INTERVAL 90 DAY
          AND (lastPaidOrderAt IS NULL OR lastPaidOrderAt < NOW() - INTERVAL 90 DAY) THEN 1 END) FROM customer_metrics
        UNION ALL SELECT 'ABANDONED_CART', COUNT(CASE WHEN abandonedCart = 1 THEN 1 END) FROM customer_metrics
      `,
    );
    const counts = new Map(rows.map((row) => [row.id, row.count]));
    return {
      items: customerSegmentDefinitions.map((definition) => ({
        ...definition,
        count: Number(counts.get(definition.id) || 0),
      })),
      generatedAt: new Date().toISOString(),
    };
  }

  async getAdminCustomerDetail(id: string) {
    const user = await this.db.user.findFirst({
      where: { id, role: "CUSTOMER" },
      select: {
        id: true,
        name: true,
        email: true,
        mobile: true,
        role: true,
        tags: true,
        note: true,
        customerMetafields: true,
        smsMarketingConsent: true,
        smsMarketingConsentUpdatedAt: true,
        marketingConsent: true,
        marketingConsentUpdatedAt: true,
        disabledAt: true,
        authVersion: true,
        createdAt: true,
        updatedAt: true,
        addresses: {
          orderBy: [{ isDefault: "desc" }, { id: "asc" }],
          take: 50,
        },
        orders: {
          select: {
            id: true,
            number: true,
            status: true,
            currency: true,
            subtotal: true,
            discount: true,
            tax: true,
            shipping: true,
            total: true,
            idempotencyKey: true,
            createdAt: true,
            items: { select: { quantity: true } },
          },
          orderBy: { createdAt: "desc" },
          take: 100,
        },
        returnRequests: {
          select: {
            id: true,
            orderId: true,
            status: true,
            reason: true,
            createdAt: true,
            order: { select: { number: true } },
          },
          orderBy: { createdAt: "desc" },
          take: 50,
        },
        supportTickets: {
          select: {
            id: true,
            number: true,
            subject: true,
            status: true,
            priority: true,
            updatedAt: true,
          },
          orderBy: { updatedAt: "desc" },
          take: 50,
        },
        _count: {
          select: {
            orders: true,
            returnRequests: true,
            supportTickets: true,
            addresses: true,
          },
        },
      },
    });
    if (!user)
      throw new AppError(404, "CUSTOMER_NOT_FOUND", "Customer not found");
    const metricRows = await this.db.$queryRaw<PersistentCustomerRow[]>(
      Prisma.sql`
        WITH ${customerMetricsCte}
        SELECT m.* FROM customer_metrics m WHERE m.\`id\` = ${id}
      `,
    );
    const profile = metricRows[0];
    if (!profile)
      throw new AppError(404, "CUSTOMER_NOT_FOUND", "Customer not found");
    return {
      ...persistentCustomerDto(profile),
      note: user.note || null,
      customerMetafields: user.customerMetafields,
      smsMarketingConsent: user.smsMarketingConsent,
      smsMarketingConsentUpdatedAt: user.smsMarketingConsentUpdatedAt?.toISOString() || null,
      addresses: user.addresses,
      orders: user.orders.map((order) => ({
        id: order.id,
        number: order.number,
        status: order.status,
        total: number(order.total),
        currency: order.currency,
        itemCount: order.items.reduce((sum, item) => sum + item.quantity, 0),
        createdAt: order.createdAt.toISOString(),
        detached: false,
      })),
      returns: user.returnRequests.map((item) => ({
        id: item.id,
        orderId: item.orderId,
        orderNumber: item.order.number,
        status: item.status,
        reason: item.reason,
        createdAt: item.createdAt.toISOString(),
      })),
      supportTickets: user.supportTickets.map((ticket) => ({
        ...ticket,
        updatedAt: ticket.updatedAt.toISOString(),
      })),
      counts: {
        orders: user._count.orders,
        returns: user._count.returnRequests,
        supportTickets: user._count.supportTickets,
        addresses: user._count.addresses,
      },
      retention: {
        purchaseHistoryOwnerRetainedAfterDeletion: true,
        customerIdentityDeletedOnAccountDeletion: true,
      },
    };
  }

  async updateAdminCustomer(
    id: string,
    input: {
      name?: string;
      contactMobile?: string | null;
      customerMetafields?: Record<string, string>;
      tags?: string[];
      note?: string | null;
      marketingConsent?: boolean;
      accountStatus?: "ACTIVE" | "DISABLED";
    },
    actorId: string,
  ) {
    return this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM \`User\` WHERE id = ${id} FOR UPDATE`;
      const before = await tx.user.findUnique({ where: { id } });
      if (!before || before.role !== "CUSTOMER")
        throw new AppError(404, "CUSTOMER_NOT_FOUND", "Customer not found");
      const now = new Date();
      const data: Prisma.UserUpdateInput = {};
      if (input.name !== undefined) data.name = input.name;
      if (input.contactMobile !== undefined && input.contactMobile !== before.contactMobile) {
        data.contactMobile = input.contactMobile;
        if (before.smsMarketingConsent) {
          data.smsMarketingConsent = false;
          data.smsMarketingConsentUpdatedAt = now;
        }
      }
      if (input.customerMetafields !== undefined) data.customerMetafields = input.customerMetafields;
      if (input.tags !== undefined) data.tags = normalizeCustomerTags(input.tags);
      if (input.note !== undefined) data.note = input.note || null;
      if (input.marketingConsent !== undefined) {
        data.marketingConsent = input.marketingConsent;
        if (input.marketingConsent !== before.marketingConsent)
          data.marketingConsentUpdatedAt = now;
      }
      if (input.accountStatus !== undefined)
        data.disabledAt = input.accountStatus === "DISABLED" ? before.disabledAt ?? now : null;
      if (input.accountStatus === "DISABLED" && !before.disabledAt)
        data.authVersion = { increment: 1 };
      const updated = await tx.user.update({ where: { id }, data });
      if (input.accountStatus === "DISABLED")
        await tx.session.updateMany({
          where: { userId: id, revokedAt: null },
          data: { revokedAt: now },
        });
      await tx.auditLog.create({
        data: {
          userId: actorId,
          action: "customer.updated",
          resource: "customer",
          resourceId: id,
          before: {
            tagsChanged: input.tags !== undefined,
            notePresent: Boolean(before.note),
            marketingConsent: before.marketingConsent,
            accountStatus: before.disabledAt ? "DISABLED" : "ACTIVE",
          },
          after: {
            customFieldsChanged: input.customerMetafields !== undefined,
            nameChanged: before.name !== updated.name,
            contactMobileChanged: before.contactMobile !== updated.contactMobile,
            notePresent: Boolean(updated.note),
            marketingConsent: updated.marketingConsent,
            accountStatus: updated.disabledAt ? "DISABLED" : "ACTIVE",
          },
        },
      });
      return updated;
    });
  }

  async listAdminReturnsPage(input: {
    search?: string;
    status?: string;
    page: number;
    limit: number;
  }) {
    const search = input.search?.trim();
    const searchedWhere: Prisma.ReturnRequestWhereInput = search
      ? {
          OR: [
            { reason: { contains: search } },
            { reasonCode: { contains: search } },
            { order: { number: { contains: search } } },
            {
              user: {
                is: {
                  OR: [
                    { name: { contains: search } },
                    { email: { contains: search } },
                    { mobile: { contains: search } },
                  ],
                },
              },
            },
          ],
        }
      : {};
    const where: Prisma.ReturnRequestWhereInput = {
      ...searchedWhere,
      ...(input.status ? { status: input.status } : {}),
    };
    const [rows, total, statusGroups] = await this.db.$transaction([
      this.db.returnRequest.findMany({
        where,
        include: {
          order: {
            select: {
              id: true,
              number: true,
              status: true,
              total: true,
              currency: true,
            },
          },
          user: { select: { id: true, name: true, email: true, mobile: true } },
          refund: { select: { id: true, status: true, amount: true } },
          _count: { select: { items: true } },
        },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip: (input.page - 1) * input.limit,
        take: input.limit,
      }),
      this.db.returnRequest.count({ where }),
      this.db.returnRequest.groupBy({
        by: ["status"],
        where: searchedWhere,
        _count: { id: true },
        orderBy: { status: "asc" },
      }),
    ]);
    return {
      items: rows.map((item) => ({
        id: item.id,
        status: item.status,
        reason: item.reason,
        reasonCode: item.reasonCode,
        reasonLabel: item.reasonLabel,
        notes: item.notes || null,
        createdAt: item.createdAt.toISOString(),
        updatedAt: item.updatedAt.toISOString(),
        itemCount: item._count.items,
        order: {
          id: item.order.id,
          number: item.order.number,
          status: item.order.status,
          total: number(item.order.total),
          currency: item.order.currency,
        },
        customer: item.user
          ? { ...item.user, mobile: item.user.mobile || null }
          : null,
        refund: item.refund
          ? {
              id: item.refund.id,
              status: item.refund.status,
              amount: number(item.refund.amount),
              currency: item.order.currency,
            }
          : null,
      })),
      pagination: pagination(input.page, input.limit, total),
      facets: {
        statuses: statusGroups.map((group) => ({
          value: group.status,
          count: (group._count as { id: number }).id,
        })),
      },
    };
  }

  async getAdminReturnDetail(id: string) {
    const item = await this.db.returnRequest.findUnique({
      where: { id },
      include: {
        order: {
          select: {
            id: true,
            number: true,
            status: true,
            total: true,
            currency: true,
          },
        },
        user: { select: { id: true, name: true, email: true, mobile: true } },
        refund: { select: { id: true, status: true, amount: true } },
        exchange: true,
        items: {
          include: {
            orderItem: { select: { id: true, name: true, sku: true } },
          },
          orderBy: { id: "asc" },
        },
      },
    });
    if (!item)
      throw new AppError(404, "RETURN_NOT_FOUND", "Return request not found");
    return {
      id: item.id,
      status: item.status,
      reason: item.reason,
      reasonCode: item.reasonCode,
      reasonLabel: item.reasonLabel,
      notes: item.notes || null,
      exchange: exchangeDto(item.exchange, true),
      createdAt: item.createdAt.toISOString(),
      updatedAt: item.updatedAt.toISOString(),
      itemCount: item.items.length,
      order: {
        id: item.order.id,
        number: item.order.number,
        status: item.order.status,
        total: number(item.order.total),
        currency: item.order.currency,
      },
      customer: item.user
        ? { ...item.user, mobile: item.user.mobile || null }
        : null,
      refund: item.refund
        ? {
            id: item.refund.id,
            status: item.refund.status,
            amount: number(item.refund.amount),
            currency: item.order.currency,
          }
        : null,
      manualReimbursement: item.exchange && item.exchange.status !== "CANCELLED" ? null : await this.getManualReimbursementDetail(id),
      items: item.items.map((entry) => ({
        id: entry.id,
        orderItemId: entry.orderItemId,
        name: entry.orderItem.name,
        sku: entry.orderItem.sku,
        quantity: entry.quantity,
        condition: entry.condition || null,
      })),
    };
  }

  async listAdminSupportPage(input: {
    search?: string;
    status?: string;
    priority?: string;
    page: number;
    limit: number;
  }) {
    const search = input.search?.trim();
    const searchedWhere: Prisma.SupportTicketWhereInput = search
      ? {
          OR: [
            { number: { contains: search } },
            { subject: { contains: search } },
            { guestEmail: { contains: search } },
            {
              user: {
                is: {
                  OR: [
                    { name: { contains: search } },
                    { email: { contains: search } },
                  ],
                },
              },
            },
          ],
        }
      : {};
    const where: Prisma.SupportTicketWhereInput = {
      ...searchedWhere,
      ...(input.status ? { status: input.status } : {}),
      ...(input.priority ? { priority: input.priority } : {}),
    };
    const [rows, total, statusGroups, priorityGroups] =
      await this.db.$transaction([
        this.db.supportTicket.findMany({
          where,
          include: {
            user: { select: { id: true, name: true, email: true, mobile: true } },
            messages: {
              select: { createdAt: true },
              orderBy: { createdAt: "desc" },
              take: 1,
            },
            _count: { select: { messages: true } },
          },
          orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
          skip: (input.page - 1) * input.limit,
          take: input.limit,
        }),
        this.db.supportTicket.count({ where }),
        this.db.supportTicket.groupBy({
          by: ["status"],
          where: searchedWhere,
          _count: { id: true },
          orderBy: { status: "asc" },
        }),
        this.db.supportTicket.groupBy({
          by: ["priority"],
          where: searchedWhere,
          _count: { id: true },
          orderBy: { priority: "asc" },
        }),
      ]);
    return {
      items: rows.map((ticket) => ({
        id: ticket.id,
        number: ticket.number,
        subject: ticket.subject,
        status: ticket.status,
        priority: ticket.priority,
        createdAt: ticket.createdAt.toISOString(),
        updatedAt: ticket.updatedAt.toISOString(),
        messageCount: ticket._count.messages,
        lastMessageAt: ticket.messages[0]?.createdAt.toISOString() ||
          ticket.createdAt.toISOString(),
        customer: ticket.user
          ? { ...ticket.user, mobile: ticket.user.mobile || null }
          : null,
        guestEmail: ticket.guestEmail,
      })),
      pagination: pagination(input.page, input.limit, total),
      facets: {
        statuses: statusGroups.map((group) => ({
          value: group.status,
          count: (group._count as { id: number }).id,
        })),
        priorities: priorityGroups.map((group) => ({
          value: group.priority,
          count: (group._count as { id: number }).id,
        })),
      },
    };
  }

  async getAdminSupportDetail(id: string, includeTestPreviews = false) {
    const ticket = await this.db.supportTicket.findUnique({
      where: { id },
      include: {
        order: { select: { id: true, number: true } },
        user: { select: { id: true, name: true, email: true, mobile: true } },
        _count: { select: { messages: true } },
        messages: {
          include: { author: { select: { id: true, name: true, role: true } } },
          orderBy: { createdAt: "desc" },
          take: 200,
        },
      },
    });
    if (!ticket)
      throw new AppError(404, "TICKET_NOT_FOUND", "Support ticket not found");
    const previews = includeTestPreviews && ticket.userId ? await this.db.notification.findMany({
      where: { userId: ticket.userId, template: "support.fixture_delivery", status: "LOCAL_PREVIEW",
        payload: { path: "$.ticketNumber", equals: ticket.number } },
      select: { channel: true, payload: true }, take: 200, orderBy: { createdAt: "desc" },
    }) : [];
    const byReply = new Map(previews.map(preview => [(preview.payload as { replyId: string }).replyId, preview.channel]));
    return {
      id: ticket.id,
      number: ticket.number,
      subject: ticket.subject,
      status: ticket.status,
      priority: ticket.priority,
      satisfaction: ticket.satisfaction,
      category: ticket.category,
      orderId: ticket.orderId,
      orderNumber: ticket.order?.number || null,
      escalatedAt: ticket.escalatedAt?.toISOString() ?? null,
      createdAt: ticket.createdAt.toISOString(),
      updatedAt: ticket.updatedAt.toISOString(),
      messageCount: ticket._count.messages,
      lastMessageAt:
        ticket.messages[0]?.createdAt.toISOString() ||
        ticket.createdAt.toISOString(),
      customer: ticket.user
        ? { ...ticket.user, mobile: ticket.user.mobile || null }
        : null,
      guestEmail: ticket.guestEmail,
      messages: ticket.messages.slice().reverse().map((message) => ({
        id: message.id,
        body: message.body,
        internal: message.internal,
        createdAt: message.createdAt.toISOString(),
        author: message.author,
        ...(byReply.has(message.id) && { localDelivery: byReply.get(message.id) }),
      })),
    };
  }

  async createSupportTicket(
    userId: string,
    input: { subject: string; message: string; priority: string; category?: string; orderId?: string },
  ) {
    const number = `SUP-${Date.now().toString(36).toUpperCase()}-${crypto
      .randomBytes(3)
      .toString("hex")
      .toUpperCase()}`;
    return this.db.$transaction(async tx => {
      if (input.orderId && !await tx.order.findFirst({ where: { id: input.orderId, userId }, select: { id: true } }))
        throw new AppError(404, "ORDER_NOT_FOUND", "That order is not available for this account.");
      if (!input.orderId && ["ORDER", "PAYMENT", "RETURN"].includes(input.category || "GENERAL"))
        throw new AppError(422, "SUPPORT_ORDER_REQUIRED", "Choose the order related to your question.");
      const ticket = await tx.supportTicket.create({
        data: {
          number,
          userId,
          subject: input.subject,
          priority: input.priority,
          category: input.category ?? "GENERAL",
          orderId: input.orderId,
          messages: { create: { authorId: userId, body: input.message } },
        },
        include: { messages: true },
      });
      await queueSupportLifecycleEmail(tx, ticket, ticket.id);
      return ticket;
    });
  }
  listSupportTickets(userId?: string) {
    return this.db.supportTicket.findMany({
      where: userId ? { userId } : undefined,
      include: {
        messages: {
          where: userId ? { internal: false } : undefined,
          orderBy: { createdAt: "asc" },
          take: 100,
        },
        user: { select: { name: true, email: true } },
      },
      orderBy: { updatedAt: "desc" },
      take: userId ? 50 : 100,
    });
  }
  async replySupportTicket(
    id: string,
    actorId: string,
    message: string,
    status: string | undefined,
    customerId?: string,
    internal = false,
    testDelivery?: { channel: "EMAIL" | "WHATSAPP"; requestKey: string },
  ) {
    return this.db.$transaction(async (tx) => {
      if (testDelivery) await tx.$queryRaw`SELECT id FROM SupportTicket WHERE id = ${id} FOR UPDATE`;
      const ticket = await tx.supportTicket.findFirst({
        where: { id, ...(customerId ? { userId: customerId } : {}) },
      });
      if (!ticket)
        throw new AppError(404, "TICKET_NOT_FOUND", "Support ticket not found");
      const detail = () => tx.supportTicket.findUniqueOrThrow({ where: { id }, include: {
        user: { select: { id: true, name: true, email: true, mobile: true } },
        messages: {
          where: customerId ? { internal: false } : undefined,
          include: { author: { select: { id: true, name: true, role: true } } },
          orderBy: { createdAt: "desc" },
          take: 200,
        },
      } });
      const nextStatus =
        status || (internal ? ticket.status : customerId ? "OPEN" : "WAITING_CUSTOMER");
      const requestDigest = testDelivery ? crypto.createHash("sha256").update(JSON.stringify([id, actorId, message, status, testDelivery.channel])).digest("hex") : undefined;
      if (testDelivery) {
        const previous = await tx.notification.findUnique({ where: { id: testDelivery.requestKey }, select: { payload: true } });
        if (previous) {
          const reference = previous.payload as { digest?: string } | null;
          if (reference?.digest !== requestDigest) throw new AppError(409, "SUPPORT_PREVIEW_CONFLICT", "The reply request identifier belongs to a different preview.");
          return detail();
        }
        if (!ticket.userId) throw new AppError(422, "SUPPORT_PREVIEW_ACCOUNT_REQUIRED", "Choose a conversation owned by a customer account.");
      }
      const reply = await tx.supportMessage.create({
        data: { ticketId: id, authorId: actorId, body: message, internal },
      });
      await tx.supportTicket.update({
        where: { id },
        data: { status: nextStatus },
      });
      if (!customerId)
        await tx.auditLog.create({
          data: {
            userId: actorId,
            action: internal ? "support.internal_note_added" : "support.replied",
            resource: "support_ticket",
            resourceId: id,
            before: { status: ticket.status },
            after: { status: nextStatus, internal, ...(testDelivery && { testChannel: testDelivery.channel }) },
          },
        });
      if (!customerId && !internal) await queueSupportLifecycleEmail(tx, ticket, reply.id, true, Boolean(testDelivery));
      if (testDelivery) await tx.notification.create({ data: { id: testDelivery.requestKey, userId: ticket.userId,
        channel: testDelivery.channel, status: "LOCAL_PREVIEW", template: "support.fixture_delivery",
        destination: testDelivery.channel === "EMAIL" ? "support-recipient@example.test" : "whatsapp-synthetic-recipient",
        payload: { digest: requestDigest!, ticketNumber: ticket.number, replyId: reply.id },
      } });
      return detail();
    }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted });
  }

  async updateSupportTicket(
    id: string,
    input: { status?: string; priority?: string },
    actorId: string,
  ) {
    return this.db.$transaction(async (tx) => {
      const ticket = await tx.supportTicket.findUnique({ where: { id } });
      if (!ticket)
        throw new AppError(404, "TICKET_NOT_FOUND", "Support ticket not found");
      const updated = await tx.supportTicket.update({
        where: { id },
        data: { status: input.status, priority: input.priority },
      });
      await tx.auditLog.create({
        data: {
          userId: actorId,
          action: "support.updated",
          resource: "support_ticket",
          resourceId: id,
          before: { status: ticket.status, priority: ticket.priority },
          after: { status: updated.status, priority: updated.priority },
        },
      });
      return updated;
    });
  }

  async readCartItems(key: string) {
    const userId = key.startsWith("user:") ? key.slice(5) : undefined;
    const guestToken = key.startsWith("guest:") ? key.slice(6) : undefined;
    const cart = userId
      ? await this.db.cart.findFirst({ where: { userId }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], include: { items: true } })
      : guestToken ? await this.db.cart.findUnique({ where: { guestToken }, include: { items: true } }) : null;
    return (cart?.items || []).map(item => ({ variantId: item.variantId, quantity: item.quantity }));
  }

  async readWishlistProductIds(userId: string) {
    return (await this.db.wishlistItem.findMany({ where: { userId }, select: { productId: true } })).map(item => item.productId);
  }

  async reorderToCart(userId: string, orderId: string, authVersion: number) {
    return this.db.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM \`User\` WHERE id = ${userId} FOR UPDATE`;
      const owner = await tx.user.findFirst({ where: { id: userId, authVersion, disabledAt: null, role: "CUSTOMER" }, select: { id: true } });
      if (!owner) throw new AppError(401, "INVALID_TOKEN", "Session is invalid or expired");
      const order = await tx.order.findFirst({ where: { id: orderId, userId }, include: { items: { select: { variantId: true, name: true, quantity: true } } } });
      if (!order) throw new AppError(404, "ORDER_NOT_FOUND", "Order not found");
      const products = await tx.product.findMany({ where: { ...storefrontProductWhere(), variants: { some: { id: { in: order.items.map(item => item.variantId) } } } }, include: productInclude });
      let cart = await tx.cart.findFirst({ where: { userId }, include: { items: true }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] });
      const result = planReorder(order.items, products.map(toStoredProduct), new Map(cart?.items.map(item => [item.variantId, item.quantity])));
      if (result.changes.length) {
        cart ||= await tx.cart.create({ data: { userId }, include: { items: true } });
        for (const item of result.changes) {
          await tx.cartItem.upsert({ where: { cartId_variantId: { cartId: cart.id, variantId: item.variantId } }, update: { quantity: item.quantity }, create: { cartId: cart.id, ...item } });
          await checkCartLimit(tx, cart.id, item.variantId, userId);
        }
      }
      return { items: result.items };
    });
  }

  async saveCartItem(key: string, variantId: string, quantity: number) {
    for (let attempt = 0; ; attempt++) {
      try {
        await this.db.$transaction(async tx => {
          const userId = key.startsWith("user:") ? key.slice(5) : undefined;
          const guestToken = key.startsWith("guest:") ? key.slice(6) : undefined;
          // Cart.userId predates a uniqueness constraint. Locking the existing
          // owner serializes first-cart creation without deleting legacy carts.
          if (userId) await tx.$queryRaw`SELECT id FROM User WHERE id = ${userId} FOR UPDATE`;
          let cart = userId
            ? await tx.cart.findFirst({ where: { userId }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] })
            : guestToken ? await tx.cart.findUnique({ where: { guestToken } }) : null;
          if (!cart && quantity === 0) return;
          cart ||= await tx.cart.create({ data: { userId, guestToken, expiresAt: guestToken ? new Date(Date.now() + 30 * 86_400_000) : undefined } });
          await tx.$queryRaw`SELECT id FROM \`Cart\` WHERE id = ${cart.id} FOR UPDATE`;
          if (quantity === 0) await tx.cartItem.deleteMany({ where: { cartId: cart.id, variantId } });
          else await tx.cartItem.upsert({
            where: { cartId_variantId: { cartId: cart.id, variantId } }, update: { quantity }, create: { cartId: cart.id, variantId, quantity },
          });
          if (quantity) await checkCartLimit(tx, cart.id, variantId, userId);
          await tx.cart.update({ where: { id: cart.id }, data: { updatedAt: new Date() } });
        });
        return;
      } catch (error) {
        // A guest's first writes can race on the unique token or item key.
        // Retry only rolled-back constraint/deadlock transactions, never an
        // unknown network outcome; absolute quantities make these writes safe.
        if (attempt >= 2 || !(error instanceof Prisma.PrismaClientKnownRequestError) || !["P2002", "P2034"].includes(error.code)) throw error;
      }
    }
  }

  async saveWishlist(userId: string, productId: string, saved: boolean) {
    if (saved)
      await this.db.wishlistItem.createMany({
        data: [{ userId, productId }], skipDuplicates: true,
      });
    else
      await this.db.wishlistItem.deleteMany({ where: { userId, productId } });
  }

  async readCoupon(code: string) {
    const coupon = await this.db.coupon.findUnique({ where: { code: code.trim().toUpperCase() }, include: couponInclude });
    return coupon ? toStoredCoupon(coupon, coupon._count.orders) : null;
  }

  async readCoupons() {
    return (await this.db.coupon.findMany({ include: couponInclude, orderBy: { code: "asc" } })).map(coupon => toStoredCoupon(coupon, coupon._count.orders));
  }

  async readCouponReport(query: CouponReportQuery) {
    const { from, until } = orderExportDates(query);
    const unpaid = Prisma.sql`o.status IN (${Prisma.join(couponUnpaidStatuses)})`;
    const closed = Prisma.sql`o.status IN (${Prisma.join(couponClosedStatuses)})`;
    const included = Prisma.sql`NOT (${unpaid} OR ${closed})`;
    const discount = Prisma.sql`JSON_EXTRACT(o.addressSnapshot, '$.discounts.coupon')`;
    const recordedDiscount = Prisma.sql`COALESCE(JSON_TYPE(${discount}) IN ('INTEGER', 'DOUBLE', 'DECIMAL'), false)`;
    type Row = Pick<CouponReportRow, "code" | "currency"> & Record<Exclude<keyof CouponReportRow, "code" | "currency">, number | bigint | Prisma.Decimal>;
    const rows = await this.db.$queryRaw<Row[]>`
      SELECT c.code, o.currency, COUNT(*) AS placed,
        SUM(CASE WHEN ${unpaid} THEN 1 ELSE 0 END) AS unpaid,
        SUM(CASE WHEN ${closed} THEN 1 ELSE 0 END) AS closed,
        SUM(CASE WHEN ${included} THEN 1 ELSE 0 END) AS orders,
        SUM(CASE WHEN ${included} THEN o.total ELSE 0 END) AS orderValue,
        SUM(CASE WHEN ${included} AND ${recordedDiscount} THEN CAST(JSON_UNQUOTE(${discount}) AS DECIMAL(12, 2)) ELSE 0 END) AS itemDiscount,
        SUM(CASE WHEN ${included} AND NOT ${recordedDiscount} THEN 1 ELSE 0 END) AS itemDiscountUnknown,
        SUM(CASE WHEN ${included} AND JSON_UNQUOTE(JSON_EXTRACT(o.addressSnapshot, '$.discounts.couponFreeShipping')) = 'true' THEN 1 ELSE 0 END) AS freeShippingOrders
      FROM \`Order\` o INNER JOIN \`Coupon\` c ON c.id = o.couponId
      WHERE o.createdAt >= ${from!} AND o.createdAt < ${until!}
      GROUP BY c.code, o.currency
      ORDER BY orders DESC, placed DESC, c.code, o.currency
      LIMIT ${couponReportLimit + 1}
    `;
    return couponReport(rows.map(row => ({
      code: row.code, currency: row.currency, placed: Number(row.placed), unpaid: Number(row.unpaid), closed: Number(row.closed),
      orders: Number(row.orders), orderValue: Number(row.orderValue), itemDiscount: Number(row.itemDiscount),
      itemDiscountUnknown: Number(row.itemDiscountUnknown), freeShippingOrders: Number(row.freeShippingOrders),
    })));
  }

  async readExistingProductIds(ids: string[]) {
    return (await this.db.product.findMany({ where: { id: { in: ids }, deletedAt: null }, select: { id: true } })).map(product => product.id);
  }

  async saveCoupon(coupon: Omit<StoredCoupon, "used">, createOnly = false, actorId?: string, approvedRevision?: string) {
    const data = couponColumns(coupon);
    try {
      await this.db.$transaction(async tx => {
        if (approvedRevision !== undefined && await readWorkflowCouponRevision(tx, coupon.code) !== approvedRevision)
          throw new AppError(409, "WORKFLOW_APPROVAL_STALE", "This coupon changed since the request was approved.");
        await validateCouponTargets(tx, coupon);
        const saved = createOnly ? await tx.coupon.create({ data: { code: coupon.code, ...data } })
          : await tx.coupon.upsert({ where: { code: coupon.code }, update: data, create: { code: coupon.code, ...data } });
        if (actorId) await tx.auditLog.create({ data: { userId: actorId, action: "coupon.saved", resource: "Coupon", resourceId: saved.id,
          after: { code: coupon.code, appliesTo: data.appliesTo, firstOrderOnly: data.firstOrderOnly, combinesWithOnlineOffer: data.combinesWithOnlineOffer },
        } });
      }, { isolationLevel: "Serializable" });
    } catch (error) {
      if (createOnly && error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002")
        throw new AppError(409, "COUPON_EXISTS", "This coupon code already exists. Choose another code or edit the existing coupon.");
      throw error;
    }
  }

  async couponUsageForUser(code: string, userId: string) {
    const coupon = await this.db.coupon.findUnique({ where: { code }, select: { id: true, perUserLimit: true } });
    if (!coupon) return null;
    const used = await this.db.order.count({ where: { couponId: coupon.id, userId } });
    return { used, limit: coupon.perUserLimit };
  }

  async archiveCoupon(code: string) {
    return this.db.coupon.updateMany({ where: { code }, data: { enabled: false } });
  }

  async transitionOrder(
    orderId: string,
    from: string,
    to: string,
    actorId?: string,
    source = "ADMIN",
    closedPaymentReference?: string,
    approvalId?: string,
    expectedRevision?: number,
  ) {
    await this.db.$transaction(async (tx) => {
      const current = await tx.$queryRaw<Array<{ status: OrderStatus; userId: string | null; workspaceRevision: number; archivedAt: Date | null }>>`SELECT \`status\`, \`userId\`, \`workspaceRevision\`, \`archivedAt\` FROM \`Order\` WHERE id = ${orderId} FOR UPDATE`;
      if (!current[0]) throw new AppError(404, "ORDER_NOT_FOUND", "Order not found");
      if (source === "CUSTOMER_CANCELLATION" && (!actorId || current[0].userId !== actorId || to !== "CANCELLED"))
        throw new AppError(404, "ORDER_NOT_FOUND", "Order not found");
      await assertStandardOrder(tx, orderId);
      if (expectedRevision !== undefined && (current[0].workspaceRevision !== expectedRevision || current[0].archivedAt))
        throw new AppError(409, "ORDER_REVISION_CHANGED", "This order changed before the bulk action was saved.");
      if (["SHIPPED", "OUT_FOR_DELIVERY", "DELIVERED"].includes(to)) await assertWholeShipment(tx, orderId);
      if (["OUT_FOR_DELIVERY", "DELIVERED"].includes(to)) {
        await assertDeliveryExceptionResolved(tx, orderId);
        const pickup = await tx.shipment.findFirst({ where: { orderId, provider: "pickup" }, select: { id: true } });
        if (pickup) throw new AppError(409, "PICKUP_REQUIRES_HANDOFF", "Use the store pickup handoff to fulfill this order.");
      }
      if (source === "CUSTOMER_CANCELLATION") {
        if (current[0].status === "CANCELLED") return;
        const order = await tx.order.findUniqueOrThrow({ where: { id: orderId }, include: orderOperationsInclude });
        assertCustomerCancellation(toStoredOrder(order));
      }
      if (current[0].status === to) return;
      if (current[0].status !== from) throw new AppError(409, "STALE_ORDER_STATE", "Order state changed; reload and try again");
      const cancellationApproval = to === "CANCELLED" ? await requireCancellationApproval(tx, orderId, source, approvalId) : null;
      if (to === "CANCELLED") {
        const shipment = await tx.shipment.findFirst({ where: { orderId }, select: { id: true } });
        if (shipment) throw new AppError(409, "SHIPMENT_ALREADY_CREATED", "A courier shipment already exists. Resolve the shipment before cancelling.");
        const payments = await tx.payment.findMany({ where: { orderId }, select: { status: true, provider: true, externalId: true }, orderBy: { createdAt: "desc" } });
        for (const payment of payments) {
          if (payment === payments[0] || ["CAPTURED", "PARTIALLY_REFUNDED"].includes(payment.status))
            assertCancellationPayment(payment, closedPaymentReference);
        }
      }
      if (["CONFIRMED", "PROCESSING", "PACKED"].includes(to)) {
        if (to !== "CONFIRMED") {
          const order = await tx.order.findUniqueOrThrow({ where: { id: orderId }, select: { addressSnapshot: true } });
          assertConfirmedCod(order.addressSnapshot);
        }
        const payment = await tx.payment.findFirst({ where: { orderId }, select: { status: true }, orderBy: { createdAt: "desc" } });
        assertFulfillablePayment(payment?.status);
      }
      if (to === "PACKED") {
        const packing = await tx.orderPacking.findUnique({ where: { orderId } });
        if (packing) {
          const checks = packing.checks as Record<string, unknown> | null;
          const items = await tx.orderItem.findMany({ where: { orderId }, select: { id: true, quantity: true } });
          if (!items.length || items.some(item => checks?.[item.id] !== item.quantity))
            throw new AppError(409, "PACKING_INCOMPLETE", "Verify every item quantity in the packing checklist first.");
          await tx.orderPacking.update({ where: { orderId }, data: { revision: { increment: 1 }, packedAt: new Date() } });
        }
      }
      const inventoryAction =
        to === "PAID"
          ? "COMMIT"
          : to === "FAILED"
            ? "RELEASE"
            : to === "CANCELLED"
              ? "CANCEL"
              : from === "FAILED" && to === "PAYMENT_PENDING"
                ? "RESERVE"
                : null;
      if (inventoryAction) {
        // Older reconciliation commits recorded the order transition but omitted the stock ledger entry.
        const legacyReconciliationCommit = inventoryAction === "CANCEL" && Boolean(await tx.orderHistory.findFirst({
          where: { orderId, fromStatus: "PAYMENT_PENDING", toStatus: "PAID", source: { endsWith: ":reconciliation" } },
          select: { id: true },
        }));
        const items = await tx.orderItem.findMany({
          where: { orderId, inventoryTracked: true },
          select: { variantId: true, quantity: true, sku: true },
        });
        for (const item of items) {
          const inventory = await tx.inventory.findUnique({ where: { variantId: item.variantId } });
          if (!inventory)
            throw new AppError(409, "INVENTORY_NOT_FOUND", `Inventory is missing for ${item.sku}`);
          const wasCommitted = legacyReconciliationCommit || Boolean(await tx.inventoryMovement.findFirst({
            where: { inventoryId: inventory.id, referenceId: orderId, reason: "ORDER_COMMITTED" },
          }));
          const wasRestocked = Boolean(await tx.inventoryMovement.findFirst({
            where: { inventoryId: inventory.id, referenceId: orderId, reason: "ORDER_CANCELLED_RESTOCK" },
          }));
          let changed = 1;
          let reason = "";
          let quantity = 0;
          if (inventoryAction === "COMMIT" && !wasCommitted) {
            changed = await tx.$executeRaw`UPDATE \`Inventory\` SET \`onHand\` = \`onHand\` - ${item.quantity}, \`reserved\` = \`reserved\` - ${item.quantity}, \`version\` = \`version\` + 1 WHERE \`variantId\` = ${item.variantId} AND \`onHand\` >= ${item.quantity} AND \`reserved\` >= ${item.quantity}`;
            reason = "ORDER_COMMITTED";
            quantity = -item.quantity;
          } else if (inventoryAction === "RELEASE" && !wasCommitted) {
            changed = await tx.$executeRaw`UPDATE \`Inventory\` SET \`reserved\` = \`reserved\` - ${item.quantity}, \`version\` = \`version\` + 1 WHERE \`variantId\` = ${item.variantId} AND \`reserved\` >= ${item.quantity}`;
            reason = "ORDER_RESERVATION_RELEASED";
          } else if (inventoryAction === "CANCEL" && wasCommitted && !wasRestocked) {
            changed = await tx.$executeRaw`UPDATE \`Inventory\` SET \`onHand\` = \`onHand\` + ${item.quantity}, \`version\` = \`version\` + 1 WHERE \`variantId\` = ${item.variantId}`;
            reason = "ORDER_CANCELLED_RESTOCK";
            quantity = item.quantity;
          } else if (inventoryAction === "CANCEL" && !wasCommitted) {
            changed = await tx.$executeRaw`UPDATE \`Inventory\` SET \`reserved\` = \`reserved\` - ${item.quantity}, \`version\` = \`version\` + 1 WHERE \`variantId\` = ${item.variantId} AND \`reserved\` >= ${item.quantity}`;
            reason = "ORDER_RESERVATION_RELEASED";
          } else if (inventoryAction === "RESERVE") {
            changed = await tx.$executeRaw`UPDATE \`Inventory\` SET \`reserved\` = \`reserved\` + ${item.quantity}, \`version\` = \`version\` + 1 WHERE \`variantId\` = ${item.variantId} AND tracked = TRUE AND \`onHand\` - \`reserved\` >= ${item.quantity}`;
            reason = "ORDER_RETRY_RESERVED";
          }
          if (changed !== 1)
            throw new AppError(409, "INVENTORY_STATE_CONFLICT", `Inventory changed for ${item.sku}; reload and try again`);
          if (reason)
            await tx.inventoryMovement.create({
              data: { inventoryId: inventory.id, quantity, reason, referenceId: orderId },
            });
        }
      }
      const receivedReturn =
        from === "RETURN_APPROVED" && to === "RETURNED"
          ? await tx.returnRequest.findFirst({
              where: { orderId, status: "APPROVED" },
              orderBy: { updatedAt: "desc" },
              select: { id: true },
            })
          : null;
      if (from === "RETURN_APPROVED" && to === "RETURNED" && !receivedReturn)
        throw new AppError(
          409,
          "RETURN_REQUEST_MISSING",
          "An approved return request is required before receiving a return",
        );
      const changed = await tx.order.updateMany({
        where: { id: orderId, status: from as OrderStatus },
        data: { status: to as OrderStatus },
      });
      if (changed.count !== 1)
        throw new AppError(
          409,
          "STALE_ORDER_STATE",
          "Order state changed; reload and try again",
        );
      if (["SHIPPED", "OUT_FOR_DELIVERY", "DELIVERED", "CANCELLED", "RETURNED"].includes(to)) {
          const manualShipments = await tx.shipment.findMany({ where: { orderId, provider: "manual", NOT: splitShipmentWhere(orderId) }, select: { id: true } });
        if (manualShipments.length) {
          await tx.shipment.updateMany({ where: { orderId, provider: "manual" }, data: { status: to } });
          await tx.trackingEvent.createMany({ data: manualShipments.map(shipment => ({ shipmentId: shipment.id, providerEventId: `manual:${shipment.id}:${from}:${to}`, status: to, occurredAt: new Date() })), skipDuplicates: true });
        }
      }
      if (receivedReturn) {
        const changedReturn = await tx.returnRequest.updateMany({
          where: { id: receivedReturn.id, status: "APPROVED" },
          data: { status: "RECEIVED" },
        });
        if (changedReturn.count !== 1)
          throw new AppError(
            409,
            "STALE_RETURN_STATE",
            "Return state changed; reload and try again",
          );
      }
      await tx.orderHistory.create({
        data: {
          orderId,
          fromStatus: from as OrderStatus,
          toStatus: to as OrderStatus,
          actorId,
          source,
        },
      });
      await tx.auditLog.create({
        data: {
          userId: actorId,
          action: "order.status_changed",
          resource: "order",
          resourceId: orderId,
          before: { status: from },
          after: { status: to },
        },
      });
      if (to === "CANCELLED") await queueOrderLifecycleEmail(tx, orderId, "order.cancelled", orderId, { status: to });
      if (to === "CANCELLED") await restoreGiftCardOnCancellation(tx, orderId, actorId);
      if (cancellationApproval && actorId) await markCancellationExecuted(tx, cancellationApproval, actorId);
      if (to === "PROCESSING") await queueOrderLifecycleEmail(tx, orderId, "order.processing", orderId, { status: to });
      if (to === "OUT_FOR_DELIVERY") await queueOrderLifecycleEmail(tx, orderId, "order.out_for_delivery", orderId, { status: to });
      if (to === "DELIVERED") await queueOrderLifecycleEmail(tx, orderId, "order.delivered", orderId, { status: to });
      if (receivedReturn) await queueOrderLifecycleEmail(tx, orderId, "return.received", receivedReturn.id, { status: "RECEIVED", returnNumber: receivedReturn.id });
    });
  }

  async saveShipment(
    orderId: string,
    provider: string,
    result: { shipmentId: string; awb?: string; trackingUrl?: string; courier?: string },
    actorId?: string,
  ) {
    return this.db.$transaction(async tx => {
      const [order] = await tx.$queryRaw<Array<{ status: OrderStatus }>>`SELECT status FROM \`Order\` WHERE id = ${orderId} FOR UPDATE`;
      if (order?.status === "PACKED") {
        const row = await tx.order.findUniqueOrThrow({ where: { id: orderId }, select: { addressSnapshot: true } });
        const snapshot = row.addressSnapshot as StoredOrder["invoiceSnapshot"];
        if (snapshot?.shippingSelection?.fulfillment === "PICKUP")
          throw new AppError(409, "PICKUP_REQUIRES_HANDOFF", "Use the store pickup handoff to fulfill this order.");
      }
      await assertWholeShipment(tx, orderId);
      const idempotencyKey = `ship:${orderId}`;
      const existing = await tx.shipment.findUnique({ where: { idempotencyKey } });
      if (existing && existing.status !== "AWAITING_AWB" && order?.status !== "PACKED")
        return { duplicate: true };
      if (order?.status !== "PACKED")
        throw new AppError(409, "ORDER_NOT_PACKED", "Only packed orders can be shipped");
      await this.assertDispatchPayment(tx, orderId);
      if (existing && (existing.provider !== provider || (existing.externalId && existing.externalId !== result.shipmentId)))
        throw new AppError(409, "SHIPMENT_CONFLICT", "The order already has a different shipment reference");
      const data = {
        orderId,
        provider,
        externalId: result.shipmentId,
        awb: result.awb,
        courier: result.courier,
        trackingUrl: result.trackingUrl,
        status: "SHIPPED",
        idempotencyKey,
      };
      const shipment = await tx.shipment.upsert({ where: { idempotencyKey }, update: data, create: data });
      await tx.order.update({ where: { id: orderId }, data: { status: "SHIPPED" } });
      await tx.orderHistory.create({ data: { orderId, fromStatus: "PACKED", toStatus: "SHIPPED", actorId, source: "SHIPPING" } });
      await tx.trackingEvent.create({ data: { shipmentId: shipment.id, providerEventId: `dispatch:${shipment.id}`, status: "SHIPPED", occurredAt: new Date() } });
      await tx.auditLog.create({ data: { userId: actorId, action: "order.status_changed", resource: "order", resourceId: orderId, before: { status: "PACKED" }, after: { status: "SHIPPED" } } });
      await queueOrderLifecycleEmail(tx, orderId, "order.dispatched", orderId, {
        status: "SHIPPED", ...(result.awb ? { trackingNumber: result.awb } : {}), ...(result.courier ? { courier: result.courier } : {}),
      });
      return { duplicate: false };
    });
  }

  private async assertDispatchPayment(tx: Prisma.TransactionClient, orderId: string) {
    const order = await tx.order.findUniqueOrThrow({ where: { id: orderId }, select: { addressSnapshot: true } });
    assertConfirmedCod(order.addressSnapshot);
    const payment = await tx.payment.findFirst({ where: { orderId }, select: { id: true, amount: true, status: true }, orderBy: { createdAt: "desc" } });
    assertFulfillablePayment(payment?.status);
    if (!payment) return;
    const refunds = await tx.refund.aggregate({ where: { paymentId: payment.id, status: { in: ["PENDING", "SUCCEEDED"] } }, _sum: { amount: true } });
    if (refunds._sum.amount && refunds._sum.amount.gte(payment.amount))
      throw new AppError(409, "ORDER_REFUND_IN_PROGRESS", "Wait for the full refund to settle before dispatching this order.");
  }

  async recordParcelDispatch(orderId: string, actorId: string, key: string, input: SplitDispatch) {
    return this.db.$transaction(tx => recordSplitDispatch(tx, orderId, actorId, key, input, () => this.assertDispatchPayment(tx, orderId)));
  }

  async recordParcelDelivery(orderId: string, shipmentId: string, actorId: string, status: SplitDeliveryStatus) {
    return this.db.$transaction(tx => recordSplitDelivery(tx, orderId, shipmentId, actorId, status));
  }

  async saveShipmentCheckpoint(orderId: string, shipmentId?: string) {
    return this.db.$transaction(async tx => {
      const [order] = await tx.$queryRaw<Array<{ status: OrderStatus }>>`SELECT status FROM \`Order\` WHERE id = ${orderId} FOR UPDATE`;
      if (order?.status !== "PACKED") throw new AppError(409, "ORDER_NOT_PACKED", "Only packed orders can be shipped");
      await assertWholeShipment(tx, orderId);
      if (!shipmentId) await this.assertDispatchPayment(tx, orderId);
      const idempotencyKey = `ship:${orderId}`;
      const record = await tx.shipment.upsert({
        where: { idempotencyKey }, update: {},
        create: { orderId, provider: "shiprocket", externalId: shipmentId, status: "AWAITING_AWB", idempotencyKey },
      });
      if (record.provider !== "shiprocket" || (record.externalId && shipmentId && record.externalId !== shipmentId))
        throw new AppError(409, "SHIPMENT_CONFLICT", "The order already has a different shipment reference");
      if (shipmentId && !record.externalId) {
        await tx.shipment.update({ where: { id: record.id }, data: { externalId: shipmentId } });
        return shipmentId;
      }
      return record.externalId ?? undefined;
    });
  }

  async applyShiprocketTracking(event: ShiprocketTrackingEvent, receipt?: ProviderReceipt) {
    const [shipment, duplicate] = await this.db.shipment.findMany({ where: { provider: "shiprocket", awb: event.awb }, select: { id: true, orderId: true }, take: 2 });
    if (duplicate) throw new AppError(409, "WEBHOOK_RESOURCE_AMBIGUOUS", "The provider shipment reference needs manual review.");
    if (!shipment) throw new AppError(404, "SHIPMENT_NOT_FOUND", "Webhook shipment was not found");
    await this.db.$transaction(async tx => {
      const [order] = await tx.$queryRaw<Array<{ status: OrderStatus }>>`SELECT status FROM \`Order\` WHERE id = ${shipment.orderId} FOR UPDATE`;
      if (!order) throw new AppError(404, "ORDER_NOT_FOUND", "Order not found");
      if (receipt && !await claimProviderReceipt(tx, receipt)) return;
      const shipmentState = await tx.shipment.findUniqueOrThrow({
        where: { id: shipment.id }, select: { status: true, provider: true, awb: true, orderId: true },
      });
      if (shipmentState.provider !== "shiprocket" || shipmentState.awb !== event.awb || shipmentState.orderId !== shipment.orderId)
        throw new AppError(409, "WEBHOOK_RESOURCE_MISMATCH", "Provider shipment binding changed before webhook processing.");
      const latest = await tx.trackingEvent.findFirst({ where: { shipmentId: shipment.id }, orderBy: { occurredAt: "desc" } });
      const recorded = await tx.trackingEvent.createMany({ skipDuplicates: true, data: {
        shipmentId: shipment.id, providerEventId: `shiprocket:${event.eventId}`, status: event.status, occurredAt: event.occurredAt,
      } });
      if (!recorded.count) return;
      const target = shiprocketOrderStatus(order.status, event.status);
      if (!isCurrentShiprocketTracking(shipmentState.status, latest?.occurredAt.getTime(), event, target)) return;
      await tx.shipment.update({ where: { id: shipment.id }, data: { status: event.status } });
      if (["UNDELIVERED", "RETURN_TO_SENDER", "RETURNED_TO_SENDER"].includes(event.status) && event.status !== shipmentState.status)
        await queueOrderLifecycleEmail(tx, shipment.orderId, "order.delivery_update", event.eventId, { status: event.status });
      if (target) {
        await tx.order.update({ where: { id: shipment.orderId }, data: { status: target } });
        await tx.orderHistory.create({ data: {
          orderId: shipment.orderId, fromStatus: order.status, toStatus: target, source: "shiprocket", createdAt: event.occurredAt,
        } });
        if (target === "DELIVERED")
          await queueOrderLifecycleEmail(tx, shipment.orderId, "order.delivered", shipment.orderId, { status: target });
        if (target === "OUT_FOR_DELIVERY") await queueOrderLifecycleEmail(tx, shipment.orderId, "order.out_for_delivery", shipment.orderId, { status: target });
      }
    });
  }

  async shipmentContext(orderId: string) {
    const order = await this.db.order.findUnique({
      where: { id: orderId },
      include: { items: { include: { variant: { select: { weightGrams: true } } } } },
    });
    if (!order) throw new AppError(404, "ORDER_NOT_FOUND", "Order not found");
    const snapshot = order.addressSnapshot as NonNullable<StoredOrder["invoiceSnapshot"]>;
    return {
      shippingAddress: {
        ...snapshot.shipping,
        ...snapshot.contact,
        cod: String(snapshot.paymentMethod || "").toLowerCase() === "cod",
        weightGrams: snapshot.shippingWeightGrams ?? order.items.reduce((total, item) => total + item.variant.weightGrams * item.quantity, 0),
      },
      orderTotal: { amount: Number(order.total), currency: "INR" },
      items: order.items.map((item) => ({
        name: item.name,
        sku: item.sku,
        quantity: item.quantity,
        price: Number(item.unitPrice),
      })),
    };
  }

  async trackingDetails(orderId: string) {
    const shipment = await this.db.shipment.findFirst({
      where: { orderId },
      orderBy: { createdAt: "desc" },
      include: { events: { orderBy: { occurredAt: "asc" } } },
    });
    return shipment
      ? {
          awb: shipment.awb,
          courier: shipment.courier || shipment.provider,
          trackingUrl: shipment.trackingUrl,
          status: shipment.status,
          events: shipment.events.map((event) => ({
            status: event.status,
            location: event.location,
            occurredAt: event.occurredAt.toISOString(),
          })),
        }
      : null;
  }

  async recordIgnoredProviderReceipt(input: ProviderReceipt) {
    return this.db.$transaction(tx => claimProviderReceipt(tx, input, "IGNORED"), { isolationLevel: "ReadCommitted" });
  }

  async processWebhook(input: {
    provider: string;
    eventId: string;
    payloadHash: string;
    orderId?: string;
    from?: string;
    to?: string;
    paymentId?: string;
    paymentStatus?:
      "CAPTURED" | "FAILED" | "REFUNDED" | "AUTHORIZED" | "CANCELLED";
    externalPaymentId?: string;
    externalOrderId?: string;
    paymentAmount?: number;
    paymentErrorCode?: string;
    paymentErrorDescription?: string;
    shipmentId?: string;
    shipmentStatus?: string;
    shipmentAwb?: string;
    location?: string;
    occurredAt?: Date;
    safePayload?: Prisma.InputJsonValue;
  }) {
    return this.db.$transaction(async tx => {
      const order = input.orderId
        ? (await tx.$queryRaw<Array<{ status: OrderStatus }>>`SELECT status FROM \`Order\` WHERE id = ${input.orderId} FOR UPDATE`)[0]
        : undefined;
      if (input.orderId && !order) throw new AppError(404, "ORDER_NOT_FOUND", "Order not found");
      const alreadyAtMilestone = Boolean(order && input.to === order.status);
      if (!await claimProviderReceipt(tx, input, alreadyAtMilestone ? "IGNORED" : "PROCESSED")) return { duplicate: true };
      if (input.paymentId && input.orderId) {
        const current = await tx.payment.findUnique({ where: { id: input.paymentId },
          select: { orderId: true, provider: true, externalId: true, gatewayTransactionId: true } });
        if (!current || current.orderId !== input.orderId || current.provider !== input.provider || current.externalId !== input.externalOrderId)
          throw new AppError(409, "WEBHOOK_RESOURCE_MISMATCH", "Provider payment binding changed before webhook processing.");
        if (alreadyAtMilestone && input.paymentStatus === "CAPTURED" && current.gatewayTransactionId && current.gatewayTransactionId !== input.externalPaymentId)
          throw new AppError(409, "WEBHOOK_PAYMENT_CONFLICT", "Another provider payment is already recorded for the order.");
      }
      if (input.orderId && input.shipmentId) {
        const current = await tx.shipment.findUnique({ where: { id: input.shipmentId }, select: { orderId: true, awb: true, provider: true } });
        if (!current || current.orderId !== input.orderId || current.provider !== input.provider || current.awb !== input.shipmentAwb)
          throw new AppError(409, "WEBHOOK_RESOURCE_MISMATCH", "Provider shipment binding changed before webhook processing.");
        await assertWholeShipment(tx, input.orderId);
      }
      if (alreadyAtMilestone) return { duplicate: true };
      if (order && input.from && order.status !== input.from) {
        throw new AppError(409, "STALE_ORDER_STATE", "Order state changed before webhook processing");
      }
      if (order && input.to) assertOrderTransition(order.status, input.to);
      if (input.orderId && input.from && input.to) {
        if (["PAID", "FAILED"].includes(input.to)) {
          const items = await tx.orderItem.findMany({
            where: { orderId: input.orderId, inventoryTracked: true },
            select: { variantId: true, quantity: true, sku: true },
          });
          for (const item of items) {
            const inventory = await tx.inventory.findUnique({ where: { variantId: item.variantId } });
            if (!inventory)
              throw new AppError(409, "INVENTORY_NOT_FOUND", `Inventory is missing for ${item.sku}`);
            const changed = input.to === "PAID"
              ? await tx.$executeRaw`UPDATE \`Inventory\` SET \`onHand\` = \`onHand\` - ${item.quantity}, \`reserved\` = \`reserved\` - ${item.quantity}, \`version\` = \`version\` + 1 WHERE \`variantId\` = ${item.variantId} AND \`onHand\` >= ${item.quantity} AND \`reserved\` >= ${item.quantity}`
              : await tx.$executeRaw`UPDATE \`Inventory\` SET \`reserved\` = \`reserved\` - ${item.quantity}, \`version\` = \`version\` + 1 WHERE \`variantId\` = ${item.variantId} AND \`reserved\` >= ${item.quantity}`;
            if (changed !== 1)
              throw new AppError(409, "INVENTORY_STATE_CONFLICT", `Inventory changed for ${item.sku}`);
            await tx.inventoryMovement.create({
              data: {
                inventoryId: inventory.id,
                quantity: input.to === "PAID" ? -item.quantity : 0,
                reason: input.to === "PAID" ? "ORDER_COMMITTED" : "ORDER_RESERVATION_RELEASED",
                referenceId: input.orderId,
              },
            });
          }
        }
        const changed = await tx.order.updateMany({
          where: { id: input.orderId, status: input.from as OrderStatus },
          data: { status: input.to as OrderStatus },
        });
        if (changed.count !== 1)
          throw new AppError(
            409,
            "STALE_ORDER_STATE",
            "Order state changed before webhook processing",
          );
        await tx.orderHistory.create({
          data: {
            orderId: input.orderId,
            fromStatus: input.from as OrderStatus,
            toStatus: input.to as OrderStatus,
            source: input.provider,
          },
        });
        if (input.to === "PAID") await queueOrderConfirmation(tx, input.orderId);
        if (input.to === "DELIVERED") await queueOrderLifecycleEmail(tx, input.orderId, "order.delivered", input.orderId, { status: "DELIVERED" });
      }
      if (input.paymentId && input.paymentStatus) {
        await tx.payment.update({
          where: { id: input.paymentId },
          data: {
            status: input.paymentStatus,
            gatewayTransactionId: input.externalPaymentId,
            ...(input.paymentStatus === "CAPTURED" && { verifiedAt: new Date() }),
          },
        });
        if (input.orderId && input.paymentStatus === "FAILED") await queueOrderLifecycleEmail(tx, input.orderId, "payment.failed", input.paymentId, { status: "FAILED" });
        if (input.externalPaymentId)
          await tx.paymentTransaction.create({
            data: {
              paymentId: input.paymentId,
              providerEventId: `${input.provider}:${input.eventId}:${input.externalPaymentId}`,
              kind: input.paymentStatus,
              amount: input.paymentAmount || 0,
              safePayload: {
                errorCode: input.paymentErrorCode,
                errorDescription: input.paymentErrorDescription,
              },
            },
          });
      }
      if (input.shipmentId && input.shipmentStatus) {
        await tx.shipment.update({
          where: { id: input.shipmentId },
          data: { status: input.shipmentStatus },
        });
        await tx.trackingEvent.create({
          data: {
            shipmentId: input.shipmentId,
            providerEventId: `${input.provider}:${input.eventId}`,
            status: input.shipmentStatus,
            location: input.location,
            occurredAt: input.occurredAt || new Date(),
          },
        });
      }
      return { duplicate: false };
    }, { isolationLevel: "ReadCommitted" });
  }

  async resolvePaymentWebhook(provider: string, externalOrderId: string) {
    const [payment, duplicate] = await this.db.payment.findMany({
      where: { provider: { equals: provider }, externalId: externalOrderId },
      include: { order: true }, take: 2,
    });
    if (duplicate) throw new AppError(409, "WEBHOOK_RESOURCE_AMBIGUOUS", "The provider payment reference needs manual review.");
    if (!payment)
      throw new AppError(
        404,
        "PAYMENT_NOT_FOUND",
        "Webhook payment was not found",
      );
    return {
      orderId: payment.orderId,
      status: payment.order.status,
      paymentId: payment.id,
      amount: Number(payment.amount),
      currency: payment.currency,
    };
  }

  async resolveShipmentWebhook(provider: string, awb: string) {
    const [shipment, duplicate] = await this.db.shipment.findMany({
      where: { provider: { equals: provider }, awb, NOT: { idempotencyKey: { startsWith: "parcel:" } } },
      include: { order: true }, take: 2,
    });
    if (duplicate) throw new AppError(409, "WEBHOOK_RESOURCE_AMBIGUOUS", "The provider shipment reference needs manual review.");
    if (!shipment)
      throw new AppError(
        404,
        "SHIPMENT_NOT_FOUND",
        "Webhook shipment was not found",
      );
    return {
      orderId: shipment.orderId,
      status: shipment.order.status,
      shipmentId: shipment.id,
    };
  }

  async createReturnRequest(
    actor: ReturnRequestActor,
    input: ReturnRequestInput,
  ) {
    return this.db.$transaction(async (tx) => {
      if (actor.source === "ADMIN") await tx.$queryRaw`SELECT id FROM \`Order\` WHERE id = ${input.orderId} FOR UPDATE`;
      else await tx.$queryRaw`SELECT id FROM \`Order\` WHERE id = ${input.orderId} AND userId = ${actor.id} FOR UPDATE`;
      const order = await tx.order.findFirst({ where: { id: input.orderId, ...(actor.source === "CUSTOMER" ? { userId: actor.id } : {}) }, include: { items: { include: { variant: { select: { productId: true } } } } } });
      if (!order) throw new AppError(404, "ORDER_NOT_FOUND", "Order not found");
      await assertStandardOrder(tx, order.id);
      const selectedItems = { exchange: true, items: { include: { orderItem: { select: { variantId: true, name: true, sku: true } } } } } as const;
      if (actor.source === "ADMIN") assertAdminReturnOrder({ userId: order.userId, snapshot: order.addressSnapshot });
      if (actor.operationKey) {
        const events = await tx.orderHistory.findMany({ where: { orderId: order.id, actorId: actor.id, source: actor.source, toStatus: "RETURN_REQUESTED" }, select: { metadata: true } });
        for (const event of events) {
          const replayId = getReturnReplay(event.metadata, actor);
          if (!replayId) continue;
          const request = await tx.returnRequest.findFirst({ where: { id: replayId, orderId: order.id }, include: selectedItems });
          if (!request) throw new AppError(409, "RETURN_REQUEST_NOT_FOUND", "The previously recorded return needs review");
          return { request, duplicate: true };
        }
      }
      const prior = await tx.returnRequest.findMany({ where: { orderId: order.id, status: { not: "REJECTED" } }, include: { items: true } });
      if (prior.some(request => ["REQUESTED", "APPROVED", "RECEIVED"].includes(request.status)))
        throw new AppError(409, "RETURN_ALREADY_EXISTS", "Complete the existing return before starting another request");
      if (!["DELIVERED", "RETURNED"].includes(order.status))
        throw new AppError(409, "RETURN_NOT_AVAILABLE", "Returns are available only after delivery");
      const windowDays = (order.addressSnapshot as StoredOrder["invoiceSnapshot"])?.returnRequestWindowDays;
      const delivery = windowDays ? await tx.orderHistory.findFirst({ where: { orderId: order.id, toStatus: "DELIVERED", fromStatus: { in: [...deliveryHistorySources] } }, orderBy: { createdAt: "asc" }, select: { createdAt: true } }) : undefined;
      const deadlineOverride = checkReturnDeadline(windowDays, delivery?.createdAt.toISOString(), actor.source === "ADMIN" ? actor.deadlineReviewReason : undefined);
      const remaining = new Map(order.items.map(item => [item.id, item.quantity]));
      for (const request of prior) for (const item of request.items)
        remaining.set(item.orderItemId, (remaining.get(item.orderItemId) || 0) - item.quantity);
      const available = new Map<string, number>();
      for (const item of order.items) available.set(item.variantId, (available.get(item.variantId) || 0) + Math.max(0, remaining.get(item.id) || 0));
      const requested = input.items || [...available].filter(([, quantity]) => quantity > 0).map(([variantId, quantity]) => ({ variantId, quantity }));
      if (!requested.length) throw new AppError(409, "RETURN_NOT_AVAILABLE", "All purchased items have already been returned");
      const seen = new Set<string>(), selected: Array<{ orderItemId: string; quantity: number }> = [];
      for (const selection of requested) {
        if (seen.has(selection.variantId)) throw new AppError(400, "DUPLICATE_RETURN_ITEM", "Each product variant can be selected only once");
        seen.add(selection.variantId);
        if (selection.quantity > (available.get(selection.variantId) || 0))
          throw new AppError(422, "INVALID_RETURN_QUANTITY", "Return quantity exceeds the remaining purchased quantity");
        let needed = selection.quantity;
        for (const item of order.items.filter(item => item.variantId === selection.variantId)) {
          const quantity = Math.min(needed, Math.max(0, remaining.get(item.id) || 0));
          if (quantity > 0) selected.push({ orderItemId: item.id, quantity });
          needed -= quantity;
          if (!needed) break;
        }
      }
      const created = await tx.returnRequest.create({
        data: {
          orderId: order.id,
          userId: order.userId,
          ...await snapshotReturnReason(tx, input.reasonCode, input.reason),
          status: "REQUESTED",
          items: { create: selected },
        },
        include: selectedItems,
      });
      if (input.replacementVariantId) {
        if (order.currency !== "INR") throw new AppError(422, "EXCHANGE_CURRENCY_UNSUPPORTED", "Replacements are available for INR orders");
        created.exchange = await createExchange(tx, created.id, input.replacementVariantId, selected.map(item => ({ quantity: item.quantity, productId: order.items.find(line => line.id === item.orderItemId)!.variant.productId })));
      }
      const changed = await tx.order.updateMany({
        where: { id: order.id, status: order.status },
        data: { status: "RETURN_REQUESTED" },
      });
      if (changed.count !== 1)
        throw new AppError(
          409,
          "STALE_ORDER_STATE",
          "Order state changed; reload and try again",
        );
      await tx.orderHistory.create({
        data: {
          orderId: order.id,
          fromStatus: order.status,
          toStatus: "RETURN_REQUESTED",
          actorId: actor.id,
          source: actor.source,
          metadata: {
            returnRequestId: created.id,
            ...(created.reasonCode ? { reasonCode: created.reasonCode } : {}),
            ...(actor.operationKey && actor.bodyHash ? { operationKey: actor.operationKey, bodyHash: actor.bodyHash } : {}),
            ...(deadlineOverride && actor.source === "ADMIN" ? { deadlineReviewReason: actor.deadlineReviewReason! } : {}),
          },
        },
      });
      await tx.auditLog.create({
        data: {
          userId: actor.id,
          action: "return.requested",
          resource: "return_request",
          resourceId: created.id,
          after: {
            orderId: order.id,
            source: actor.source,
            ...(created.reasonCode ? { reasonCode: created.reasonCode } : {}),
            ...(deadlineOverride ? { deadlineOverride: true } : {}),
            ...(input.replacementVariantId ? { replacementVariantId: input.replacementVariantId } : {}),
            itemCount: selected.length,
            totalQuantity: selected.reduce((sum, item) => sum + item.quantity, 0),
          },
        },
      });
      await queueOrderLifecycleEmail(tx, order.id, "return.requested", created.id, { status: "REQUESTED", returnNumber: created.id });
      return { request: created, duplicate: false };
    });
  }

  listCustomerReturns(userId: string) {
    return this.db.returnRequest.findMany({
      where: { userId },
      select: {
        id: true,
        orderId: true,
        reason: true,
        reasonCode: true,
        reasonLabel: true,
        status: true,
        notes: true,
        createdAt: true,
        updatedAt: true,
        exchange: true,
        refund: { select: { status: true, amount: true, createdAt: true } },
        items: {
          select: {
            id: true,
            quantity: true,
            condition: true,
            orderItem: { select: { variantId: true, name: true, sku: true } },
          },
        },
      },
      orderBy: { createdAt: "desc" },
      take: 100,
    });
  }

  async decideReturn(
    id: string,
    status: "APPROVED" | "REJECTED" | "RECEIVED",
    notes?: string,
    actorId?: string,
    replacementShippingCostMinor?: number,
    assignment?: AssignedReturnScope,
  ) {
    const target = await this.db.returnRequest.findUnique({ where: { id }, select: { orderId: true } });
    if (!target) throw new AppError(404, "RETURN_NOT_FOUND", "Return request not found");
    return this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM \`Order\` WHERE id = ${target.orderId} FOR UPDATE`;
      await assertAssignedReturn(tx, target.orderId, assignment);
      const current = await tx.returnRequest.findUnique({
        where: { id },
        include: { order: { select: { status: true, userId: true, addressSnapshot: true } }, exchange: true },
      });
      if (!current)
        throw new AppError(404, "RETURN_NOT_FOUND", "Return request not found");
      const receiving = status === "RECEIVED";
      const expectedReturnStatus = receiving ? "APPROVED" : "REQUESTED";
      const expectedOrderStatus = receiving
        ? "RETURN_APPROVED"
        : "RETURN_REQUESTED";
      if (current.status !== expectedReturnStatus)
        throw new AppError(
          409,
          receiving ? "RETURN_NOT_APPROVED" : "RETURN_ALREADY_DECIDED",
          receiving
            ? "Only an approved return can be marked received"
            : "Return request is no longer pending",
        );
      if (current.order.status !== expectedOrderStatus)
        throw new AppError(
          409,
          "STALE_ORDER_STATE",
          "Order return state changed; reload and try again",
        );
      const nextOrderStatus = receiving
        ? "RETURNED"
        : status === "APPROVED"
          ? "RETURN_APPROVED"
          : "DELIVERED";
      if (current.exchange && current.exchange.status !== "CANCELLED") {
        if (status === "APPROVED") assertAdminReturnOrder({ userId: current.order.userId, snapshot: current.order.addressSnapshot });
        await decideExchange(tx, current.exchange, status, replacementShippingCostMinor, Boolean(assignment));
      }
      const changed = await tx.returnRequest.updateMany({
        where: { id, status: expectedReturnStatus },
        data: { status, notes },
      });
      if (changed.count !== 1)
        throw new AppError(
          409,
          "RETURN_ALREADY_DECIDED",
          "Return request is no longer pending",
        );
      const changedOrder = await tx.order.updateMany({
        where: { id: current.orderId, status: expectedOrderStatus },
        data: { status: nextOrderStatus },
      });
      if (changedOrder.count !== 1)
        throw new AppError(
          409,
          "STALE_ORDER_STATE",
          "Order return state changed; reload and try again",
        );
      await tx.orderHistory.create({
        data: {
          orderId: current.orderId,
          fromStatus: expectedOrderStatus,
          toStatus: nextOrderStatus,
          actorId,
          source: "ADMIN",
          metadata: { returnRequestId: id, decision: status },
        },
      });
      await tx.auditLog.create({
        data: {
          userId: actorId,
          action: "return.decided",
          resource: "return_request",
          resourceId: id,
          before: { status: current.status },
          after: { status, orderStatus: nextOrderStatus, notesPresent: Boolean(notes) },
        },
      });
      const template = status === "RECEIVED" ? "return.received" : status === "APPROVED" ? "return.approved" : "return.rejected";
      const customerNote: Record<string, string> = status === "APPROVED" ? { instructions: notes || "Contact customer care for return instructions before sending the items." }
        : status === "REJECTED" ? { reason: notes || "Contact customer care to review this decision." } : {};
      await queueOrderLifecycleEmail(tx, current.orderId, template, id, { status, returnNumber: id, ...customerNote }, Boolean(assignment));
      return tx.returnRequest.findUnique({ where: { id } });
    });
  }

  async listCustomerPayments(userId: string) {
    const payments = await this.db.payment.findMany({
      where: { order: { userId } },
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        provider: true,
        externalId: true,
        gatewayTransactionId: true,
        status: true,
        amount: true,
        currency: true,
        verifiedAt: true,
        createdAt: true,
        order: {
          select: { id: true, number: true, status: true, createdAt: true },
        },
        transactions: {
          orderBy: { createdAt: "desc" },
          select: {
            id: true,
            kind: true,
            amount: true,
            createdAt: true,
            safePayload: true,
          },
        },
        refunds: {
          orderBy: { createdAt: "desc" },
          select: {
            id: true,
            externalId: true,
            amount: true,
            status: true,
            createdAt: true,
          },
        },
      },
    });
    return payments.map((payment) => {
      const refunds = payment.refunds.map((refund) => ({
        id: refund.id,
        reference: refund.externalId,
        amount: Number(refund.amount),
        status: refund.status,
        createdAt: refund.createdAt,
      }));
      return {
        id: payment.id,
        orderId: payment.order.id,
        orderNumber: payment.order.number,
        orderStatus: payment.order.status,
        provider: payment.provider,
        status: payment.status,
        amount: Number(payment.amount),
        currency: payment.currency,
        providerReference: payment.externalId,
        transactionId: payment.gatewayTransactionId,
        refundedAmount: refunds
          .filter((refund) => refund.status === "SUCCEEDED")
          .reduce((sum, refund) => sum + refund.amount, 0),
        refunds,
        events: payment.transactions.map((transaction) => {
          const safe =
            transaction.safePayload &&
            typeof transaction.safePayload === "object"
              ? (transaction.safePayload as Record<string, unknown>)
              : {};
          return {
            id: transaction.id,
            type: transaction.kind,
            amount: Number(transaction.amount),
            errorCode:
              typeof safe.errorCode === "string" ? safe.errorCode : undefined,
            errorDescription:
              typeof safe.errorDescription === "string"
                ? safe.errorDescription
                : undefined,
            createdAt: transaction.createdAt,
          };
        }),
        createdAt: payment.createdAt,
        verifiedAt: payment.verifiedAt,
      };
    });
  }

  async listPayments() {
    const payments = await this.db.payment.findMany({
      orderBy: { createdAt: "desc" },
      include: {
        order: { select: { number: true, userId: true } },
        transactions: { orderBy: { createdAt: "desc" } },
        refunds: { orderBy: { createdAt: "desc" } },
      },
    });
    return payments.map((payment) => ({
      ...payment,
      amount: Number(payment.amount),
      transactions: payment.transactions.map((transaction) => ({
        ...transaction,
        amount: Number(transaction.amount),
      })),
      refunds: payment.refunds.map((refund) => ({
        ...refund,
        amount: Number(refund.amount),
      })),
    }));
  }

  async paymentForOrder(orderNumber: string, providerOrderId: string) {
    return this.db.payment.findFirst({
      where: { externalId: providerOrderId, order: { number: orderNumber } },
      include: { order: true },
    });
  }

  async recordPaymentClientEvent(input: {
    orderNumber: string;
    providerOrderId: string;
    type: "CANCELLED" | "FAILED";
    gatewayPaymentId?: string;
    errorCode?: string;
    errorDescription?: string;
    providerErrorCode?: string;
    failureAdvice?: Prisma.InputJsonValue;
  }) {
    return this.db.$transaction(async (tx) => {
      const payment = await tx.payment.findFirst({
        where: {
          externalId: input.providerOrderId,
          order: { number: input.orderNumber },
        },
      });
      if (!payment)
        throw new AppError(
          404,
          "PAYMENT_NOT_FOUND",
          "Payment attempt was not found",
        );
      const providerEventId = `client:${payment.id}:${input.type}:${input.gatewayPaymentId || crypto.randomUUID()}`;
      await tx.paymentTransaction.upsert({
        where: { providerEventId },
        update: {},
        create: {
          paymentId: payment.id,
          providerEventId,
          kind: input.type,
          amount: 0,
          safePayload: {
            errorCode: input.errorCode,
            errorDescription: input.errorDescription,
            providerErrorCode: input.providerErrorCode,
            failureAdvice: input.failureAdvice,
          },
        },
      });
      // Check status in the UPDATE itself: a webhook may capture this payment
      // between the initial read and this late browser failure/cancel event.
      await tx.payment.updateMany({
        where: { id: payment.id, status: { notIn: ["CAPTURED", "REFUNDED", "PARTIALLY_REFUNDED"] } },
        data: {
          status: input.type as never,
          gatewayTransactionId: input.gatewayPaymentId,
        },
      });
      return tx.payment.findUniqueOrThrow({ where: { id: payment.id } });
    });
  }

  async createPaymentAttempt(
    orderId: string,
    provider: string,
    externalId: string,
    amount: number,
    idempotencyKey: string,
  ) {
    return this.db.$transaction(async tx => {
      const [order] = await tx.$queryRaw<Array<{ status: OrderStatus }>>`SELECT status FROM \`Order\` WHERE id = ${orderId} FOR UPDATE`;
      if (order?.status !== "PAYMENT_PENDING") throw new AppError(409, "STALE_ORDER_STATE", "The order no longer accepts payment");
      const persistedOrder = await tx.order.findUniqueOrThrow({ where: { id: orderId }, select: { idempotencyKey: true } });
      if (idempotencyKey === `pay:${persistedOrder.idempotencyKey.split(".")[0]}`) {
        const recovered = await tx.payment.updateMany({
          where: { orderId, idempotencyKey: `pay:${persistedOrder.idempotencyKey}`, externalId: null, status: "CREATED" },
          data: { externalId },
        });
        if (recovered.count) {
          return tx.payment.findUniqueOrThrow({ where: { idempotencyKey: `pay:${persistedOrder.idempotencyKey}` } });
        }
        const existing = await tx.payment.findFirst({ where: { orderId, provider, externalId } });
        if (existing) return existing;
      }
      return tx.payment.upsert({
        where: { idempotencyKey },
        update: {},
        create: { orderId, provider, externalId, status: "CREATED", amount, currency: "INR", idempotencyKey },
      });
    });
  }

  async reconcilePayment(
    paymentId: string,
    status: {
      status: string;
      gatewayPaymentId?: string;
      amount?: number;
      currency?: string;
      errorCode?: string;
      errorDescription?: string;
    },
  ) {
    const target = await this.db.payment.findUnique({ where: { id: paymentId }, select: { orderId: true } });
    if (!target) throw new AppError(404, "PAYMENT_NOT_FOUND", "Payment was not found");
    return this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM \`Order\` WHERE id = ${target.orderId} FOR UPDATE`;
      await tx.$queryRaw`SELECT \`id\` FROM \`Payment\` WHERE \`id\` = ${paymentId} FOR UPDATE`;
      const payment = await tx.payment.findUnique({
        where: { id: paymentId },
        include: { order: true },
      });
      if (!payment)
        throw new AppError(404, "PAYMENT_NOT_FOUND", "Payment was not found");
      if (status.status === "CAPTURED" && (!status.gatewayPaymentId || !Number.isFinite(status.amount) || Math.round(status.amount! * 100) !== Math.round(Number(payment.amount) * 100) || status.currency !== payment.currency))
        throw new AppError(422, "PAYMENT_AMOUNT_MISMATCH", "Gateway amount or currency does not match the order");
      if (["CAPTURED", "REFUNDED", "PARTIALLY_REFUNDED"].includes(payment.status))
        return { paymentId: payment.id, orderNumber: payment.order.number, status: payment.status };
      const providerEventId = `reconcile:${payment.provider}:${status.gatewayPaymentId || payment.externalId}:${status.status}`;
      await tx.paymentTransaction.upsert({
        where: { providerEventId },
        update: {
          safePayload: {
            errorCode: status.errorCode,
            errorDescription: status.errorDescription,
          },
        },
        create: {
          paymentId: payment.id,
          providerEventId,
          kind: `RECONCILE_${status.status}`,
          amount: status.amount || 0,
          safePayload: {
            errorCode: status.errorCode,
            errorDescription: status.errorDescription,
          },
        },
      });
      await tx.payment.update({
        where: { id: payment.id },
        data: {
          status: status.status as never,
          gatewayTransactionId: status.gatewayPaymentId,
          verifiedAt:
            status.status === "CAPTURED" ? new Date() : payment.verifiedAt,
        },
      });
      if (
        status.status === "CAPTURED" &&
        payment.order.status === "PAYMENT_PENDING"
      ) {
        const items = await tx.orderItem.findMany({ where: { orderId: payment.orderId, inventoryTracked: true } });
        const changed = await tx.order.updateMany({ where: { id: payment.orderId, status: "PAYMENT_PENDING" }, data: { status: "PAID" } });
        if (changed.count !== 1) throw new AppError(409, "STALE_ORDER_STATE", "Order changed during payment verification");
        for (const item of items) {
          const inventory = await tx.inventory.findUnique({ where: { variantId: item.variantId }, select: { id: true } });
          if (!inventory) throw new AppError(409, "INVENTORY_NOT_FOUND", `Inventory is missing for ${item.sku}`);
          const count = await tx.$executeRaw`UPDATE \`Inventory\` SET \`onHand\` = \`onHand\` - ${item.quantity}, \`reserved\` = \`reserved\` - ${item.quantity}, \`version\` = \`version\` + 1 WHERE \`variantId\` = ${item.variantId} AND \`onHand\` >= ${item.quantity} AND \`reserved\` >= ${item.quantity}`;
          if (count !== 1) throw new AppError(409, "INVENTORY_CONFLICT", "Reserved inventory could not be committed");
          await tx.inventoryMovement.create({ data: { inventoryId: inventory.id, referenceId: payment.orderId, quantity: -item.quantity, reason: "ORDER_COMMITTED" } });
        }
        await tx.orderHistory.create({
          data: {
            orderId: payment.orderId,
            fromStatus: "PAYMENT_PENDING",
            toStatus: "PAID",
            source: `${payment.provider}:reconciliation`,
            metadata: { gatewayPaymentId: status.gatewayPaymentId },
          },
        });
      }
      if (status.status === "CAPTURED") await queueOrderConfirmation(tx, payment.orderId);
      if (status.status === "FAILED") await queueOrderLifecycleEmail(tx, payment.orderId, "payment.failed", payment.id, { status: "FAILED" });
      return {
        paymentId: payment.id,
        orderNumber: payment.order.number,
        ...status,
      };
    });
  }

  private async reconcileRefundOrderStatus(tx: Prisma.TransactionClient, input: { paymentId: string; orderId: string; paymentStatus: string; refundId: string; returnRequestId?: string | null; actorId?: string; failed?: boolean }) {
    const order = await tx.order.findUnique({ where: { id: input.orderId }, select: { status: true } });
    if (!order) throw new AppError(404, "ORDER_NOT_FOUND", "Order not found");
    const returnedFlow = Boolean(input.returnRequestId) || Boolean(await tx.refund.findFirst({ where: { paymentId: input.paymentId, returnRequestId: { not: null } }, select: { id: true } }));
    if (!returnedFlow) return;
    if (!["RETURNED", "REFUND_PENDING", "REFUNDED"].includes(order.status)) {
      if (input.returnRequestId) throw new AppError(409, "STALE_ORDER_STATE", "Order state changed before refund completion");
      return;
    }
    const pending = await tx.refund.count({ where: { paymentId: input.paymentId, status: "PENDING" } });
    const next = pending > 0 ? "REFUND_PENDING" : input.paymentStatus === "REFUNDED" ? "REFUNDED" : "RETURNED";
    if (order.status === next) return;
    const changed = await tx.order.updateMany({ where: { id: input.orderId, status: order.status }, data: { status: next } });
    if (changed.count !== 1) throw new AppError(409, "STALE_ORDER_STATE", "Order state changed before refund completion");
    await tx.orderHistory.create({ data: { orderId: input.orderId, fromStatus: order.status, toStatus: next, actorId: input.actorId, source: "REFUND",
      metadata: { refundId: input.refundId, ...(input.returnRequestId ? { returnRequestId: input.returnRequestId } : {}), ...(input.failed ? { result: "FAILED" } : {}) } } });
  }

  async beginRefund(
    orderId: string,
    amount: number,
    idempotencyKey: string,
    reason: string,
    actorId?: string,
    requestedReturnId?: string,
    approvalId?: string,
  ) {
    const amountMinor = requireRefundAmount(amount);
    amount = amountMinor / 100;
    return this.db.$transaction(
      async (tx) => {
        const locked = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM \`Order\` WHERE id = ${orderId} FOR UPDATE`;
        if (!locked.length) throw new AppError(404, "ORDER_NOT_FOUND", "Order not found");
        await assertStandardOrder(tx, orderId);
        const assertNoDispatchForFullRefund = async (remainingMinor: number) => {
          if (amountMinor !== remainingMinor) return;
          const dispatch = await tx.shipment.findFirst({ where: { orderId, status: "AWAITING_AWB" }, select: { id: true } });
          if (dispatch) throw new AppError(409, "ORDER_DISPATCH_IN_PROGRESS", "Resolve the open courier dispatch before submitting a full refund.");
          const order = await tx.order.findUniqueOrThrow({ where: { id: orderId }, select: { status: true } });
          if (["PACKED", "SHIPPED"].includes(order.status) && await tx.shipment.findFirst({ where: splitShipmentWhere(orderId), select: { id: true } }))
            throw new AppError(409, "ORDER_DISPATCH_IN_PROGRESS", "Complete parcel fulfilment before submitting a full refund.");
        };
        const resolveReceivedReturn = async (preferredId?: string | null) => {
          const selectedId = preferredId || requestedReturnId;
          const request = selectedId
            ? await tx.returnRequest.findUnique({ where: { id: selectedId }, include: { exchange: { select: { status: true } } } })
            : await tx.returnRequest.findFirst({
                where: {
                  orderId,
                  status: { in: ["APPROVED", "RECEIVED"] },
                },
                include: { exchange: { select: { status: true } } },
                orderBy: { updatedAt: "desc" },
              });
          if (selectedId && !request)
            throw new AppError(
              409,
              "RETURN_NOT_RECEIVED",
              "The selected return is not received and ready for refund",
            );
          if (
            request &&
            (request.orderId !== orderId || request.status !== "RECEIVED")
          )
            throw new AppError(
              409,
              "RETURN_NOT_RECEIVED",
              "The selected return is not received and ready for refund",
            );
          assertReturnNotExchange(request?.exchange);
          if (!request && !selectedId) {
            const exchange = await tx.returnExchange.findFirst({ where: { request: { orderId }, status: { in: ["REQUESTED", "APPROVED", "RECEIVED", "DISPATCHED", "DELIVERED"] } }, select: { status: true } });
            if (exchange) throw new AppError(409, "EXCHANGE_RETURN_REQUIRED", "Select a separate received refund return for this order with a replacement");
          }
          return request?.status === "RECEIVED" ? request.id : undefined;
        };
        const markReturnRefundPending = async (returnRequestId?: string) => {
          if (!returnRequestId) return;
          const changedOrder = await tx.order.updateMany({
            where: { id: orderId, status: "RETURNED" },
            data: { status: "REFUND_PENDING" },
          });
          if (changedOrder.count === 1) {
            await tx.orderHistory.create({
              data: {
                orderId,
                fromStatus: "RETURNED",
                toStatus: "REFUND_PENDING",
                actorId,
                source: "REFUND",
                metadata: { returnRequestId },
              },
            });
            return;
          }
          const order = await tx.order.findUnique({
            where: { id: orderId },
            select: { status: true },
          });
          if (order?.status !== "REFUND_PENDING")
            throw new AppError(
              409,
              "STALE_ORDER_STATE",
              "Returned order is not ready for refund",
            );
        };
        const existing = await tx.refund.findUnique({
          where: { idempotencyKey },
        });
        if (existing) {
          if (
            Number(existing.amount) !== amount ||
            (existing.reason !== null && existing.reason !== reason)
          )
            throw new AppError(
              409,
              "IDEMPOTENCY_CONFLICT",
              "This idempotency key was already used for a different refund request",
            );
          const existingPayment = await tx.payment.findUnique({
            where: { id: existing.paymentId },
          });
          if (!existingPayment || existingPayment.orderId !== orderId)
            throw new AppError(
              409,
              "IDEMPOTENCY_CONFLICT",
              "This idempotency key belongs to another refund operation",
            );
          if (
            requestedReturnId !== undefined &&
            existing.returnRequestId !== requestedReturnId
          )
            throw new AppError(
              409,
              "IDEMPOTENCY_CONFLICT",
              "This idempotency key was already used with another return request",
            );
          if (existing.reason === null)
            await tx.refund.update({
              where: { id: existing.id },
              data: { reason },
            });
          if (existing.status === "SUCCEEDED")
            return {
              duplicate: true,
              process: false,
              refund: { ...existing, reason: existing.reason || reason },
              provider: existingPayment.provider,
              externalId: existingPayment.externalId,
            };
          if (existing.status === "FAILED") await assertRefundApproval(tx, orderId, amountMinor, reason, requestedReturnId, approvalId);
          if (existing.status === "PENDING") {
            if (!existingPayment.externalId)
              throw new AppError(
                409,
                "PAYMENT_NOT_REFUNDABLE",
                "No captured provider payment is available for refund",
              );
            const returnRequestId = await resolveReceivedReturn(
              existing.returnRequestId,
            );
            if (returnRequestId && existing.returnRequestId !== returnRequestId)
              await tx.refund.update({
                where: { id: existing.id },
                data: { returnRequestId },
              });
            await markReturnRefundPending(returnRequestId);
            return {
              duplicate: true,
              process: true,
              refund: {
                ...existing,
                reason: existing.reason || reason,
                returnRequestId: returnRequestId || null,
              },
              provider: existingPayment.provider,
              externalId: existingPayment.externalId,
            };
          }
          if (
            existing.status !== "FAILED" ||
            !existingPayment.externalId ||
            !["CAPTURED", "PARTIALLY_REFUNDED"].includes(
              existingPayment.status,
            )
          )
            throw new AppError(
              409,
              "PAYMENT_NOT_REFUNDABLE",
              "No captured provider payment is available for refund",
            );
          const committed = await tx.refund.aggregate({
            where: {
              paymentId: existingPayment.id,
              status: { in: ["PENDING", "SUCCEEDED"] },
            },
            _sum: { amount: true },
          });
          if (
            amountMinor >
            refundMinorUnits(Number(existingPayment.amount)) -
              refundMinorUnits(Number(committed._sum.amount || 0))
          )
            throw new AppError(
              422,
              "REFUND_AMOUNT_INVALID",
              "Refund exceeds the remaining captured amount",
            );
          await assertNoDispatchForFullRefund(refundMinorUnits(Number(existingPayment.amount)) - refundMinorUnits(Number(committed._sum.amount || 0)));
          const returnRequestId = await resolveReceivedReturn(
            existing.returnRequestId,
          );
          const reserved = await tx.refund.updateMany({
            where: { id: existing.id, status: "FAILED" },
            data: { status: "PENDING", reason, returnRequestId },
          });
          if (reserved.count !== 1) {
            const latest = await tx.refund.findUnique({
              where: { id: existing.id },
            });
            if (latest?.status === "SUCCEEDED")
              return {
                duplicate: true,
                process: false,
                refund: latest,
                provider: existingPayment.provider,
                externalId: existingPayment.externalId,
              };
            if (latest?.status !== "PENDING")
              throw new AppError(
                409,
                "REFUND_RETRY_CONFLICT",
                "Refund retry state changed; reload and try again",
              );
          }
          await markReturnRefundPending(returnRequestId);
          return {
            duplicate: true,
            process: true,
            refund: {
              ...existing,
              status: "PENDING",
              reason,
              returnRequestId: returnRequestId || null,
            },
            provider: existingPayment.provider,
            externalId: existingPayment.externalId,
          };
        }
        const payment = await tx.payment.findFirst({
          where: {
            orderId,
            status: { in: ["CAPTURED", "PARTIALLY_REFUNDED"] },
          },
          orderBy: { createdAt: "desc" },
          include: { refunds: true },
        });
        if (!payment?.externalId)
          throw new AppError(
            409,
            "PAYMENT_NOT_REFUNDABLE",
            "No captured provider payment is available for refund",
          );
        const committed = payment.refunds
          .filter((refund) => ["PENDING", "SUCCEEDED"].includes(refund.status))
          .reduce((sum, refund) => sum + refundMinorUnits(Number(refund.amount)), 0);
        if (amountMinor > refundMinorUnits(Number(payment.amount)) - committed)
          throw new AppError(
            422,
            "REFUND_AMOUNT_INVALID",
            "Refund exceeds the remaining captured amount",
          );
        await assertNoDispatchForFullRefund(refundMinorUnits(Number(payment.amount)) - committed);
        const returnRequestId = await resolveReceivedReturn();
        await assertRefundApproval(tx, orderId, amountMinor, reason, returnRequestId, approvalId);
        const refund = await tx.refund.create({
          data: {
            paymentId: payment.id,
            returnRequestId,
            amount,
            status: "PENDING",
            idempotencyKey,
            reason,
          },
        });
        await markReturnRefundPending(returnRequestId);
        return {
          duplicate: false,
          process: true,
          refund,
          provider: payment.provider,
          externalId: payment.externalId,
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  }

  async completeRefund(id: string, externalId: string, actorId?: string, receipt?: ProviderReceipt) {
    const target = await this.db.refund.findUnique({ where: { id }, select: { payment: { select: { orderId: true } } } });
    if (!target) throw new AppError(404, "REFUND_NOT_FOUND", "Refund was not found");
    return this.db.$transaction(async (tx) => {
      // Read refund/payment state only after acquiring the same order lock as
      // reservations, failures and return decisions. Distinct confirmations
      // must aggregate each other's committed success, not a stale snapshot.
      await tx.$queryRaw`SELECT id FROM \`Order\` WHERE id = ${target.payment.orderId} FOR UPDATE`;
      const existing = await tx.refund.findUnique({ where: { id } });
      if (!existing)
        throw new AppError(404, "REFUND_NOT_FOUND", "Refund was not found");
      const fresh = receipt ? await claimProviderReceipt(tx, receipt, existing.status === "SUCCEEDED" ? "IGNORED" : "PROCESSED") : true;
      if (
        existing.status === "SUCCEEDED" &&
        existing.externalId &&
        existing.externalId !== externalId
      )
        throw new AppError(
          409,
          "REFUND_REFERENCE_CONFLICT",
          "Refund was already completed with another provider reference",
        );
      if (!fresh || existing.status === "SUCCEEDED") {
        const payment = await tx.payment.findUniqueOrThrow({ where: { id: existing.paymentId } });
        const total = await tx.refund.aggregate({ where: { paymentId: payment.id, status: "SUCCEEDED" }, _sum: { amount: true } });
        return { refund: existing, paymentStatus: payment.status, refundedAmount: refundMinorUnits(Number(total._sum.amount || 0)) / 100 };
      }
      const changed = await tx.refund.updateMany({
              where: { id, status: { in: ["PENDING", "FAILED"] } },
              data: { externalId, status: "SUCCEEDED", completedAt: new Date() },
            });
      const refund = await tx.refund.findUnique({ where: { id } });
      if (!refund || refund.status !== "SUCCEEDED")
        throw new AppError(
          409,
          "REFUND_COMPLETION_CONFLICT",
          "Refund state changed before completion",
        );
      const payment = await tx.payment.findUnique({
        where: { id: refund.paymentId },
      });
      if (!payment)
        throw new AppError(404, "PAYMENT_NOT_FOUND", "Payment was not found");
      const refunded = await tx.refund.aggregate({
        where: { paymentId: payment.id, status: "SUCCEEDED" },
        _sum: { amount: true },
      });
      const refundedMinor = refundMinorUnits(Number(refunded._sum.amount || 0));
      const refundedAmount = refundedMinor / 100;
      if (changed.count === 1 && payment.provider === "gift_card")
        await creditGiftCardRefund(tx, payment.orderId, refundMinorUnits(Number(refund.amount)), refundedMinor);
      const paymentStatus =
        refundedMinor >= refundMinorUnits(Number(payment.amount))
          ? "REFUNDED"
          : "PARTIALLY_REFUNDED";
      await tx.payment.update({
        where: { id: payment.id },
        data: { status: paymentStatus },
      });
      if (refund.returnRequestId) {
        const changedReturn = await tx.returnRequest.updateMany({
          where: { id: refund.returnRequestId, status: "RECEIVED" },
          data: { status: "REFUNDED" },
        });
        if (changedReturn.count === 0) {
          const request = await tx.returnRequest.findUnique({
            where: { id: refund.returnRequestId },
            select: { status: true },
          });
          if (request?.status !== "REFUNDED")
            throw new AppError(
              409,
              "STALE_RETURN_STATE",
              "Return state changed before refund completion",
            );
        }
      }
      await this.reconcileRefundOrderStatus(tx, { paymentId: payment.id, orderId: payment.orderId, paymentStatus, refundId: id, returnRequestId: refund.returnRequestId, actorId });
      await markApprovedRefundExecuted(tx, payment.orderId, refund.idempotencyKey, actorId);
      if (changed.count === 1)
        await tx.auditLog.create({
          data: {
            userId: actorId,
            action: "payment.refunded",
            resource: "refund",
            resourceId: refund.id,
            after: {
              amount: Number(refund.amount),
              reason: refund.reason,
              externalId,
              paymentStatus,
              refundedAmount,
            },
          },
        });
      await queueOrderLifecycleEmail(tx, payment.orderId, "refund.succeeded", id, { status: "SUCCEEDED", amount: Number(refund.amount), reference: externalId, refundMethod: "ONLINE" });
      return { refund, paymentStatus, refundedAmount };
    });
  }

  async recordRefundSubmission(id: string, externalId: string, status: "PENDING" | "FAILED") {
    const target = await this.db.refund.findUniqueOrThrow({ where: { id }, select: { payment: { select: { orderId: true } } } });
    return this.db.$transaction(async tx => {
      const { orderId } = target.payment;
      await tx.$queryRaw`SELECT id FROM \`Order\` WHERE id = ${orderId} FOR UPDATE`;
      const refund = await tx.refund.findUniqueOrThrow({ where: { id }, include: { payment: true } });
      if (refund.externalId && refund.externalId !== externalId)
        throw new AppError(409, "REFUND_REFERENCE_CONFLICT", "The refund has another provider reference");
      if (refund.status !== "PENDING") return refund.status;
      await tx.refund.update({ where: { id }, data: { externalId, status } });
      if (status === "FAILED")
        await this.reconcileRefundOrderStatus(tx, { paymentId: refund.paymentId, orderId, paymentStatus: refund.payment.status, refundId: id, returnRequestId: refund.returnRequestId, failed: true });
      await queueOrderLifecycleEmail(tx, orderId, status === "PENDING" ? "refund.pending" : "refund.failed", id, {
        status, amount: Number(refund.amount), reference: externalId, refundMethod: "ONLINE",
      });
      return status;
    });
  }

  async failRefund(id: string, receipt?: ProviderReceipt) {
    const target = await this.db.refund.findUnique({ where: { id }, select: { payment: { select: { orderId: true } } } });
    if (!target) return;
    await this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM \`Order\` WHERE id = ${target.payment.orderId} FOR UPDATE`;
      const refund = await tx.refund.findUnique({
        where: { id },
        include: { payment: { select: { orderId: true } } },
      });
      if (!refund) return;
      if (receipt && !await claimProviderReceipt(tx, receipt, refund.status === "PENDING" ? "PROCESSED" : "IGNORED")) return;
      const changed = await tx.refund.updateMany({
        where: { id, status: "PENDING" },
        data: { status: "FAILED" },
      });
      if (changed.count !== 1) return;
      const payment = await tx.payment.findUniqueOrThrow({ where: { id: refund.paymentId } });
      await this.reconcileRefundOrderStatus(tx, { paymentId: payment.id, orderId: payment.orderId, paymentStatus: payment.status, refundId: id, returnRequestId: refund.returnRequestId, failed: true });
      if (refund.externalId) await queueOrderLifecycleEmail(tx, payment.orderId, "refund.failed", id, {
        status: "FAILED", amount: Number(refund.amount), reference: refund.externalId, refundMethod: "ONLINE",
      });
    });
  }

  async saveOrderAndReservations(
    order: StoredOrder,
    addressSnapshot: Prisma.InputJsonValue,
    provider: string,
    couponCode?: string,
    paymentExternalId?: string,
    notificationBusiness?: StorefrontConfig,
    draftGuard?: DraftFinalizeGuard,
    retailBackorderId?: string,
    checkLocalMarket = false,
  ) {
    for (let attempt = 0; ; attempt++) {
      try {
        return await this.db.$transaction(
      async (tx) => {
        if (draftGuard) {
          await tx.$queryRaw`SELECT id FROM \`DraftOrder\` WHERE id = ${draftGuard.id} FOR UPDATE`;
          const draft = await tx.draftOrder.findUnique({ where: { id: draftGuard.id }, select: { status: true, revision: true, placedOrderId: true } });
          if (!draft) throw missingDraftOrder();
          if (draft.status === "CONVERTED" && draft.placedOrderId) return { id: draft.placedOrderId, duplicate: true };
          requireCurrentDraftOrder(draft, draftGuard.revision);
        }
        if (order.userId) {
          // Serialize all new orders for this account, including regular orders
          // and orders using a different first-order coupon.
          await tx.$queryRaw`SELECT id FROM \`User\` WHERE id = ${order.userId} FOR UPDATE`;
        }
        const scopedKey = /^([a-f0-9]{64})\.[a-f0-9]{64}$/.exec(order.idempotencyKey);
        if (scopedKey) {
          const prefix = scopedKey[1]!, lockKey = `checkout-lock:${prefix}`;
          // The key scope is hashed and contains no contact information. A
          // durable mutex covers simultaneous first requests across workers,
          // including different request bodies using the same client key.
          await tx.$executeRaw`INSERT INTO \`Setting\` (\`key\`, \`value\`, \`encrypted\`, \`updatedAt\`) VALUES (${lockKey}, '{}', false, NOW(3)) ON DUPLICATE KEY UPDATE \`key\` = \`key\``;
          await tx.$queryRaw`SELECT \`key\` FROM \`Setting\` WHERE \`key\` = ${lockKey} FOR UPDATE`;
          const existing = await tx.order.findFirst({ where: { idempotencyKey: { startsWith: `${prefix}.` } }, select: { idempotencyKey: true } });
          if (existing) {
            if (existing.idempotencyKey !== order.idempotencyKey)
              throw new AppError(409, "IDEMPOTENCY_CONFLICT", "This idempotency key was already used for a different checkout request");
            throw new AppError(409, "CHECKOUT_ALREADY_ACCEPTED", "This checkout has already been accepted");
          }
        }
        if (retailBackorderId) await lockRetailBackorderConversion(tx, retailBackorderId, order);
        const variants = await tx.productVariant.findMany({
          where: { id: { in: order.lines.map(line => line.variantId) } },
          include: { product: true },
        });
        const products = new Map(variants.map(v => [v.productId, { ...v.product, ...productLimits(v.product.metadata) }]));
        const productIds = new Map(variants.map(v => [v.id, v.productId]));
        await checkLimits(tx, [...products.values()], order.lines, id => productIds.get(id) ?? "",
          { userId: order.userId, email: order.userId ? undefined : order.invoiceSnapshot?.contact?.email });
        const gst = order.invoiceSnapshot?.gst;
        const gstPolicy = gst && await verifyGstRevision(tx, gst, order.userId);
        for (const line of order.lines) {
          const variant = variants.find(candidate => candidate.id === line.variantId);
          if (!variant || !variant.active || (draftGuard ? variant.product.deletedAt || variant.product.status !== "ACTIVE" : !isStorefrontProduct(variant.product)))
            throw new AppError(409, "PRODUCT_UNAVAILABLE", "A product in your bag is no longer available");
          const currentTax = number(variant.price) * line.quantity * number(variant.product.taxRate) / 100;
          const currentGst = gstPolicy && productGst(gstPolicy, { hsnCode: variant.product.hsnCode, taxRate: number(variant.product.taxRate) });
          const expectedGst = gst?.lines.find(candidate => candidate.variantId === line.variantId && candidate.quantity === line.quantity);
          const invalidTax = currentGst
            ? !expectedGst || expectedGst.variantId !== line.variantId || currentGst.rate !== expectedGst.sourceRate || currentGst.hsn !== expectedGst.hsn || currentGst.category !== expectedGst.category
            : Math.abs(currentTax - line.tax) > 0.001;
          if (Math.abs(number(variant.price) - line.unitPrice) > 0.001 || invalidTax)
            throw new AppError(409, "CHECKOUT_PRICE_CHANGED", "Product pricing has changed. Review the updated total before placing your order.");
        }
        if (couponCode) {
          // Serialize orders using the same code and hold its pricing rules steady
          // through the durable eligibility and usage checks.
          await tx.$queryRaw`SELECT id FROM \`Coupon\` WHERE code = ${couponCode.trim().toUpperCase()} FOR UPDATE`;
        }
        const coupon = couponCode
          ? await tx.coupon.findUnique({
              where: { code: couponCode.trim().toUpperCase() },
            })
          : null;
        if (couponCode && !coupon)
          throw new AppError(422, "COUPON_NOT_APPLICABLE", "Coupon is no longer available");
        const automatic = order.invoiceSnapshot?.discounts;
        const discountLines = order.lines.map(line => ({ productId: variants.find(item => item.id === line.variantId)?.productId || "",
          unitPrice: line.unitPrice, quantity: line.quantity }));
        if (checkLocalMarket) await assertLocalMarketOrder(tx, order.invoiceSnapshot?.shipping?.country,
          discountLines.map(line => line.productId), couponCode, { transaction: true });
        const evaluatedCoupon = coupon ? await evaluateCoupon(tx, toStoredCoupon(coupon, 0), discountLines) : undefined;
        if (!draftGuard && automatic?.automaticShippingBasis !== undefined) {
          await verifyAutomaticDiscount(tx, discountLines, evaluatedCoupon, automatic.automaticShippingBasis, automatic.automatic ?? null);
        }
        if (coupon) {
          const rule = toStoredCoupon(coupon, 0);
          await assertPersistedCouponCustomer(tx, rule, order.userId);
          const benefit = evaluatedCoupon!;
          if (Math.abs(benefit.discount - (order.invoiceSnapshot?.discounts?.coupon ?? order.discount)) > 0.001 ||
              (order.invoiceSnapshot?.discounts?.couponFreeShipping !== undefined && benefit.freeShipping !== order.invoiceSnapshot.discounts.couponFreeShipping) ||
              (order.invoiceSnapshot?.discounts?.couponCombinesWithOnlineOffer !== undefined && order.invoiceSnapshot.discounts.couponCombinesWithOnlineOffer !== rule.combinesWithOnlineOffer) ||
              (!rule.combinesWithOnlineOffer && (order.invoiceSnapshot?.discounts?.onlinePayment ?? 0) > 0))
            throw new AppError(409, "CHECKOUT_PRICE_CHANGED", "Coupon eligibility changed. Review the updated total before placing your order.");
          const usage = await tx.order.count({
            where: { couponId: coupon.id },
          });
          if (coupon.usageLimit !== null && usage >= coupon.usageLimit)
            throw new AppError(
              422,
              "COUPON_LIMIT_REACHED",
              "Coupon usage limit has been reached",
            );
          if (order.userId) {
            const perUser = await tx.order.count({
              where: { couponId: coupon.id, userId: order.userId },
            });
            if (perUser >= coupon.perUserLimit)
              throw new AppError(
                422,
                "COUPON_USER_LIMIT_REACHED",
                "Coupon has already been used by this account",
              );
          }
        }
        const inventoryIds = [...new Set(order.lines.map(line => line.variantId))].sort();
        const inventoryRows = await tx.$queryRaw<Array<{ variantId: string; tracked: number | bigint | boolean }>>`
          SELECT variantId, tracked FROM \`Inventory\` WHERE variantId IN (${Prisma.join(inventoryIds)}) ORDER BY variantId FOR UPDATE`;
        const tracking = new Map(inventoryRows.map(row => [row.variantId, Boolean(row.tracked)]));
        for (const line of order.lines) {
          const tracked = tracking.get(line.variantId);
          if (tracked === undefined || tracked !== (line.inventoryTracked !== false))
            throw new AppError(409, "INVENTORY_TRACKING_CHANGED", "Inventory settings changed. Review your bag before placing the order.");
          if (!tracked) continue;
          const changed =
            await tx.$executeRaw`UPDATE \`Inventory\` SET \`reserved\` = \`reserved\` + ${line.quantity}, \`version\` = \`version\` + 1 WHERE \`variantId\` = ${line.variantId} AND \`onHand\` - \`reserved\` >= ${line.quantity}`;
          if (changed !== 1)
            throw new AppError(
              409,
              "INSUFFICIENT_STOCK",
              `Insufficient stock for ${line.sku}`,
            );
          if (order.status === "CONFIRMED") {
            const committed = await tx.$executeRaw`UPDATE \`Inventory\` SET \`onHand\` = \`onHand\` - ${line.quantity}, \`reserved\` = \`reserved\` - ${line.quantity}, \`version\` = \`version\` + 1 WHERE \`variantId\` = ${line.variantId} AND \`onHand\` >= ${line.quantity} AND \`reserved\` >= ${line.quantity}`;
            if (committed !== 1)
              throw new AppError(409, "INVENTORY_STATE_CONFLICT", `Inventory changed for ${line.sku}`);
            const inventory = await tx.inventory.findUniqueOrThrow({ where: { variantId: line.variantId } });
            await tx.inventoryMovement.create({
              data: {
                inventoryId: inventory.id,
                quantity: -line.quantity,
                reason: "ORDER_COMMITTED",
                referenceId: order.id,
                idempotencyKey: `order:${order.id}:commit:${line.variantId}`,
              },
            });
          }
        }
        // Reserve the email without treating the guest as an authenticated buyer.
        const guestEmail = !draftGuard && !order.userId
          ? order.invoiceSnapshot?.contact?.email?.trim().toLowerCase() : undefined;
        let guestAccountId: string | undefined;
        if (guestEmail && !isStoreAdminEmail(guestEmail)) {
          const existing = await tx.user.findUnique({
            where: { email: guestEmail }, select: { id: true, role: true, disabledAt: true, email: true },
          });
          if (!existing) {
            const guest = await tx.user.create({
              data: { email: guestEmail, name: "Customer", role: "CUSTOMER" }, select: { id: true },
            });
            guestAccountId = guest.id;
          } else if (existing.role === "CUSTOMER" && !existing.disabledAt && existing.email?.toLowerCase() === guestEmail) {
            guestAccountId = existing.id;
          }
        }
        await tx.order.create({
          data: {
            id: order.id,
            number: order.number,
            userId: order.userId,
            couponId: coupon?.id,
            status: order.status as OrderStatus,
            subtotal: order.subtotal,
            discount: order.discount,
            tax: order.tax,
            shipping: order.shipping,
            total: order.total,
            addressSnapshot: { ...(addressSnapshot as Prisma.InputJsonObject), ...(guestAccountId && { guestAccountId }), ...(notificationBusiness ? { notificationBusiness } : {}) },
            idempotencyKey: order.idempotencyKey,
            items: {
              create: order.lines.map((line) => ({
                variantId: line.variantId,
                name: line.name,
                sku: line.sku,
                attributes: {},
                unitPrice: line.unitPrice,
                unitCostSnapshot: variants.find(variant => variant.id === line.variantId)?.unitCost ?? null,
                inventoryTracked: tracking.get(line.variantId),
                quantity: line.quantity,
                tax: line.tax,
              })),
            },
            history: {
              create: {
                toStatus: order.status as OrderStatus,
                source: draftGuard ? "ADMIN_DRAFT" : "CHECKOUT",
                actorId: draftGuard?.actorId,
              },
            },
            payments:
              provider === "cod"
                ? undefined
                : {
                    create: {
                      provider,
                      status: provider === "gift_card" ? "CAPTURED" : "CREATED",
                      amount: order.total,
                      currency: "INR",
                      externalId: provider === "gift_card" ? `gift:${order.id}` : paymentExternalId,
                      verifiedAt: provider === "gift_card" ? new Date() : undefined,
                      idempotencyKey: `pay:${order.idempotencyKey}`,
                    },
                  },
          },
        });
        if (retailBackorderId) await finishRetailBackorder(tx, retailBackorderId, order.id, order.userId!);
        if (provider === "gift_card") {
          const gift = order.invoiceSnapshot?.giftCard;
          if (!order.userId || !gift || gift.amountMinor !== Math.round(order.total * 100))
            throw new AppError(422, "GIFT_CARD_REQUIRED", "Checkout is missing a valid gift card amount.");
          await debitGiftCard(tx, order.id, order.userId, gift.id, gift.amountMinor);
        }
        if (provider === "cod" || provider === "gift_card") await queueOrderConfirmation(tx, order.id);
        else if (order.payment?.status === "FAILED") await queueOrderLifecycleEmail(tx, order.id, "payment.failed", order.id, { status: "FAILED" });
        if (draftGuard) {
          const revision = draftGuard.revision + 1;
          await tx.draftOrder.update({ where: { id: draftGuard.id }, data: { status: "CONVERTED", revision, payload: Prisma.DbNull, placedOrderId: order.id } });
          await tx.auditLog.create({ data: draftAudit(draftGuard.id, draftGuard.actorId, "converted", revision, order.id) });
        }
        return { id: order.id, duplicate: false };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
      } catch (error) {
        if (attempt >= 2 || !(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== "P2034") throw error;
      }
    }
  }

  async saveIntegration(
    record: StoredIntegration,
    options?: {
      actorId?: string;
      action?: string;
      before?: Record<string, unknown>;
      after?: Record<string, unknown>;
      removeIds?: string[];
    },
  ) {
    try {
      await this.db.$transaction(async (tx) => {
        const removeIds = (options?.removeIds || []).filter(
          (id) => id !== record.id,
        );
        if (removeIds.length)
          await tx.integrationConfig.deleteMany({
            where: { id: { in: removeIds } },
          });
        await tx.integrationConfig.upsert({
          where: { id: record.id },
          update: {
            kind: record.kind as never,
            provider: record.provider,
            environment: record.environment,
            enabled: record.enabled,
            priority: record.priority,
            encryptedCredentials: Buffer.from(
              record.encryptedCredentials,
              "base64",
            ),
            publicConfig: record.publicConfig as Prisma.InputJsonValue,
          },
          create: {
            id: record.id,
            kind: record.kind as never,
            provider: record.provider,
            environment: record.environment,
            enabled: record.enabled,
            priority: record.priority,
            encryptedCredentials: Buffer.from(
              record.encryptedCredentials,
              "base64",
            ),
            publicConfig: record.publicConfig as Prisma.InputJsonValue,
          },
        });
        if (options?.action)
          await tx.auditLog.create({
            data: {
              userId: options.actorId,
              action: options.action,
              resource: "integration",
              resourceId: record.id,
              before: options.before as Prisma.InputJsonValue | undefined,
              after: options.after as Prisma.InputJsonValue | undefined,
            },
          });
      });
    } catch (error) {
      if ((error as { code?: string }).code === "P2002")
        throw new AppError(
          409,
          "INTEGRATION_CONFLICT",
          "The integration was changed by another request; reload and try again",
        );
      throw error;
    }
  }
}

type PersistentCustomerRow = {
  id: string;
  name: string;
  email: string | null;
  mobile: string | null;
  tags: string[];
  marketingConsent: boolean;
  marketingConsentUpdatedAt: Date | null;
  disabledAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  orderCount: number;
  paidOrderCount: number;
  inrPaidOrderCount: number;
  totalSpent: Prisma.Decimal;
  lastOrderAt: Date | null;
  lastPaidOrderAt: Date | null;
  spendByCurrency: Prisma.JsonValue;
  abandonedCart: number | bigint | boolean;
};

const customerFundingSql = Prisma.sql`
  SELECT o.id, o.userId, o.currency, o.createdAt,
    CASE WHEN COALESCE(payments.captureCount, 0) > 0
          AND payments.captureCount = payments.uniqueCaptures
          AND payments.captured = o.total AND payments.refunds BETWEEN 0 AND o.total
          AND (o.status <> 'REFUNDED' OR payments.refunds = o.total)
        THEN o.total - payments.refunds
        WHEN o.status IN ('DELIVERED', 'RETURN_REQUESTED', 'RETURN_APPROVED', 'RETURNED', 'REFUND_PENDING', 'REFUNDED')
          AND JSON_UNQUOTE(JSON_EXTRACT(o.addressSnapshot, '$.paymentMethod')) = 'cod'
          AND NOT EXISTS (SELECT 1 FROM Payment p0 WHERE p0.orderId = o.id)
          AND EXISTS (SELECT 1 FROM OrderHistory oh WHERE oh.orderId = o.id
             AND oh.toStatus = 'DELIVERED' AND oh.fromStatus IN ('SHIPPED','OUT_FOR_DELIVERY'))
          AND (o.status <> 'REFUNDED' OR CAST(JSON_EXTRACT(o.addressSnapshot, '$.manualReimbursement.amount') AS DECIMAL(12,2)) = o.total)
        THEN GREATEST(0, o.total - COALESCE(CAST(JSON_EXTRACT(o.addressSnapshot, '$.manualReimbursement.amount') AS DECIMAL(12,2)), 0))
        ELSE NULL END AS net
  FROM \`Order\` o
  LEFT JOIN (
    SELECT p.orderId, p.currency, COUNT(*) AS captureCount,
      COUNT(DISTINCT p.provider, p.gatewayTransactionId) AS uniqueCaptures,
      SUM(p.amount) AS captured, SUM(COALESCE(r.total, 0)) AS refunds
    FROM Payment p
    LEFT JOIN (SELECT paymentId, SUM(amount) AS total FROM Refund WHERE status = 'SUCCEEDED' GROUP BY paymentId) r ON r.paymentId = p.id
    WHERE p.status IN ('CAPTURED', 'PARTIALLY_REFUNDED', 'REFUNDED')
      AND p.verifiedAt IS NOT NULL AND TRIM(p.gatewayTransactionId) <> ''
    GROUP BY p.orderId, p.currency
  ) payments ON payments.orderId = o.id AND payments.currency = o.currency
  WHERE o.userId IS NOT NULL AND o.status NOT IN ('FAILED', 'CANCELLED')
`;

const customerMetricsSql = Prisma.sql`
  SELECT u.id, u.name, u.email, COALESCE(u.contactMobile, u.mobile) AS mobile, u.tags, u.marketingConsent,
    u.marketingConsentUpdatedAt, u.disabledAt, u.createdAt, u.updatedAt,
    COALESCE(order_totals.orderCount, 0) AS orderCount, order_totals.lastOrderAt,
    COALESCE(spending.paidOrderCount, 0) AS paidOrderCount,
    COALESCE(spending.inrPaidOrderCount, 0) AS inrPaidOrderCount,
    COALESCE(spending.totalSpent, 0) AS totalSpent,
    spending.lastPaidOrderAt, COALESCE(spending.spendByCurrency, '[]') AS spendByCurrency,
    EXISTS(SELECT 1 FROM Cart cart
      WHERE cart.userId = u.id AND cart.updatedAt BETWEEN NOW() - INTERVAL 30 DAY AND NOW() - INTERVAL 1 DAY
        AND (cart.expiresAt IS NULL OR cart.expiresAt > NOW())
        AND EXISTS (SELECT 1 FROM CartItem ci WHERE ci.cartId = cart.id AND ci.quantity > 0)
        AND NOT EXISTS (SELECT 1 FROM \`Order\` newer WHERE newer.userId = u.id AND newer.createdAt >= cart.updatedAt)
    ) AS abandonedCart
  FROM User u
  LEFT JOIN (
    SELECT userId, COUNT(id) AS orderCount, MAX(createdAt) AS lastOrderAt FROM \`Order\`
    WHERE userId IS NOT NULL GROUP BY userId
  ) order_totals ON order_totals.userId = u.id
  LEFT JOIN (
    SELECT spend.userId, SUM(spend.paidOrderCount) AS paidOrderCount,
      SUM(CASE WHEN spend.currency = 'INR' THEN spend.paidOrderCount ELSE 0 END) AS inrPaidOrderCount,
      SUM(CASE WHEN spend.currency = 'INR' THEN spend.totalSpent ELSE 0 END) AS totalSpent,
      MAX(spend.lastPaidOrderAt) AS lastPaidOrderAt,
      JSON_ARRAYAGG(JSON_OBJECT('currency', spend.currency, 'totalSpent', spend.totalSpent,
        'paidOrderCount', spend.paidOrderCount, 'averageOrderValue', ROUND(spend.totalSpent / spend.paidOrderCount, 2)
      )) AS spendByCurrency
    FROM (
      SELECT f.userId, f.currency, COUNT(*) AS paidOrderCount, SUM(f.net) AS totalSpent, MAX(f.createdAt) AS lastPaidOrderAt
      FROM funded_customer_orders f WHERE f.net IS NOT NULL GROUP BY f.userId, f.currency
    ) spend GROUP BY spend.userId
  ) spending ON spending.userId = u.id
  WHERE u.role = 'CUSTOMER'
`;
const customerMetricsCte = Prisma.sql`funded_customer_orders AS (${customerFundingSql}), customer_metrics AS (${customerMetricsSql})`;

function persistentCustomerDto(row: PersistentCustomerRow) {
  const totalSpent = number(row.totalSpent);
  const spendByCurrency = jsonArray(row.spendByCurrency);
  const segments: NonNullable<AdminCustomerQuery["segment"]>[] = [];
  if (row.createdAt.getTime() >= Date.now() - 30 * 86_400_000)
    segments.push("NEW");
  if (row.paidOrderCount >= 2) segments.push("REPEAT");
  if (totalSpent >= 5000) segments.push("HIGH_VALUE");
  if (
    row.paidOrderCount > 0 &&
    row.lastPaidOrderAt &&
    row.lastPaidOrderAt.getTime() < Date.now() - 90 * 86_400_000
  )
    segments.push("AT_RISK");
  if (row.createdAt.getTime() < Date.now() - 90 * 86_400_000 &&
      (!row.lastPaidOrderAt || row.lastPaidOrderAt.getTime() < Date.now() - 90 * 86_400_000))
    segments.push("INACTIVE");
  if (row.abandonedCart) segments.push("ABANDONED_CART");
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    mobile: row.mobile,
    accountStatus: row.disabledAt ? ("DISABLED" as const) : ("ACTIVE" as const),
    marketingConsent: Boolean(row.marketingConsent),
    marketingConsentUpdatedAt: row.marketingConsentUpdatedAt?.toISOString() || null,
    tags: normalizeCustomerTags(jsonArray(row.tags)),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    metrics: {
      orderCount: Number(row.orderCount),
      totalSpent,
      averageOrderValue: row.inrPaidOrderCount
        ? Math.round((totalSpent / Number(row.inrPaidOrderCount)) * 100) / 100
        : 0,
      lastOrderAt: row.lastOrderAt?.toISOString() || null,
      currency: "INR" as const,
      spendByCurrency,
    },
    segments,
  };
}

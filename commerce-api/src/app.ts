import { checkLimits, checkMemoryLimits } from "./product-limits.js";
import { validateMediaColour } from "./media-colours.js";
import { registerLandingMedia } from "./landing-media.js";
import { coalescePublicReads } from "./public-reads.js";
import { cashfreeRefundReceipt, providerBodyDigest, shiprocketTrackingReceipt, signedEventId, webhookReplayConflict } from "./provider-webhook-receipts.js";
import { parseCallbackObject, providerMoney, providerReference, readCallbackHeader, requireCallbackBody } from "./webhook-ingress.js";
import { assertStandardOrder } from "./pos-order-boundary.js";
import { registerLocalBuyButtons } from "./local-buy-buttons.js";
import { registerReviewMedia } from "./review-media.js";
import { z } from "zod";
import { analysisExportQuery, analysisQuery, analysisScheduleInput, readCommerceAnalysis } from "./commerce-analysis.js";
import { renderCommerceAnalysis } from "./commerce-analysis-export.js";
import { createLocalAnalysisSchedule, deleteLocalAnalysisSchedule, listLocalAnalysisSchedules, localScheduleAllowed, readLocalAnalysisArtifact, updateLocalAnalysisSchedule } from "./local-analysis-schedules.js";
import { CashfreePaymentProvider, verifyCashfreeSignature } from "./cashfree.js";
import { isCurrentShiprocketTracking, readShiprocketTracking, shiprocketOrderStatus, verifyShiprocketToken } from "./shiprocket-tracking.js";
import crypto from "node:crypto";
import express from "express";
import cors from "cors";
import helmet from "helmet";
import jwt from "jsonwebtoken";
import { pinoHttp } from "pino-http";
import type { DestinationStream } from "pino";
import { privateErrorLog, privateRequestLog, privateResponseLog } from "./http-security.js";
import { checkoutOrderDto, customerOrderHistory, customerOrderParcels, estimatedOrderDelivery, paymentAttemptDto, publicCourierTrackingLink, splitFulfilmentTotals, trackingContactMatches } from "./customer-safe-dto.js";
import { registerLocalCampaignRoutes } from "./local-campaign-routes.js";
import { registerWarehouseRoutes } from "./warehouse-routes.js";
import { registerRetailBackorderRoutes } from "./retail-backorder-routes.js";
import { backorderMethodAllowed, readyRetailBackorder } from "./retail-backorders.js";
import { registerLocalVendorPortal } from "./vendor-portal-routes.js";
import { registerLocalReturnCarrier } from "./local-reverse-logistics.js";
import { registerLocalRetention, applyLocalRetention } from "./local-retention.js";
import { localAppsAllowed } from "./local-apps.js";
import { createLocalOperationsMonitor } from "./local-operations-monitor.js";
import { registerLocalRecordHistory } from "./local-record-history.js";
import { registerLocalCatalogJobs } from "./local-catalog-jobs.js";
import { registerLocalTranslations } from "./local-translations.js";
import { registerTagManagerFrame } from "./tag-manager-frame.js";
import { registerLocalStaffPasskeyRoutes } from "./local-staff-passkey-routes.js";
import { isLocalPasswordRequest } from "./local-password.js";
import { registerLocalPasswordRoutes } from "./local-password-routes.js";
import { assertLocalStaffPasskey } from "./local-staff-passkeys.js";
import { localStaffSessionExpiry } from "./local-staff-session.js";
import { registerAffiliatePayoutRoutes } from "./local-affiliate-payouts.js";
import { registerLocalMembershipRoutes } from "./local-membership-routes.js";
import { registerLocalPriceBook } from "./local-price-book.js";
import { assertLocalMarketOrder, localMarketCatalogRules, registerLocalMarkets } from "./local-markets.js";
import { registerLocalGiftPurchase } from "./local-gift-purchase.js";
import { registerLocalWebhookEvidence } from "./local-webhook-evidence.js";
import { registerLocalCheckoutPayments } from "./local-checkout-payments.js";
import { registerGroupedCodRoutes } from "./grouped-cod-bank.js";
import { registerLocalAppRoutes } from "./local-apps.js";
import { registerLocalPosRoutes } from "./local-pos-routes.js";
import { registerLocalFinanceSnapshots } from "./local-finance-snapshots.js";
import { registerLocalCustomData } from "./local-custom-data.js";
import { registerLocalStoreAccess } from "./local-store-access.js";
import { registerTradeRoutes } from "./trade-routes.js";
import { registerAdminEmailQueue } from "./admin-notification-queue.js";
import { checkCommerceApproval, registerCommerceApprovals, type WorkflowAccess } from "./commerce-workflow-approval.js";
import { registerMerchantWorkflows } from "./merchant-workflows.js";
import { localCampaignsAllowed, resolveCampaignAttribution } from "./local-campaigns.js";
import { splitDeliverySchema, splitDispatchSchema } from "./split-fulfilment.js";
import { draftCheckout, DraftOrders, draftOrderFingerprint, draftOrderListSchema, draftOrderPayload, draftOrderRevisionSchema, finalizeDraftOrderSchema, readDraftOrderId, requireCurrentDraftOrder, saveDraftOrderSchema } from "./draft-orders.js";
import { customerProfileDto, customerProfileSchema, normalizedProfileImage, type CustomerProfileUpdate } from "./customer-profile.js";
import { createAdminCustomer, createCustomerInput, customerCsvInput, customerGroupInput, exportCustomerCsv, importCustomerCsv, listCustomerGroups, mergeCustomerInput, removeCustomerGroup, removeCustomerInput, resolveUnclaimedCustomer, saveCustomerGroup } from "./customer-workspace.js";
import { checkReturnDeadline, firstDelivery, returnDeadline } from "./return-deadline.js";
import { dispatchExchange, exchangeDispatchSchema, exchangeDto, exchangeReleaseSchema, markExchangeDelivered, readExchangeOptions, releaseExchange } from "./return-exchanges.js";
import { planReorder, reorderSchema } from "./reorder.js";
import { exportOrdersCsv, orderExportDates, orderExportSchema, type OrderExportQuery } from "./orders-export.js";
import { commerceReportCsv, commerceReportPreviewLimit, memoryCommerceReport, paymentReportQuery, readAdminCommerceReport, shippingReportQuery, type CommerceReportQuery } from "./admin-commerce-reports.js";
import { exportAdminSettlementReport, readAdminSettlementReport, settlementReportCsv, settlementReportExportQuery, settlementReportQuery, type SettlementReportExportQuery, type SettlementReportQuery } from "./admin-settlement-report.js";
import { carrierExpenseInput, lookupShipmentExpense, merchantExpenseCsv, merchantExpenseExport, merchantExpenseQuery, readMerchantExpenseReport, saveShipmentExpense, shipmentExpenseLookup } from "./carrier-expenses.js";
import { expenseId, expenseInput, expenseVoid, financeRange, localFinanceCsv, readLocalFinanceSummary, recordOperatingExpense, voidOperatingExpense } from "./local-finance-summary.js";
import { createPaymentReview, listPaymentReviews, lookupPaymentReviewOrder, paymentReviewCreate, paymentReviewLookup, paymentReviewParams, paymentReviewQuery, paymentReviewUpdate, updatePaymentReview } from "./payment-review.js";
import { exportAdminReceivablesReport, readAdminReceivablesReport, receivablesReportCsv, receivablesReportExportQuery, receivablesReportQuery, type ReceivablesReportExportQuery, type ReceivablesReportQuery } from "./admin-receivables-report.js";
import { merchandisePerformanceQuery, readMerchandisePerformance, type MerchandisePerformanceQuery } from "./merchandise-performance.js";
import { createPaymentSettlement, editPaymentSettlement, getPaymentSettlement, listPaymentSettlements, paymentSettlementCreate, paymentSettlementEdit, paymentSettlementId, paymentSettlementQuery, paymentSettlementReconcile, reconcilePaymentSettlement } from "./payment-settlements.js";
import { bankPayoutPageSchema, listBankPayouts, manualBankMatchInput, manuallyMatchLocalPayout } from "./bank-payout-feed.js";
import { codRemittanceId, codRemittanceQuery, codRemittanceReconcile, getCodRemittance, listCodRemittances, reconcileCodRemittance } from "./cod-remittance.js";
import { createLocalSettlementSync } from "./local-settlement-sync.js";
import { archiveViewSchema, orderArchiveSchema, orderWorkspace, orderWorkspaceSchema, updateOrderWorkspace, type OrderArchiveUpdate, type OrderWorkspaceUpdate } from "./order-workspace.js";
import { applyPlacedOrder, orderBulkInput, orderItemSearch, orderRevisionApply, orderRevisionInput, orderRevisionParams, previewPlacedOrder, searchOrderVariants, stageBulkOrder } from "./order-revision.js";
import { createPostalLookup } from "./postal-lookup.js";
import { freeDeliveryQualifies } from "./delivery-policy.js";
import { configuredDeliveryHasRegionalServices, deliveryRateExtras } from "./delivery-services.js";
import { deliveryActionParams, deliveryCaseAction, deliveryEstimateUpdate, listDeliveryCases, pickupAction, recordStorePickup, updateDeliveryCase, updateDeliveryEstimate } from "./delivery-operations.js";
import { generateShippingLabel } from "./shipping-label.js";
import { onlinePaymentDiscount } from "./payment-policy.js";
import { customerReimbursement, manualReimbursementDetail, manualReimbursementSchema, noReimbursementCompletionSchema, reimbursementRecords, returnEligibility } from "./manual-reimbursements.js";
import { newsletterCsv, newsletterExportLimit, newsletterPage, newsletterQuerySchema, newsletterSubscriptionSchema, type NewsletterQuery, type NewsletterSubscription } from "./newsletter.js";
import { assertCouponCustomer } from "./coupon-policy.js";
import { assertPersistedCouponCustomer, evaluateCoupon, issueCouponBatch } from "./discount-policies.js";
import { loadSearchRules, normalizeStoreSearch, saveSearchRules, searchRulesUpdate, termsForSearch } from "./catalog-search-rules.js";
import { accountRewards, claimReferral, enrollRewards, readRewardsPolicy, redeemInput, redeemRewards, referralInput, refreshRewards, rewardConfig, saveRewardsPolicy } from "./customer-rewards.js";
import { adminProductQuestions, askProductQuestion, decideProductQuestion, productQuestions, questionInput, questionModeration, questionPage, questionPath, rankedCatalogSearches, recordCatalogSearch, recordedSearch } from "./storefront-discovery-tools.js";
import { deleteProductReview, moderateReview, moderationReviews, ownProductReview, publicProductReviews, recordReviewFeedback, reviewDecision, reviewFeedback, reviewId, reviewOrder, reviewWrite, writeProductReview } from "./product-reviews.js";
import { createGuestSupport, guestSupportCreate, guestSupportId, guestSupportReply, visitGuestSupport } from "./guest-support.js";
import { automaticDiscountSettings, publishAutomaticDiscounts, readAutomaticDiscounts, selectAutomaticDiscount } from "./automatic-discounts.js";
import { clientDevice, devicePath, endAccountDevice, listAccountDevices } from "./account-sessions.js";
import { accountGifts, claimGiftCard, giftClaim, giftIssue, issueGiftCard, quoteGiftCard } from "./store-gift.js";
import { couponReportSchema, summarizeCouponOrders, type CouponReportQuery } from "./coupon-report.js";
import type { StoredCoupon } from "./store.js";
import { loadConfig, type AppConfig } from "./config.js";
import { changeOwnership, ownershipStatus, transferSchema } from "./store-ownership.js";
import { googleAccountRole, isStoreAdminEmail, ownerContext } from "./auth-policy.js";
import { acceptLocalStaffGoogle, isLocalStaffRequest, recordStaffSignin, staffPermissionsForRequest } from "./local-staff.js";
import { registerLocalStaffRoutes } from "./local-staff-routes.js";
import { emailTemplateCatalog, renderEmailTemplatePreview } from "./email-templates.js";
import { AppError, errorHandler, notFound } from "./errors.js";
import { ContentPages, createPageSchema, editPageSchema, pageListQuerySchema, pagePublicationSchema, pageSlugSchema } from "./content-pages.js";
import { registerLocalContentWorkspace } from "./local-content-workspace.js";
import {
  authenticate,
  authorize,
  SecretVault,
  signAccessToken,
  verifyHmac,
  type Principal,
} from "./security.js";
import {
  checkoutSchema,
  mobileCredentialSchema,
  checkoutQuoteSchema,
  trackingSchema,
  accountTrackingSchema,
  manualShipmentSchema,
  addressSchema,
  cartItemSchema,
  couponSchema,
  bulkCouponSchema,
  couponValidationSchema,
  integrationSchema,
  integrationDisconnectSchema,
  inventoryAdjustmentSchema,
  orderStatusSchema,
  productMediaOrderSchema,
  productMediaUpdateSchema,
  productSchema,
  refundSchema,
  returnSchema,
  returnDecisionSchema,
  supportReplySchema,
  customerSupportReplySchema,
  supportTicketSchema,
  storefrontConfigSchema,
  promotionConfigSchema,
  recommendationRequestSchema,
  googleLoginSchema,
  paymentClientEventSchema,
  paymentRetrySchema,
  paymentReconcileSchema,
  accountDeletionSchema,
  adminCustomerQuerySchema,
  adminCustomerUpdateSchema,
  adminReturnQuerySchema,
  adminSupportQuerySchema,
  supportInternalNoteSchema,
  supportUpdateSchema,
} from "./schemas.js";
import { validate } from "./validate.js";
import {
  CommerceStore,
  seedStore,
  type StoredIntegration,
  type StoredUser,
} from "./store.js";
import {
  DevelopmentPaymentProvider,
  DevelopmentShippingProvider,
  ManualShippingProvider,
  RazorpayPaymentProvider,
  ShiprocketShippingProvider,
} from "./providers.js";
import { PrismaPersistence } from "./persistence.js";
import type { Prisma } from "@prisma/client";
import type { ShippingProvider } from "./contracts.js";
import { assertCustomerCancellation, assertOrderTransition, canCustomerCancelOrder } from "./order-state.js";
import { assertCancellationPayment, assertFulfillablePayment, classifyGatewayFailure } from "./payment-lifecycle.js";
import { assertConfirmedCod, codConfirmationParams, codConfirmationQuery, codConfirmationRequest, confirmCodOrder, readCodConfirmation } from "./cod-confirmation.js";
import { localPaymentsAllowed, manualReceiptInput, manualReceiptQuery, readManualPayment, recordManualPayment } from "./manual-bank-payment.js";
import { assertFixtureChoice, createFixtureCheckoutOrder, localCheckoutOption, localCheckoutRequest } from "./local-checkout-payments.js";
import { simulatedPaymentMethod, simulatedPaymentMethods } from "./local-checkout-payment-contract.js";
import { financeLedger, financeLedgerCsv, financeLedgerExportQuery, financeLedgerQuery } from "./finance-ledger.js";
import { disputeEvidenceInput, paymentRiskQuery, readDisputeEvidence, recordDisputeEvidence, scanPaymentRisk } from "./payment-risk-monitor.js";
import { buildMerchantFeed, buildRobots, buildSitemap } from "./catalog-discovery.js";
import { registerLocalCommerceAssistant } from "./local-commerce-assistant.js";
import {
  defaultStorefrontConfig,
  normalizeHostname,
  storefrontSettingKey,
  type StorefrontConfig,
} from "./storefront-config.js";
import {
  defaultPromotionConfig,
  publicPromotionConfig,
  type PromotionConfig,
} from "./promotions.js";
import { createFirebaseSocialVerifier, verifyFirebaseAppleToken, verifyFirebaseGoogleToken, verifyFirebasePhoneToken } from "./firebase-auth.js";
import {
  convertProductImage,
  productImageUpload,
} from "./image-upload.js";
import { creditFilename, generateCreditNotePdf, generateInvoicePdf, invoiceFilename } from "./invoice.js";
import { invoiceLogoReader, invoiceProfileDto, invoiceProfileKey, invoiceProfilePatch, invoiceSeller, lockInvoiceProfile, sampleInvoice, withInvoiceProfile, type InvoiceProfilePatch, type ProfileOverrides } from "./invoicing-profile.js";
import { getGstCreditPdf, getGstCredits, gstCreditInput, gstCreditOrderParams, gstCreditPdfParams, issueGstCredit } from "./gst-credits.js";
import { applyCheckoutTax, assertGstSeller, gstExemptionSchema, gstSetupSchema, getStoredGstExemption, loadGst, loadGstExemption, publicGstQuote, saveGst, saveGstExemption } from "./gst.js";
import { orderMessageParams, orderMessagePreviewParams, orderMessageRequest, queueAdminOrderMessage, readLocalOrderInvoice, readLocalOrderMessage } from "./order-messages.js";
import { cartLineAction, cartPreferencesRequest, changeCartLine, moveWishlistToCart, publishWishlistShare, readCartWorkspace, readSharedWishlist, saveCartNote, wishlistMoveRequest } from "./cart-workspace.js";
import { isStorefrontProduct } from "./catalog-publication.js";
import { registerStoreTheme } from "./store-theme.js";
import { registerHeroSlides } from "./hero-slides.js";
import { attachReturnPhoto, readReturnLogistics, readReturnPhoto, returnLogisticsParams, returnPhotoParams, returnPickupRequest, updateReturnPickup } from "./return-logistics.js";
import { approvalRefundKey, listOrderApprovalQueue, listOrderApprovals, loadApprovalPolicy, orderApprovalCreate, orderApprovalDecision, orderApprovalPath, orderApprovalPolicy, orderApprovalReviewPath, requestOrderApproval, reviewOrderApproval, saveApprovalPolicy } from "./order-approvals.js";
import { inspectReturnStock, readReturnStock, returnStockRequest } from "./return-restocking.js";
import { completePacking, packRequest, readPacking, scanRequest, updatePacking } from "./order-packing.js";
import { auditDocument, commerceDocument, readReturnLabel, readReturnReceipt } from "./return-documents.js";
import { markStoreNoticeRead, noticeParams, noticePreferencesRequest, readNoticePreferences, readStoreNotices, saveNoticePreferences } from "./store-notices.js";
import { adminReturnCreateSchema, adminReturnLookupSchema, adminReturnRequest, assertAdminReturnOrder, customerReturnActor, getReturnReplay, type ReturnRequestActor, type ReturnRequestInput } from "./admin-return-requests.js";
import { activeReturnReasons, readReturnReasonCatalog, returnReasonCatalogSchema, saveReturnReasonCatalog, snapshotDefaultReturnReason } from "./return-reasons.js";
import { memoryReturnReport, readAdminReturnReport, returnReportCsv, returnReportQuery, type ReturnReportQuery } from "./admin-return-report.js";
import { generatePackingSlipPdf } from "./packing-slip.js";
import { assertBrandingAssetsExist, brandingFields, convertBrandingAsset, type BrandingKind } from "./branding-assets.js";
import { createMediaStorage, mediaRetentionPolicy, type MediaStorage } from "./media-storage.js";
import { adminOrderDto, adminRefundDto } from "./admin-orders.js";
import { adminOrderViewSchema, matchesAdminOrderViews, memoryAdminOrderViews, newOrderStatuses } from "./admin-order-views.js";
import { assertCatalogCsvPermissions, catalogCsvPreview, catalogCsvQuery, catalogCsvRequest, exportCatalogCsv, parseCatalogCsv, planCatalogCsv, validateCatalogCsvApply } from "./catalog-csv.js";
import { bulkCatalogProductStatus, catalogBulkStatusRequest, catalogDeleteRequest, catalogDuplicateRequest, catalogProductParams, deleteArchivedCatalogProduct, duplicateCatalogProduct } from "./catalog-operations.js";
import { bulkManagedCollections, collectionAdminList, collectionBulkSchema, collectionCreateSchema, collectionDeleteSchema, collectionIdParams, collectionSlugParams, collectionUpdateSchema, createManagedCollection, deleteManagedCollection, listPublishedCollections, readPublishedCollection, updateManagedCollection } from "./managed-collections.js";
import { createCatalogCategoryHierarchy, hierarchyCreate, hierarchyParams, hierarchyUpdate, listCatalogCategoryHierarchy, listPublicCatalogCategoryHierarchy, updateCatalogCategoryHierarchy } from "./category-hierarchy.js";
import { categoryFacetParams, categoryFacetSchema, listPublicCategoryFacets, readCategoryFacets, saveCategoryFacets } from "./category-facets.js";
import { performanceQuery, readStorePerformance } from "./store-performance.js";
import { readStoreTraffic, recordStoreTraffic, trafficEventSchema, trafficQuery } from "./store-traffic.js";
import { auditEventKind, auditEvidenceQuery, dashboardLayoutSchema, exportStaffAuditEvidence, readDashboardLayout, readStaffAudit, readStoreOperations, saveDashboardLayout, staffAuditCsv, staffAuditQuery } from "./store-operations.js";
import { saveSupportFeedback, supportFeedbackParams, supportFeedbackSchema } from "./support-feedback.js";
import { readProductSignals } from "./public-product-signals.js";
import { deleteUnusedVariant, exportInventoryValuation, inventoryCountRequest, inventoryCountsQuery, inventoryRecord, inventoryThresholdRequest, inventoryTrackingRequest, inventoryValuation, inventoryValuationPageQuery, inventoryValuationQuery, inventoryVariantParams, listInventoryCounts, recordInventoryCount, updateInventoryThreshold, updateInventoryTracking, variantDeleteParams, variantDeleteRequest } from "./inventory-operations.js";
import { exportInventoryDiscrepancies, inventoryDiscrepancies, inventoryDiscrepancyPageQuery, inventoryDiscrepancyQuery } from "./inventory-operations.js";
import {
  adminProductDetailDto,
  catalogProductsForExport,
  listAdminInventory,
  listAdminProducts,
  paginatedMovements,
  queryInteger,
  storefrontProductDetailDto,
  storefrontProductDto,
} from "./admin-products.js";
import { productRelationshipIds, validateProductRelationships } from "./product-presentation.js";
import { safeProductAsset, type ProductAssetKind } from "./product-presentation-contract.js";

import {
  integrationDefinitions,
  integrationDefinition,
  integrationConfigured,
  integrationDto,
  publicAnalyticsConfig,
  normalizeProvider,
  parsePublicConfig,
  providerPublicConfig,
  runtimeEnvironment,
  selectRuntimeIntegration,
  testIntegrationConnection,
  type IntegrationOutcome,
} from "./integrations.js";
import { delhiveryPinSchema, delhiveryPreviewSchema, previewDelhiverySurfaceRate } from "./local-delhivery-preview.js";
import {
  adminCustomerDetail,
  adminReturnDetail,
  adminSupportDetail,
  listAdminCustomers,
  listAdminReturns,
  listAdminSupportTickets,
  listCustomerSegments,
  normalizeCustomerTags,
} from "./admin-customer-operations.js";

type ProviderWebhookPayload = {
  type?: string;
  event?: unknown;
  id?: unknown;
  orderId?: unknown;
  created_at?: unknown;
  awb?: unknown;
  awb_code?: unknown;
  location?: unknown;
  current_timestamp?: string | number;
  data?: {
    refund?: { refund_id?: unknown; order_id?: unknown; refund_status?: unknown; refund_amount?: unknown };
    payment?: { payment_status?: unknown; cf_payment_id?: unknown; payment_amount?: unknown; payment_currency?: unknown };
    order?: { order_id?: unknown };
  };
  payload?: {
    payment?: { entity?: {
      id?: unknown; order_id?: unknown; amount?: unknown; currency?: unknown; created_at?: unknown;
      error_code?: unknown; error_description?: unknown; notes?: { internalOrderId?: unknown };
    } };
    order?: { entity?: { id?: unknown; notes?: { internalOrderId?: unknown } } };
  };
};

const refreshCookieName = "pikaanghana_refresh_token";
const ok = (
  res: express.Response,
  data: unknown,
  message = "Success",
  status = 200,
) => res.status(status).json({ success: true, data, message });
function limiter(
  limit: number,
  windowMs: number,
  keySelector?: (req: express.Request) => string | undefined,
): express.RequestHandler {
  const buckets = new Map<string, { count: number; reset: number }>();
  return (req, res, next) => {
    const key = keySelector?.(req) || req.ip || "unknown",
      now = Date.now(),
      old = buckets.get(key),
      bucket =
        !old || old.reset < now ? { count: 0, reset: now + windowMs } : old;
    bucket.count++;
    if (buckets.size >= 10_000 && !buckets.has(key)) {
      for (const [candidate, value] of buckets) {
        if (value.reset <= now) buckets.delete(candidate);
      }
      while (buckets.size >= 10_000)
        buckets.delete(buckets.keys().next().value!);
    }
    buckets.set(key, bucket);
    if (bucket.count > limit) {
      const retryAfterSeconds = Math.max(1, Math.ceil((bucket.reset - now) / 1000));
      res.setHeader("Retry-After", String(retryAfterSeconds));
      return next(
        new AppError(429, "RATE_LIMITED", "Too many requests; try again later", { retryAfterSeconds }),
      );
    }
    next();
  };
}
export async function createApp(overrides?: {
  config?: AppConfig;
  store?: CommerceStore;
  persistence?: PrismaPersistence | null;
  googleVerifier?: typeof verifyFirebaseGoogleToken;
  microsoftVerifier?: typeof verifyFirebaseAppleToken;
  facebookVerifier?: typeof verifyFirebaseAppleToken;
  appleVerifier?: typeof verifyFirebaseAppleToken;
  phoneVerifier?: typeof verifyFirebasePhoneToken;
  providerRequest?: typeof fetch;
  delhiveryPreviewRequest?: typeof fetch;
  localAssistantRequest?: typeof fetch;
  logDestination?: DestinationStream;
  mediaStorage?: MediaStorage;
}) {
  const config = overrides?.config || loadConfig(),
    store = overrides?.store || new CommerceStore(),
    persistence =
      overrides?.persistence === undefined
        ? config.NODE_ENV === "production" || config.USE_DATABASE
          ? new PrismaPersistence(undefined, config.DATABASE_URL)
          : null
        : overrides.persistence,
    vault = new SecretVault(config.INTEGRATION_ENCRYPTION_KEY, config.INTEGRATION_ENCRYPTION_PREVIOUS_KEY),
    developmentPayments = new DevelopmentPaymentProvider(),
    developmentShipping = new DevelopmentShippingProvider();
  const googleVerifier = overrides?.googleVerifier || verifyFirebaseGoogleToken,
    appleVerifier = overrides?.appleVerifier || verifyFirebaseAppleToken,
    phoneVerifier = overrides?.phoneVerifier || verifyFirebasePhoneToken,
    providerRequest = overrides?.providerRequest || fetch,
    googleIdentities = new Map<
      string,
      { userId: string; audience: string; email: string }
    >();
  const phoneIdentities = new Map<string, { userId: string; audience: string; mobile: string }>();
  const developmentStorefronts = new Map<string, StorefrontConfig>();
  const developmentPromotions = new Map<string, PromotionConfig>();
  const developmentNewsletter = new Map<string, NewsletterSubscription>();
  const mediaStorage = overrides?.mediaStorage || createMediaStorage(config);
  const mediaUploadReady: express.RequestHandler = (_req, _res, next) => {
    try { mediaStorage.assertWritable(); next(); } catch (error) { next(error); }
  };
  const issuePaymentAttemptToken = (
    orderId: string,
    orderNumber: string,
    providerOrderId?: string,
  ) =>
    jwt.sign(
      { purpose: "payment_attempt", orderId, orderNumber, providerOrderId },
      config.JWT_SECRET,
      {
        algorithm: "HS256",
        issuer: "pikaanghana-commerce-api",
        audience: "payment-attempt",
        expiresIn: "30m",
      },
    );
  const verifyPaymentAttemptToken = (
    token: string,
    expected: { orderId: string; orderNumber: string; providerOrderId?: string },
  ) => {
    try {
      const claims = jwt.verify(token, config.JWT_SECRET, {
        algorithms: ["HS256"],
        issuer: "pikaanghana-commerce-api",
        audience: "payment-attempt",
      }) as jwt.JwtPayload;
      if (
        claims.purpose !== "payment_attempt" ||
        claims.orderId !== expected.orderId ||
        claims.orderNumber !== expected.orderNumber ||
        (expected.providerOrderId &&
          claims.providerOrderId !== expected.providerOrderId)
      )
        throw new Error("Payment attempt mismatch");
      return claims;
    } catch {
      throw new AppError(
        401,
        "INVALID_PAYMENT_ATTEMPT",
        "This payment attempt has expired or is invalid. Start a new secure payment attempt.",
      );
    }
  };
  const existingCheckoutResponse = (res: express.Response, order: import("./store.js").StoredOrder, expectedKey: string) => {
    if (order.idempotencyKey !== expectedKey)
      throw new AppError(409, "IDEMPOTENCY_CONFLICT", "This idempotency key was already used for a different checkout request");
    const fixture = simulatedPaymentMethod(order.payment?.provider || "");
    return ok(res, {
      order: checkoutOrderDto(order), payment: fixture ? null : paymentAttemptDto(order.payment),
      paymentAttemptToken: order.payment && !fixture && !["manual_bank", "gift_card"].includes(order.payment.provider || "") ? issuePaymentAttemptToken(order.id, order.number, order.payment.externalId) : null,
      ...(fixture && { localPayment: { mode: order.payment?.externalId?.startsWith("test_pay_fixture_MANUAL_") ? "MANUAL" : "AUTO" } }),
      ...(order.invoiceSnapshot?.paymentMethod === "manual_bank" && { manualPayment: { instructions: order.invoiceSnapshot.manualPaymentInstructions ?? "" } }),
    }, "Existing order returned");
  };
  if (persistence) {
    await persistence.connect();
    await persistence.hydrate(store);
  } else seedStore(store);
  const resolvePaymentProvider = (requested: string) => {
    if (requested.toLowerCase() === "manual_bank")
      throw new AppError(422, "MANUAL_BANK_WORKFLOW_REQUIRED", "Use the manual bank transfer workflow for these payments.");
    const integration = selectRuntimeIntegration(
      store.integrations.values(),
      "PAYMENT",
      requested,
      config.NODE_ENV,
    );
    if (normalizeProvider(requested) === "cashfree") {
      const configured = [...store.integrations.values()].find(entry => entry.kind === "PAYMENT" && entry.provider === "cashfree" && entry.environment === runtimeEnvironment(config.NODE_ENV));
      if ((configured && !configured.enabled) || (!integration && config.NODE_ENV === "production" && process.env.CASHFREE_ENVIRONMENT !== "LIVE"))
        throw new AppError(503, "PAYMENT_NOT_CONFIGURED", "Cashfree is not enabled for this environment");
      const secrets = integration ? vault.decrypt<Record<string, string>>(integration.encryptedCredentials) : {};
      return new CashfreePaymentProvider({ clientId: secrets.clientId || process.env.CASHFREE_CLIENT_ID || "", clientSecret: secrets.clientSecret || process.env.CASHFREE_CLIENT_SECRET || "", environment: integration?.environment === "LIVE" || (!integration && process.env.CASHFREE_ENVIRONMENT === "LIVE") ? "LIVE" : "TEST" }, providerRequest);
    }
    if (integration && normalizeProvider(integration.provider) === "razorpay") {
      const secrets = vault.decrypt<Record<string, string>>(
        integration.encryptedCredentials,
      );
      return new RazorpayPaymentProvider({
        keyId: secrets.keyId || secrets.key_id || "",
        keySecret: secrets.keySecret || secrets.key_secret || "",
      }, providerRequest);
    }
    if (config.NODE_ENV === "production")
      throw new AppError(
        503,
        "PAYMENT_NOT_CONFIGURED",
        `Payment provider ${requested} is not enabled`,
      );
    return developmentPayments;
  };
  const resolveShippingProvider = (requested?: string, settings?: StorefrontConfig): { name: string; origin: string; provider: ShippingProvider } => {
    if (settings?.manualDeliveryEnabled && (!requested || requested === "manual"))
      return { name: "manual", origin: "", provider: new ManualShippingProvider(settings) };
    const requestedProvider = requested
      ? normalizeProvider(requested)
      : undefined;
    const integration = selectRuntimeIntegration(
      store.integrations.values(),
      "SHIPPING",
      requestedProvider || "shiprocket",
      config.NODE_ENV,
    );
    if (integration && normalizeProvider(integration.provider) === "shiprocket") {
      const secrets = vault.decrypt<Record<string, string>>(
        integration.encryptedCredentials,
      );
      const pickupPostcode = String(
        integration.publicConfig.pickupPostcode || "500001",
      );
      return {
        name: "shiprocket",
        origin: pickupPostcode,
        provider: new ShiprocketShippingProvider({
          token: secrets.token || secrets.apiKey || "",
          pickupPostcode,
          pickupLocation: String(
            integration.publicConfig.pickupLocation || "Primary",
          ),
        }, providerRequest),
      };
    }
    if (
      config.NODE_ENV === "production" ||
      (requestedProvider && requestedProvider !== "development")
    )
      throw new AppError(
        503,
        "SHIPPING_NOT_CONFIGURED",
        requestedProvider
          ? `Shipping provider ${requestedProvider} is not enabled`
          : "No live shipping provider is enabled",
      );
    return {
      name: "development",
      origin: "500001",
      provider: developmentShipping,
    };
  };
  const googleAuthConfiguration = () => {
    const projectId = config.FIREBASE_PROJECT_ID?.trim() || "";
    const apiKey = config.FIREBASE_API_KEY?.trim() || "";
    const authDomain = config.FIREBASE_AUTH_DOMAIN?.trim() || "";
    const appId = config.FIREBASE_APP_ID?.trim() || "";
    const configured = /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(projectId) && /^AIza[\w-]{20,}$/.test(apiKey) && /^[a-zA-Z0-9.-]+$/.test(authDomain) && authDomain.includes(".");
    const secure = !process.env.FIREBASE_AUTH_EMULATOR_HOST;
    const enabled = configured && secure && config.GOOGLE_AUTH_ENABLED !== "false";
    return { enabled, configured, secure, projectId, apiKey, authDomain, ...(appId ? { appId } : {}) };
  };
  const mobileAuthConfiguration = () => {
    const firebase = googleAuthConfiguration();
    const reason = config.MOBILE_OTP_ENABLED !== "true" ? "MOBILE_OTP_DISABLED"
      : !firebase.configured ? "FIREBASE_NOT_CONFIGURED" : !firebase.secure ? "FIREBASE_EMULATOR_FORBIDDEN" : null;
    return { enabled: reason === null, reason };
  };
  const socialProviders = [
    { provider: "apple", method: "APPLE", verify: appleVerifier },
    { provider: "microsoft", method: "MICROSOFT", verify: overrides?.microsoftVerifier ?? createFirebaseSocialVerifier("microsoft") },
    { provider: "facebook", method: "FACEBOOK", verify: overrides?.facebookVerifier ?? createFirebaseSocialVerifier("facebook") },
  ] as const;
  type SocialMethod = typeof socialProviders[number]["method"];
  const socialAvailable = (method: SocialMethod) => {
    const settings = googleAuthConfiguration();
    return config.NODE_ENV !== "production" && config[`${method}_AUTH_ENABLED` as const] === "true" &&
      Boolean(persistence?.db) && settings.configured && settings.secure;
  };
  const socialAllowed = (method: SocialMethod, req: express.Request) =>
    socialAvailable(method) && localCheckoutRequest(config.NODE_ENV, config.DATABASE_URL, req);
  const unavailableSocialSession = (method: Principal["authMethod"], req: express.Request) =>
    socialProviders.some(item => item.method === method && !socialAllowed(item.method, req));
  const phoneIdentityForUser = async (userId: string) => {
    if (persistence) return persistence.getUserAuthIdentity(userId, "firebase-phone");
    for (const [subject, identity] of phoneIdentities)
      if (identity.userId === userId) return { ...identity, subject };
    return null;
  };
  const googleIdentityForUser = async (userId: string) => {
    if (persistence)
      return persistence.getUserAuthIdentity(userId, "google");
    for (const [subject, identity] of googleIdentities)
      if (identity.userId === userId)
        return {
          userId,
          provider: "google",
          subject,
          audience: identity.audience,
          email: identity.email,
        };
    return null;
  };
  const googleAuthMethods = async (userId: string) => {
    const identity = await googleIdentityForUser(userId),
      configuration = googleAuthConfiguration();
    return {
      google: {
        linked: Boolean(identity),
        enabled: configuration.enabled,
      },
    };
  };
  const accountAuthMethods = async (user: StoredUser) => ({
    ...(await googleAuthMethods(user.id)),
    ...Object.fromEntries(await Promise.all(socialProviders.filter(item => socialAvailable(item.method)).map(async ({ provider }) =>
      [provider, { enabled: true, linked: Boolean(await persistence?.getUserAuthIdentity(user.id, provider)) }]))),
    mobileOtp: { linked: Boolean(await phoneIdentityForUser(user.id)), enabled: mobileAuthConfiguration().enabled, available: mobileAuthConfiguration().enabled, mobile: (await phoneIdentityForUser(user.id))?.mobile || null },
  });
  const app = express();
  app.disable("x-powered-by");
  app.set(
    "trust proxy",
    /^\d+$/.test(config.TRUST_PROXY)
      ? Number(config.TRUST_PROXY)
      : config.TRUST_PROXY
      ? config.TRUST_PROXY.split(",")
          .map((entry) => entry.trim())
          .filter(Boolean)
      : false,
  );
  app.use(
    pinoHttp({
      level: config.NODE_ENV === "test" ? "silent" : "info",
      serializers: {
        req: privateRequestLog,
        res: privateResponseLog,
        err: privateErrorLog,
      },
      customSuccessObject: (req, _res, value) => ({ ...value, route: typeof (req as express.Request).route?.path === "string" ? (req as express.Request).route.path : "unmatched" }),
      customErrorObject: (req, _res, _error, value) => ({ ...value, route: typeof (req as express.Request).route?.path === "string" ? (req as express.Request).route.path : "unmatched" }),
      redact: [
        "req.headers.authorization",
        "req.headers.cookie",
        "req.body.password",
        'req.headers["x-support-session"]',
        "req.body.currentPassword",
        "req.body.code",
        "req.body.otp",
        "req.body.credential",
        "req.body.mobileOtp",
        "req.body.googleCredential",
        "req.body.appleCredential",
        "req.body.microsoftCredential",
        "req.body.facebookCredential",
        "req.body.mobileCredential",
        "req.body.credentials",
        "res.headers.set-cookie",
      ],
    }, overrides?.logDestination),
  );
  app.use(helmet());
  const operationsMonitor = createLocalOperationsMonitor({ db: persistence?.db, environment: config.NODE_ENV, databaseUrl: config.DATABASE_URL });
  app.use(operationsMonitor.middleware);
  app.use("/api", (_req, res, next) => {
    // Account, cart and checkout responses must never be reused for another
    // request or customer, including cached authentication failures.
    res.setHeader("Cache-Control", "private, no-store");
    res.vary("Authorization");
    res.vary("Cookie");
    next();
  });
  app.use(
    cors({
      origin: (origin, cb) => {
        const allowed = config.CORS_ORIGINS.split(",").map((x) => x.trim());
        cb(
          origin && !allowed.includes(origin)
            ? new AppError(403, "CORS_DENIED", "Origin is not allowed")
            : null,
          true,
        );
      },
      credentials: true,
      exposedHeaders: ["Content-Disposition"],
      methods: ["GET", "POST", "PUT", "PATCH", "DELETE"],
    }),
  );
  const memoryWebhookReceipts = new Map<string, string>();
  const knownWebhook = (key: string, digest: string) => {
    const recorded = memoryWebhookReceipts.get(key);
    if (recorded && recorded !== digest) throw webhookReplayConflict();
    return Boolean(recorded);
  };
  const noteWebhook = (key: string, digest: string) => {
    if (memoryWebhookReceipts.size >= 5000) memoryWebhookReceipts.delete(memoryWebhookReceipts.keys().next().value!);
    memoryWebhookReceipts.set(key, digest);
  };
  app.post(
    "/webhooks/delivery",
    express.raw({ type: "application/json", limit: "1mb", inflate: false }),
    async (req, res) => {
      const integration = selectRuntimeIntegration(store.integrations.values(), "SHIPPING", "shiprocket", config.NODE_ENV);
      const credentials = integration ? vault.decrypt<Record<string, string>>(integration.encryptedCredentials) : undefined;
      if (!integration || !verifyShiprocketToken(readCallbackHeader(req, "x-api-key"), credentials?.webhookSecret))
        throw new AppError(401, "INVALID_WEBHOOK_SIGNATURE", "Webhook security token is invalid");
      const raw = requireCallbackBody(req);
      const event = readShiprocketTracking(raw);
      if (!event) return ok(res, { received: true });

      if (persistence) {
        await persistence.applyShiprocketTracking(event, shiprocketTrackingReceipt(raw, event.eventId));
        return ok(res, { received: true });
      }
      const order = [...store.orders.values()].find(candidate => candidate.shipment?.provider === "shiprocket" && candidate.shipment.awb === event.awb);
      const shipment = order?.shipment;
      if (!order || !shipment) throw new AppError(404, "SHIPMENT_NOT_FOUND", "Webhook shipment was not found");
      const eventKey = `shiprocket:tracking:${event.eventId}`;
      const payloadHash = providerBodyDigest(raw);
      if (knownWebhook(eventKey, payloadHash)) return ok(res, { received: true });
      const occurredAt = event.occurredAt.toISOString();
      const latest = shipment.events.at(-1);
      shipment.events.push({ status: event.status, occurredAt });
      shipment.events.sort((a, b) => a.occurredAt.localeCompare(b.occurredAt));
      const target = shiprocketOrderStatus(order.status, event.status);
      if (isCurrentShiprocketTracking(shipment.status, latest ? Date.parse(latest.occurredAt) : undefined, event, target)) {
        shipment.status = event.status;
        if (target) store.transitionOrder(order.id, target, undefined, "shiprocket");
      }
      noteWebhook(eventKey, payloadHash);
      return ok(res, { received: true });
    },
  );
  app.post(
    "/webhooks/:provider",
    (req, _res, next) => {
      if (!["razorpay", "cashfree", "shiprocket"].includes(String(req.params.provider)))
        return next(new AppError(404, "WEBHOOK_PROVIDER_UNKNOWN", "Webhook provider is unavailable."));
      next();
    },
    express.raw({ type: "application/json", limit: "1mb", inflate: false }),
    async (req, res, next) => {
      try {
        const provider = String(req.params.provider),
          raw = requireCallbackBody(req),
          integrationKind = provider === "shiprocket" ? "SHIPPING" : "PAYMENT",
          integration = selectRuntimeIntegration(store.integrations.values(), integrationKind, provider, config.NODE_ENV),
          integrationSecrets = integration
            ? vault.decrypt<Record<string, string>>(
                integration.encryptedCredentials,
              )
            : undefined,
          signature = readCallbackHeader(req, provider === "razorpay" ? "x-razorpay-signature" : "x-webhook-signature"),
          secret =
            integrationSecrets?.webhookSecret ||
            integrationSecrets?.webhook_secret ||
            process.env[`${provider.toUpperCase()}_WEBHOOK_SECRET`];
        if (provider === "cashfree"
          ? !verifyCashfreeSignature(raw, signature, readCallbackHeader(req, "x-webhook-timestamp"), integrationSecrets?.clientSecret || process.env.CASHFREE_CLIENT_SECRET || "")
          : !secret || !verifyHmac(raw, signature, secret))
          throw new AppError(
            401,
            "INVALID_WEBHOOK_SIGNATURE",
            "Webhook signature is invalid",
          );
        let payload = parseCallbackObject(raw) as ProviderWebhookPayload;
        const payloadHash = providerBodyDigest(raw);
        if (provider === "cashfree") {
          if (payload.type === "REFUND_STATUS_WEBHOOK") {
            const refundData = payload.data?.refund;
            const reference = providerReference(refundData?.refund_id);
            const externalOrder = providerReference(refundData?.order_id);
            const status = refundData?.refund_status;
            if (!reference || !externalOrder || typeof status !== "string" || !["SUCCESS", "FAILED", "CANCELLED", "PENDING", "ONHOLD"].includes(status))
              throw new AppError(422, "REFUND_REFERENCE_REQUIRED", "A valid provider refund, order, and status are required.");
            const persistedRefund = persistence ? await persistence.db.refund.findUnique({ where: { externalId: reference }, include: { payment: true } }) : null;
            const order = persistence ? undefined : [...store.orders.values()].find(o => o.payment?.externalId === externalOrder && o.payment.refunds?.some(r => r.externalId === reference));
            const payment = persistedRefund?.payment ?? order?.payment;
            const refund = persistedRefund ?? order?.payment?.refunds?.find(r => r.externalId === reference);
            if (!refund || payment?.externalId !== externalOrder || payment.provider !== "cashfree") throw new AppError(404, "REFUND_NOT_FOUND", "Refund reference was not found");
            if (providerMoney(refund.amount.toString(), 100) !== providerMoney(refundData?.refund_amount, 100))
              throw new AppError(422, "REFUND_VALUE_MISMATCH", "Refund amount does not match");
            const receipt = cashfreeRefundReceipt(raw, reference, status);
            const receiptKey = `cashfree:${receipt.eventId}`;
            if (!persistence && knownWebhook(receiptKey, receipt.payloadHash)) return ok(res, { received: true });
            if (status === "SUCCESS") {
              if (persistence && persistedRefund) { await persistence.completeRefund(refund.id, reference, undefined, receipt); await persistence.refreshOrder(store, persistedRefund.payment.orderId); }
              else if (order) store.completeRefund(order.id, refund.id, reference);
            } else if (["FAILED", "CANCELLED"].includes(status)) {
              if (persistence && persistedRefund) { await persistence.failRefund(refund.id, receipt); await persistence.refreshOrder(store, persistedRefund.payment.orderId); }
              else if (order && refund.status === "PENDING") store.failRefund(order.id, refund.id);
            } else if (persistence) {
              await persistence.recordIgnoredProviderReceipt(receipt);
            }
            if (!persistence) noteWebhook(receiptKey, receipt.payloadHash);
            return ok(res, { received: true });
          }
          // Failed attempts do not fail an entire Cashfree order: customers can retry.
          if (["PAYMENT_FAILED_WEBHOOK", "PAYMENT_USER_DROPPED_WEBHOOK"].includes(payload.type!)) return ok(res, { received: true });
          if (payload.type !== "PAYMENT_SUCCESS_WEBHOOK" || payload.data?.payment?.payment_status !== "SUCCESS") throw new AppError(422, "WEBHOOK_EVENT_NOT_SUPPORTED", "Unsupported Cashfree event");
          payload = { event: "payment.captured", payload: { payment: { entity: { id: payload.data.payment.cf_payment_id, order_id: payload.data.order?.order_id, amount: providerMoney(payload.data.payment.payment_amount, 100), currency: payload.data.payment.payment_currency } } } };
        }
        const eventType = providerReference(payload.type ?? payload.event),
          paymentEvent = eventType.startsWith("payment."),
          shippingEvent = eventType.startsWith("shipment."),
          suppliedOrder = payload.orderId ?? payload.payload?.payment?.entity?.notes?.internalOrderId ?? payload.payload?.order?.entity?.notes?.internalOrderId,
          suppliedOrderId = providerReference(suppliedOrder),
          externalOrderId = providerReference(payload.payload?.payment?.entity?.order_id ?? payload.payload?.order?.entity?.id),
          externalPaymentId = providerReference(payload.payload?.payment?.entity?.id),
          // Only use identifiers covered by the verified raw-body signature.
          // Caller-controlled headers must never alter replay identity.
          eventId = signedEventId(payload.id, () => crypto.createHash("sha256").update(paymentEvent
            ? `${eventType}:${externalOrderId}:${externalPaymentId}:${providerReference(payload.created_at ?? payload.payload?.payment?.entity?.created_at)}`
            : JSON.stringify([eventType, payload.awb || payload.awb_code || "", payload.current_timestamp || payload.created_at || ""]),
          ).digest("hex")),
          eventKey = `${provider}:${eventId}`;
        if (suppliedOrder !== undefined && suppliedOrder !== null && !suppliedOrderId)
          throw new AppError(422, "WEBHOOK_RESOURCE_MISMATCH", "Provider order reference is invalid.");
        if (!externalPaymentId && paymentEvent)
          throw new AppError(
            400,
            "PAYMENT_REFERENCE_REQUIRED",
            "Provider payment reference is required",
          );
        if (
          (paymentEvent && integrationKind !== "PAYMENT") ||
          (shippingEvent && integrationKind !== "SHIPPING") ||
          (!paymentEvent && !shippingEvent)
        )
          throw new AppError(
            422,
            "WEBHOOK_EVENT_NOT_ALLOWED",
            "This provider is not authorized for the event type",
          );
        if (!persistence && knownWebhook(eventKey, payloadHash))
          return ok(res, { duplicate: true }, "Already processed");
        let orderId = suppliedOrderId,
          paymentId: string | undefined,
          shipmentId: string | undefined;
        if (persistence && paymentEvent) {
          if (!externalOrderId)
            throw new AppError(
              400,
              "PAYMENT_REFERENCE_REQUIRED",
              "Provider payment order reference is required",
            );
          const bound = await persistence.resolvePaymentWebhook(
            provider,
            externalOrderId,
          );
          if (suppliedOrderId && suppliedOrderId !== bound.orderId)
            throw new AppError(
              422,
              "WEBHOOK_RESOURCE_MISMATCH",
              "Payment does not belong to the supplied order",
            );
          orderId = bound.orderId;
          paymentId = bound.paymentId;
          if (eventType === "payment.captured") {
            const amountMinor = providerMoney(payload.payload?.payment?.entity?.amount, 1),
              currency = providerReference(payload.payload?.payment?.entity?.currency).toUpperCase();
            if (
              !Number.isSafeInteger(amountMinor) ||
              amountMinor !== Math.round(bound.amount * 100) ||
              currency !== bound.currency.toUpperCase()
            )
              throw new AppError(
                422,
                "PAYMENT_VALUE_MISMATCH",
                "Captured payment amount or currency does not match the order",
              );
          }
        }
        if (!persistence && paymentEvent) {
          if (!externalOrderId)
            throw new AppError(
              400,
              "PAYMENT_REFERENCE_REQUIRED",
              "Provider payment order reference is required",
            );
          const boundOrder = [...store.orders.values()].find(
            (candidate) =>
              candidate.payment?.externalId === externalOrderId &&
              normalizeProvider(candidate.payment.provider || "") ===
                normalizeProvider(provider),
          );
          if (!boundOrder?.payment)
            throw new AppError(
              404,
              "PAYMENT_NOT_FOUND",
              "Webhook payment was not found",
            );
          if (suppliedOrderId && suppliedOrderId !== boundOrder.id)
            throw new AppError(
              422,
              "WEBHOOK_RESOURCE_MISMATCH",
              "Payment does not belong to the supplied order",
            );
          orderId = boundOrder.id;
          if (eventType === "payment.captured") {
            const amountMinor = providerMoney(payload.payload?.payment?.entity?.amount, 1),
              currency = providerReference(payload.payload?.payment?.entity?.currency).toUpperCase();
            if (
              !Number.isSafeInteger(amountMinor) ||
              amountMinor !== Math.round((boundOrder.payment.amount || boundOrder.total) * 100) ||
              currency !== (boundOrder.payment.currency || "INR").toUpperCase()
            )
              throw new AppError(
                422,
                "PAYMENT_VALUE_MISMATCH",
                "Captured payment amount or currency does not match the order",
              );
          }
        }
        const shipmentAwb = shippingEvent ? providerReference(payload.awb ?? payload.awb_code) : undefined;
        if (shippingEvent) {
          if (!shipmentAwb) throw new AppError(400, "SHIPMENT_REFERENCE_REQUIRED", "Shipment AWB is required.");
          if (persistence) {
            const bound = await persistence.resolveShipmentWebhook(provider, shipmentAwb);
            if (suppliedOrderId && suppliedOrderId !== bound.orderId)
              throw new AppError(422, "WEBHOOK_RESOURCE_MISMATCH", "Shipment does not belong to the supplied order.");
            orderId = bound.orderId;
            shipmentId = bound.shipmentId;
          } else {
            const shipmentOrder = [...store.orders.values()].find(candidate =>
              candidate.shipment?.awb === shipmentAwb && normalizeProvider(candidate.shipment.provider || "") === provider);
            if (!shipmentOrder) throw new AppError(404, "SHIPMENT_NOT_FOUND", "Webhook shipment was not found.");
            if (suppliedOrderId && suppliedOrderId !== shipmentOrder.id)
              throw new AppError(422, "WEBHOOK_RESOURCE_MISMATCH", "Shipment does not belong to the supplied order.");
            orderId = shipmentOrder.id;
          }
        }
        if (persistence && orderId) await persistence.refreshOrder(store, orderId);
        const target =
            eventType === "payment.captured"
              ? "PAID"
              : eventType === "payment.failed"
                ? "FAILED"
                : eventType === "payment.refunded"
                  ? "REFUNDED"
                  : eventType === "shipment.out_for_delivery"
                    ? "OUT_FOR_DELIVERY"
                    : eventType === "shipment.delivered"
                      ? "DELIVERED"
                      : undefined,
          order = orderId ? store.orders.get(orderId) : undefined;
        if (!target)
          throw new AppError(
            422,
            "WEBHOOK_EVENT_NOT_SUPPORTED",
            "Webhook event type is not supported",
          );
        if (target && !order)
          throw new AppError(
            404,
            "ORDER_NOT_FOUND",
            "Webhook order was not found",
          );
        if (!persistence && target && order?.status === target) {
          noteWebhook(eventKey, payloadHash);
          return ok(res, { duplicate: true }, "Already processed");
        }
        if (!persistence && target && order) assertOrderTransition(order.status, target);
        const persisted = await persistence?.processWebhook({
          provider,
          eventId,
          payloadHash,
          orderId: order?.id,
          from: order?.status,
          to: target,
          paymentId,
          paymentStatus: paymentId
            ? target === "PAID"
              ? "CAPTURED"
              : target === "REFUNDED"
                ? "REFUNDED"
                : "FAILED"
            : undefined,
          paymentAmount:
            Number(payload.payload?.payment?.entity?.amount || 0) / 100,
          paymentErrorCode:
            String(payload.payload?.payment?.entity?.error_code || "") ||
            undefined,
          paymentErrorDescription:
            String(payload.payload?.payment?.entity?.error_description || "") ||
            undefined,
          externalPaymentId:
            externalPaymentId || undefined,
          externalOrderId: externalOrderId || undefined,
          shipmentId,
          shipmentAwb,
          shipmentStatus: shipmentId ? target : undefined,
          location:
            typeof payload.location === "string" ? payload.location : undefined,
          occurredAt: payload.current_timestamp
            ? new Date(payload.current_timestamp)
            : undefined,
          safePayload: { type: eventType, orderId: orderId || undefined },
        });
        if (persisted?.duplicate)
          return ok(res, { duplicate: true }, "Already processed");
        if (persistence && order) {
          await persistence.refreshOrder(store, order.id);
          return ok(res, { accepted: true }, "Accepted", 202);
        }
        if (target && order) {
          if (paymentEvent && order.payment) {
            order.payment.status =
              target === "PAID"
                ? "CAPTURED"
                : target === "REFUNDED"
                  ? "REFUNDED"
                  : "FAILED";
            order.payment.gatewayTransactionId =
              externalPaymentId ||
              order.payment.gatewayTransactionId;
            if (target === "FAILED")
              order.payment.lastError = {
                code:
                  String(payload.payload?.payment?.entity?.error_code || "") ||
                  undefined,
                description:
                  String(
                    payload.payload?.payment?.entity?.error_description || "",
                  ) || undefined,
              };
          }
          store.transitionOrder(order.id, target, undefined, provider);
        }
        noteWebhook(eventKey, payloadHash);
        return ok(res, { accepted: true }, "Accepted", 202);
      } catch (e) {
        next(e);
      }
    },
  );
  // Firebase owns SMS challenge issuance and verification. Legacy custom-code
  // endpoints stay unavailable; no server-side development code can sign in.
  app.use(["/api/v1/auth/mobile/request", "/api/v1/auth/mobile/verify", "/api/v1/account/auth/mobile/request", "/api/v1/account/auth/mobile/verify"], (_req, _res, next) => {
    next(new AppError(404, "MOBILE_OTP_DISABLED", "Use the configured sign-in provider"));
  });
  // Scope the current owner to this request, including legacy synchronous email guards.
  app.use("/api/v1", async (req, _res, next) => {
    if (!persistence?.db?.storeOwnership || (req.method === "GET" && !req.headers.authorization)) return next();
    const state = await persistence.db.storeOwnership.findUniqueOrThrow({ where: { id: 1 } });
    ownerContext.run(state, next);
  });
  app.use(express.json({ limit: "1mb" }));
  registerLocalStoreAccess(app, { db: persistence?.db, environment: config.NODE_ENV, databaseUrl: config.DATABASE_URL,
    secret: config.JWT_SECRET, auth: (req, res, next) => auth(req, res, next), limiter });
  const contentPages = new ContentPages(persistence?.db, entry => store.auditLogs.unshift(entry));
  const readContentPage = coalescePublicReads((slug: string) => contentPages.getPublic(slug));
  const contentSlug = (value: unknown) => {
    const result = pageSlugSchema.safeParse(value);
    if (!result.success) throw new AppError(404, "PAGE_NOT_FOUND", "Page not found");
    return result.data;
  };
  app.get("/api/v1/storefront/pages/:slug", async (req, res) => {
    const page = await readContentPage(contentSlug(req.params.slug));
    if (!page) throw new AppError(404, "PAGE_NOT_FOUND", "Page not found");
    return ok(res, page);
  });
  const discoveryOrigin = () => new URL(process.env.APP_URL || "http://localhost:5190").origin;
  const readCatalog = coalescePublicReads(() => persistence ? persistence.readStorefrontProducts() : Promise.resolve(store.listProducts().filter(product => isStorefrontProduct(product))));
  app.get("/api/v1/catalog/signals", limiter(25, 60_000), async (_req, res) => {
    return ok(res.set("Cache-Control", "public, max-age=60"), persistence ? await readProductSignals(persistence.db) : []);
  });
  const readCollections = coalescePublicReads(async (slug?: string) => slug ? persistence ? readPublishedCollection(persistence.db, slug) : Promise.resolve(null)
    : persistence ? listPublishedCollections(persistence.db) : Promise.resolve([]));
  app.get("/api/v1/collections", async (_req, res) => ok(res, await readCollections()));
  app.get("/api/v1/catalog/categories", async (_req, res) => ok(res, persistence ? await listPublicCatalogCategoryHierarchy(persistence.db) : []));
  app.get("/api/v1/catalog/category-filters", async (_req, res) => ok(res, persistence ? await listPublicCategoryFacets(persistence.db) : []));
  app.get("/api/v1/collections/:slug", validate(collectionSlugParams, "params"), async (req, res) => {
    const collection = await readCollections(String(req.params.slug));
    if (!collection) throw new AppError(404, "COLLECTION_NOT_FOUND", "Collection not found.");
    return ok(res, collection);
  });
  const readAdminCatalog = () => persistence ? persistence.readAdminProducts() : Promise.resolve(store.listProducts());
  const refreshAdminProduct = (id: string) => persistence ? persistence.refreshAdminProduct(store, id) : Promise.resolve(store.getProduct(id));
  const readCoupon = async (code: string) => (persistence ? await persistence.readCoupon(code) : store.coupons.get(code)) || undefined;
  const readAdminOrder = async (id: string) => {
    const order = persistence ? await persistence.refreshOrder(store, id) : store.orders.get(id);
    if (!order) throw new AppError(404, "ORDER_NOT_FOUND", "Order not found");
    return order;
  };
  const readAdminReturnDetail = async (id: string) => {
    if (persistence) return persistence.getAdminReturnDetail(id);
    const detail = adminReturnDetail(store, id), request = store.returns.get(id)!;
    const order = store.orders.get(request.orderId);
    return { ...detail, manualReimbursement: order ? manualReimbursementDetail(order, request, reimbursementRecords(order.history))
      : { available: false, canCompleteWithoutReimbursement: false, eligibleAmount: 0, recordedAmount: 0, remainingAmount: 0, currency: "INR", reason: "The order record is unavailable.", records: [] } };
  };
  app.get("/robots.txt", (_req, res) => res.type("text/plain").send(buildRobots(discoveryOrigin())));
  app.get(/^\/sitemap(?:-\d+)?\.xml$/, async (req, res) => {
    const [catalog, pages, collections] = await Promise.all([readCatalog(), contentPages.sitemapEntries(), persistence?.db ? listPublishedCollections(persistence.db) : []]);
    const sitemap = buildSitemap(catalog, discoveryOrigin(), req.path, [...pages, ...collections.map(collection => ({ path: `/collections/${collection.slug}`, updated: collection.updatedAt }))]);
    res.type("application/xml").set("Cache-Control", "public, max-age=300");
    if (!sitemap) return res.status(404).send("Sitemap not found");
    return res.send(sitemap);
  });
  app.get("/merchant-feed.xml", async (req, res) => res.type("application/xml")
    .set("Cache-Control", "public, max-age=300").set("X-Robots-Tag", "noindex")
    .send(buildMerchantFeed(await readCatalog(), discoveryOrigin(), undefined, (await loadGst(persistence?.db, requestHostname(req))).policy).xml));
  app.get("/meta-catalog.tsv", limiter(20, 60_000), async (req, res) => {
    const catalog = await readCatalog();
    const policy = (await loadGst(persistence?.db, requestHostname(req))).policy;
    return res.type("text/tab-separated-values").set("Cache-Control", "public, max-age=300").set("X-Robots-Tag", "noindex")
      .send(buildMerchantFeed(catalog, discoveryOrigin(), undefined, policy, "meta").tsv);
  });
  if (mediaStorage.status.provider === "s3") {
    app.get("/uploads/:name", (req, res, next) => {
      const name = String(req.params.name);
      if (!/^(?:landing-[a-f0-9-]{36}\.mp4|[a-f0-9-]{36}\.webp)$/.test(name)) return next();
      res.redirect(mediaStorage.publicUrl(name));
    });
  }
  app.use(
    "/uploads",
    express.static(config.UPLOAD_DIR, {
      fallthrough: false,
      immutable: true,
      maxAge: "1y",
      dotfiles: "deny",
      index: false,
      // Catalog and branding uploads are sanitized public images, also used by
      // the separate localhost storefront during development.
      setHeaders: res => res.setHeader("Cross-Origin-Resource-Policy", "cross-origin"),
    }),
  );
  // Express only uses X-Forwarded-Host when the direct peer matches the
  // explicitly configured trusted proxy list. This prevents callers from
  // selecting another tenant's pricing rules with a forged header.
  const allowedOrigins = new Set(
    config.CORS_ORIGINS.split(",").map((origin) => origin.trim()).filter(Boolean),
  );
  const requestHostname = (req: express.Request) => {
    const origin = req.get("origin");
    if (origin && allowedOrigins.has(origin)) {
      try {
        return normalizeHostname(new URL(origin).hostname);
      } catch {
        // The CORS middleware rejects malformed/unapproved origins. Retaining
        // the direct host here keeps non-browser and same-origin clients safe.
      }
    }
    return normalizeHostname(req.hostname);
  };
  const readBaseStorefront = async (hostname: string, db?: Prisma.TransactionClient) => {
    const exactKey = storefrontSettingKey(hostname);
    const read = async (key: string) => db
      ? (await db.setting.findUnique({ where: { key }, select: { value: true } }))?.value
      : persistence ? persistence.getSetting<StorefrontConfig>(key) : developmentStorefronts.get(key);
    const stored = await read(exactKey);
    const fallback = !stored && hostname !== "localhost" ? await read(storefrontSettingKey("localhost")) : null;
    return storefrontConfigSchema.parse(stored || fallback || defaultStorefrontConfig);
  };
  const developmentInvoiceProfiles = new Map<string, ProfileOverrides>();
  const readInvoicingProfile = async (settings: StorefrontConfig, hostname: string) => {
    const key = invoiceProfileKey(settings, hostname);
    return (persistence ? await persistence.getSetting<ProfileOverrides>(key) : developmentInvoiceProfiles.get(key)) ?? {};
  };
  const readStorefront = async (hostname: string) => {
    const baseSettings = await readBaseStorefront(hostname);
    return withInvoiceProfile(baseSettings, await readInvoicingProfile(baseSettings, hostname));
  };
  const readInvoiceLogo = invoiceLogoReader(mediaStorage);
  const readPublicStorefront = coalescePublicReads(async (hostname: string) => {
    const { configuredDelivery, manualBankInstructions: _privateInstructions, invoiceEmail: _invoiceEmail, invoicePhone: _invoicePhone, invoiceLogoUrl: _invoiceLogoUrl, ...value } = await readStorefront(hostname);
    const tax = await loadGst(persistence?.db, hostname);
    return { ...value, ...(value.manualDeliveryEnabled && configuredDelivery?.services.length ? {
      configuredDeliveryEnabled: true, configuredDeliveryHasRegionalServices: configuredDeliveryHasRegionalServices(configuredDelivery),
    } : {}), ...(tax.policy.enabled && { gstPricing: tax.policy.pricing }) };
  });
  const readCatalogTaxPolicy = async (req: express.Request) => (await loadGst(persistence?.db, requestHostname(req))).policy;
  const marketRules = (req: express.Request) => localMarketCatalogRules(persistence?.db, config.NODE_ENV, config.DATABASE_URL, req);
  const checkoutMarketEnabled = Boolean(persistence?.db) && localCampaignsAllowed(config.NODE_ENV, config.DATABASE_URL);
  const accessed = async (req: express.Request, resource: string, id?: string) => {
    if (!persistence?.db || !req.principal) return;
    await persistence.db.auditLog.create({ data: { userId: req.principal.sub, action: `data.access.${resource}`, resource, resourceId: id } });
  };
  app.get("/api/v1/storefront/config", async (req, res) =>
    ok(res, await readPublicStorefront(requestHostname(req))),
  );
  const lookupPostalCode = createPostalLookup(overrides?.providerRequest || fetch);
  app.get("/api/v1/postal-codes/:postalCode", limiter(30, 60_000), async (req, res) =>
    ok(res, await lookupPostalCode(String(req.params.postalCode))));
  app.get("/api/v1/storefront/favicon", async (req, res) => {
    const settings = await readStorefront(requestHostname(req));
    res.setHeader("Cache-Control", "no-store");
    return res.redirect(302, settings.faviconUrl || "/favicon.svg");
  });
  app.get("/api/v1/storefront/manifest", async (req, res) => {
    const settings = await readStorefront(requestHostname(req));
    res.setHeader("Cache-Control", "no-store");
    return res.type("application/manifest+json").json({
      name: settings.storeName, short_name: settings.storeName.slice(0, 24),
      description: settings.seoDescription, start_url: "/", scope: "/", display: "standalone",
      lang: settings.locale, background_color: settings.backgroundColor, theme_color: settings.primaryColor,
      icons: [{ src: settings.faviconUrl || "/favicon.svg", sizes: "any", purpose: "any" }],
    });
  });
  app.get("/api/v1/storefront/analytics", (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    return ok(res, publicAnalyticsConfig(store.integrations.values(), config.NODE_ENV));
  });
  registerTagManagerFrame(app, { container: () => publicAnalyticsConfig(store.integrations.values(), config.NODE_ENV).tagManagerContainerId,
    environment: config.NODE_ENV, databaseUrl: config.DATABASE_URL, limit: limiter });
  const promotionKey = (hostname: string) =>
    `promotions:${normalizeHostname(hostname)}`;
  const readPromotions = async (hostname: string) =>
    persistence
      ? (await persistence.getSetting<PromotionConfig>(
          promotionKey(hostname),
        )) ||
        (await persistence.getSetting<PromotionConfig>(
          promotionKey("localhost"),
        )) ||
        defaultPromotionConfig
      : developmentPromotions.get(promotionKey(hostname)) ||
        developmentPromotions.get(promotionKey("localhost")) ||
        defaultPromotionConfig;
  app.get("/api/v1/storefront/promotions", async (req, res) => {
    const returning = req.query.returning === "true",
      settings = promotionConfigSchema.parse(
        await readPromotions(requestHostname(req)),
      );
    res.setHeader("Cache-Control", "no-store");
    const visible = publicPromotionConfig(settings, returning);
    if (visible.popups.some(popup => popup.couponCode)) {
      const [coupons, market] = await Promise.all([persistence ? persistence.readCoupons() : [...store.coupons.values()], marketRules(req)]);
      const now = Date.now(), usable = new Set(coupons.filter(coupon => coupon.enabled && coupon.startsAt <= now && coupon.endsAt >= now && (coupon.usageLimit === undefined || coupon.used < coupon.usageLimit)).map(coupon => coupon.code));
      visible.popups = visible.popups.filter(popup => !popup.couponCode || usable.has(popup.couponCode) && market.couponAllowed(popup.couponCode));
    }
    return ok(res, visible);
  });
  app.post(
    "/api/v1/storefront/recommendations",
    validate(recommendationRequestSchema),
    async (req, res) => {
      const [gstPolicy, { hiddenProducts }] = await Promise.all([readCatalogTaxPolicy(req), marketRules(req)]);
      const { viewedProductIds, cartProductIds, categories, limit } = req.body,
        products = (await readCatalog())
          .filter((product) => product.status === "ACTIVE" && !hiddenProducts.has(product.id)),
        affinity = new Map<string, number>();
      for (const id of [...viewedProductIds, ...cartProductIds]) {
        const product = products.find((candidate) => candidate.id === id || candidate.slug === id);
        if (product)
          affinity.set(
            product.category,
            (affinity.get(product.category) || 0) +
              (cartProductIds.includes(id) ? 4 : 2),
          );
      }
      for (const category of categories)
        affinity.set(category, (affinity.get(category) || 0) + 1);
      const excluded = new Set(cartProductIds),
        ranked = products
          .filter((product) => !excluded.has(product.id) && !excluded.has(product.slug) && product.variants.some(variant => variant.active && (variant.inventoryTracked === false || variant.stock > variant.reserved)))
          .map((product) => ({
            product: storefrontProductDto(product, gstPolicy),
            score:
              (affinity.get(product.category) || 0) * 10 +
              product.variants.filter((variant) => variant.active).reduce(
                (sum, variant) => sum + variant.stock - variant.reserved,
                0,
              ) /
                1000,
            reason: affinity.has(product.category)
              ? `Because you explored ${product.category}`
              : "Popular in the store",
          }))
          .sort((a, b) => b.score - a.score)
          .slice(0, limit);
      return ok(res, ranked);
    },
  );
  app.get("/health", (_req, res) =>
    ok(res, { status: "healthy", time: new Date().toISOString() }),
  );
  app.get("/ready", async (_req, res) => {
    if (!persistence)
      return config.NODE_ENV === "production"
        ? res.status(503).json({ success: false, error: { code: "PERSISTENCE_UNAVAILABLE", message: "Durable persistence is unavailable" } })
        : ok(res, { status: "ready", persistence: "memory" });
    try {
      await persistence.db.$queryRaw`SELECT 1`;
      return ok(res, { status: "ready", persistence: "mysql" });
    } catch {
      return res.status(503).json({ success: false, error: { code: "DATABASE_UNAVAILABLE", message: "Database readiness check failed" } });
    }
  });
  const localStaffDatabase = (req: express.Request) => isLocalStaffRequest(config.NODE_ENV, config.DATABASE_URL, config.LOCAL_STAFF_ACCESS, req) ? persistence?.db : undefined;
  const auditStaffSignin = async (req: express.Request, kind: "SUCCESS" | "SIGNED_OUT" | "VERIFICATION_FAILED" | "STAFF_DENIED", userId?: string) => {
    const db = localStaffDatabase(req);
    if (db) await recordStaffSignin(db, kind, clientDevice(req.get("user-agent")), userId).catch(() => {
      req.log?.warn({ event: "local_staff.signin_log_unavailable" });
    });
  };
  const assertAccountActive = async (
    user: StoredUser,
    tokenAuthVersion?: number,
    req?: express.Request,
  ) => {
    if (user.role !== "CUSTOMER") {
      const current = persistence ? await persistence.findAuthUser({ id: user.id }) : user;
      if (!current || current.disabledAt || current.role !== user.role ||
          (tokenAuthVersion !== undefined && tokenAuthVersion !== (current.authVersion || 0)))
        throw new AppError(401, "INVALID_TOKEN", "Session is invalid or expired");
      if (current.role === "ADMIN" && current.email && googleAccountRole(current.email, current.id) === "ADMIN") user.permissions = current.permissions;
      else {
        const db = req && localStaffDatabase(req);
        const permissions = current.role === "STAFF" && db ? await staffPermissionsForRequest(db, current.id, current.email, req?.socket.remoteAddress) : null;
        if (!permissions?.length) throw new AppError(401, "INVALID_TOKEN", "Session is invalid or expired");
        user.permissions = permissions;
      }
      user.authVersion = current.authVersion;
      return current.authVersion || 0;
    }
    const persisted = persistence
      ? await persistence.getCustomerAccountState(user.id)
      : null;
    const disabled = persisted
      ? !persisted.exists || !persisted.customer || persisted.disabled
      : Boolean(user.disabledAt);
    const authoritativeVersion = persisted?.authVersion ?? user.authVersion ?? 0;
    if (
      tokenAuthVersion !== undefined &&
      tokenAuthVersion !== authoritativeVersion
    )
      throw new AppError(401, "INVALID_TOKEN", "Session is invalid or expired");
    if (disabled)
      throw new AppError(
        403,
        "ACCOUNT_DISABLED",
        "This account is disabled. Contact store support for assistance",
      );
    user.permissions = [];
    user.authVersion = authoritativeVersion;
    if (persisted) {
      user.disabledAt = persisted.disabledAt?.toISOString();
      if (persisted.user) {
        user.name = persisted.user.name;
        user.email = persisted.user.email;
        user.mobile = persisted.user.mobile || undefined;
        user.contactMobile = persisted.user.contactMobile;
        user.contactEmail = persisted.user.contactEmail;
      }
    }
    return authoritativeVersion;
  };
  const loadCustomerForAuth = async (userId: string) => {
    let user = store.users.get(userId);
    if (persistence) {
      const state = await persistence.getCustomerAccountState(userId);
      if (!state.exists || !state.customer || !state.user)
        throw new AppError(
          401,
          "INVALID_TOKEN",
          "Session is invalid or expired",
        );
      if (!user) {
        user = {
          id: state.user.id,
          name: state.user.name,
          email: state.user.email,
          mobile: state.user.mobile || undefined,
          role: state.user.role,
          permissions: [],
        };
        store.users.set(user.id, user);
      }
      user.name = state.user.name;
      user.email = state.user.email;
      user.mobile = state.user.mobile || undefined;
      user.contactMobile = state.user.contactMobile;
      user.contactEmail = state.user.contactEmail;
      user.disabledAt = state.user.disabledAt?.toISOString();
      user.authVersion = state.user.authVersion;
    }
    if (!user || user.role !== "CUSTOMER")
      throw new AppError(
        401,
        "INVALID_TOKEN",
        "Session is invalid or expired",
      );
    user.permissions = [];
    return user;
  };
  const cachePersistedAuthUser = async (input: {
    email?: string;
    mobile?: string;
  }) => {
    if (!persistence) return undefined;
    const persistedUser = await persistence.findAuthUser(input);
    if (persistedUser) store.users.set(persistedUser.id, persistedUser);
    return persistedUser || undefined;
  };
  const assertAccountActiveBeforeGoogle = async (user: StoredUser) => {
    if (user.disabledAt) throw new AppError(403, "ACCOUNT_DISABLED", "This account is disabled. Contact store support for assistance");
  };
  const reconcileGoogleRole = async (user: StoredUser, verifiedEmail: string) => {
    const role = googleAccountRole(verifiedEmail, user.id);
    if (role === "ADMIN" && !isStoreAdminEmail(user.email))
      throw new AppError(409, "GOOGLE_ACCOUNT_LINK_REQUIRED", "The administrator Google account must match its store account.");
    if (persistence) {
      const current = await persistence.reconcileGoogleRole(user.id, verifiedEmail);
      store.users.set(current.id, current);
      return current;
    }
    if (user.role !== role) {
      user.authVersion = (user.authVersion || 0) + 1;
      for (const [id, session] of store.sessions) if (session.userId === user.id) store.sessions.delete(id);
    }
    user.role = role;
    user.permissions = role === "ADMIN" ? ["*"] : [];
    user.totpEnabled = false;
    user.totpSecretEncrypted = undefined;
    return user;
  };
  const issueCustomerSession = async (
    user: StoredUser,
    res: express.Response,
    authTime?: number,
    authMethod?: Principal["authMethod"],
    expectedAuthVersion?: number,
  ) => {
    const authVersion = await assertAccountActive(user, expectedAuthVersion, res.req);
    const now = Date.now();
    const expiresAt = user.role === "STAFF" ? localStaffSessionExpiry(authTime, now) : now + 604800000;
    if (expiresAt <= now) throw new AppError(401, "STAFF_IDENTITY_EXPIRED", "Sign in again to open a fresh staff session.");
    const familyId = crypto.randomUUID();
    const device = clientDevice(res.req.get("user-agent"));
      const principal: Principal = {
        sub: user.id,
        role: user.role,
        permissions: user.permissions,
        authVersion,
        sessionFamily: familyId,
        ...(authTime === undefined ? {} : { authTime }),
        ...(authMethod && { authMethod }),
      },
      accessToken = signAccessToken(principal, config.JWT_SECRET),
      sessionId = crypto.randomUUID(),
      refreshToken = jwt.sign(
        { ...principal, jti: sessionId },
        config.JWT_REFRESH_SECRET,
        {
          algorithm: "HS256",
          expiresIn: Math.ceil((expiresAt - now) / 1000),
          issuer: "pikaanghana-commerce",
          audience: "store-refresh",
        },
      );
    if ((authMethod === "PASSWORD" || authMethod === "EMAIL_PASSWORD" || authMethod === "EMAIL_OTP") && persistence?.db) {
      await persistence.db.$transaction(async tx => {
        await tx.$queryRaw`SELECT id FROM User WHERE id = ${user.id} FOR UPDATE`;
        const current = await tx.user.findUnique({ where: { id: user.id }, select: { authVersion: true, disabledAt: true, role: true } });
        if (!current || current.disabledAt || current.role !== user.role || current.authVersion !== expectedAuthVersion)
          throw new AppError(401, "INVALID_TOKEN", "Sign in again to continue.");
        await tx.session.create({ data: { userId: user.id, tokenHash: crypto.createHash("sha256").update(sessionId).digest("hex"),
          expiresAt: new Date(expiresAt), familyId, userAgent: device } });
      }, { isolationLevel: "ReadCommitted" });
    } else await persistence?.saveSession(sessionId, user.id, expiresAt, familyId, device);
    if (persistence?.db && user.role === "CUSTOMER" && user.email &&
        (authMethod === "EMAIL_OTP" || authMethod === "EMAIL_PASSWORD" || authMethod === "GOOGLE")) {
      // Only attach orders reserved for this exact account and checkout mailbox.
      await persistence.db.$executeRaw`UPDATE \`Order\` SET userId = ${user.id}
        WHERE userId IS NULL
          AND JSON_UNQUOTE(JSON_EXTRACT(addressSnapshot, '$.guestAccountId')) = ${user.id}
          AND BINARY LOWER(TRIM(JSON_UNQUOTE(JSON_EXTRACT(addressSnapshot, '$.contact.email')))) = BINARY ${user.email.trim().toLowerCase()}`;
    }
    store.sessions.set(sessionId, { userId: user.id, expiresAt, familyId, device });
    res.cookie(refreshCookieName, refreshToken, {
      httpOnly: true,
      secure: config.NODE_ENV === "production",
      sameSite: "strict",
      path: "/api/v1/auth",
      maxAge: Math.max(0, expiresAt - Date.now()),
    });
    return {
      accessToken,
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        mobile: user.mobile,
        role: user.role,
      },
    };
  };
  app.get("/api/v1/auth/providers", (req, res) => {
    const google = googleAuthConfiguration();
    const mobile = mobileAuthConfiguration();
    const social = socialProviders.filter(item => socialAllowed(item.method, req));
    return ok(res, {
      mobileOtp: { ...mobile, provider: "firebase" },
      google: {
        enabled: google.enabled,
      },
      ...(persistence?.db && isLocalPasswordRequest(config, req) ? { password: { enabled: true } } : {}),
      ...Object.fromEntries(social.map(({ provider }) => [provider, { enabled: true }])),
      firebase: { enabled: google.enabled || mobile.enabled || social.length > 0, projectId: google.projectId, apiKey: google.apiKey, authDomain: google.authDomain, ...(google.appId ? { appId: google.appId } : {}) },
    });
  });
  for (const { provider, method, verify } of socialProviders) {
    app.post(`/api/v1/auth/${provider}`, limiter(10, 60_000), validate(googleLoginSchema), async (req, res) => {
      if (!persistence || !socialAllowed(method, req))
        throw new AppError(404, `${method}_AUTH_NOT_CONFIGURED`, "Local social sign-in is unavailable.");
      const claims = await verify(req.body.credential, googleAuthConfiguration().projectId);
      if (isStoreAdminEmail(claims.email))
        throw new AppError(403, `${method}_CUSTOMER_ONLY`, "Use the designated Google sign-in for administrator access.");
      const user = await persistence.signInSocialCustomer(provider, claims);
      if (user.role !== "CUSTOMER") throw new AppError(403, `${method}_CUSTOMER_ONLY`, "Customer sign-in only.");
      store.users.set(user.id, user);
      return ok(res, await issueCustomerSession(user, res, claims.authTime, method));
    });
  }
  const verifyMobileCredential = async (credential: string) => {
    const configuration = mobileAuthConfiguration();
    if (!configuration.enabled)
      throw new AppError(503, configuration.reason!, "Mobile OTP sign-in is not configured for this store");
    const claims = await phoneVerifier(credential, googleAuthConfiguration().projectId);
    return { claims, subject: `${claims.aud}:${claims.sub}` };
  };
  app.post("/api/v1/auth/mobile", limiter(10, 60_000), validate(mobileCredentialSchema), async (req, res) => {
    const { claims, subject } = await verifyMobileCredential(req.body.credential);
    let user: StoredUser | undefined;
    if (persistence) user = await persistence.findPhoneAuthUser(subject, claims.aud, claims.phone) || undefined;
    else {
      const identity = phoneIdentities.get(subject);
      if (identity) {
        if (identity.audience !== claims.aud || identity.mobile !== claims.phone)
          throw new AppError(401, "INVALID_MOBILE_TOKEN", "Mobile identity could not be verified");
        user = store.users.get(identity.userId);
        if (!user || user.role !== "CUSTOMER")
          throw new AppError(403, "MOBILE_CUSTOMER_ONLY", "Use the verified administrator Google account for staff access");

      }
    }
    if (!user) {
      if (persistence ? await cachePersistedAuthUser({ mobile: claims.phone }) : store.findUserByMobile(claims.phone))
        throw new AppError(409, "MOBILE_ACCOUNT_LINK_REQUIRED", "Sign in with your original method to connect this number. Contact support if you cannot access that account.");
      const input = { name: "Customer", email: null, mobile: claims.phone, role: "CUSTOMER", permissions: [] };
      const candidate: StoredUser = persistence ? { ...input, id: crypto.randomUUID(), createdAt: new Date().toISOString() } : store.createUser(input);
      try {
        user = persistence ? await persistence.savePhoneUser(candidate, subject, claims.aud, claims.phone) : candidate;
        if (!persistence) phoneIdentities.set(subject, { userId: user.id, audience: claims.aud, mobile: claims.phone });
        if (user.id !== candidate.id) store.users.delete(candidate.id);
      } catch (error) { store.users.delete(candidate.id); throw error; }
    }
    store.users.set(user.id, user);
    return ok(res, await issueCustomerSession(user, res, claims.auth_time), "Mobile account verified");
  });
  app.post(
    "/api/v1/auth/google",
    limiter(10, 60000),
    validate(googleLoginSchema),
    async (req, res) => {
      const google = googleAuthConfiguration();
      if (!google.enabled)
        throw new AppError(
          503,
          "GOOGLE_AUTH_NOT_CONFIGURED",
          "Google sign-in is not configured",
        );
      const claims = await googleVerifier(req.body.credential, google.projectId).catch(async error => {
        await auditStaffSignin(req, "VERIFICATION_FAILED");
        throw error;
      });
      const subject = claims.sub.trim(),
        email = claims.email.trim().toLowerCase();
      if (!subject || !email)
        throw new AppError(
          401,
          "INVALID_GOOGLE_TOKEN",
          "Google credential could not be verified",
        );
      const staffDb = localStaffDatabase(req);
      if (staffDb && persistence) {
        const id = await acceptLocalStaffGoogle(staffDb, email, subject, google.projectId, claims, req.socket.remoteAddress).catch(async error => {
          await auditStaffSignin(req, "STAFF_DENIED");
          throw error;
        });
        if (id) {
          const staff = await persistence.findAuthUser({ id });
          if (!staff) throw new AppError(401, "INVALID_TOKEN", "Session is invalid or expired");
          const session = await issueCustomerSession(staff, res, claims.auth_time, "GOOGLE");
          store.users.set(staff.id, staff);
          await auditStaffSignin(req, "SUCCESS", staff.id);
          return ok(res, session, "Staff account verified");
        }
      }
      let user: StoredUser | undefined;
      if (persistence)
        user =
          (await persistence.findAuthUserByIdentity(
            "google",
            subject,
            email,
            google.projectId,
          )) || undefined;
      else {
        const identity = googleIdentities.get(subject);
        user = identity ? store.users.get(identity.userId) : undefined;
        if (identity && user) {
          identity.audience = google.projectId;
          identity.email = email;
        } else if (identity) googleIdentities.delete(subject);
      }
      if (persistence && user) store.users.set(user.id, user);
      if (user?.role === "STAFF") throw new AppError(403, "STAFF_ACCESS_UNAVAILABLE", "Staff access is unavailable.");
      if (!user) {
        const emailOwner =
          store.findUser(email) ||
          (await cachePersistedAuthUser({ email }));
        if (emailOwner) {
          // Google must be authoritative for an existing email before migration.
          // Verified third-party addresses alone can outlive their ownership.
          const emailDomain = email.split("@")[1];
          const authoritative = claims.email_verified === true &&
            emailDomain === "gmail.com";
          const existingIdentity = await googleIdentityForUser(emailOwner.id);
          if (!authoritative || (existingIdentity && existingIdentity.subject !== subject))
            throw new AppError(409, "GOOGLE_ACCOUNT_LINK_REQUIRED", "Contact the store administrator to connect this existing account to Google.");
          if (emailOwner.role === "STAFF") throw new AppError(403, "STAFF_ACCESS_UNAVAILABLE", "Staff access is unavailable.");
          await assertAccountActiveBeforeGoogle(emailOwner);
          if (persistence) await persistence.linkAuthIdentity({ userId: emailOwner.id, provider: "google", subject, audience: google.projectId, email });
          else googleIdentities.set(subject, { userId: emailOwner.id, audience: google.projectId, email });
          const connected = await reconcileGoogleRole(emailOwner, email);
          const session = await issueCustomerSession(connected, res, claims.auth_time, "GOOGLE");
          if (connected.role === "ADMIN") await auditStaffSignin(req, "SUCCESS", connected.id);
          return ok(res, session, "Google account connected");
        }
        let candidate: StoredUser;
        try {
          candidate = store.createUser({
            name: claims.name || email.split("@")[0] || "Google customer",
            email,
            role: "CUSTOMER",
            permissions: [],
          });
        } catch (error) {
          if (error instanceof AppError && error.code === "EMAIL_EXISTS")
            throw new AppError(
              409,
              "GOOGLE_ACCOUNT_LINK_REQUIRED",
              "Contact the store administrator to connect this existing account to Google.",
            );
          throw error;
        }
        try {
          if (persistence) {
            user = await persistence.saveGoogleUser(
              candidate,
              subject,
              email,
              google.projectId,
            );
            if (user.id !== candidate.id) {
              store.users.delete(candidate.id);
              store.users.set(user.id, user);
            }
          } else {
            user = candidate;
            googleIdentities.set(subject, {
              userId: user.id,
              audience: google.projectId,
              email,
            });
          }
        } catch (error) {
          store.users.delete(candidate.id);
          throw error;
        }
      }
      await assertAccountActiveBeforeGoogle(user);
      user = await reconcileGoogleRole(user, email);
      const session = await issueCustomerSession(user, res, claims.auth_time, "GOOGLE");
      if (user.role === "ADMIN") await auditStaffSignin(req, "SUCCESS", user.id);
      return ok(res, session, "Google account verified");
    },
  );
  const readRefreshToken = (req: express.Request) =>
    req.headers.cookie
      ?.split(";")
      .map((part) => part.trim().split("="))
      .find(([name]) => name === refreshCookieName)?.[1];
  app.post(
    "/api/v1/auth/refresh",
    limiter(30, 60_000),
    async (req, res, next) => {
      try {
        const token = readRefreshToken(req);
        if (!token)
          throw new AppError(
            401,
            "REFRESH_REQUIRED",
            "Refresh session required",
          );
        const decoded = jwt.verify(token, config.JWT_REFRESH_SECRET, {
          algorithms: ["HS256"],
          issuer: "pikaanghana-commerce",
          audience: "store-refresh",
        }) as Principal & { jti?: string };
        if (decoded.authMethod === "PASSWORD" && !isLocalPasswordRequest(config, req) ||
            unavailableSocialSession(decoded.authMethod, req))
          throw new AppError(401, "INVALID_TOKEN", "This test sign-in session is unavailable.");
        const session = decoded.jti
          ? persistence
            ? await persistence.getSession(decoded.jti)
            : store.sessions.get(decoded.jti)
          : undefined;
        if (
          !decoded.jti ||
          !session ||
          new Date(session.expiresAt).getTime() <= Date.now()
        )
          throw new AppError(
            401,
            "INVALID_REFRESH_TOKEN",
            "Session is invalid or expired",
          );
        const user =
          decoded.role === "CUSTOMER"
            ? await loadCustomerForAuth(session.userId)
            : persistence ? await persistence.findAuthUser({ id: session.userId }) : store.users.get(session.userId);
        if (!user || user.role !== decoded.role || decoded.sub !== session.userId || (decoded.role === "STAFF" && typeof decoded.authTime !== "number"))
          throw new AppError(
            401,
            "INVALID_REFRESH_TOKEN",
            "Session is invalid",
          );
        await assertAccountActive(user, decoded.authVersion || 0, req);
        const familyId = session.familyId || crypto.randomUUID();
        const now = Date.now();
        const nextSessionId = crypto.randomUUID(), expiresAt = user.role === "STAFF" ? localStaffSessionExpiry(decoded.authTime, now) : now + 604800000;
        if (expiresAt <= now) throw new AppError(401, "STAFF_IDENTITY_EXPIRED", "Sign in again to open a fresh staff session.");
        const device = clientDevice(req.get("user-agent"));
        if (persistence?.db && persistence.rotateDeviceSession) {
          if (!await persistence.rotateDeviceSession(user.id, decoded.jti, { jti: nextSessionId, expiresAt: new Date(expiresAt), familyId, userAgent: device }))
            throw new AppError(
              401,
              "INVALID_REFRESH_TOKEN",
              "Session has already been rotated",
            );
        } else if (persistence) {
          if (!await persistence.consumeSession(decoded.jti)) throw new AppError(401, "INVALID_REFRESH_TOKEN", "Session has already been rotated");
          await persistence.saveSession(nextSessionId, user.id, expiresAt, familyId, device);
        } else {
          if (!store.sessions.delete(decoded.jti))
            throw new AppError(
              401,
              "INVALID_REFRESH_TOKEN",
              "Session has already been rotated",
            );
        }
        const principal: Principal = {
          sub: user.id,
          role: user.role,
          permissions: user.permissions,
          authVersion: user.authVersion || 0,
          sessionFamily: familyId,
          ...(decoded.authTime === undefined ? {} : { authTime: decoded.authTime }),
          ...(decoded.authMethod && { authMethod: decoded.authMethod }),
        };
        store.sessions.delete(decoded.jti);
        store.sessions.set(nextSessionId, { userId: user.id, expiresAt, familyId, device });
        const refreshToken = jwt.sign(
          { ...principal, jti: nextSessionId },
          config.JWT_REFRESH_SECRET,
          {
            algorithm: "HS256",
            expiresIn: Math.ceil((expiresAt - now) / 1000),
            issuer: "pikaanghana-commerce",
            audience: "store-refresh",
          },
        );
        res.cookie(refreshCookieName, refreshToken, {
          httpOnly: true,
          secure: config.NODE_ENV === "production",
          sameSite: "strict",
          path: "/api/v1/auth",
          maxAge: Math.max(0, expiresAt - Date.now()),
        });
        return ok(res, {
          accessToken: signAccessToken(principal, config.JWT_SECRET),
        });
      } catch (error) {
        next(
          error instanceof AppError
            ? error
            : new AppError(
                401,
                "INVALID_REFRESH_TOKEN",
                "Session is invalid or expired",
              ),
        );
      }
    },
  );
  app.post("/api/v1/auth/logout", async (req, res) => {
    const token = readRefreshToken(req);
    if (token) {
      try {
        const decoded = jwt.verify(token, config.JWT_REFRESH_SECRET, {
          algorithms: ["HS256"],
            issuer: "pikaanghana-commerce",
          audience: "store-refresh",
        }) as { jti?: string; sub?: string; role?: string };
        if (decoded.jti) {
          const active = localStaffDatabase(req) && persistence && ["ADMIN", "STAFF"].includes(decoded.role || "") ? await persistence.getSession(decoded.jti) : null;
          store.sessions.delete(decoded.jti);
          await persistence?.revokeSession(decoded.jti);
          if (active?.userId && active.userId === decoded.sub) await auditStaffSignin(req, "SIGNED_OUT", active.userId);
        }
      } catch {
        // Logout remains idempotent for expired or malformed cookies.
      }
    }
    res.clearCookie(refreshCookieName, { path: "/api/v1/auth" });
    return ok(res, { loggedOut: true }, "Logged out");
  });
  const tokenAuth = authenticate(config.JWT_SECRET);
  const authorizeIdentity = (requirePasskey: boolean): express.RequestHandler => (req, res, next) =>
    tokenAuth(req, res, (error) => {
      if (error) return next(error);
      const check = async () => {
        if (req.principal?.authMethod === "PASSWORD" && !isLocalPasswordRequest(config, req) ||
            unavailableSocialSession(req.principal?.authMethod, req))
          throw new AppError(401, "INVALID_TOKEN", "This test sign-in session is unavailable.");
        if (req.principal?.sessionFamily) {
          const { sub, sessionFamily } = req.principal;
          const active = persistence?.db?.session ? await persistence.db.session.findFirst({
            where: { userId: sub, familyId: sessionFamily, revokedAt: null, expiresAt: { gt: new Date() } }, select: { id: true },
          }) : [...store.sessions.values()].some(item => item.userId === sub && item.familyId === sessionFamily && item.expiresAt > Date.now());
          if (!active) throw new AppError(401, "INVALID_TOKEN", "This device session has ended.");
        }
        if (req.principal?.role !== "CUSTOMER") {
          const user = persistence
            ? await persistence.findAuthUser({ id: req.principal!.sub })
            : store.users.get(req.principal!.sub);
          if (!user || user.role !== req.principal!.role || (user.role === "STAFF" && (!req.principal?.sessionFamily || typeof req.principal.authTime !== "number")))
            throw new AppError(401, "INVALID_TOKEN", "Session is invalid or expired");
          await assertAccountActive(user, req.principal!.authVersion || 0, req);
          req.principal!.permissions = user.permissions;
          if (requirePasskey && config.NODE_ENV !== "production" && config.LOCAL_STAFF_ACCESS === "true" && persistence?.db)
            await assertLocalStaffPasskey(persistence.db, req.principal!);
          store.users.set(user.id, user);
          return;
        }
        const user = await loadCustomerForAuth(req.principal!.sub);
        await assertAccountActive(user, req.principal!.authVersion || 0);
        req.principal!.permissions = [];
      };
      void check().then(() => next(), next);
    });
  const auth = authorizeIdentity(true), identityAuth = authorizeIdentity(false);
  registerLocalPasswordRoutes(app, { providerRequest, auth, limiter, config, db: persistence?.db, vault, issueSession: async (result, res, method = "PASSWORD") => {
    const user = await persistence?.findAuthUser({ id: result.id });
    if (!user || (method !== "PASSWORD" && user.role !== "CUSTOMER")) throw new AppError(401, "INVALID_TOKEN", "Session is invalid or expired.");
    return issueCustomerSession(user, res, Math.floor(Date.now() / 1000), method, result.authVersion);
  } });
  operationsMonitor.register(app, auth, limiter);
  registerLocalWebhookEvidence(app, { db: persistence?.db, environment: config.NODE_ENV, databaseUrl: config.DATABASE_URL, auth, limiter });
  registerLocalRetention(app, { db: persistence?.db, environment: config.NODE_ENV, databaseUrl: config.DATABASE_URL, auth, limiter });
  const runLocalRetention = () => persistence?.db && localAppsAllowed(config.NODE_ENV, config.DATABASE_URL)
    ? applyLocalRetention(persistence.db, new Date()) : Promise.resolve(null);
  const accountRateLimitKey = (req: express.Request) =>
    req.principal?.sub ? `account:${req.principal.sub}` : undefined;
  app.get("/api/v1/account/ownership", auth, async (req, res) => {
    return ok(res, { status: persistence && googleAuthConfiguration().enabled
      ? await ownershipStatus(persistence.db, req.principal!) : null });
  });
  app.post("/api/v1/account/ownership", auth, limiter(6, 60000, accountRateLimitKey), validate(transferSchema), async (req, res) => {
    const google = googleAuthConfiguration();
    if (!persistence || !google.enabled || req.principal?.authMethod !== "GOOGLE")
      throw new AppError(403, "GOOGLE_REQUIRED", "Sign in with Google to change store ownership.");
    const claims = await googleVerifier(req.body.credential, google.projectId);
    const result = await changeOwnership(persistence.db, req.principal, req.body, claims, google.projectId);
    for (const id of result.invalidate) store.users.delete(id);
    return ok(res, { transferred: result.transferred });
  });
  const optionalAuth: express.RequestHandler = (req, res, next) =>
    req.headers.authorization ? auth(req, res, next) : next();
  registerLocalStaffRoutes(app, { auth, databaseFor: localStaffDatabase, limiter });
  registerLocalStaffPasskeyRoutes(app, { identityAuth, databaseFor: localStaffDatabase, limiter, origins: config.CORS_ORIGINS });
  registerLocalCustomData(app, { db: persistence?.db, environment: config.NODE_ENV, databaseUrl: config.DATABASE_URL, auth, limiter });
  registerLocalRecordHistory(app, { db: persistence?.db, environment: config.NODE_ENV, databaseUrl: config.DATABASE_URL, auth, limiter });
  registerLocalFinanceSnapshots(app, { db: persistence?.db, environment: config.NODE_ENV, databaseUrl: config.DATABASE_URL, auth, limiter });
  registerLocalPosRoutes(app, { auth, limiter, vault, databaseFor: localStaffDatabase, readStorefront: req => readStorefront(requestHostname(req)) });
  registerTradeRoutes(app, { db: persistence?.db, environment: config.NODE_ENV, databaseUrl: config.DATABASE_URL, auth, limiter,
    readStorefront: req => readStorefront(requestHostname(req)), hostname: requestHostname });
  registerLocalAppRoutes(app, { auth, limiter, db: persistence?.db, environment: config.NODE_ENV, databaseUrl: config.DATABASE_URL,
    key: config.INTEGRATION_ENCRYPTION_KEY, previousKey: config.INTEGRATION_ENCRYPTION_PREVIOUS_KEY,
    exportFinance: async (db, range) => localFinanceCsv(await readLocalFinanceSummary(db, range)) });
  registerAffiliatePayoutRoutes(app, { db: persistence?.db, environment: config.NODE_ENV, databaseUrl: config.DATABASE_URL, auth, limiter });
  registerLocalMembershipRoutes(app, { db: persistence?.db, environment: config.NODE_ENV, databaseUrl: config.DATABASE_URL, auth, limiter });
  registerLocalPriceBook(app, { db: persistence?.db, environment: config.NODE_ENV, databaseUrl: config.DATABASE_URL, auth, limiter });
  registerLocalMarkets(app, { db: persistence?.db, environment: config.NODE_ENV, databaseUrl: config.DATABASE_URL, auth, limiter });
  registerLocalGiftPurchase(app, { db: persistence?.db, vault, environment: config.NODE_ENV, databaseUrl: config.DATABASE_URL, auth, limiter });
  registerLocalCampaignRoutes(app, { db: persistence?.db, environment: config.NODE_ENV, databaseUrl: config.DATABASE_URL, key: config.JWT_SECRET, auth, limiter,
    analyticsAllowed: async req => (await readStorefront(requestHostname(req))).analyticsPromptEnabled,
    storefrontHost: requestHostname,
  });
  registerAdminEmailQueue(app, { db: persistence?.db, environment: config.NODE_ENV, databaseUrl: config.DATABASE_URL, auth, limiter });
  const workflow: WorkflowAccess = { db: persistence?.db, environment: config.NODE_ENV, databaseUrl: config.DATABASE_URL, auth, limiter };
  registerCommerceApprovals(app, workflow);
  registerMerchantWorkflows(app, workflow);
  const commerceApproval = (operation: Parameters<typeof checkCommerceApproval>[1]) => checkCommerceApproval(workflow, operation);
  app.get("/api/v1/auth/devices", auth, limiter(30, 60_000, accountRateLimitKey), async (req, res) => {
    if (!persistence?.db) return ok(res, []);
    return ok(res, await listAccountDevices(persistence.db, req.principal!.sub, req.principal!.sessionFamily));
  });
  app.delete("/api/v1/auth/devices/:id", auth, limiter(15, 60_000, accountRateLimitKey), validate(devicePath, "params"), async (req, res) => {
    if (!persistence?.db) throw new AppError(503, "DATABASE_REQUIRED", "Device management requires the store database.");
    const family = await endAccountDevice(persistence.db, req.principal!.sub, String(req.params.id));
    const current = Boolean(family && family === req.principal!.sessionFamily);
    if (current) res.clearCookie(refreshCookieName, { path: "/api/v1/auth" });
    return ok(res, { revoked: true, current });
  });
  const giftDb = () => {
    if (!persistence?.db || !localPaymentsAllowed(config.NODE_ENV, config.DATABASE_URL))
      throw new AppError(503, "GIFT_CARD_UNAVAILABLE", "Gift cards are available in the local store workspace.");
    return persistence.db;
  };
  const customerGiftAccess: express.RequestHandler = (req, _res, next) =>
    req.principal?.role === "CUSTOMER" ? next() : next(new AppError(403, "CUSTOMER_ACCOUNT_REQUIRED", "Sign in as a customer to use gift cards."));
  app.get("/api/v1/account/gift-cards", auth, customerGiftAccess, async (req, res) =>
    ok(res, await accountGifts(giftDb(), req.principal!.sub)));
  app.post("/api/v1/account/gift-cards/claim", auth, customerGiftAccess, limiter(8, 60_000, accountRateLimitKey), validate(giftClaim), async (req, res) =>
    ok(res, await claimGiftCard(giftDb(), req.principal!.sub, req.body.code), "Gift card added."));
  app.post("/api/v1/admin/gift-cards", auth, authorize("payments:read", "orders:refund"), limiter(8, 60_000, accountRateLimitKey), validate(giftIssue), async (req, res) =>
    ok(res, await issueGiftCard(giftDb(), req.principal!.sub, req.body), "Gift card issued.", 201));
  app.get("/api/v1/account/rewards", auth, customerGiftAccess, limiter(30, 60_000, accountRateLimitKey), async (req, res) =>
    ok(res, await accountRewards(giftDb(), req.principal!.sub, localCheckoutRequest(config.NODE_ENV, config.DATABASE_URL, req))));
  app.post("/api/v1/account/rewards/enroll", auth, customerGiftAccess, limiter(8, 60_000, accountRateLimitKey), async (req, res) =>
    ok(res, await enrollRewards(giftDb(), req.principal!.sub)));
  app.post("/api/v1/account/rewards/referral", auth, customerGiftAccess, limiter(8, 60_000, accountRateLimitKey), validate(referralInput), async (req, res) =>
    ok(res, await claimReferral(giftDb(), req.principal!.sub, req.body.code)));
  app.post("/api/v1/account/rewards/refresh", auth, customerGiftAccess, limiter(6, 60_000, accountRateLimitKey), async (req, res) =>
    ok(res, await refreshRewards(giftDb(), req.principal!.sub)));
  app.post("/api/v1/account/rewards/redeem", auth, customerGiftAccess, limiter(8, 60_000, accountRateLimitKey), validate(redeemInput), async (req, res) =>
    ok(res, await redeemRewards(giftDb(), req.principal!.sub, req.body, localCheckoutRequest(config.NODE_ENV, config.DATABASE_URL, req)), "Rewards converted to a gift card.", 201));
  app.get("/api/v1/admin/rewards", auth, authorize("marketing:update", "payments:read"), async (_req, res) => ok(res, await readRewardsPolicy(giftDb())));
  app.put("/api/v1/admin/rewards", auth, authorize("marketing:update", "payments:read"), limiter(10, 60_000, accountRateLimitKey), validate(rewardConfig), async (req, res) =>
    ok(res, await saveRewardsPolicy(giftDb(), req.principal!.sub, req.body)));
  const { readStoreTheme } = registerStoreTheme(app, { auth, ok, db: persistence?.db, mediaStorage, readVisibleProducts: readCatalog,
    approvePublication: commerceApproval("THEME_PUBLICATION"), localAccess: req => localCampaignsAllowed(config.NODE_ENV, config.DATABASE_URL, req.hostname) });
  registerLandingMedia(app, { auth, mediaStorage, uploadLimit: limiter(12, 60_000, accountRateLimitKey) });
  const { readHeroSlides, readStyleImages } = registerHeroSlides(app, { db: persistence?.db, auth, ok, requestHostname,
    canonicalHostname: async hostname => (await readBaseStorefront(hostname)).primaryDomain || hostname,
    uploadLimit: limiter(12, 60_000, accountRateLimitKey), editLimit: limiter(30, 60_000, accountRateLimitKey), imageLimit: limiter(120, 60_000),
  });
  registerLocalCommerceAssistant(app, { environment: config.NODE_ENV, databaseUrl: config.DATABASE_URL, model: config.LOCAL_COMMERCE_ASSISTANT_MODEL,
    request: overrides?.localAssistantRequest, auth, catalog: readCatalog, limiter });
  registerLocalContentWorkspace(app, { db: persistence?.db, environment: config.NODE_ENV, databaseUrl: config.DATABASE_URL, pages: contentPages, auth, limit: limiter, ok });
  registerLocalTranslations(app, { db: persistence?.db, environment: config.NODE_ENV, databaseUrl: config.DATABASE_URL, auth, limit: limiter,
    approvePublication: commerceApproval("TRANSLATION_PUBLICATION") });
  const processCatalogJobs = registerLocalCatalogJobs(app, { persistence, environment: config.NODE_ENV, databaseUrl: config.DATABASE_URL,
    secret: config.JWT_SECRET, auth, limiter, approval: commerceApproval("IMPORT_PRODUCTS"), isOwner: isStoreAdminEmail });
  registerLocalBuyButtons(app, { db: persistence?.db, environment: config.NODE_ENV, databaseUrl: config.DATABASE_URL, secret: config.JWT_SECRET,
    storefrontUrl: process.env.APP_URL ?? "http://localhost:5190", auth, limit: limiter, ok });
  app.get("/api/v1/admin/content/pages", auth, authorize("content:read"), validate(pageListQuerySchema, "query"), async (req, res) =>
    ok(res, await contentPages.list(Number(req.query.page), req.query.kind === "landing")));
  app.get("/api/v1/admin/content/pages/:slug", auth, authorize("content:read"), async (req, res) =>
    ok(res, await contentPages.readAdmin(contentSlug(req.params.slug))));
  app.post("/api/v1/admin/content/pages", auth, authorize("content:read", "content:update"), validate(createPageSchema), async (req, res) =>
    ok(res, await contentPages.create(req.body, req.principal!.sub), "Draft created", 201));
  app.put("/api/v1/admin/content/pages/:slug", auth, authorize("content:read", "content:update"), validate(editPageSchema), async (req, res) =>
    ok(res, await contentPages.edit(contentSlug(req.params.slug), req.body, req.principal!.sub), "Draft saved"));
  app.patch("/api/v1/admin/content/pages/:slug/publication", auth, authorize("content:read", "content:publish"), validate(pagePublicationSchema), commerceApproval("PAGE_PUBLICATION"), async (req, res) =>
    ok(res, await contentPages.publish(contentSlug(req.params.slug), req.body, req.principal!.sub), "Publication updated"));
  app.post("/api/v1/newsletter/subscriptions", limiter(8, 60_000), validate(newsletterSubscriptionSchema), async (req, res) => {
    if (persistence) await persistence.subscribeNewsletter(req.body.email);
    else {
      if (config.NODE_ENV === "production")
        throw new AppError(503, "PERSISTENCE_UNAVAILABLE", "Newsletter sign-ups are temporarily unavailable. Please try again later.");
      if (!developmentNewsletter.has(req.body.email)) {
        const now = new Date();
        developmentNewsletter.set(req.body.email, { id: crypto.randomUUID(), email: req.body.email, source: "homepage", consentedAt: now, createdAt: now });
      }
    }
    // Keep the response identical for existing addresses and never imply that
    // a welcome email was sent: this endpoint only records newsletter consent.
    return ok(res, { subscribed: true }, "Your newsletter subscription has been saved");
  });
  const matchingDevelopmentSubscribers = (search: string) => [...developmentNewsletter.values()]
    .filter(entry => entry.email.includes(search.toLowerCase()))
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || b.id.localeCompare(a.id));
  app.get("/api/v1/admin/newsletter/subscriptions", auth, authorize("marketing:update"), validate(newsletterQuerySchema, "query"), async (req, res) => {
    const query = req.query as unknown as NewsletterQuery;
    if (persistence) {
      const data = await persistence.listNewsletterSubscriptions(query);
      await accessed(req, "newsletter");
      return ok(res, data);
    }
    const matches = matchingDevelopmentSubscribers(query.search);
    return ok(res, newsletterPage(matches.slice((query.page - 1) * query.limit, query.page * query.limit), matches.length, query));
  });
  app.get("/api/v1/admin/newsletter/export", auth, authorize("marketing:update"), limiter(10, 60_000, accountRateLimitKey), validate(newsletterQuerySchema.pick({ search: true }), "query"), async (req, res) => {
    const { search } = req.query as unknown as Pick<NewsletterQuery, "search">;
    const items = persistence ? await persistence.exportNewsletterSubscriptions(search) : matchingDevelopmentSubscribers(search);
    if (items.length > newsletterExportLimit)
      throw new AppError(422, "NEWSLETTER_EXPORT_LIMIT", `Filter the subscriber list to ${newsletterExportLimit.toLocaleString("en-IN")} addresses or fewer before exporting.`);
    if (persistence?.db) await persistence.db.auditLog.create({ data: { userId: req.principal!.sub,
      action: "newsletter.subscribers_exported", resource: "newsletter", after: { count: items.length, filtered: Boolean(search) } } });
    return res.attachment("pikaanghana-newsletter.csv").type("text/csv").send(newsletterCsv(items));
  });
  app.delete("/api/v1/admin/newsletter/subscriptions/:id", auth, authorize("marketing:update"), async (req, res) => {
    const id = String(req.params.id);
    if (persistence) await persistence.removeNewsletterSubscription(id, req.principal!.sub);
    else for (const [email, entry] of developmentNewsletter) if (entry.id === id) developmentNewsletter.delete(email);
    return ok(res, { removed: true }, "Newsletter subscription removed");
  });
  // Serialize same-process settings publications. Published assets are retained;
  // a process-local lock cannot make deletion safe across API instances.
  let brandingWrite: Promise<unknown> = Promise.resolve();
  const withBrandingWrite = <T,>(operation: () => Promise<T>): Promise<T> => {
    const result = brandingWrite.then(operation, operation);
    brandingWrite = result.catch(() => undefined);
    return result;
  };
  const saveStorefront = async (value: StorefrontConfig, req: express.Request) => {
    const requestHost = requestHostname(req);
    const hostname = value.primaryDomain || requestHost;
    const keys = new Set([storefrontSettingKey(hostname), storefrontSettingKey("localhost")]);
    // Unchanged published URLs remain editable during a storage outage. Only
    // newly introduced owned images require a fresh existence check.
    const published = persistence
      ? await Promise.all([...keys].map(key => persistence.getSetting<StorefrontConfig>(key)))
      : [...keys].map(key => developmentStorefronts.get(key));
    await assertBrandingAssetsExist(value, mediaStorage, published.filter((settings): settings is StorefrontConfig => Boolean(settings)));
    const verifySeller = async (profile: ProfileOverrides, db?: Prisma.TransactionClient) => {
      const candidate = withInvoiceProfile(value, profile);
      const { policy } = await loadGst(db, hostname);
      for (const host of new Set(["localhost", hostname, requestHost]))
        assertGstSeller(host === hostname ? policy : (await loadGst(db, host)).policy, candidate);
      return { seller: candidate, policy };
    };
    const profileKey = invoiceProfileKey(value, requestHost);
    const baseSettings = await readBaseStorefront(requestHost);
    const previousProfileKey = invoiceProfileKey(baseSettings, requestHost);
    const { seller, policy } = persistence?.db ? await persistence.db.$transaction(async tx => {
      // GST activation, invoice identity and storefront settings serialize on the same merchant profile.
      let profile: ProfileOverrides = {};
      for (const key of [...new Set([previousProfileKey, profileKey])].sort()) {
        const current = await lockInvoiceProfile(tx, key);
        if (key === profileKey) profile = current;
      }
      if (invoiceProfileKey(await readBaseStorefront(requestHost, tx), requestHost) !== previousProfileKey)
        throw new AppError(409, "STOREFRONT_DOMAIN_CHANGED", "Store domain settings changed. Reload and try again.");
      const validated = await verifySeller(profile, tx);
      for (const key of [...keys].sort()) await tx.setting.upsert({ where: { key }, create: { key, value }, update: { value } });
      return validated;
    }, { isolationLevel: "ReadCommitted" }) : await verifySeller(await readInvoicingProfile(value, requestHost));
    if (!persistence?.db) {
      if (persistence) await persistence.saveSettings([...keys].map(key => ({ key, value })));
      else keys.forEach(key => developmentStorefronts.set(key, value));
    }
    store.auditLogs.unshift({ id: crypto.randomUUID(), action: "storefront.settings.updated",
      resource: "Setting", resourceId: hostname, actorId: req.principal!.sub, createdAt: new Date().toISOString() });
    return { ...value, legalName: seller.legalName, businessGstin: seller.businessGstin, businessAddress: seller.businessAddress, ...(policy.enabled && { gstPricing: policy.pricing }), assetCleanupPending: false, assetRetentionPolicy: mediaRetentionPolicy };
  };
  app.get("/api/v1/admin/media/storage", auth, (req, res, next) => {
    const permissions = req.principal!.permissions;
    if (!permissions.includes("*") && !["products:update", "settings:update"].some(permission => permissions.includes(permission)))
      return next(new AppError(403, "FORBIDDEN", "You do not have permission to manage image uploads"));
    return ok(res, mediaStorage.status);
  });
  app.get(
    "/api/v1/admin/storefront-config",
    auth,
    authorize("settings:read"),
    async (req, res) => ok(res, await readStorefront(requestHostname(req))),
  );
  app.put(
    "/api/v1/admin/storefront-config",
    auth,
    authorize("settings:update"),
    validate(storefrontConfigSchema),
    async (req, res) => {
      return ok(res, await withBrandingWrite(() => saveStorefront(req.body as StorefrontConfig, req)), "Storefront configuration saved");
    },
  );
  const invoicingPath = "/api/v1/admin/invoicing";
  const updateInvoiceProfile = (req: express.Request, changes: ProfileOverrides) =>
    withBrandingWrite(async () => {
      const requestHost = requestHostname(req);
      const baseSettings = await readBaseStorefront(requestHost);
      const key = invoiceProfileKey(baseSettings, requestHost);
      const validateSeller = async (settings: StorefrontConfig, profile: ProfileOverrides, db?: Prisma.TransactionClient) => {
        const seller = withInvoiceProfile(settings, profile);
        const hosts = new Set([requestHost, settings.primaryDomain || requestHost, "localhost"]);
        for (const host of hosts) assertGstSeller((await loadGst(db, host)).policy, seller);
        return invoiceProfileDto(seller);
      };
      if (persistence?.db) return persistence.db.$transaction(async tx => {
        const previous = await lockInvoiceProfile(tx, key);
        const settings = await readBaseStorefront(requestHost, tx);
        if (invoiceProfileKey(settings, requestHost) !== key)
          throw new AppError(409, "STOREFRONT_DOMAIN_CHANGED", "Store domain settings changed. Reload and try again.");
        const profile = { ...previous, ...changes };
        const result = await validateSeller(settings, profile, tx);
        await tx.setting.update({ where: { key }, data: { value: profile } });
        await tx.auditLog.create({ data: { userId: req.principal!.sub, action: "invoicing.profile_updated", resource: "Setting", resourceId: key, after: { changedFields: Object.keys(changes), hasLogo: Boolean(result.logoUrl) } } });
        return result;
      }, { isolationLevel: "ReadCommitted" });
      const profile = { ...await readInvoicingProfile(baseSettings, requestHost), ...changes };
      const result = await validateSeller(baseSettings, profile);
      developmentInvoiceProfiles.set(key, profile);
      return result;
    });
  app.get(invoicingPath, auth, authorize("settings:read"), async (req, res) =>
    ok(res.set("Cache-Control", "private, no-store"), invoiceProfileDto(await readStorefront(requestHostname(req)))));
  app.patch(invoicingPath, auth, authorize("settings:update"), validate(invoiceProfilePatch), async (req, res) =>
    ok(res.set("Cache-Control", "private, no-store"), await updateInvoiceProfile(req, req.body), "Invoice details saved"));
  app.post(`${invoicingPath}/logo`, auth, authorize("settings:update"), limiter(10, 60_000, accountRateLimitKey), mediaUploadReady, productImageUpload, async (req, res) => {
    if (!req.file) throw new AppError(400, "IMAGE_REQUIRED", "Choose a logo image to upload.");
    const logoUrl = await convertBrandingAsset(req.file.buffer, "invoice", mediaStorage);
    return ok(res.set("Cache-Control", "private, no-store"), await updateInvoiceProfile(req, { logoUrl }), "Invoice logo saved", 201);
  });
  app.delete(`${invoicingPath}/logo`, auth, authorize("settings:update"), async (req, res) =>
    ok(res.set("Cache-Control", "private, no-store"), await updateInvoiceProfile(req, { logoUrl: "" }), "Invoice logo removed"));
  app.post(`${invoicingPath}/preview`, auth, authorize("settings:read"), limiter(20, 60_000, accountRateLimitKey), validate(invoiceProfilePatch), async (req, res) => {
    const host = requestHostname(req);
    const settings = await readStorefront(host);
    const changes = req.body as InvoiceProfilePatch;
    const seller = { ...settings, legalName: changes.legalName ?? settings.legalName, businessGstin: changes.businessGstin ?? settings.businessGstin,
      businessAddress: changes.businessAddress ?? settings.businessAddress, invoiceEmail: changes.email ?? settings.invoiceEmail, invoicePhone: changes.phone ?? settings.invoicePhone };
    const pdf = await generateInvoicePdf(sampleInvoice(seller, await loadGst(persistence?.db, host), readInvoiceLogo));
    return res.set("Cache-Control", "private, no-store").attachment("sample-invoice.pdf").type("application/pdf").send(pdf);
  });
  app.get("/api/v1/admin/gst", auth, authorize("settings:read"), async (req, res) => {
    const hostname = requestHostname(req);
    const current = await loadGst(persistence?.db, hostname);
    return ok(res, { revision: current.key === `gst-policy:${hostname}` ? current.revision : 0, policy: current.policy });
  });
  app.put("/api/v1/admin/gst", auth, authorize("settings:update"), validate(gstSetupSchema), async (req, res) => {
    if (!persistence) throw new AppError(503, "DATABASE_REQUIRED", "GST requires the store database.");
    const hostname = requestHostname(req);
    const value = await withBrandingWrite(async () => {
      const settings = await readBaseStorefront(hostname);
      const key = invoiceProfileKey(settings, hostname);
      return persistence.db.$transaction(async tx => {
        const profile = await lockInvoiceProfile(tx, key);
        const current = await readBaseStorefront(hostname, tx);
        if (invoiceProfileKey(current, hostname) !== key)
          throw new AppError(409, "STOREFRONT_DOMAIN_CHANGED", "Store domain settings changed. Reload and try again.");
        return saveGst(tx, hostname, req.body, withInvoiceProfile(current, profile), req.principal!.sub);
      }, { isolationLevel: "ReadCommitted" });
    });
    return ok(res, value, "GST settings saved");
  });
  app.get("/api/v1/admin/gst/exemption/:userId", auth, authorize("customers:read", "settings:read"), async (req, res) => {
    const userId = String(req.params.userId);
    if (!persistence || !/^[0-9a-f-]{36}$/i.test(userId)) throw new AppError(404, "GST_CUSTOMER_NOT_FOUND", "No active customer matches this account ID.");
    return ok(res, await getStoredGstExemption(persistence.db, userId));
  });
  app.put("/api/v1/admin/gst/exemption", auth, authorize("customers:update", "settings:update"), validate(gstExemptionSchema), async (req, res) => {
    if (!persistence) throw new AppError(503, "DATABASE_REQUIRED", "GST requires the store database.");
    return ok(res, await persistence.db.$transaction(tx => saveGstExemption(tx, req.body, req.principal!.sub)), "Customer GST rule saved");
  });
  app.post("/api/v1/admin/storefront-config/assets/:kind", auth, authorize("settings:update"), limiter(12, 60_000, accountRateLimitKey), mediaUploadReady, productImageUpload, async (req, res) => {
    const kind = String(req.params.kind) as BrandingKind;
    if (!Object.hasOwn(brandingFields, kind)) throw new AppError(400, "BRANDING_KIND_INVALID", "Choose a header logo, footer logo or favicon");
    if (!req.file) throw new AppError(400, "IMAGE_REQUIRED", "Choose a logo image to upload");
    const value = await withBrandingWrite(async () => {
      const settings = await readStorefront(requestHostname(req));
      const url = await convertBrandingAsset(req.file!.buffer, kind, mediaStorage);
      // A failed database response can still represent a committed publication.
      // Retain the object once publication starts rather than risking a broken logo.
      return await saveStorefront({ ...settings, [brandingFields[kind]]: url }, req);
    });
    return ok(res, value, "Branding updated; published assets retained", 201);
  });
  app.get(
    "/api/v1/admin/promotions",
    auth,
    authorize("marketing:update"),
    async (req, res) =>
      ok(
        res,
        promotionConfigSchema.parse(await readPromotions(requestHostname(req))),
      ),
  );
  app.put(
    "/api/v1/admin/promotions",
    auth,
    authorize("marketing:update"),
    validate(promotionConfigSchema),
    async (req, res) => {
      const hostname = requestHostname(req),
        value = req.body as PromotionConfig;
      if (persistence) await persistence.saveSetting(promotionKey(hostname), value);
      else developmentPromotions.set(promotionKey(hostname), value);
      store.auditLogs.unshift({
        id: crypto.randomUUID(),
        action: "promotions.updated",
        resource: "Setting",
        resourceId: hostname,
        actorId: req.principal!.sub,
        createdAt: new Date().toISOString(),
      });
      return ok(res, value, "Promotions published");
    },
  );
  app.get(
    "/api/v1/admin/coupons",
    auth,
    authorize("marketing:update"),
    async (_req, res) => ok(res, persistence ? await persistence.readCoupons() : [...store.coupons.values()]),
  );
  app.get("/api/v1/admin/coupons/performance", auth, authorize("marketing:update"), limiter(20, 60_000, accountRateLimitKey), validate(couponReportSchema, "query"), async (req, res) => {
    const query = req.query as CouponReportQuery;
    const report = persistence ? await persistence.readCouponReport(query) : summarizeCouponOrders(store.orders.values(), query);
    return ok(res.set("Cache-Control", "private, no-store"), report);
  });
  const freshAuthentication = (value: unknown): value is number => {
    const now = Math.floor(Date.now() / 1000);
    return typeof value === "number" && Number.isFinite(value) && value >= now - 300 && value <= now + 30;
  };
  const requireFreshSourceAuthentication: express.RequestHandler = (req, _res, next) => {
    if (!freshAuthentication(req.principal?.authTime) || req.principal?.authMethod === "PASSWORD" || socialProviders.some(item => item.method === req.principal?.authMethod) || req.principal?.authMethod?.startsWith("EMAIL_"))
      return next(new AppError(401, "REAUTHENTICATION_REQUIRED", "Sign out and sign in again before connecting a sign-in method"));
    next();
  };
  app.post("/api/v1/account/auth/mobile/link", auth, requireFreshSourceAuthentication, limiter(8, 60_000, accountRateLimitKey), validate(mobileCredentialSchema), async (req, res) => {
    const user = store.users.get(req.principal!.sub);
    if (!user || user.role !== "CUSTOMER") throw new AppError(403, "CUSTOMER_ACCOUNT_REQUIRED", "An active customer account is required");
    const { claims, subject } = await verifyMobileCredential(req.body.credential);
    if (persistence) store.users.set(user.id, await persistence.linkPhoneIdentity(user.id, subject, claims.aud, claims.phone, req.principal!.authVersion || 0));
    else {
      if (user.role !== "CUSTOMER" || user.disabledAt || (user.authVersion || 0) !== (req.principal!.authVersion || 0))
        throw new AppError(401, "INVALID_TOKEN", "Session is invalid or expired");
      const existing = await phoneIdentityForUser(user.id), bySubject = phoneIdentities.get(subject), owner = store.findUserByMobile(claims.phone);
      if ((existing && (existing.subject !== subject || existing.audience !== claims.aud)) ||
          (bySubject && bySubject.userId !== user.id) || (owner && owner.id !== user.id))
        throw new AppError(409, "MOBILE_ACCOUNT_LINK_REQUIRED", "This mobile identity cannot be connected to this account. Contact support for help.");
      user.mobile = claims.phone;
      phoneIdentities.set(subject, { userId: user.id, audience: claims.aud, mobile: claims.phone });
      store.auditLogs.push({ id: crypto.randomUUID(), actor: user.id, action: "auth.mobile_linked", resource: "user", resourceId: user.id, createdAt: new Date().toISOString() });
    }
    return ok(res, await accountAuthMethods(store.users.get(user.id)!), "Mobile sign-in connected");
  });
  app.post("/api/v1/account/auth/google/link", auth, requireFreshSourceAuthentication, limiter(8, 60_000, accountRateLimitKey), validate(googleLoginSchema), async (req, res) => {
    const user = store.users.get(req.principal!.sub), google = googleAuthConfiguration();
    if (!user || user.role !== "CUSTOMER") throw new AppError(403, "CUSTOMER_ACCOUNT_REQUIRED", "An active customer account is required");
    if (!google.enabled) throw new AppError(503, "GOOGLE_AUTH_NOT_CONFIGURED", "Google sign-in is not configured");
    const claims = await googleVerifier(req.body.credential, google.projectId);
    const now = Math.floor(Date.now() / 1000);
    if (!claims.auth_time || claims.auth_time < now - 300 || claims.auth_time > now + 30)
      throw new AppError(401, "REAUTHENTICATION_REQUIRED", "Confirm your Google sign-in again before connecting it");
    const email = claims.email.trim().toLowerCase(), subject = claims.sub.trim();
    if (isStoreAdminEmail(email)) throw new AppError(403, "ADMIN_GOOGLE_LOGIN_REQUIRED", "Use Google sign-in directly with the designated administrator account");
    if (persistence) store.users.set(user.id, await persistence.linkGoogleCustomerIdentity(user.id, subject, google.projectId, email, req.principal!.authVersion || 0));
    else {
      if (user.role !== "CUSTOMER" || user.disabledAt || (user.authVersion || 0) !== (req.principal!.authVersion || 0))
        throw new AppError(401, "INVALID_TOKEN", "Session is invalid or expired");
      const existing = await googleIdentityForUser(user.id), bySubject = googleIdentities.get(subject), owner = store.findUser(email);
      if ((user.email && user.email.toLowerCase() !== email) ||
          (existing && (existing.subject !== subject || existing.audience !== google.projectId)) ||
          (bySubject && bySubject.userId !== user.id) || (owner && owner.id !== user.id))
        throw new AppError(409, "GOOGLE_ACCOUNT_LINK_REQUIRED", "This Google identity cannot be connected to this account. Contact support for help.");
      user.email = email;
      googleIdentities.set(subject, { userId: user.id, audience: google.projectId, email });
      store.auditLogs.push({ id: crypto.randomUUID(), actor: user.id, action: "auth.google_linked", resource: "user", resourceId: user.id, createdAt: new Date().toISOString() });
    }
    return ok(res, await accountAuthMethods(store.users.get(user.id)!), "Google sign-in connected");
  });
  app.get("/api/v1/admin/email/templates", auth, (req, res, next) => {
    if (!["*", "settings:read", "settings:update", "marketing:update"].some(permission => req.principal!.permissions.includes(permission)))
      return next(new AppError(403, "FORBIDDEN", "You do not have permission to preview email templates"));
    return ok(res, { items: emailTemplateCatalog.map(template => renderEmailTemplatePreview(template.id, { appUrl: process.env.APP_URL })) });
  });
  app.get("/api/v1/auth/me", auth, (req, res) => {
    const user = store.users.get(req.principal!.sub);
    if (!user) throw new AppError(404, "USER_NOT_FOUND", "User not found");
    return ok(res, {
      id: user.id,
      name: user.name,
      email: user.email,
      mobile: user.contactMobile || user.mobile || null,
      contactEmail: user.contactEmail || null,
      role: user.role,
      permissions: user.permissions,
    });
  });
  app.get("/api/v1/account/auth-methods", auth, async (req, res) => {
    const user = store.users.get(req.principal!.sub);
    if (!user || user.role !== "CUSTOMER")
      throw new AppError(
        403,
        "CUSTOMER_ACCOUNT_REQUIRED",
        "Customer account required",
      );
    return ok(res, await accountAuthMethods(user));
  });
  app.get("/api/v1/account/profile", auth, async (req, res) => {
    const user = store.users.get(req.principal!.sub);
    if (!user || user.role !== "CUSTOMER")
      throw new AppError(403, "CUSTOMER_ACCOUNT_REQUIRED", "An active customer account is required");
    if (persistence) return ok(res, await persistence.readCustomerProfile(user.id));
    const email = user.email;
    const identity = await googleIdentityForUser(user.id);
    return ok(res, customerProfileDto({ ...user, newsletterSubscribed: email && identity?.email === email ? developmentNewsletter.has(email) : null }));
  });
  app.patch("/api/v1/account/profile", auth, limiter(20, 60_000, accountRateLimitKey), validate(customerProfileSchema), async (req, res) => {
    const user = store.users.get(req.principal!.sub);
    if (!user || user.role !== "CUSTOMER")
      throw new AppError(403, "CUSTOMER_ACCOUNT_REQUIRED", "An active customer account is required");
    const input = req.body as CustomerProfileUpdate;
    if (persistence) return ok(res, await persistence.updateCustomerProfile(user.id, req.principal!.authVersion || 0, input), "Profile saved");
    const email = user.email;
    const identity = await googleIdentityForUser(user.id);
    if (input.newsletterSubscribed !== undefined && (!email || identity?.email !== email))
      throw new AppError(422, "NEWSLETTER_EMAIL_NOT_VERIFIED", "Verify your sign-in email to manage its newsletter subscription.");
    const mobile = input.contactMobile !== undefined ? input.contactMobile : user.contactMobile;
    if (input.smsMarketingConsent === true && !mobile)
      throw new AppError(422, "SMS_CONTACT_REQUIRED", "Add a delivery contact before saving your SMS preference.");
    const changedPhone = input.contactMobile !== undefined && input.contactMobile !== user.contactMobile;
    if (input.profileImage !== undefined) user.profileImage = input.profileImage ? await normalizedProfileImage(input.profileImage) : null;
    if (input.name !== undefined) user.name = input.name;
    if (input.contactMobile !== undefined) user.contactMobile = input.contactMobile;
    if (input.contactEmail !== undefined) user.contactEmail = input.contactEmail;
    const consent = input.smsMarketingConsent ?? (changedPhone ? false : Boolean(user.smsMarketingConsent));
    if (consent !== Boolean(user.smsMarketingConsent) || (consent && changedPhone)) {
      user.smsMarketingConsent = consent;
      user.smsMarketingConsentUpdatedAt = new Date().toISOString();
    }
    if (input.marketingConsent !== undefined && input.marketingConsent !== Boolean(user.marketingConsent)) {
      user.marketingConsent = input.marketingConsent;
      user.marketingConsentUpdatedAt = new Date().toISOString();
    }
    if (email && input.newsletterSubscribed === false) developmentNewsletter.delete(email);
    if (email && input.newsletterSubscribed === true && !developmentNewsletter.has(email)) {
      const now = new Date();
      developmentNewsletter.set(email, { id: crypto.randomUUID(), email, source: "account", consentedAt: now, createdAt: now });
    }
    return ok(res, customerProfileDto({ ...user, newsletterSubscribed: email && identity?.email === email ? developmentNewsletter.has(email) : null }), "Profile saved");
  });
  app.get("/api/v1/account/data-export", auth, limiter(4, 60_000, accountRateLimitKey), async (req, res) => {
    if (req.principal!.role !== "CUSTOMER")
      throw new AppError(403, "CUSTOMER_ACCOUNT_REQUIRED", "An active customer account is required");
    if (!persistence) throw new AppError(503, "PERSISTENCE_UNAVAILABLE", "Account downloads are temporarily unavailable. Please try again later.");
    const data = await persistence.downloadCustomerAccountData(req.principal!.sub, req.principal!.authVersion || 0);
    return res.attachment("pikaanghana-account-data.json").json(data);
  });
  app.delete(
    "/api/v1/account",
    auth,
    limiter(8, 60_000, accountRateLimitKey),
    validate(accountDeletionSchema),
    async (req, res) => {
      const userId = req.principal!.sub,
        user = store.users.get(userId);
      if (!user)
        throw new AppError(404, "ACCOUNT_NOT_FOUND", "Account not found");
      if (user.role !== "CUSTOMER")
        throw new AppError(
          403,
          "CUSTOMER_ACCOUNT_REQUIRED",
          "Staff accounts cannot be deleted here",
        );
      let reauthenticated = false;
      if (req.body.googleCredential) {
        const identity = await googleIdentityForUser(user.id);
        if (!identity)
          throw new AppError(
            409,
            "GOOGLE_ACCOUNT_NOT_LINKED",
            "Connect a Google account before using Google to confirm deletion",
          );
        const claims = await googleVerifier(
          req.body.googleCredential,
          googleAuthConfiguration().projectId,
        );
        reauthenticated = claims.sub.trim() === identity.subject && identity.audience === googleAuthConfiguration().projectId && freshAuthentication(claims.auth_time);
      }
      if (req.body.mobileCredential) {
        const identity = await phoneIdentityForUser(user.id);
        if (!identity) throw new AppError(409, "MOBILE_ACCOUNT_NOT_LINKED", "A verified mobile sign-in is not connected to this account");
        const { claims, subject } = await verifyMobileCredential(req.body.mobileCredential);
        reauthenticated = identity.subject === subject && identity.audience === claims.aud && identity.mobile === claims.phone;
      }
      for (const { provider, method, verify } of socialProviders) {
        const credential = req.body[`${provider}Credential`];
        if (!credential || !socialAllowed(method, req)) continue;
        const identity = await persistence?.getUserAuthIdentity(user.id, provider);
        const claims = await verify(credential, googleAuthConfiguration().projectId);
        reauthenticated = Boolean(identity && identity.subject === claims.subject && identity.audience === claims.audience && freshAuthentication(claims.authTime));
      }
      if (!reauthenticated)
        throw new AppError(
          401,
          "REAUTHENTICATION_REQUIRED",
          "Confirm your identity again before deleting the account",
        );
      const retainedOrders = persistence
        ? (await persistence.deleteCustomerAccount(userId)).retainedOrders
        : [...store.orders.values()].filter((order) => order.userId === userId)
            .length;
      for (const order of store.orders.values())
        if (order.userId === userId) {
          order.userId = undefined;
          order.invoiceSnapshot = { redacted: true };
          if (order.workspace) order.workspace = orderWorkspace(null, order.workspace.revision + 1, order.workspace.archivedAt);
        }
      for (const [id, session] of store.sessions)
        if (session.userId === userId) store.sessions.delete(id);
      for (const request of store.returns.values())
        if (request.userId === userId) {
          request.userId = undefined;
          request.reason = "Personal details removed";
          request.notes = undefined;
        }
      for (const [id, ticket] of store.supportTickets)
        if (ticket.userId === userId) store.supportTickets.delete(id);
      store.addresses.delete(userId);
      store.wishlists.delete(userId);
      store.carts.delete(`user:${userId}`);
      for (const [subject, identity] of googleIdentities)
        if (identity.userId === userId) googleIdentities.delete(subject);
      for (const [subject, identity] of phoneIdentities)
        if (identity.userId === userId) phoneIdentities.delete(subject);
      store.users.delete(userId);
      store.auditLogs.unshift({
        id: crypto.randomUUID(),
        action: "customer.account_deleted",
        resource: "user",
        resourceId: userId,
        retainedOrders,
        personalDataRedacted: true,
        createdAt: new Date().toISOString(),
      });
      res.clearCookie(refreshCookieName, { path: "/api/v1/auth" });
      return ok(
        res,
        { deleted: true, retainedOrders },
        "Your account and personal data were deleted. Anonymized transaction records remain with the store owner.",
      );
    },
  );
  app.get("/api/v1/account/addresses", auth, async (req, res) =>
    ok(
      res,
      persistence
        ? await persistence.listAddresses(req.principal!.sub)
        : store.addresses.get(req.principal!.sub) || [],
    ),
  );
  app.post(
    "/api/v1/account/addresses",
    auth,
    validate(addressSchema),
    async (req, res) => {
      if (req.principal!.role !== "CUSTOMER") throw new AppError(403, "CUSTOMER_ACCOUNT_REQUIRED", "An active customer account is required");
      if (persistence)
        return ok(
          res,
          await persistence.saveAddress(req.principal!.sub, req.body),
          "Address saved",
          201,
        );
      const addresses = store.addresses.get(req.principal!.sub) || [];
      if (req.body.isDefault)
        addresses.forEach((address) => {
          address.isDefault = false;
        });
      if (req.body.isBillingDefault) addresses.forEach(address => { address.isBillingDefault = false; });
      const address = {
        id: crypto.randomUUID(),
        userId: req.principal!.sub,
        ...req.body,
        createdAt: new Date().toISOString(),
      };
      addresses.push(address);
      store.addresses.set(req.principal!.sub, addresses);
      return ok(res, address, "Address saved", 201);
    },
  );
  app.put("/api/v1/account/addresses/:id", auth, validate(addressSchema), async (req, res) => {
    if (req.principal!.role !== "CUSTOMER") throw new AppError(403, "CUSTOMER_ACCOUNT_REQUIRED", "An active customer account is required");
    const userId = req.principal!.sub, id = String(req.params.id);
    if (persistence) return ok(res, await persistence.saveAddress(userId, req.body, id), "Address updated");
    const addresses = store.addresses.get(userId) || [];
    const address = addresses.find(row => row.id === id);
    if (!address) throw new AppError(404, "ADDRESS_NOT_FOUND", "Address not found");
    for (const other of addresses) if (other.id !== id) {
      if (req.body.isDefault) other.isDefault = false;
      if (req.body.isBillingDefault) other.isBillingDefault = false;
    }
    Object.assign(address, { ...req.body, line2: req.body.line2 || null, phone: req.body.phone || null });
    return ok(res, address, "Address updated");
  });
  app.delete("/api/v1/account/addresses/:id", auth, async (req, res) => {
    if (persistence)
      await persistence.deleteAddress(
        req.principal!.sub,
        String(req.params.id),
      );
    else {
      const addresses = store.addresses.get(req.principal!.sub) || [],
        next = addresses.filter((address) => address.id !== req.params.id);
      if (next.length === addresses.length)
        throw new AppError(404, "ADDRESS_NOT_FOUND", "Address not found");
      store.addresses.set(req.principal!.sub, next);
    }
    return ok(res, { deleted: true }, "Address removed");
  });
  const readSaleOffers = coalescePublicReads(() => readAutomaticDiscounts(persistence?.db));
  app.get("/api/v1/storefront/sale-offers", async (req, res) => {
    const { rules } = await readSaleOffers();
    const now = Date.now();
    const active = rules.filter(rule => rule.enabled && rule.type !== "FREE_SHIPPING" &&
      Date.parse(rule.startsAt) <= now && Date.parse(rule.endsAt) >= now);
    if (!active.length) return ok(res, []);
    const [catalog, market] = await Promise.all([readCatalog(), marketRules(req)]);
    const visible = new Set(catalog.filter(product => product.status === "ACTIVE" &&
      !market.hiddenProducts.has(product.id)).map(product => product.id));
    return ok(res, active.flatMap(({ label, type, value, minimumSpend, products }) => {
      const eligible = products.filter(id => visible.has(id));
      if (products.length && !eligible.length) return [];
      return [{ label, type, value, minimumSpend, products: eligible }];
    }));
  });
  app.get("/api/v1/products", async (req, res) => {
    const [gstPolicy, { hiddenProducts: exclusions }] = await Promise.all([readCatalogTaxPolicy(req), marketRules(req)]);
    const q = String(req.query.q || "").toLowerCase(),
      category = String(req.query.category || "");
    const data = (await readCatalog())
      .filter(
        (x) =>
          x.status === "ACTIVE" && !exclusions.has(x.id) &&
          (!q ||
            `${x.name} ${x.description} ${x.category} ${x.brand ?? ""} ${x.presentation?.typeLabel ?? ""} ${x.presentation?.tags?.join(" ") ?? ""}`
              .toLowerCase()
              .includes(q)) &&
          (!category || x.category === category),
      )
      .map(product => storefrontProductDto(product, gstPolicy));
    return ok(res, data);
  });
  app.get("/api/v1/search/suggestions", async (req, res) => {
    const query = String(req.query.q || "").trim().toLowerCase();
    if (query.length > 80)
      throw new AppError(400, "INVALID_SEARCH", "Search must be 80 characters or fewer");
    if (query.length < 2) return ok(res, []);

    const [{ rules }, gstPolicy, { hiddenProducts: exclusions }] = await Promise.all([loadSearchRules(persistence?.db), readCatalogTaxPolicy(req), marketRules(req)]);
    const terms = termsForSearch(rules, query);
    const featured = rules.featured.find(row => row.term === normalizeStoreSearch(query))?.products || [];
    const data = (await readCatalog())
      .filter((product) => product.status === "ACTIVE" && !exclusions.has(product.id))
      .map((product) => {
        const name = String(product.name || "").toLowerCase();
        const category = String(product.category || "").toLowerCase();
        const description = String(product.description || "").toLowerCase();
        const brand = String(product.brand || "").toLowerCase();
        const fields = normalizeStoreSearch(`${brand} ${description} ${product.presentation?.typeLabel ?? ""} ${product.presentation?.tags?.join(" ") ?? ""}`);
        const rank = featured.indexOf(product.id);
        const score = rank >= 0 ? 100 - rank : Math.max(...terms.map(term => name.startsWith(term) ? 4 : name.includes(term) ? 3 : category.includes(term) ? 2 : fields.includes(term) ? 1 : 0));
        return { product, score };
      })
      .filter(({ score }) => score > 0)
      .sort((a, b) => b.score - a.score || a.product.name.localeCompare(b.product.name))
      .slice(0, 6)
      .map(({ product }) => {
        const detail = storefrontProductDto(product, gstPolicy);
        return {
          id: detail.id,
          slug: detail.slug,
          name: detail.name,
          category: detail.category,
          image: detail.media.find((item) => item.type === "IMAGE")?.url || null,
          taxRate: detail.taxRate,
          priceIncludesTax: detail.priceIncludesTax,
          price: detail.variants.length
            ? detail.variants.reduce(
                (lowest, variant) => Math.min(lowest, variant.price),
                Number.POSITIVE_INFINITY,
              )
            : 0,
        };
      });
    return ok(res, data);
  });
  app.get("/api/v1/storefront/search-rules", limiter(35, 60_000), async (req, res) => {
    const { rules } = await loadSearchRules(persistence?.db);
    if (persistence?.db && localCampaignsAllowed(config.NODE_ENV, config.DATABASE_URL, req.hostname) && (await readStorefront(requestHostname(req))).analyticsPromptEnabled)
      return ok(res, { ...rules, popular: await rankedCatalogSearches(persistence.db) });
    return ok(res, rules);
  });
  app.post("/api/v1/storefront/search-activity", limiter(20, 60_000), validate(recordedSearch), async (req, res) => {
    if (!persistence?.db || req.get("sec-gpc") === "1" || req.get("sec-fetch-site") === "cross-site" || !localCampaignsAllowed(config.NODE_ENV, config.DATABASE_URL, req.hostname) || !(await readStorefront(requestHostname(req))).analyticsPromptEnabled)
      return ok(res, { recorded: false });
    return ok(res, { recorded: await recordCatalogSearch(persistence.db, config.JWT_SECRET, req.body) });
  });
  const reviewsPath = "/api/v1/catalog/products/:id/reviews";
  const reviewsDb = () => {
    if (!persistence?.db || !localPaymentsAllowed(config.NODE_ENV, config.DATABASE_URL))
      throw new AppError(404, "REVIEWS_UNAVAILABLE", "Product reviews are currently unavailable.");
    return persistence.db;
  };
  const reviewsAvailable: express.RequestHandler = (_req, _res, next) => { reviewsDb(); next(); };
  registerReviewMedia(app, { db: persistence?.db, environment: config.NODE_ENV, databaseUrl: config.DATABASE_URL, auth, customerAccess: customerGiftAccess, limit: limiter, ok });
  const qaPath = "/api/v1/catalog/products/:id/questions";
  app.get(qaPath, reviewsAvailable, limiter(40, 60_000), validate(questionPath, "params"), validate(questionPage, "query"), async (req, res) =>
    ok(res, await productQuestions(reviewsDb(), String(req.params.id), questionPage.parse(req.query).page)));
  app.post(qaPath, reviewsAvailable, auth, customerGiftAccess, limiter(8, 60_000, accountRateLimitKey), validate(questionPath, "params"), validate(questionInput), async (req, res) =>
    ok(res, await askProductQuestion(reviewsDb(), String(req.params.id), req.principal!.sub, req.body), "Question sent to the store.", 201));
  app.get("/api/v1/admin/product-questions", auth, authorize("products:read", "content:read"), reviewsAvailable, validate(questionPage, "query"), async (req, res) =>
    ok(res, await adminProductQuestions(reviewsDb(), questionPage.parse(req.query).page)));
  app.patch("/api/v1/admin/product-questions/:id", auth, authorize("products:read", "content:publish"), reviewsAvailable, limiter(25, 60_000, accountRateLimitKey), validate(questionPath, "params"), validate(questionModeration), async (req, res) =>
    ok(res, await decideProductQuestion(reviewsDb(), String(req.params.id), req.principal!.sub, req.body)));
  app.get(reviewsPath, reviewsAvailable, optionalAuth, limiter(50, 60_000), validate(reviewId, "params"), validate(reviewOrder, "query"), async (req, res) =>
    ok(res, await publicProductReviews(reviewsDb(), String(req.params.id), reviewOrder.parse(req.query), req.principal?.sub)));
  app.get(`${reviewsPath}/mine`, reviewsAvailable, auth, customerGiftAccess, validate(reviewId, "params"), async (req, res) =>
    ok(res, await ownProductReview(reviewsDb(), String(req.params.id), req.principal!.sub)));
  app.put(`${reviewsPath}/mine`, reviewsAvailable, auth, customerGiftAccess, limiter(12, 60_000, accountRateLimitKey), validate(reviewId, "params"), validate(reviewWrite), async (req, res) =>
    ok(res, await writeProductReview(reviewsDb(), String(req.params.id), req.principal!.sub, req.body)));
  app.delete(`${reviewsPath}/mine`, reviewsAvailable, auth, customerGiftAccess, limiter(12, 60_000, accountRateLimitKey), validate(reviewId, "params"), async (req, res) => {
    await deleteProductReview(reviewsDb(), String(req.params.id), req.principal!.sub);
    return ok(res, { deleted: true });
  });
  app.post("/api/v1/catalog/reviews/:id/feedback", reviewsAvailable, auth, customerGiftAccess, limiter(25, 60_000, accountRateLimitKey), validate(reviewId, "params"), validate(reviewFeedback), async (req, res) =>
    ok(res, await recordReviewFeedback(reviewsDb(), String(req.params.id), req.principal!.sub, req.body)));
  app.get("/api/v1/admin/reviews", auth, authorize("products:read", "content:read"), reviewsAvailable, async (_req, res) =>
    ok(res, await moderationReviews(reviewsDb())));
  app.patch("/api/v1/admin/reviews/:id", auth, authorize("products:read", "content:read", "content:publish"), reviewsAvailable, limiter(30, 60_000, accountRateLimitKey), validate(reviewId, "params"), validate(reviewDecision), async (req, res) => {
    await moderateReview(reviewsDb(), String(req.params.id), req.principal!.sub, req.body);
    return ok(res, { saved: true });
  });
  app.get("/api/v1/admin/search-rules", auth, authorize("products:read"), async (_req, res) => ok(res, await loadSearchRules(persistence?.db)));
  app.put("/api/v1/admin/search-rules", auth, authorize("products:read", "products:update"), limiter(15, 60_000, accountRateLimitKey), validate(searchRulesUpdate), async (req, res) => {
    if (!persistence?.db) throw new AppError(503, "DATABASE_REQUIRED", "Search rules require the store database.");
    return ok(res, await saveSearchRules(persistence.db, req.principal!.sub, req.body), "Search rules saved.");
  });
  app.get("/api/v1/products/:id/delivery-estimate", limiter(20, 60_000), async (req, res) => {
    const postalCode = String(req.query.postalCode || "");
    const variantId = String(req.query.variantId || "");
    const city = String(req.query.city || "").trim(), state = String(req.query.state || "").trim();
    const quantity = Number(req.query.quantity ?? 1);
    if (!/^[1-9]\d{5}$/.test(postalCode) || variantId.length > 100 || city.length > 100 || state.length > 100 || !Number.isInteger(quantity) || quantity < 1 || quantity > 100_000)
      throw new AppError(400, "INVALID_DELIVERY_ESTIMATE", "Enter a valid PIN code and quantity.");
    const key = String(req.params.id);
    const product = persistence ? await persistence.readStorefrontProduct(key) : store.products.get(key) ?? store.listProducts().find(candidate => candidate.slug === key);
    if (!product || !isStorefrontProduct(product)) throw new AppError(404, "PRODUCT_NOT_FOUND", "Product not found");
    const variant = variantId ? product.variants.find(candidate => candidate.id === variantId) : product.variants.find(candidate => candidate.active && candidate.stock > candidate.reserved);
    if (variantId && !variant) throw new AppError(404, "VARIANT_NOT_FOUND", "Product option not found");
    if (!variant?.active || (variant.inventoryTracked !== false && variant.stock - variant.reserved < quantity)) return ok(res.set("Cache-Control", "no-store"), { available: false, rates: [] });
    const settings = await readStorefront(requestHostname(req));
    const shipping = resolveShippingProvider(undefined, settings);
    const rates = await (shipping.provider instanceof ManualShippingProvider
      ? shipping.provider.rates({ destination: postalCode, country: "IN", city, state, weightGrams: variant.weightGrams * quantity, subtotal: variant.price * quantity, cod: false,
        lines: [{ productId: product.id, variantId: variant.id, quantity, weightGrams: variant.weightGrams, packageLengthMm: variant.dimensions?.lengthMm, packageWidthMm: variant.dimensions?.widthMm, packageHeightMm: variant.dimensions?.heightMm }] })
      : shipping.provider.rates({ origin: shipping.origin, destination: postalCode, weightGrams: variant.weightGrams * quantity, cod: false }));
    return ok(res.set("Cache-Control", "no-store"), { available: rates.length > 0, rates: rates.map(rate => ({ service: rate.service, label: rate.label, etaDays: rate.etaDays, etaMinDays: rate.etaMinDays, ...(rate.fulfillment && { fulfillment: rate.fulfillment }) })) });
  });
  app.get("/api/v1/products/:id", async (req, res) => {
    const key = String(req.params.id);
    const { hiddenProducts: exclusions } = await marketRules(req);
    const product = persistence ? await persistence.readStorefrontProduct(key) : store.products.get(key) || store.listProducts().find((candidate) => candidate.slug === key);
    if (!product || !isStorefrontProduct(product) || exclusions.has(product.id))
      throw new AppError(404, "PRODUCT_NOT_FOUND", "Product not found");
    const gstPolicy = await readCatalogTaxPolicy(req);
    const detail = storefrontProductDto(product, gstPolicy);
    const ids = productRelationshipIds(product.presentation);
    if (!ids.length) return ok(res, detail);
    const approved = new Set((persistence ? await persistence.readStorefrontProducts(ids) : store.listProducts().filter(candidate => ids.includes(candidate.id) && isStorefrontProduct(candidate)))
      .map(candidate => candidate.id).filter(id => !exclusions.has(id)));
    return ok(res, storefrontProductDetailDto(product, approved, gstPolicy));
  });
  app.get(
    "/api/v1/admin/products",
    auth,
    authorize("products:read"),
    async (req, res) => {
      const status = String(req.query.status || "ALL").toUpperCase();
      if (!["ALL", "DRAFT", "ACTIVE", "ARCHIVED"].includes(status))
        throw new AppError(400, "INVALID_QUERY", "Unknown product status");
      const sortBy = String(req.query.sortBy || "updatedAt");
      if (!["updatedAt", "name", "inventory"].includes(sortBy))
        throw new AppError(400, "INVALID_QUERY", "Unknown product sort field");
      const sortOrder = String(req.query.sortOrder || "desc").toLowerCase();
      if (!["asc", "desc"].includes(sortOrder))
        throw new AppError(400, "INVALID_QUERY", "Unknown product sort order");
      const query = {
        search: String(req.query.search || "").slice(0, 200),
        status: status as "ALL" | "DRAFT" | "ACTIVE" | "ARCHIVED",
        category: String(req.query.category || "").slice(0, 100),
        sortBy: sortBy as "updatedAt" | "name" | "inventory",
        sortOrder: sortOrder as "asc" | "desc",
        page: queryInteger(req.query.page, 1, 1, 1000),
        limit: queryInteger(req.query.limit, 25, 1, 100),
      };
      return ok(res, persistence?.readAdminCatalogPage ? await persistence.readAdminCatalogPage(query)
        : listAdminProducts(await readAdminCatalog(), query));
    },
  );
  app.get(
    "/api/v1/admin/categories",
    auth,
    authorize("products:read"),
    async (req, res) => {
      const search = String(req.query.search || "").trim().toLowerCase();
      const categories = new Map<
        string,
        { name: string; slug: string; productCount: number; activeProductCount: number }
      >();
      for (const product of await readAdminCatalog()) {
        const key = product.category.toLowerCase();
        const current = categories.get(key) || {
          name: product.category,
          slug: product.category
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, "-")
            .replace(/^-|-$/g, ""),
          productCount: 0,
          activeProductCount: 0,
        };
        current.productCount++;
        if (product.status === "ACTIVE") current.activeProductCount++;
        categories.set(key, current);
      }
      return ok(res, {
        items: [...categories.values()]
          .filter(
            (category) =>
              !search ||
              `${category.name} ${category.slug}`.toLowerCase().includes(search),
          )
          .sort((left, right) => left.name.localeCompare(right.name)),
      });
    },
  );
  app.get("/api/v1/admin/products/csv", auth, authorize("products:read"), limiter(10, 60_000, accountRateLimitKey), validate(catalogCsvQuery, "query"), async (req, res) => {
    const query = catalogCsvQuery.parse(req.query);
    const template = query.template === "true";
    const products = template ? [] : persistence ? await persistence.readAdminCatalogExport(query) : catalogProductsForExport(await readAdminCatalog(), query);
    const csv = exportCatalogCsv(products);
    if (!template && persistence?.db) await persistence.db.auditLog.create({ data: { userId: req.principal!.sub,
      action: "catalog.csv_exported", resource: "catalog", after: { count: products.length, status: query.status, filtered: Boolean(query.search || query.category) } } });
    res.setHeader("Cache-Control", "private, no-store");
    return res.attachment(template ? "pikaanghana-catalog-template.csv" : "pikaanghana-catalog.csv").type("text/csv").send(csv);
  });
  app.post("/api/v1/admin/products/csv/import", auth, authorize("products:read"), limiter(20, 60_000, accountRateLimitKey), validate(catalogCsvRequest), commerceApproval("IMPORT_PRODUCTS"), async (req, res) => {
    const { csv, previewToken } = catalogCsvRequest.parse(req.body);
    const principal = req.principal!;
    if (!["*", "products:create", "products:update"].some(permission => principal.permissions.includes(permission)))
      throw new AppError(403, "FORBIDDEN", "You do not have permission to import products.");
    const input = parseCatalogCsv(csv);
    const actor = { id: principal.sub, permissions: principal.permissions };
    if (previewToken && persistence) {
      const { ids, products } = await persistence.applyCatalogCsv(input, csv, previewToken, actor, config.JWT_SECRET);
      for (const product of products) store.products.set(product.id, product);
      return ok(res, { ids }, "Catalog imported");
    }
    const plan = planCatalogCsv(input, persistence ? await persistence.readCatalogCsvCandidates(input) : store.listProducts());
    assertCatalogCsvPermissions(plan, actor.permissions);
    const preview = catalogCsvPreview(plan, csv, actor.id, config.JWT_SECRET);
    if (!previewToken) return ok(res, preview, "CSV preview ready");
    validateCatalogCsvApply(preview, previewToken);
    const staging = new CommerceStore();
    staging.products = new Map(store.products);
    const ids = plan.operations.map(({ data, existing, variants }) => {
      const touched = new Set(variants.map(variant => variant.existing?.id));
      const entries = variants.map(variant => ({ ...variant.data, id: variant.existing?.id || crypto.randomUUID(), stock: variant.existing?.stock ?? 0, reserved: variant.existing?.reserved ?? 0 }));
      return staging.saveProduct({ ...data, status: existing?.status || "DRAFT", media: existing?.media ?? [],
        variants: [...entries, ...(existing?.variants.filter(variant => !touched.has(variant.id)) || [])],
      }, existing?.id).id;
    });
    store.products = staging.products;
    store.auditLogs.push({ id: crypto.randomUUID(), actor: actor.id, action: "catalog.csv_imported", resource: "catalog", products: ids, createdAt: new Date().toISOString() });
    return ok(res, { ids }, "Catalog imported");
  });
  const requireCatalogDb = () => {
    if (!persistence) throw new AppError(503, "DATABASE_REQUIRED", "Catalog operations require the product database.");
    return persistence.db;
  };
  const collectionsPath = "/api/v1/admin/collections";
  const hierarchyPath = "/api/v1/admin/category-hierarchy";
  app.get(hierarchyPath, auth, authorize("products:read"), limiter(30, 60_000, accountRateLimitKey), async (_req, res) =>
    ok(res, await listCatalogCategoryHierarchy(requireCatalogDb())),
  );
  app.post(hierarchyPath, auth, authorize("products:read", "products:create"), limiter(15, 60_000, accountRateLimitKey), validate(hierarchyCreate), async (req, res) =>
    ok(res, await createCatalogCategoryHierarchy(requireCatalogDb(), req.body, req.principal!.sub), "Category created", 201),
  );
  app.patch(`${hierarchyPath}/:id`, auth, authorize("products:read", "products:update"), limiter(15, 60_000, accountRateLimitKey), validate(hierarchyParams, "params"), validate(hierarchyUpdate), async (req, res) =>
    ok(res, await updateCatalogCategoryHierarchy(requireCatalogDb(), String(req.params.id), req.body, req.principal!.sub), "Category hierarchy saved"),
  );
  app.get(`${hierarchyPath}/:id/filters`, auth, authorize("products:read"), limiter(30, 60_000, accountRateLimitKey), validate(categoryFacetParams, "params"), async (req, res) =>
    ok(res, await readCategoryFacets(requireCatalogDb(), String(req.params.id))),
  );
  app.put(`${hierarchyPath}/:id/filters`, auth, authorize("products:read", "products:update"), limiter(15, 60_000, accountRateLimitKey), validate(categoryFacetParams, "params"), validate(categoryFacetSchema), async (req, res) =>
    ok(res, await saveCategoryFacets(requireCatalogDb(), String(req.params.id), req.body, req.principal!.sub), "Category filters saved"),
  );
  app.get(collectionsPath, auth, authorize("products:read"), limiter(30, 60_000, accountRateLimitKey), async (_req, res) =>
    ok(res, await collectionAdminList(requireCatalogDb())),
  );
  app.post(collectionsPath, auth, authorize("products:read", "products:create"), limiter(15, 60_000, accountRateLimitKey), validate(collectionCreateSchema), async (req, res) =>
    ok(res, await createManagedCollection(requireCatalogDb(), req.body, req.principal!.sub), "Collection saved", 201),
  );
  app.patch(`${collectionsPath}/bulk`, auth, authorize("products:read", "products:update"), limiter(15, 60_000, accountRateLimitKey), validate(collectionBulkSchema), async (req, res) =>
    ok(res, await bulkManagedCollections(requireCatalogDb(), req.body, req.principal!.sub), "Collections updated"),
  );
  app.put(`${collectionsPath}/:id`, auth, authorize("products:read", "products:update"), limiter(15, 60_000, accountRateLimitKey), validate(collectionIdParams, "params"), validate(collectionUpdateSchema), async (req, res) =>
    ok(res, await updateManagedCollection(requireCatalogDb(), String(req.params.id), req.body, req.principal!.sub), "Collection saved"),
  );
  app.delete(`${collectionsPath}/:id`, auth, authorize("products:read", "products:delete"), limiter(10, 60_000, accountRateLimitKey), validate(collectionIdParams, "params"), validate(collectionDeleteSchema), async (req, res) =>
    ok(res, await deleteManagedCollection(requireCatalogDb(), String(req.params.id), req.body, req.principal!.sub), "Collection removed"),
  );
  app.post("/api/v1/admin/products/:id/duplicate", auth, authorize("products:read", "products:create"), limiter(15, 60_000, accountRateLimitKey), validate(catalogProductParams, "params"), validate(catalogDuplicateRequest), async (req, res) => {
    const result = await duplicateCatalogProduct(requireCatalogDb(), String(req.params.id), req.body, req.principal!.sub);
    return ok(res, { id: result.id }, "Draft copy saved", result.created ? 201 : 200);
  });
  app.patch("/api/v1/admin/products/bulk-status", auth, authorize("products:read", "products:update"), limiter(15, 60_000, accountRateLimitKey), validate(catalogBulkStatusRequest), commerceApproval("BULK_PRODUCTS"), async (req, res) => {
    if (req.body.status === "ARCHIVED" && !req.principal!.permissions.some(permission => permission === "*" || permission === "products:delete")) {
      throw new AppError(403, "FORBIDDEN", "You do not have permission to archive products.");
    }
    const result = await bulkCatalogProductStatus(requireCatalogDb(), req.body, req.principal!.sub);
    for (const id of result.ids) store.products.delete(id);
    return ok(res, result, "Product status saved");
  });
  app.delete("/api/v1/admin/products/:id/permanent", auth, authorize("products:read", "products:delete"), limiter(10, 60_000, accountRateLimitKey), validate(catalogProductParams, "params"), validate(catalogDeleteRequest), async (req, res) => {
    const result = await deleteArchivedCatalogProduct(requireCatalogDb(), String(req.params.id), req.body, req.principal!.sub);
    store.products.delete(result.id);
    return ok(res, result, "Archived product removed");
  });
  app.delete("/api/v1/admin/products/:id/variants/:variantId", auth, authorize("products:read", "products:delete"), limiter(15, 60_000, accountRateLimitKey), validate(variantDeleteParams, "params"), validate(variantDeleteRequest), async (req, res) => {
    const productId = String(req.params.id);
    const result = await deleteUnusedVariant(requireCatalogDb(), productId, String(req.params.variantId), req.body.updatedAt, req.principal!.sub);
    store.products.delete(productId);
    return ok(res, result, "Inactive variant removed");
  });
  app.get("/api/v1/admin/products/media/library", auth, authorize("products:read"), limiter(30, 60_000, accountRateLimitKey), async (req, res) => {
    const search = String(req.query.q || "").trim().toLowerCase().slice(0, 120);
    const entries = persistence?.db ? await persistence.db.productMedia.findMany({
      where: { product: { deletedAt: null }, ...(search ? { OR: [{ alt: { contains: search } }, { product: { name: { contains: search } } }] } : {}) },
      orderBy: [{ product: { updatedAt: "desc" } }, { position: "asc" }, { id: "asc" }], take: 350,
      select: { url: true, alt: true, type: true, product: { select: { name: true } } },
    }) : store.listProducts().flatMap(product => product.media.map(media => ({ ...media, product: { name: product.name } })))
      .filter(media => `${media.alt} ${media.product.name}`.toLowerCase().includes(search));
    const seen = new Set<string>();
    return ok(res, entries.filter(item => {
      const key = `${item.type}:${item.url}`;
      if (seen.has(key) || !safeProductAsset(item.url, item.type as ProductAssetKind)) return false;
      seen.add(key);
      return true;
    }).slice(0, 60).map(({ url, alt, type, product }) => ({ url, alt, type, productName: product.name })));
  });
  app.get(
    "/api/v1/admin/products/:id",
    auth,
    authorize("products:read"),
    async (req, res) =>
      ok(
        res,
        adminProductDetailDto(persistence ? await persistence.readAdminProduct(String(req.params.id)) : store.getProduct(String(req.params.id))),
      ),
  );
  const customerReturnDto = (item: {
    id: string;
    orderId: string;
    reason: string;
    reasonCode?: string | null;
    reasonLabel?: string | null;
    notes?: string | null;
    status: string;
    createdAt: string | Date;
    updatedAt?: string | Date;
    reimbursement?: ReturnType<typeof customerReimbursement>;
    exchange?: ReturnType<typeof exchangeDto>;
    items?: Array<{
      id: string;
      variantId: string;
      name: string;
      sku: string;
      quantity: number;
      condition?: string | null;
    }>;
  }) => ({
    id: item.id,
    orderId: item.orderId,
    reason: item.reason,
    ...(item.reasonCode && item.reasonLabel ? { reasonCode: item.reasonCode, reasonLabel: item.reasonLabel } : {}),
    notes: item.notes || null,
    status: item.status,
    createdAt: item.createdAt,
    updatedAt: item.updatedAt || item.createdAt,
    reimbursement: item.reimbursement || null,
    ...(item.exchange ? { exchange: item.exchange } : {}),
    items: (item.items || []).map((entry) => ({
      id: entry.id,
      variantId: entry.variantId,
      name: entry.name,
      sku: entry.sku,
      quantity: entry.quantity,
      condition: entry.condition || null,
    })),
  });
  app.post(
    "/api/v1/admin/products",
    auth,
    authorize("products:create"),
    validate(productSchema),
    commerceApproval("CREATE_PRODUCT"),
    async (req, res) => {
      const variants = req.body.variants.map(
        (entry: Record<string, unknown>) => ({
          ...entry,
          id: String(entry.id || crypto.randomUUID()),
          active: entry.active !== false,
          reserved: 0,
        }),
      );
      if (
        req.body.status === "ACTIVE" &&
        !variants.some((variant: { active: boolean }) => variant.active)
      )
        throw new AppError(
          409,
          "ACTIVE_VARIANT_REQUIRED",
          "An active product must have at least one active variant",
        );
      const variantIds = new Set(variants.map((variant: { id: string }) => variant.id));
      const media = (req.body.media || [])
        .slice()
        .sort(
          (left: { position: number }, right: { position: number }) =>
            left.position - right.position,
        )
        .map((entry: Record<string, unknown>, position: number) => {
          if (entry.variantId && !variantIds.has(String(entry.variantId)))
            throw new AppError(
              400,
              "MEDIA_VARIANT_INVALID",
              "Product media can only be assigned to a variant in this product",
            );
          return {
            ...entry,
            id: String(entry.id || crypto.randomUUID()),
            position,
          };
        });
      const { expectedUpdatedAt: _expectedUpdatedAt, ...fields } = req.body;
      if (!persistence) validateProductRelationships(productRelationshipIds(fields.presentation), new Set(store.products.keys()));
      const product = store.saveProduct({ ...fields, media, variants });
      try {
        await persistence?.saveProduct(product, undefined, req.principal!.sub);
      } catch (error) {
        store.products.delete(product.id);
        throw error;
      }
      return ok(res, adminProductDetailDto(product), "Product created", 201);
    },
  );
  app.post(
    "/api/v1/admin/products/:id/media/upload",
    auth,
    authorize("products:update"),
    limiter(30, 60_000, accountRateLimitKey),
    mediaUploadReady,
    productImageUpload,
    async (req, res) => {
      const product = await refreshAdminProduct(String(req.params.id));
      if (!req.file)
        throw new AppError(400, "IMAGE_REQUIRED", "Choose an image to upload");
      if (product.media.length >= 30) throw new AppError(422, "PRODUCT_MEDIA_LIMIT", "A product can have up to 30 media items.");
      const variantId = String(req.body.variantId || "");
      if (
        variantId &&
        !product.variants.some((variant) => variant.id === variantId)
      )
        throw new AppError(
          400,
          "MEDIA_VARIANT_INVALID",
          "Product media can only be assigned to a variant in this product",
        );
      const colour = String(req.body.colour || "").trim() || undefined;
      validateMediaColour(product.variants, { type: "IMAGE", variantId, colour });
      const converted = await convertProductImage(
          req.file.buffer,
          mediaStorage,
        ),
        media = {
          id: crypto.randomUUID(),
          url: converted.url,
          alt:
            String(req.body.alt || product.name)
              .trim()
              .slice(0, 200) || product.name,
          type: "IMAGE" as const,
          position: Number.isFinite(Number(req.body.position))
            ? Math.max(
                0,
                Math.min(product.media.length, Math.trunc(Number(req.body.position))),
              )
            : product.media.length,
          colour,
          ...(variantId ? { variantId } : {}),
        };
      const orderedIds = product.media.map((item) => item.id);
      orderedIds.splice(media.position, 0, media.id);
      // Keep the objects if the publication result is ambiguous after a timeout.
      await persistence?.addProductMedia({
          id: media.id,
          productId: product.id,
          url: media.url,
          alt: media.alt,
          position: media.position,
          colour,
          variantId: media.variantId,
      }, orderedIds);
      product.media.splice(media.position, 0, media);
      product.media.forEach((item, position) => (item.position = position));
      product.updatedAt = new Date().toISOString();
      return ok(
        res,
        { media, ...converted },
        "Image converted to WebP and attached",
        201,
      );
    },
  );
  app.put(
    "/api/v1/admin/products/:id/media/order",
    auth,
    authorize("products:update"),
    validate(productMediaOrderSchema),
    async (req, res) => {
      const product = await refreshAdminProduct(String(req.params.id));
      const requested = req.body.mediaIds as string[];
      if (
        new Set(requested).size !== requested.length ||
        requested.length !== product.media.length ||
        requested.some(
          (id) => !product.media.some((candidate) => candidate.id === id),
        )
      )
        throw new AppError(
          400,
          "MEDIA_ORDER_INVALID",
          "Media ordering must contain every current media id exactly once",
        );
      await persistence?.reorderProductMedia(product.id, requested);
      const positions = new Map(requested.map((id, position) => [id, position]));
      product.media.sort(
        (left, right) => positions.get(left.id)! - positions.get(right.id)!,
      );
      product.media.forEach((item, position) => (item.position = position));
      product.updatedAt = new Date().toISOString();
      return ok(res, adminProductDetailDto(product).media, "Media reordered");
    },
  );
  app.patch(
    "/api/v1/admin/products/:id/media/:mediaId",
    auth,
    authorize("products:update"),
    validate(productMediaUpdateSchema),
    async (req, res) => {
      const product = await refreshAdminProduct(String(req.params.id));
      const media = product.media.find(
        (candidate) => candidate.id === String(req.params.mediaId),
      );
      if (!media)
        throw new AppError(404, "MEDIA_NOT_FOUND", "Product media not found");
      if (
        req.body.variantId &&
        !product.variants.some(
          (variant) => variant.id === String(req.body.variantId),
        )
      )
        throw new AppError(
          400,
          "MEDIA_VARIANT_INVALID",
          "Product media can only be assigned to a variant in this product",
        );
      if (req.body.colour && req.body.variantId === undefined) req.body.variantId = null;
      if (req.body.variantId && req.body.colour === undefined) req.body.colour = null;
      validateMediaColour(product.variants, { ...media, ...req.body });
      await persistence?.updateProductMedia(product.id, media.id, req.body);
      if (req.body.colour !== undefined) media.colour = req.body.colour ?? undefined;
      if (req.body.alt !== undefined) media.alt = req.body.alt;
      if (req.body.variantId === null) delete media.variantId;
      else if (req.body.variantId !== undefined)
        media.variantId = req.body.variantId;
      product.updatedAt = new Date().toISOString();
      return ok(res, media, "Media updated");
    },
  );
  app.delete(
    "/api/v1/admin/products/:id/media/:mediaId",
    auth,
    authorize("products:update"),
    async (req, res) => {
      const product = await refreshAdminProduct(String(req.params.id));
      const index = product.media.findIndex(
        (candidate) => candidate.id === String(req.params.mediaId),
      );
      if (index < 0)
        throw new AppError(404, "MEDIA_NOT_FOUND", "Product media not found");
      const media = product.media[index]!;
      await persistence?.deleteProductMedia(product.id, media.id);
      product.media.splice(index, 1);
      product.media.forEach((item, position) => (item.position = position));
      product.updatedAt = new Date().toISOString();
      await persistence?.reorderProductMedia(
        product.id,
        product.media.map((item) => item.id),
      );
      // Removing a reference must not delete bytes shared by another product,
      // campaign, settings alias, or a concurrent API instance.
      return ok(res, { id: media.id, deleted: true, assetRetained: Boolean(mediaStorage.ownedName(media.url)), assetRetentionPolicy: mediaRetentionPolicy }, "Media reference removed; published assets retained");
    },
  );
  app.put(
    "/api/v1/admin/products/:id",
    auth,
    authorize("products:update"),
    validate(productSchema),
    commerceApproval("UPDATE_PRODUCT"),
    async (req, res) => {
      const existing = await refreshAdminProduct(String(req.params.id));
      const { expectedUpdatedAt, ...fields } = req.body;
      if (expectedUpdatedAt && new Date(expectedUpdatedAt).getTime() !== new Date(existing.updatedAt).getTime())
        throw new AppError(409, "CATALOG_CHANGED", "This product changed. Reopen it before saving.");
      if (!persistence && fields.presentation) validateProductRelationships(productRelationshipIds(fields.presentation), new Set(store.products.keys()), existing.id);
      const usedVariantIds = new Set<string>();
      const variants = req.body.variants.map(
        (entry: Record<string, unknown>) => {
          const requestedId = entry.id ? String(entry.id) : undefined;
          const current = requestedId
            ? existing.variants.find((variant) => variant.id === requestedId)
            : existing.variants.find(
                (variant) =>
                  !usedVariantIds.has(variant.id) &&
                  variant.sku.toLowerCase() === String(entry.sku).toLowerCase(),
              );
          if (requestedId && !current)
            throw new AppError(
              400,
              "VARIANT_ID_INVALID",
              "A submitted variant id does not belong to this product",
            );
          const id = current?.id || crypto.randomUUID();
          if (usedVariantIds.has(id))
            throw new AppError(
              409,
              "DUPLICATE_VARIANT",
              "Each product variant can only be submitted once",
            );
          usedVariantIds.add(id);
          return {
            ...entry,
            id,
            active: entry.active !== false,
            stock: current?.stock ?? Number(entry.stock),
            reserved: current?.reserved ?? 0,
            barcode: entry.barcode === undefined ? current?.barcode : entry.barcode,
            dimensions: entry.dimensions === undefined ? current?.dimensions : entry.dimensions,
            unitCost: entry.unitCost === undefined ? current?.unitCost : entry.unitCost,
            lowStockAt: current?.lowStockAt,
            inventoryVersion: current?.inventoryVersion,
          };
        },
      );
      for (const variant of existing.variants) {
        if (!usedVariantIds.has(variant.id))
          variants.push({ ...variant, active: false });
      }
      if (
        req.body.status === "ACTIVE" &&
        !variants.some((variant: { active: boolean }) => variant.active)
      )
        throw new AppError(
          409,
          "ACTIVE_VARIANT_REQUIRED",
          "An active product must have at least one active variant",
        );
      const variantIds = new Set(
        variants.map((variant: { id: string }) => variant.id),
      );
      const media =
        req.body.media === undefined
          ? existing.media
          : req.body.media
              .slice()
              .sort(
                (left: { position: number }, right: { position: number }) =>
                  left.position - right.position,
              )
              .map((entry: Record<string, unknown>, position: number) => {
                if (
                  entry.id &&
                  !existing.media.some((candidate) => candidate.id === entry.id)
                )
                  throw new AppError(
                    400,
                    "MEDIA_ID_INVALID",
                    "A submitted media id does not belong to this product",
                  );
                if (entry.variantId && !variantIds.has(String(entry.variantId)))
                  throw new AppError(
                    400,
                    "MEDIA_VARIANT_INVALID",
                    "Product media can only be assigned to a variant in this product",
                  );
                return {
                  ...entry,
                  id: String(entry.id || crypto.randomUUID()),
                  position,
                };
              });
      const product = store.saveProduct(
        { ...fields,
          maxPerOrder: fields.maxPerOrder === undefined ? existing.maxPerOrder : fields.maxPerOrder,
          maxPerCustomer: fields.maxPerCustomer === undefined ? existing.maxPerCustomer : fields.maxPerCustomer,
          presentation: fields.presentation ?? existing.presentation, publishAt: fields.publishAt === undefined ? existing.publishAt : fields.publishAt, storefrontEnabled: fields.storefrontEnabled ?? existing.storefrontEnabled, media, variants },
        String(req.params.id),
      );
      try {
        await persistence?.saveProduct(product, existing.updatedAt, req.principal!.sub);
      } catch (error) {
        store.products.set(existing.id, existing);
        throw error;
      }
      return ok(res, adminProductDetailDto(persistence ? await persistence.refreshAdminProduct(store, product.id) : product), "Product updated");
    },
  );
  app.delete(
    "/api/v1/admin/products/:id",
    auth,
    authorize("products:delete"),
    async (req, res) => {
      const existing = await refreshAdminProduct(String(req.params.id));
      const product = store.deleteProduct(existing.id);
      try {
        await persistence?.archiveProduct(product.id);
      } catch (error) {
        store.products.set(existing.id, existing);
        throw error;
      }
      return ok(res, adminProductDetailDto(product), "Product archived");
    },
  );
  const cartKey = (req: express.Request, res: express.Response) => {
    if (req.principal) return `user:${req.principal.sub}`;
    const supplied = String(req.headers["x-cart-token"] || "");
    const token = /^[a-f0-9-]{36}$/.test(supplied)
      ? supplied
      : crypto.randomUUID();
    res.setHeader("x-cart-token", token);
    return `guest:${token}`;
  };
  app.get(
    "/api/v1/cart",
    optionalAuth,
    async (req, res) => {
      const key = cartKey(req, res),
        items = persistence ? (await persistence.readCartItems(key)).map(item => [item.variantId, item.quantity] as const) : [...(store.carts.get(key) || new Map<string, number>())],
        products = await readCatalog(), gstPolicy = await readCatalogTaxPolicy(req);
      return ok(
        res,
        items.flatMap(([variantId, quantity]) => {
          const product = products.find(candidate => isStorefrontProduct(candidate) && candidate.variants.some(variant => variant.id === variantId && variant.active));
          if (!product) return [];
          const visible = storefrontProductDto(product, gstPolicy);
          return [{
            product: visible,
            variant: visible.variants.find(variant => variant.id === variantId),
            variantId,
            quantity,
          }];
        }),
      );
    },
  );
  app.put(
    "/api/v1/cart/items",
    optionalAuth,
    validate(cartItemSchema),
    async (req, res) => {
      const key = cartKey(req, res);
      if (req.body.quantity === 0) {
        await persistence?.saveCartItem(key, req.body.variantId, 0);
        const items = store.carts.get(key) || new Map<string, number>();
        items.delete(req.body.variantId); store.carts.set(key, items);
        return ok(res, { variantId: req.body.variantId, quantity: 0 }, "Cart updated");
      }
      const product = persistence ? (await persistence.readProductsByVariantIds([req.body.variantId]))[0] : store.getVariant(req.body.variantId).product;
      const variant = product?.variants.find(item => item.id === req.body.variantId);
      if (!product || !variant) throw new AppError(404, "VARIANT_NOT_FOUND", "Product option not found");
      if (
        req.body.quantity > 0 &&
        (!isStorefrontProduct(product) || !variant.active)
      )
        throw new AppError(
          409,
          "PRODUCT_UNAVAILABLE",
          `${product.name} is no longer available`,
        );
      if (variant.inventoryTracked !== false && req.body.quantity > variant.stock - variant.reserved)
        throw new AppError(
          409,
          "INSUFFICIENT_STOCK",
          `Insufficient stock for ${variant.sku}`,
        );
      if (!persistence && (product.maxPerOrder || product.maxPerCustomer)) {
        const proposed = new Map(store.carts.get(key));
        proposed.set(req.body.variantId, req.body.quantity);
        checkMemoryLimits([product], [...proposed].map(([variantId, quantity]) => ({ variantId, quantity })),
          id => store.getVariant(id).product.id, { userId: req.principal?.sub, email: req.principal && store.users.get(req.principal.sub)?.email }, store.orders.values());
      }
      await persistence?.saveCartItem(
        key,
        req.body.variantId,
        req.body.quantity,
      );
      // Publish only committed writes, and merge against the latest snapshot so
      // overlapping writes to different options do not replace one another.
      const items = store.carts.get(key) || new Map<string, number>();
      items.set(req.body.variantId, req.body.quantity);
      store.carts.set(key, items);
      return ok(
        res,
        { variantId: req.body.variantId, quantity: req.body.quantity },
        "Cart updated",
      );
    },
  );
  app.get("/api/v1/cart/workspace", optionalAuth, async (req, res) => {
    if (!persistence?.db) return ok(res, { note: "", savedItems: [] });
    return ok(res, await readCartWorkspace(persistence.db, cartKey(req, res)));
  });
  app.put("/api/v1/cart/workspace", optionalAuth, limiter(30, 60_000), validate(cartPreferencesRequest), async (req, res) => {
    if (!persistence?.db) throw new AppError(503, "DATABASE_REQUIRED", "Saving a bag note requires the store database.");
    return ok(res, await saveCartNote(persistence.db, cartKey(req, res), req.body.note));
  });
  app.post("/api/v1/cart/workspace/line", optionalAuth, limiter(40, 60_000), validate(cartLineAction), async (req, res) => {
    if (!persistence?.db) throw new AppError(503, "DATABASE_REQUIRED", "Updating a saved bag requires the store database.");
    const key = cartKey(req, res);
    await changeCartLine(persistence.db, key, req.body);
    return ok(res, await readCartWorkspace(persistence.db, key));
  });
  app.get("/api/v1/wishlist", auth, async (req, res) => {
    const ids = persistence ? await persistence.readWishlistProductIds(req.principal!.sub) : [...(store.wishlists.get(req.principal!.sub) || new Set<string>())];
    const products = persistence ? await persistence.readStorefrontProducts(ids) : ids.flatMap(id => { const product = store.products.get(id); return product ? [product] : []; });
    const gstPolicy = await readCatalogTaxPolicy(req);
    return ok(res, products.filter(product => isStorefrontProduct(product) && product.variants.some(variant => variant.active)).map(product => storefrontProductDto(product, gstPolicy)));
  });
  app.put("/api/v1/wishlist/:productId", auth, async (req, res) => {
    const id = String(req.params.productId);
    const product = persistence ? await persistence.readStorefrontProduct(id) : store.getProduct(id);
    if (!product || product.id !== id || !isStorefrontProduct(product) || !product.variants.some(variant => variant.active)) throw new AppError(404, "PRODUCT_NOT_FOUND", "Product not found");
    await persistence?.saveWishlist(req.principal!.sub, id, true);
    const list = store.wishlists.get(req.principal!.sub) || new Set<string>();
    list.add(id);
    store.wishlists.set(req.principal!.sub, list);
    return ok(res, { productId: id, saved: true }, "Saved to wishlist");
  });
  app.delete("/api/v1/wishlist/:productId", auth, async (req, res) => {
    const id = String(req.params.productId);
    await persistence?.saveWishlist(req.principal!.sub, id, false);
    store.wishlists.get(req.principal!.sub)?.delete(id);
    return ok(res, { productId: id, saved: false }, "Removed from wishlist");
  });
  app.post("/api/v1/wishlist/share", auth, limiter(8, 60_000, accountRateLimitKey), async (req, res) => {
    if (!persistence?.db) throw new AppError(503, "DATABASE_REQUIRED", "Wishlist sharing requires the store database.");
    return ok(res, await publishWishlistShare(persistence.db, req.principal!.sub), "Share link created", 201);
  });
  app.post("/api/v1/wishlist/:productId/move-to-cart", auth, limiter(20, 60_000, accountRateLimitKey), validate(wishlistMoveRequest), async (req, res) => {
    if (!persistence?.db) throw new AppError(503, "DATABASE_REQUIRED", "Moving wishlist items requires the store database.");
    return ok(res, await moveWishlistToCart(persistence.db, req.principal!.sub, String(req.params.productId), req.body.variantId), "Moved to bag");
  });
  app.delete("/api/v1/wishlist/share-link/current", auth, async (req, res) => {
    await persistence?.db.wishlistShare.deleteMany({ where: { userId: req.principal!.sub } });
    return ok(res, { revoked: true });
  });
  app.get("/api/v1/storefront/wishlist", limiter(25, 60_000), async (req, res) => {
    res.setHeader("Cache-Control", "private, no-store");
    const token = req.get("x-wishlist-share") ?? "";
    if (!persistence?.db) throw new AppError(404, "WISHLIST_NOT_FOUND", "Shared wishlist not found.");
    const ids = await readSharedWishlist(persistence.db, token);
    const products = ids.length ? await persistence.readStorefrontProducts(ids) : [];
    const gstPolicy = await readCatalogTaxPolicy(req);
    return ok(res, products.filter(product => isStorefrontProduct(product) && product.variants.some(variant => variant.active)).map(product => storefrontProductDto(product, gstPolicy)));
  });
  const readCheckoutCatalog = async (lines: Array<{ variantId: string; quantity: number }>) => {
    if (!persistence) return store;
    const catalog = new CommerceStore();
    for (const product of await persistence.readProductsByVariantIds(lines.map(line => line.variantId))) catalog.products.set(product.id, product);
    return catalog;
  };
  const couponCartLines = (input: Array<{ variantId: string; quantity: number }>, catalog = store) => {
    const quantities = new Map<string, number>();
    for (const line of input) quantities.set(line.variantId, (quantities.get(line.variantId) || 0) + line.quantity);
    if ([...quantities.values()].some(quantity => quantity > 100_000))
      throw new AppError(422, "VARIANT_QUANTITY_LIMIT", "A single product option cannot exceed 100000 units");
    return input.map(line => {
      const { product, variant } = catalog.getVariant(line.variantId);
      if (!isStorefrontProduct(product) || !variant.active)
        throw new AppError(409, "PRODUCT_UNAVAILABLE", `${product.name} is no longer available`);
      if (variant.inventoryTracked !== false && variant.stock - variant.reserved < quantities.get(variant.id)!)
        throw new AppError(409, "INSUFFICIENT_STOCK", `Insufficient stock for ${variant.sku}`);
      return { productId: product.id, unitPrice: variant.price, quantity: line.quantity };
    });
  };
  const memoryCouponUseCount = (code: string, userId: string) => [...store.orders.values()]
    .filter(order => order.userId === userId && order.couponCode === code).length;
  const assertMemoryCouponCustomer = (coupon: StoredCoupon, userId?: string) => {
    const user = userId ? store.users.get(userId) : undefined;
    assertCouponCustomer(coupon, user?.role === "CUSTOMER" && !user.disabledAt ? {
      id: user.id, tags: user.tags || [], hasOrder: Boolean(coupon.firstOrderOnly && [...store.orders.values()].some(order => order.userId === user.id)),
    } : undefined);
  };
  const assertAccountCouponAvailable = async (coupon: StoredCoupon, userId?: string) => {
    if (persistence) await assertPersistedCouponCustomer(persistence.db, coupon, userId);
    else assertMemoryCouponCustomer(coupon, userId);
    if (!userId) return;
    const usage = persistence
      ? await persistence.couponUsageForUser(coupon.code, userId)
      : { used: memoryCouponUseCount(coupon.code, userId), limit: coupon.perUserLimit };
    if (usage && usage.used >= usage.limit)
      throw new AppError(422, "COUPON_USER_LIMIT_REACHED", "You have already used this coupon");
  };
  app.post("/api/v1/coupons/available", optionalAuth, limiter(30, 60_000),
    validate(couponValidationSchema.omit({ code: true })), async (req, res) => {
      const userId = req.principal?.role === "CUSTOMER" ? req.principal.sub : undefined;
      const [catalog, coupons, market] = await Promise.all([
        readCheckoutCatalog(req.body.lines), persistence ? persistence.readCoupons() : [...store.coupons.values()], marketRules(req),
      ]);
      const lines = couponCartLines(req.body.lines, catalog);
      const now = Date.now();
      // Private account offers and individually issued bulk codes remain manual-entry only.
      const active = coupons.filter(c => c.enabled && c.startsAt <= now && c.endsAt >= now &&
        (c.usageLimit === undefined || c.used < c.usageLimit) && market.couponAllowed(c.code) &&
        !c.customerIds?.length && !c.customerTags?.length && !/-[A-F0-9]{16}$/.test(c.code));
      const usage = userId && persistence && active.length ? await persistence.db.coupon.findMany({
        where: { code: { in: active.map(c => c.code) } },
        select: { code: true, _count: { select: { orders: { where: { userId } } } } },
      }) : [];
      const counts = new Map(usage.map(row => [row.code, row._count.orders]));
      const hasOrder = userId && active.some(c => c.firstOrderOnly) && (persistence
        ? Boolean(await persistence.db.order.findFirst({ where: { userId }, select: { id: true } }))
        : [...store.orders.values()].some(order => order.userId === userId));
      const offers = [];
      for (const c of active) {
        const used = userId ? (persistence ? counts.get(c.code) ?? 0 : memoryCouponUseCount(c.code, userId)) : 0;
        const accountRemaining = userId ? Math.max(0, c.perUserLimit - used) : null;
        let reason = accountRemaining === 0 ? "Your account has reached its limit." :
          c.firstOrderOnly && !userId ? "Sign in to use this first-order coupon." :
          c.firstOrderOnly && hasOrder ? "Only available on your first order." : "";
        let savings = 0;
        if (!reason) {
          try {
            savings = (await evaluateCoupon(persistence?.db, c, lines)).discount;
          } catch (error) {
            if (!(error instanceof AppError) || error.status !== 422) throw error;
            reason = error.message;
          }
        }
        offers.push({ code: c.code, type: c.type, value: c.value, minimumSpend: c.minimumSpend,
          minimumQuantity: c.minimumQuantity, maximumDiscount: c.maximumDiscount, endsAt: c.endsAt,
          buyQuantity: c.buyQuantity, rewardQuantity: c.rewardQuantity, firstOrderOnly: c.firstOrderOnly,
          usageLimit: c.usageLimit, remaining: c.usageLimit === undefined ? null : c.usageLimit - c.used,
          perUserLimit: c.perUserLimit, accountRemaining, reason, savings });
      }
      return ok(res, offers.sort((a, b) => Number(Boolean(a.reason)) - Number(Boolean(b.reason)) || b.savings - a.savings));
    });
  app.post("/api/v1/coupons/validate", optionalAuth, validate(couponValidationSchema), async (req, res) => {
    const code = String(req.body?.code || "").toUpperCase();
    const lines = couponCartLines(req.body.lines, await readCheckoutCatalog(req.body.lines));
    if (checkoutMarketEnabled) await assertLocalMarketOrder(persistence!.db, "IN", lines.map(line => line.productId), code);
    const coupon = await readCoupon(code);
    const benefit = await evaluateCoupon(persistence?.db, coupon, lines);
    if (coupon) await assertAccountCouponAvailable(coupon, req.principal?.sub);
    const { lineDiscounts: _internal, ...publicBenefit } = benefit;
    return ok(
      res,
      { code, ...publicBenefit },
      "Coupon applied",
    );
  });
  app.get("/api/v1/admin/automatic-discounts", auth, authorize("marketing:update"), async (_req, res) =>
    ok(res, await readAutomaticDiscounts(persistence?.db)));
  app.put("/api/v1/admin/automatic-discounts", auth, authorize("marketing:update"), limiter(15, 60_000, accountRateLimitKey), validate(automaticDiscountSettings), commerceApproval("AUTOMATIC_OFFERS"),
    async (req, res) => {
      if (!persistence?.db) throw new AppError(503, "DATABASE_REQUIRED", "Automatic offers require the store database.");
      return ok(res, await publishAutomaticDiscounts(persistence.db, req.principal!.sub, req.body), "Automatic offers saved.");
    });
  app.put(
    "/api/v1/admin/coupons",
    auth,
    authorize("marketing:update"),
    validate(couponSchema),
    commerceApproval("COUPON"),
    async (req, res) => {
      const existing = await readCoupon(req.body.code);
      const createOnly = req.headers["if-none-match"] === "*";
      if (createOnly && !persistence && existing)
        throw new AppError(409, "COUPON_EXISTS", "This coupon code already exists. Choose another code or edit the existing coupon.");
      const coupon = {
        ...req.body,
        productIds: req.body.appliesTo === "SELECTED_PRODUCTS" ? req.body.productIds : [],
        collectionIds: req.body.appliesTo === "SELECTED_COLLECTIONS" ? req.body.collectionIds : [],
        startsAt: req.body.startsAt.getTime(),
        endsAt: req.body.endsAt.getTime(),
        used: existing?.used || 0,
      };
      if (persistence) await persistence.saveCoupon(coupon, createOnly, req.principal!.sub, res.locals.approvedCouponRevision);
      else {
        if (coupon.appliesTo === "SELECTED_COLLECTIONS") throw new AppError(503, "DATABASE_REQUIRED", "Collection coupons require the catalog database.");
        if (coupon.productIds.some((id: string) => !store.products.has(id)))
          throw new AppError(400, "COUPON_PRODUCT_NOT_FOUND", "One or more selected products no longer exist");
        if (coupon.customerIds.some((id: string) => store.users.get(id)?.role !== "CUSTOMER" || store.users.get(id)?.disabledAt))
          throw new AppError(400, "COUPON_CUSTOMER_NOT_FOUND", "One or more selected customer accounts are unavailable.");
      }
      store.coupons.set(coupon.code, coupon);
      store.auditLogs.unshift({ id: crypto.randomUUID(), action: "coupon.saved", resource: "Coupon", resourceId: coupon.code, actorId: req.principal!.sub, createdAt: new Date().toISOString() });
      return ok(res, coupon, "Coupon saved");
    },
  );
  app.post("/api/v1/admin/coupons/bulk", auth, authorize("marketing:update"), limiter(6, 60_000, accountRateLimitKey), validate(bulkCouponSchema), commerceApproval("COUPON_BATCH"), async (req, res) => {
    if (!persistence) throw new AppError(503, "DATABASE_REQUIRED", "Coupon batches require the catalog database.");
    const result = await issueCouponBatch(persistence.db, req.body, req.principal!.sub);
    return ok(res, result, "Coupon batch issued", result.replayed ? 200 : 201);
  });
  app.delete(
    "/api/v1/admin/coupons/:code",
    auth,
    authorize("marketing:update"),
    async (req, res) => {
      const code = String(req.params.code || "").trim().toUpperCase();
      const coupon = await readCoupon(code);
      if (!coupon) throw new AppError(404, "COUPON_NOT_FOUND", "Coupon not found");
      await persistence?.archiveCoupon(code);
      const archived = { ...coupon, enabled: false };
      store.coupons.set(code, archived);
      store.auditLogs.unshift({ id: crypto.randomUUID(), action: "coupon.archived", resource: "Coupon", resourceId: code, actorId: req.principal!.sub, createdAt: new Date().toISOString() });
      return ok(res, archived, "Coupon archived");
    },
  );
  const fixtureCheckout = (request: express.Request) => localCheckoutOption(request, persistence?.db, config.NODE_ENV, config.DATABASE_URL);
  const localBackorderBuyer = (request: express.Request) => {
    if (!persistence?.db || !localCheckoutRequest(config.NODE_ENV, config.DATABASE_URL, request) || request.principal?.role !== "CUSTOMER")
      throw new AppError(404, "RETAIL_BACKORDER_NOT_FOUND", "The local backorder is unavailable.");
    return request.principal.sub;
  };
  const checkBackorderPayment = (provider: string) => {
    if (!backorderMethodAllowed(provider)) throw new AppError(422, "BACKORDER_PAYMENT_REQUIRED", "Choose COD, manual bank transfer or a test payment method for this local backorder.");
  };
  const calculateCheckoutQuote = async (
    input: {
      lines: Array<{ variantId: string; quantity: number }>;
      contact?: { email?: string };
      postalCode: string;
      couponCode?: string;
      giftCardId?: string;
      paymentProvider: string;
      shippingService?: string;
      gstin?: string;
      shippingAddress?: { country?: string; state?: string; city?: string };
      billingAddress?: { state?: string };
    },
    deliverySettings: StorefrontConfig,
    userId?: string,
    manualOrder = false,
    hostname = "localhost",
    fixture: Awaited<ReturnType<typeof fixtureCheckout>> = null,
  ) => {
    // Keep a request-local catalog/inventory ledger in durable mode. A fresh
    // read must not overwrite an admin save or another checkout's shared map.
    const inventory = await readCheckoutCatalog(input.lines);
    const buyer = { userId, email: userId ? store.users.get(userId)?.email : input.contact?.email };
    const productOf = (id: string) => inventory.getVariant(id).product.id;
    if (persistence) await checkLimits(persistence.db, [...inventory.products.values()], input.lines, productOf, buyer);
    else checkMemoryLimits([...inventory.products.values()], input.lines, productOf, buyer, store.orders.values());
    const gstConfig = await loadGst(persistence?.db, hostname);
    const exemption = gstConfig.policy.enabled ? await loadGstExemption(persistence?.db, userId) : undefined;
    const isCod = input.paymentProvider.toLowerCase() === "cod";
    const isGift = input.paymentProvider.toLowerCase() === "gift_card";
    if (isGift && (!input.giftCardId || manualOrder)) throw new AppError(422, "GIFT_CARD_REQUIRED", "Choose the gift card that will pay for this order.");
    if (!isGift && input.giftCardId) throw new AppError(422, "GIFT_CARD_PAYMENT_REQUIRED", "Choose gift card payment to apply a card.");
    if (isCod && !deliverySettings.codEnabled)
      throw new AppError(409, "COD_DISABLED", "Cash on delivery is currently unavailable. Choose an available online payment method.");
    const isManualBank = input.paymentProvider.toLowerCase() === "manual_bank";
    if (isManualBank && (!localPaymentsAllowed(config.NODE_ENV, config.DATABASE_URL) || !persistence?.db || !deliverySettings.manualBankTransferEnabled || !deliverySettings.manualBankInstructions))
      throw new AppError(409, "MANUAL_BANK_UNAVAILABLE", "Manual bank transfer is currently unavailable.");
    const simulated = assertFixtureChoice(input.paymentProvider, fixture);
    const paymentProvider = isCod || isManualBank || isGift || simulated ? null : resolvePaymentProvider(input.paymentProvider);
    const testAdapter = config.NODE_ENV === "test" && paymentProvider === developmentPayments;
    if (paymentProvider && !manualOrder && !testAdapter && (deliverySettings.onlineGateway === "off" ||
        normalizeProvider(input.paymentProvider) !== deliverySettings.onlineGateway ||
        (deliverySettings.onlineGateway === "razorpay" && !(paymentProvider instanceof RazorpayPaymentProvider))))
      throw new AppError(409, "GATEWAY_CHANGED", "Online payment options have changed. Refresh checkout and choose an available method.");
    const codFee = isCod && !manualOrder ? deliverySettings.codFee : 0;
    const onlineOfferEligible = paymentProvider instanceof CashfreePaymentProvider || paymentProvider instanceof RazorpayPaymentProvider;
    const quantities = new Map<string, number>();
    for (const line of input.lines)
      quantities.set(
        line.variantId,
        (quantities.get(line.variantId) || 0) + line.quantity,
      );
    if ([...quantities.values()].some((quantity) => quantity > 100_000))
      throw new AppError(
        422,
        "VARIANT_QUANTITY_LIMIT",
        "A single product option cannot exceed 100000 units",
      );

    let subtotal = 0,
      tax = 0,
      weight = 0;
    const lines = input.lines.map((line) => {
      const { product, variant } = inventory.getVariant(line.variantId);
      if ((manualOrder ? product.status !== "ACTIVE" : !isStorefrontProduct(product)) || !variant.active)
        throw new AppError(
          409,
          "PRODUCT_UNAVAILABLE",
          `${product.name} is no longer available`,
        );
      if (
        variant.inventoryTracked !== false && variant.stock - variant.reserved <
        (quantities.get(variant.id) || line.quantity)
      )
        throw new AppError(
          409,
          "INSUFFICIENT_STOCK",
          `Insufficient stock for ${variant.sku}`,
        );
      const lineTax =
        (variant.price * line.quantity * product.taxRate) / 100;
      subtotal += variant.price * line.quantity;
      tax += lineTax;
      weight += variant.weightGrams * line.quantity;
      return {
        variantId: variant.id,
        name: product.name,
        sku: variant.sku,
        quantity: line.quantity,
        unitPrice: variant.price,
        tax: lineTax,
        ...(variant.inventoryTracked === false && { inventoryTracked: false }),
      };
    });

    const shippingProvider = resolveShippingProvider(undefined, deliverySettings);
    const rateInput = {
      origin: shippingProvider.origin,
      destination: input.postalCode,
      weightGrams: weight,
      cod: input.paymentProvider.toLowerCase() === "cod",
    };
    const providerRates = await (shippingProvider.provider instanceof ManualShippingProvider
      ? shippingProvider.provider.rates({ ...rateInput, ...input.shippingAddress, subtotal, lines: input.lines.map(({ variantId, quantity }) => {
        const { product, variant } = inventory.getVariant(variantId);
        return { productId: product.id, variantId, quantity, weightGrams: variant.weightGrams,
          packageLengthMm: variant.dimensions?.lengthMm, packageWidthMm: variant.dimensions?.widthMm, packageHeightMm: variant.dimensions?.heightMm };
      }) }) : shippingProvider.provider.rates(rateInput));
    if (!providerRates.length)
      throw new AppError(
        422,
        "PINCODE_NOT_SERVICEABLE",
        "No delivery service is available for this PIN code",
      );
    const selectedRate = input.shippingService
      ? providerRates.find((rate) => rate.service === input.shippingService)
      : providerRates.find(rate => rate.fulfillment !== "PICKUP") || providerRates[0];
    if (!selectedRate)
      throw new AppError(
        422,
        "SHIPPING_SERVICE_UNAVAILABLE",
        "The selected delivery service is no longer available",
      );

    if (checkoutMarketEnabled) {
      const country = input.shippingAddress?.country?.toUpperCase() || "IN";
      if (country !== "IN") throw new AppError(422, "DELIVERY_COUNTRY_NOT_SUPPORTED", "Delivery is available within India.");
      await assertLocalMarketOrder(persistence!.db, country, lines.map(line => inventory.getVariant(line.variantId).product.id), input.couponCode);
    }
    const coupon = input.couponCode
        ? await readCoupon(input.couponCode.trim().toUpperCase())
        : undefined;
    const benefit = input.couponCode ? await evaluateCoupon(persistence?.db, coupon, couponCartLines(input.lines, inventory)) : undefined;
    if (coupon) await assertAccountCouponAvailable(coupon, userId);
    const catalogDiscountLines = lines.map(line => ({ productId: inventory.getVariant(line.variantId).product.id, unitPrice: line.unitPrice, quantity: line.quantity }));
    if (gstConfig.policy.enabled && new Set(lines.map(line => line.variantId)).size !== lines.length)
      throw new AppError(422, "DUPLICATE_VARIANT", "Combine quantities for each item before requesting a GST quote.");
    const gstLines = gstConfig.policy.enabled ? lines.map(line => ({ ...line, product: inventory.getVariant(line.variantId).product })) : [];
    const automaticForRate = (rate: typeof selectedRate) => manualOrder ? Promise.resolve(null)
      : selectAutomaticDiscount(persistence?.db, catalogDiscountLines, benefit, rate.eligibleForFreeDelivery !== false && !freeDeliveryQualifies(deliverySettings, subtotal) ? rate.amount.amount : 0);
    const automaticDiscount = await automaticForRate(selectedRate);
    const automaticShippingBasis = selectedRate.eligibleForFreeDelivery !== false && !freeDeliveryQualifies(deliverySettings, subtotal) ? selectedRate.amount.amount : 0;
    const canCombineOnlineOffer = onlineOfferEligible && coupon?.combinesWithOnlineOffer !== false && automaticDiscount?.combinesWithOnline !== false;
    const couponDiscount = benefit?.discount || 0,
      merchandiseDiscount = couponDiscount + (automaticDiscount?.discount || 0),
      freeShipping =
        benefit?.freeShipping || automaticDiscount?.freeShipping ||
        freeDeliveryQualifies(deliverySettings, subtotal),
      shippingAmount = freeShipping && selectedRate.eligibleForFreeDelivery !== false ? 0 : selectedRate.amount.amount,
      legacyTax = Math.round(tax * 100) / 100;
    const taxableTotals = (rate: typeof selectedRate, shipping: number, merchandise: number, combinesOnline: boolean, automatic: typeof automaticDiscount) => {
      const merchandiseDiscounts = gstLines.map((_, index) => (benefit?.lineDiscounts[index] ?? 0) + (automatic?.lineDiscounts?.[index] ?? 0));
      const buildGst = (discount: number) => applyCheckoutTax(gstConfig, deliverySettings, {
        lines: gstLines, discount, merchandiseDiscounts, shipping, codFee, country: input.shippingAddress?.country, state: input.shippingAddress?.state,
        pickup: rate.fulfillment === "PICKUP", gstin: input.gstin, billingState: input.billingAddress?.state, exemption,
      });
      let onlineDiscount = onlinePaymentDiscount(deliverySettings, combinesOnline, subtotal, merchandise, shipping + legacyTax);
      let discount = Math.round((merchandise + onlineDiscount) * 100) / 100;
      let gst = buildGst(discount);
      if (gst && onlineDiscount && subtotal + gst.addedTaxMinor / 100 + shipping + codFee - discount < 1) {
        // The online minimum applies after collecting destination GST. Reducing
        // the offer by the shortfall is conservative because tax can only rise.
        const shortfall = Math.max(1, Math.ceil((1 - (subtotal + gst.addedTaxMinor / 100 + shipping + codFee - discount)) * 100));
        onlineDiscount = Math.max(0, Math.round(onlineDiscount * 100 - shortfall) / 100);
        discount = Math.round((merchandise + onlineDiscount) * 100) / 100;
        gst = buildGst(discount);
      }
      const tax = gst ? gst.addedTaxMinor / 100 : legacyTax;
      return { gst, tax, onlineDiscount, discount, total: Math.round((subtotal + tax + shipping + codFee - discount) * 100) / 100 };
    };
    const { gst, tax: roundedTax, onlineDiscount, discount, total } = taxableTotals(selectedRate, shippingAmount, merchandiseDiscount, canCombineOnlineOffer, automaticDiscount);
    if (gst) lines.forEach((line, index) => { line.tax = gst.lines[index]!.addedTaxMinor / 100; });
    const rates = await Promise.all(providerRates.map(async (rate) => {
        const automatic = rate.service === selectedRate.service ? automaticDiscount : await automaticForRate(rate);
        const shipping = (benefit?.freeShipping || automatic?.freeShipping || freeDeliveryQualifies(deliverySettings, subtotal)) && rate.eligibleForFreeDelivery !== false ? 0 : rate.amount.amount;
        const merchandise = couponDiscount + (automatic?.discount ?? 0);
        const rateTotal = rate.service === selectedRate.service ? total
          : taxableTotals(rate, shipping, merchandise, onlineOfferEligible && coupon?.combinesWithOnlineOffer !== false && automatic?.combinesWithOnline !== false, automatic).total;
        return {
          service: rate.service,
          label: rate.label,
          etaDays: rate.etaDays,
          etaMinDays: rate.etaMinDays,
          ...deliveryRateExtras(rate),
          baseAmount: rate.amount.amount,
          shipping,
          currency: rate.amount.currency,
          total: rateTotal,
        };
      }));
    if (paymentProvider instanceof CashfreePaymentProvider && total < 1)
      throw new AppError(422, "ORDER_TOTAL_TOO_LOW", "Online payment requires at least ₹1 payable. Remove the coupon or contact the store.");
    if (isManualBank && total <= 0) throw new AppError(422, "ORDER_TOTAL_TOO_LOW", "Bank transfer requires a positive balance.");
    const giftCard = isGift ? await quoteGiftCard(giftDb(), userId, input.giftCardId, total) : null;
    return {
      inventory,
      lines,
      weightGrams: weight,
      coupon,
      provider: shippingProvider.name,
      rates,
      selectedShipping: {
        service: selectedRate.service,
        label: selectedRate.label,
        etaDays: selectedRate.etaDays,
        etaMinDays: selectedRate.etaMinDays,
        ...deliveryRateExtras(selectedRate),
        quotedAmount: selectedRate.amount.amount,
        chargedAmount: shippingAmount,
        currency: selectedRate.amount.currency,
      },
      subtotal,
      tax: roundedTax,
      gst,
      orderPrefix: gstConfig.policy.orderPrefix,
      discount,
      couponDiscount,
      automaticDiscount,
      automaticShippingBasis,
      giftCard,
      onlinePaymentDiscount: onlineDiscount,
      onlinePaymentOffer: onlineDiscount > 0 ? { type: deliverySettings.onlinePaymentDiscountType, value: deliverySettings.onlinePaymentDiscountValue } : null,
      shipping: shippingAmount,
      codFee,
      total,
      currency: selectedRate.amount.currency,
      freeShipping: shippingAmount === 0,
    };
  };
  const drafts = new DraftOrders(persistence?.db, entry => store.auditLogs.unshift(entry));
  const draftAccess = authorize("orders:read", "orders:create");
  const quotedDraft = async (req: express.Request, draft: Awaited<ReturnType<DraftOrders["get"]>>) => {
    requireCurrentDraftOrder(draft, req.body.revision);
    const input = draftCheckout(draft.payload!);
    const storefront = await readStorefront(requestHostname(req));
    if (!storefront.manualDeliveryEnabled) throw new AppError(422, "DRAFT_MANUAL_DELIVERY_REQUIRED", "Enable manual delivery before creating a COD order from this draft.");
    const quote = await calculateCheckoutQuote({ ...input, shippingService: storefront.configuredDelivery?.services.length ? undefined : "MANUAL" }, storefront, undefined, true, requestHostname(req));
    const review = {
      lines: quote.lines,
      gst: publicGstQuote(quote.gst),
      subtotal: quote.subtotal, tax: quote.tax, discount: quote.discount, shipping: quote.shipping, total: quote.total,
      currency: quote.currency, delivery: quote.selectedShipping, returnRequestWindowDays: storefront.returnRequestWindowDays,
      couponFreeShipping: quote.coupon?.type === "FREE_SHIPPING",
    };
    return { draft, storefront, quote, input, review, fingerprint: draftOrderFingerprint(draft, { ...review, gstRevision: quote.gst?.configRevision, orderPrefix: quote.orderPrefix }) };
  };
  app.get("/api/v1/admin/draft-orders", auth, draftAccess, validate(draftOrderListSchema, "query"), async (req, res) =>
    ok(res, await drafts.list(req.query as never)),
  );
  app.post("/api/v1/admin/draft-orders", auth, draftAccess, limiter(30, 60_000, accountRateLimitKey), validate(draftOrderPayload), async (req, res) =>
    ok(res, await drafts.create(req.body, req.principal!.sub), "Draft created", 201),
  );
  app.post("/api/v1/admin/orders/:id/draft-copy", auth, draftAccess, limiter(20, 60_000, accountRateLimitKey), async (req, res) => {
    const order = await readAdminOrder(String(req.params.id));
    if (order.invoiceSnapshot?.redacted) throw new AppError(409, "ORDER_DETAILS_REDACTED", "A draft cannot be copied from a redacted order.");
    const inventory = await readCheckoutCatalog(order.lines);
    const variants = new Set(inventory.listProducts().filter(product => product.status === "ACTIVE")
      .flatMap(product => product.variants.filter(variant => variant.active).map(variant => variant.id)));
    const lines = new Map<string, number>();
    for (const line of order.lines) if (variants.has(line.variantId)) {
      lines.set(line.variantId, (lines.get(line.variantId) ?? 0) + line.quantity);
    }
    const payload = draftOrderPayload.parse({
      lines: [...lines].slice(0, 100).map(([variantId, quantity]) => ({ variantId, quantity: Math.min(quantity, 20) })),
      contact: { name: "", email: "", phone: "" },
      shippingAddress: { line1: "", city: "", state: "", country: "IN" }, postalCode: "",
    });
    const draft = await drafts.create(payload, req.principal!.sub);
    return ok(res, draft, "Draft copied. Enter buyer and delivery details before finalization.", 201);
  });
  app.get("/api/v1/admin/draft-orders/:id", auth, draftAccess, async (req, res) =>
    ok(res, await drafts.get(readDraftOrderId(req.params.id))),
  );
  app.put("/api/v1/admin/draft-orders/:id", auth, draftAccess, validate(saveDraftOrderSchema), async (req, res) =>
    ok(res, await drafts.update(readDraftOrderId(req.params.id), req.body.revision, req.principal!.sub, req.body.payload), "Draft saved"),
  );
  app.patch("/api/v1/admin/draft-orders/:id/discard", auth, draftAccess, validate(draftOrderRevisionSchema), async (req, res) =>
    ok(res, await drafts.update(readDraftOrderId(req.params.id), req.body.revision, req.principal!.sub), "Draft discarded"),
  );
  app.post("/api/v1/admin/draft-orders/:id/quote", auth, draftAccess, limiter(30, 60_000, accountRateLimitKey), validate(draftOrderRevisionSchema), async (req, res) => {
    const { fingerprint, review } = await quotedDraft(req, await drafts.get(readDraftOrderId(req.params.id)));
    return ok(res, { ...review, fingerprint }, "Draft quote calculated");
  });
  app.post("/api/v1/admin/draft-orders/:id/finalize", auth, draftAccess, limiter(20, 60_000, accountRateLimitKey), validate(finalizeDraftOrderSchema), async (req, res) => {
    const actorId = req.principal!.sub;
    const id = readDraftOrderId(req.params.id);
    const current = await drafts.get(id);
    const result = async (orderId: string, duplicate: boolean) => {
      const order = await readAdminOrder(orderId);
      return ok(res, { id: order.id, number: order.number, status: order.status }, duplicate ? "Draft already converted" : "COD order created", duplicate ? 200 : 201);
    };
    if (current.status === "CONVERTED" && current.placedOrderId) return result(current.placedOrderId, true);
    let proposal: Awaited<ReturnType<typeof quotedDraft>>;
    try { proposal = await quotedDraft(req, current); }
    catch (error) {
      const latest = await drafts.get(id);
      if (latest.status === "CONVERTED" && latest.placedOrderId) return result(latest.placedOrderId, true);
      throw error;
    }
    const { draft, fingerprint, quote, input, storefront } = proposal;
    if (fingerprint !== req.body.fingerprint) throw new AppError(409, "DRAFT_QUOTE_CHANGED", "The draft price or delivery terms changed. Review a new quote before creating the order.");

    const now = new Date().toISOString();
    const orderId = crypto.randomUUID();
    const address = { ...input.shippingAddress, postalCode: input.postalCode };
    const order = {
      id: orderId, number: `${quote.orderPrefix}-${orderId.replaceAll("-", "").slice(0, 20).toUpperCase()}`, createdAt: now,
      status: "CONFIRMED", idempotencyKey: `draft:${draft.id}`, couponCode: quote.coupon?.code,
      lines: [...quote.lines].sort((left, right) => left.variantId.localeCompare(right.variantId)),
      subtotal: quote.subtotal, tax: quote.tax, discount: quote.discount, shipping: quote.shipping, total: quote.total,
      payment: null, shippingSelection: { provider: quote.provider, ...quote.selectedShipping, quotedAt: now },
      history: [{ to: "CONFIRMED", at: now, actor: actorId, source: "ADMIN_DRAFT" }],
    } satisfies import("./store.js").StoredOrder;
    const snapshot = {
      contact: input.contact, shipping: address, billing: address, paymentMethod: "cod", shippingWeightGrams: quote.weightGrams,
      discounts: { coupon: quote.couponDiscount, couponFreeShipping: quote.coupon?.type === "FREE_SHIPPING", couponCombinesWithOnlineOffer: quote.coupon?.combinesWithOnlineOffer, onlinePayment: 0 },
      shippingSelection: order.shippingSelection,
      ...(quote.gst && { gst: quote.gst }),
      ...(storefront.returnRequestWindowDays > 0 ? { returnRequestWindowDays: storefront.returnRequestWindowDays } : {}),
    };
    const guard = { id, revision: draft.revision, actorId };
    if (persistence) {
      const saved = await persistence.saveOrderAndReservations({ ...order, invoiceSnapshot: snapshot }, snapshot, "cod", input.couponCode, undefined, storefront, guard, undefined, checkoutMarketEnabled);
      return result(saved.id, saved.duplicate);
    }
    const placedOrderId = drafts.finalizeMemory(guard, () => {
      const coupon = quote.coupon;
      if (coupon && (store.coupons.get(coupon.code) !== coupon || (coupon.usageLimit !== undefined && coupon.used >= coupon.usageLimit)))
        throw new AppError(409, "DRAFT_QUOTE_CHANGED", "The coupon changed. Review a new quote before creating the order.");
      const stored = { ...order, invoiceSnapshot: snapshot, inventoryState: "RESERVED" as const };
      store.reserveMany(stored.lines);
      try { store.commitOrderInventory(stored); } catch (error) { store.releaseMany(stored.lines); throw error; }
      if (coupon) coupon.used++;
      store.orders.set(stored.id, stored);
      return stored.id;
    });
    return result(placedOrderId, placedOrderId !== orderId);
  });
  app.get("/api/v1/payments/providers", optionalAuth, async (req, res) => {
    const settings = await readStorefront(requestHostname(req));
    let enabled = false;
    try {
      if (settings.onlineGateway !== "off") {
        const gateway = resolvePaymentProvider(settings.onlineGateway);
        enabled = gateway instanceof CashfreePaymentProvider || gateway instanceof RazorpayPaymentProvider;
      }
    } catch { /* Configuration is optional until enabled by the merchant. */ }
    let shippingEnabled = false;
    try { resolveShippingProvider(undefined, settings); shippingEnabled = true; } catch { /* Checkout stays closed until delivery is configured. */ }
    const manualBankEnabled = shippingEnabled && localPaymentsAllowed(config.NODE_ENV, config.DATABASE_URL) &&
      Boolean(persistence?.db && settings.manualBankTransferEnabled && settings.manualBankInstructions);
    const giftEnabled = shippingEnabled && req.principal?.role === "CUSTOMER" && persistence?.db && localPaymentsAllowed(config.NODE_ENV, config.DATABASE_URL)
      ? Boolean(await persistence.db.storeGiftCard.findFirst({ where: { userId: req.principal.sub, disabledAt: null, expiresAt: { gt: new Date() }, balanceMinor: { gt: 0 } }, select: { id: true } })) : false;
    const fixture = shippingEnabled ? await fixtureCheckout(req) : null;
    return ok(res, {
      onlineGateway: enabled && shippingEnabled ? settings.onlineGateway : null,
      cashfree: { enabled: enabled && shippingEnabled && settings.onlineGateway === "cashfree" },
      cod: { enabled: shippingEnabled && settings.codEnabled },
      manualBank: { enabled: manualBankEnabled },
      giftCard: { enabled: giftEnabled },
      ...(fixture && { testPayment: { ...fixture, methods: Object.keys(simulatedPaymentMethods) } }),
      checkout: { enabled: shippingEnabled && (settings.codEnabled || enabled || manualBankEnabled || giftEnabled || Boolean(fixture)) },
    });
  });
  app.post(
    "/api/v1/checkout/quote",
    limiter(30, 60_000),
    optionalAuth,
    validate(checkoutQuoteSchema),
    async (req, res) => {
      if (req.body.retailBackorderId) {
        const userId = localBackorderBuyer(req);
        checkBackorderPayment(req.body.paymentProvider);
        await readyRetailBackorder(persistence!.db, req.body.retailBackorderId, userId, req.body.lines);
      }
      const storefront = await readStorefront(requestHostname(req));
      const fixture = simulatedPaymentMethod(req.body.paymentProvider) ? await fixtureCheckout(req) : null;
      const quote = await calculateCheckoutQuote(req.body, storefront, req.principal?.sub, false, requestHostname(req), fixture);
      const publicQuote: Omit<typeof quote, "lines" | "weightGrams" | "coupon" | "inventory" | "automaticShippingBasis" | "gst" | "orderPrefix"> & { gst?: ReturnType<typeof publicGstQuote> } = {
        provider: quote.provider,
        rates: quote.rates,
        selectedShipping: quote.selectedShipping,
        subtotal: quote.subtotal,
        tax: quote.tax,
        gst: publicGstQuote(quote.gst),
        discount: quote.discount,
        couponDiscount: quote.couponDiscount,
        automaticDiscount: quote.automaticDiscount && { id: quote.automaticDiscount.id, label: quote.automaticDiscount.label, discount: quote.automaticDiscount.discount, freeShipping: quote.automaticDiscount.freeShipping, combinesWithOnline: quote.automaticDiscount.combinesWithOnline },
        giftCard: quote.giftCard,
        onlinePaymentDiscount: quote.onlinePaymentDiscount,
        onlinePaymentOffer: quote.onlinePaymentOffer,
        shipping: quote.shipping,
        codFee: quote.codFee,
        total: quote.total,
        currency: quote.currency,
        freeShipping: quote.freeShipping,
      };
      return ok(res, publicQuote, "Checkout quote calculated");
    },
  );
  app.post(
    "/api/v1/checkout",
    limiter(20, 60_000),
    optionalAuth,
    validate(checkoutSchema),
    async (req, res, next) => {
      let reserved = false,
        reservedLines: import("./store.js").StoredOrder["lines"] = [],
        accepted = false,
        reservedCouponCode: string | undefined,
        createdOrderId: string | undefined,
        inventory = store,
        replayPrefix: string | undefined,
        replayKey: string | undefined;
      try {
        const backorderUser = req.body.retailBackorderId ? localBackorderBuyer(req) : undefined;
        if (backorderUser) checkBackorderPayment(req.body.paymentProvider);
        const key = String(req.headers["idempotency-key"] || "");
        if (key.length < 8 || key.length > 100)
          throw new AppError(
            400,
            "IDEMPOTENCY_KEY_REQUIRED",
            "A valid Idempotency-Key header is required",
          );
        const checkoutScope =
          req.principal?.sub ||
          `guest:${req.ip}:${String(
            req.body.contact.email || req.body.contact.phone,
          )
            .trim()
            .toLowerCase()}`;
        const keyPrefix = crypto
          .createHash("sha256")
          .update(`${checkoutScope}:${key}`)
          .digest("hex");
        const simulated = simulatedPaymentMethod(req.body.paymentProvider);
        if (simulated) {
          if (!localCheckoutRequest(config.NODE_ENV, config.DATABASE_URL, req) || req.principal?.role !== "CUSTOMER")
            throw new AppError(404, "FIXTURE_CHECKOUT_UNAVAILABLE", "Local payment simulation is unavailable.");
          req.body.paymentProvider = simulated;
        }
        const { campaignToken, ...checkoutInput } = req.body;
        const requestHash = crypto
          .createHash("sha256")
          .update(JSON.stringify(checkoutInput))
          .digest("hex");
        replayPrefix = keyPrefix;
        replayKey = `${keyPrefix}.${requestHash}`;
        const duplicate = persistence ? await persistence.findCheckoutOrderByKey(store, keyPrefix) : store.findOrderByKey(keyPrefix);
        if (duplicate) {
          return existingCheckoutResponse(res, duplicate, replayKey);
        }
        if (backorderUser) await readyRetailBackorder(persistence!.db, req.body.retailBackorderId, backorderUser, req.body.lines);
        if (!req.body.acceptedTerms) throw new AppError(422, "CHECKOUT_TERMS_REQUIRED", "Accept the current store terms and returns policy before placing your order.");
        const storefront = await readStorefront(requestHostname(req));
        if (storefront.requireCheckoutAccount && req.principal?.role !== "CUSTOMER")
          throw new AppError(403, "CHECKOUT_ACCOUNT_REQUIRED", "Sign in as a customer to place this order.");
        const fixture = simulated ? await fixtureCheckout(req) : null;
        const campaign = !fixture && req.get("sec-gpc") !== "1" && campaignToken && persistence?.db && storefront.analyticsPromptEnabled && localCampaignsAllowed(config.NODE_ENV, config.DATABASE_URL, req.hostname)
          ? await resolveCampaignAttribution(persistence.db, config.JWT_SECRET, campaignToken)
          : undefined;
        const quote = await calculateCheckoutQuote(
          req.body,
          storefront,
          req.principal?.sub,
          false,
          requestHostname(req),
          fixture,
        );
        if (quote.selectedShipping.fulfillment === "PICKUP" && !req.body.shippingService)
          throw new AppError(422, "PICKUP_SERVICE_REQUIRED", "Choose a pickup location before placing your order.");
        inventory = quote.inventory;
        if (["manual", "shiprocket"].includes(quote.provider) && req.body.shippingAddress.country !== "IN")
          throw new AppError(422, "DELIVERY_COUNTRY_NOT_SUPPORTED", "Delivery is available within India");
        if (req.body.expectedTotal !== undefined && Math.abs(req.body.expectedTotal - quote.total) > 0.001)
          throw new AppError(409, "CHECKOUT_PRICE_CHANGED", "Order pricing has changed. Review the updated total before placing your order.");
        const {
          lines,
          coupon,
          provider: shippingProviderName,
          rates,
          selectedShipping,
          subtotal,
          tax,
          discount,
          shipping: shippingAmount,
          total,
        } = quote;
        const shippingSelection = {
          provider: shippingProviderName,
          ...selectedShipping,
          quotedAt: new Date().toISOString(),
        };
        if (!persistence) {
          const userId = req.principal?.sub;
          checkMemoryLimits([...store.products.values()], lines, id => store.getVariant(id).product.id,
            { userId, email: userId ? store.users.get(userId)?.email : req.body.contact.email }, store.orders.values());
        }
        if (!persistence && coupon) {
          // Reject a quote whose coupon changed while delivery was being calculated.
          const currentCoupon = store.coupons.get(coupon.code);
          if (currentCoupon !== coupon || (coupon.usageLimit !== undefined && coupon.used >= coupon.usageLimit))
            throw new AppError(409, "CHECKOUT_PRICE_CHANGED", "Coupon eligibility changed. Review the updated total before placing your order.");
          assertMemoryCouponCustomer(coupon, req.principal?.sub);
          if (req.principal && memoryCouponUseCount(coupon.code, req.principal.sub) >= coupon.perUserLimit)
            throw new AppError(422, "COUPON_USER_LIMIT_REACHED", "You have already used this coupon");
          coupon.used++;
          reservedCouponCode = coupon.code;
        }
        inventory.reserveMany(lines);
        reservedLines = lines;
        reserved = true;
        const isCod = req.body.paymentProvider.toLowerCase() === "cod";
        const isGift = req.body.paymentProvider.toLowerCase() === "gift_card";
        const isManualBank = req.body.paymentProvider.toLowerCase() === "manual_bank";
        const order = store.createOrder({
          userId: req.principal?.sub,
          couponCode: coupon?.code,
          status: isCod || isGift ? "CONFIRMED" : "PAYMENT_PENDING",
          inventoryState: "RESERVED",
          lines,
          subtotal,
          tax,
          shipping: shippingAmount,
          discount,
          total,
          idempotencyKey: `${keyPrefix}.${requestHash}`,
          shippingSelection,
          trackingVerificationHash: crypto
            .createHash("sha256")
            .update(
              String(req.body.contact.email || req.body.contact.phone)
                .trim()
                .toLowerCase(),
            )
            .digest("hex"),
          invoiceSnapshot: {
            contact: req.body.contact,
            shipping: {
              ...req.body.shippingAddress,
              postalCode: req.body.postalCode,
            },
            billing: req.body.billingAddress || {
              ...req.body.shippingAddress,
              postalCode: req.body.postalCode,
            },
            gstin: req.body.gstin,
            ...(quote.gst && { gst: quote.gst }),
            deliveryInstructions: req.body.deliveryInstructions,
            termsAccepted: { version: req.body.acceptedTerms, at: new Date().toISOString() },
            ...(campaign && { campaign }),
            paymentMethod: req.body.paymentProvider.toLowerCase(),
            ...(quote.giftCard && { giftCard: quote.giftCard }),
            ...(isManualBank && { manualPaymentInstructions: storefront.manualBankInstructions }),
            ...(isCod && quote.codFee ? { codFee: quote.codFee } : {}),
            ...(isCod && storefront.requireCodConfirmation ? { codConfirmationRequired: true } : {}),
            ...(storefront.returnRequestWindowDays > 0 ? { returnRequestWindowDays: storefront.returnRequestWindowDays } : {}),
            shippingWeightGrams: quote.weightGrams,
            discounts: { coupon: quote.couponDiscount, couponFreeShipping: quote.coupon?.type === "FREE_SHIPPING", couponCombinesWithOnlineOffer: quote.coupon?.combinesWithOnlineOffer, onlinePayment: quote.onlinePaymentDiscount, onlineOffer: quote.onlinePaymentOffer || undefined, automatic: quote.automaticDiscount, automaticShippingBasis: quote.automaticShippingBasis },
            shippingSelection,
          },
        }, quote.orderPrefix);
        createdOrderId = order.id;
        if (isCod || isGift) inventory.commitOrderInventory(order);
        let payment: null | { externalId: string; clientToken?: string } = null,
          paymentFailure:
            | {
                code: string;
                message: string;
                retryable: boolean;
              fallbackOptions: string[];
              recommendedAction?: string;
              retryAfterSeconds?: number;
              }
            | undefined;
        if (!isCod && !isManualBank && !isGift)
          try {
            payment = fixture ? createFixtureCheckoutOrder(keyPrefix, fixture.mode) : await resolvePaymentProvider(
              req.body.paymentProvider,
            ).createOrder({
              orderId: order.id,
              customer: req.body.contact,
              amount: { amount: total, currency: "INR" },
              idempotencyKey: `pay:${keyPrefix}`,
            });
          } catch (error) {
            if (
              !(error instanceof AppError) ||
              error.code !== "PAYMENT_PROVIDER_ERROR"
            )
              throw error;
            const details = (error.details || {}) as Record<string, unknown>;
            paymentFailure = {
              code: String(details.category || error.code),
              message: String(
                details.customerMessage ||
                  "The selected payment gateway is unavailable. Your order is saved safely.",
              ),
              retryable: Boolean(details.retryable),
              recommendedAction: String(
                details.recommendedAction || "CHANGE_METHOD",
              ),
              retryAfterSeconds:
                typeof details.retryAfterSeconds === "number"
                  ? details.retryAfterSeconds
                  : undefined,
              fallbackOptions: details.retryable
                ? ["retry", "change_method"]
                : ["change_method"],
            };
            order.payment = {
              externalId: `unavailable:${order.id}`,
              provider: req.body.paymentProvider,
              status: "FAILED",
              amount: order.total,
              currency: "INR",
              refundedAmount: 0,
              refunds: [],
              lastError: {
                code: paymentFailure.code,
                description: paymentFailure.message,
              },
            };
          }
        if (payment)
          order.payment = {
            ...payment,
            provider: req.body.paymentProvider,
            status: "CREATED",
            amount: order.total,
            currency: "INR",
            refundedAmount: 0,
            refunds: [],
          };
        else if (isCod) order.payment = null;
        else if (isGift) order.payment = { provider: "gift_card", status: "CAPTURED", amount: order.total, currency: "INR", refunds: [] };
        await persistence?.saveOrderAndReservations(
          order,
          {
            contact: req.body.contact,
            shipping: {
              ...req.body.shippingAddress,
              postalCode: req.body.postalCode,
            },
            billing: req.body.billingAddress || {
              ...req.body.shippingAddress,
              postalCode: req.body.postalCode,
            },
            gstin: req.body.gstin,
            ...(quote.gst && { gst: quote.gst }),
            deliveryInstructions: req.body.deliveryInstructions,
            termsAccepted: order.invoiceSnapshot?.termsAccepted,
            ...(campaign && { campaign }),
            paymentMethod: req.body.paymentProvider.toLowerCase(),
            manualPaymentInstructions: order.invoiceSnapshot?.manualPaymentInstructions,
            codFee: order.invoiceSnapshot?.codFee,
            codConfirmationRequired: order.invoiceSnapshot?.codConfirmationRequired,
            returnRequestWindowDays: order.invoiceSnapshot?.returnRequestWindowDays,
            shippingWeightGrams: quote.weightGrams,
            discounts: order.invoiceSnapshot?.discounts,
            giftCard: order.invoiceSnapshot?.giftCard,
            shippingSelection: order.shippingSelection,
          },
          req.body.paymentProvider.toLowerCase(),
          req.body.couponCode,
          payment?.externalId,
          await readStorefront(requestHostname(req)),
          undefined,
          req.body.retailBackorderId,
          checkoutMarketEnabled,
        );
        accepted = true;
        // Durable inventory belongs to the database, not this worker's startup
        // catalog. Later transitions must not apply the local ledger twice.
        if (persistence) order.inventoryState = undefined;
        return ok(
          res,
          {
            order: checkoutOrderDto(order),
            payment: fixture ? null : payment,
            paymentAttemptToken: !isCod && !isManualBank && !isGift && !fixture
              ? issuePaymentAttemptToken(
                  order.id,
                  order.number,
                  order.payment?.externalId,
                )
              : null,
            paymentFailure,
            ...(fixture && { localPayment: { mode: fixture.mode } }),
            ...(isManualBank && { manualPayment: { instructions: storefront.manualBankInstructions } }),
            fallbackOptions: paymentFailure?.fallbackOptions || [],
            shipping: selectedShipping,
            rates,
            price: {
              subtotal,
              tax,
              gst: publicGstQuote(quote.gst),
              discount,
              shipping: shippingAmount,
              codFee: quote.codFee,
              total,
              currency: quote.currency,
              freeShipping: quote.freeShipping,
            },
          },
          paymentFailure
            ? "Order saved; payment requires another attempt"
            : "Checkout created",
          paymentFailure ? 202 : 201,
        );
      } catch (e) {
        if (!accepted) {
          const reservedCoupon = reservedCouponCode && store.coupons.get(reservedCouponCode);
          if (reservedCoupon) reservedCoupon.used--;
          const failedOrder = createdOrderId ? store.orders.get(createdOrderId) : undefined;
          // COD has already committed its reservation in memory. Restore those
          // units only when checkout failed before durable acceptance.
          if (failedOrder) inventory.cancelOrderInventory(failedOrder);
          else if (reserved) inventory.releaseMany(reservedLines);
          if (createdOrderId) store.orders.delete(createdOrderId);
          if (persistence && createdOrderId && replayPrefix && replayKey) {
            // A competing worker may have accepted this exact checkout while
            // this transaction lost the unique-key race. Recover its durable
            // result without issuing another order or weakening hash checks.
            const existing = await persistence.findCheckoutOrderByKey(store, replayPrefix).catch(() => null);
            if (existing) return existingCheckoutResponse(res, existing, replayKey);
          }
        }
        next(e);
      }
    },
  );
  app.post(
    "/api/v1/payments/client-events",
    limiter(20, 60000),
    validate(paymentClientEventSchema),
    async (req, res) => {
      const order = persistence ? await persistence.refreshOrderByNumber(store, req.body.orderNumber) : [...store.orders.values()].find(item => item.number === req.body.orderNumber);
      if (!order || !order.payment || order.payment.externalId !== req.body.providerOrderId)
        throw new AppError(
          404,
          "PAYMENT_NOT_FOUND",
          "Payment attempt was not found",
        );
      verifyPaymentAttemptToken(req.body.attemptToken, {
        orderId: order.id,
        orderNumber: order.number,
        providerOrderId: order.payment.externalId,
      });
      const failureAdvice = classifyGatewayFailure(
        req.body.type === "CANCELLED" ? 400 : 402,
        req.body.errorCode,
        req.body.type === "CANCELLED"
          ? "customer_cancelled"
          : req.body.errorDescription,
      );
      const eventInput = {
        ...req.body,
        providerErrorCode: req.body.errorCode,
        errorCode: failureAdvice.category,
        errorDescription: failureAdvice.customerMessage,
        failureAdvice,
      };
      if (persistence) {
        await persistence.recordPaymentClientEvent(eventInput);
        const refreshed = await persistence.refreshOrder(store, order.id);
        return ok(
          res,
          {
            ...paymentAttemptDto(refreshed?.payment),
            failureAdvice,
          },
          "Payment attempt recorded",
        );
      }
      // The popup can report cancellation after a signed payment capture has
      // arrived. A browser event must never undo a verified gateway result.
      if (["CAPTURED", "REFUNDED", "PARTIALLY_REFUNDED"].includes(order.payment.status || ""))
        return ok(res, paymentAttemptDto(order.payment), "Verified payment status retained");
      order.payment.status = req.body.type;
      order.payment.gatewayTransactionId = req.body.gatewayPaymentId;
      order.payment.lastError = {
        code: failureAdvice.category,
        description: failureAdvice.customerMessage,
      };
      store.auditLogs.unshift({
        id: crypto.randomUUID(),
        action: `payment.${req.body.type.toLowerCase()}`,
        resource: "payment",
        resourceId: order.payment.externalId,
        after: {
          gatewayTransactionId: req.body.gatewayPaymentId,
          errorCode: failureAdvice.category,
          providerErrorCode: req.body.errorCode,
          failureAdvice,
        },
        createdAt: new Date().toISOString(),
      });
      return ok(
        res,
        { ...paymentAttemptDto(order.payment), failureAdvice },
        "Payment attempt recorded",
      );
    },
  );
  app.post("/api/v1/payments/verify", limiter(20, 60000), validate(paymentRetrySchema), async (req, res) => {
    const order = persistence ? await persistence.refreshOrderByNumber(store, req.body.orderNumber) : [...store.orders.values()].find(item => item.number === req.body.orderNumber);
    if (!order?.payment?.externalId) throw new AppError(404, "PAYMENT_NOT_FOUND", "Payment was not found");
    verifyPaymentAttemptToken(req.body.attemptToken, { orderId: order.id, orderNumber: order.number });
    const payment = order.payment;
    if (!["PAYMENT_PENDING", "FAILED"].includes(order.status)) return ok(res, { status: payment.status, orderStatus: order.status });
    const status = await resolvePaymentProvider(payment.provider || "cashfree").lookup(payment.externalId!);
    if (status.status === "CAPTURED") {
      if (!status.gatewayPaymentId || !Number.isFinite(status.amount) || Math.round(status.amount! * 100) !== Math.round(order.total * 100) || status.currency !== (payment.currency || "INR")) throw new AppError(422, "PAYMENT_VALUE_MISMATCH", "Payment amount or currency does not match");
      if (persistence) {
        const bound = await persistence.resolvePaymentWebhook(payment.provider || "cashfree", payment.externalId!);
        await persistence.reconcilePayment(bound.paymentId, status);
        // The database committed the reservation. Replacing the snapshot keeps
        // the process cache from applying that inventory movement a second time.
        await persistence.refreshOrder(store, order.id);
      } else {
        payment.status = "CAPTURED";
        payment.gatewayTransactionId = status.gatewayPaymentId;
        store.transitionOrder(order.id, "PAID", undefined, "GATEWAY_VERIFICATION");
      }
    }
    return ok(res, { status: store.orders.get(order.id)?.payment?.status || status.status, orderStatus: store.orders.get(order.id)?.status });
  });
  app.post(
    "/api/v1/payments/retry",
    limiter(5, 60000),
    validate(paymentRetrySchema),
    async (req, res) => {
      const order = persistence ? await persistence.refreshOrderByNumber(store, req.body.orderNumber) : [...store.orders.values()].find(item => item.number === req.body.orderNumber),
        currentPayment = order?.payment;
      if (
        !order ||
        !["PAYMENT_PENDING", "FAILED"].includes(order.status) ||
        !currentPayment
      )
        throw new AppError(
          404,
          "ORDER_NOT_FOUND",
          "Pending order was not found",
        );
      verifyPaymentAttemptToken(req.body.attemptToken, {
        orderId: order.id,
        orderNumber: order.number,
      });
      if (req.body.provider.toLowerCase() === "cod")
        throw new AppError(400, "INVALID_PAYMENT_METHOD", "A pending online order must be paid using an online payment method");
      const requestedProvider = normalizeProvider(req.body.provider);
      const originalProvider = normalizeProvider(currentPayment.provider || "cashfree");
      if (requestedProvider !== originalProvider)
        throw new AppError(409, "PAYMENT_PROVIDER_CHANGE_BLOCKED", "Use the original payment provider for this order so only one provider can collect payment.");
      const provider = resolvePaymentProvider(requestedProvider);
      const missingGatewayOrder = !currentPayment.externalId || currentPayment.externalId.startsWith("unavailable:");
      // A lost gateway reply must reuse the same create key. An expired
      // session also has a deterministic replacement, including across workers.
      const attemptKey = provider instanceof CashfreePaymentProvider
        ? missingGatewayOrder
          ? `pay:${order.idempotencyKey.split(".")[0]}`
          : `retry:${order.id}:${crypto.createHash("sha256").update(currentPayment.externalId!).digest("hex")}`
        : `retry:${order.id}:${crypto.randomUUID()}`;
      const resumed = (provider instanceof CashfreePaymentProvider || provider instanceof RazorpayPaymentProvider) && !missingGatewayOrder
        ? await provider.resumeOrder(currentPayment.externalId!)
        : null;
      const releasedFailure = order.status === "FAILED";
      if (releasedFailure) {
        await persistence?.transitionOrder(order.id, "FAILED", "PAYMENT_PENDING", undefined, "PAYMENT_RETRY");
        if (persistence) Object.assign(order, await persistence.refreshOrder(store, order.id));
        else store.transitionOrder(order.id, "PAYMENT_PENDING", undefined, "PAYMENT_RETRY");
      }
      if (resumed) {
        Object.assign(currentPayment, resumed);
        return ok(res, { order: { number: order.number, status: order.status }, payment: paymentAttemptDto(currentPayment), paymentAttemptToken: issuePaymentAttemptToken(order.id, order.number, resumed.externalId) }, "Existing payment session resumed");
      }
      let payment: Awaited<ReturnType<typeof provider.createOrder>>;
      try {
        payment = await provider.createOrder({
          orderId: order.id,
          customer: order.invoiceSnapshot?.contact as { name: string; email: string; phone: string },
          amount: { amount: order.total, currency: "INR" },
          idempotencyKey: attemptKey,
        });
      } catch (error) {
        if (releasedFailure) {
          await persistence?.transitionOrder(order.id, "PAYMENT_PENDING", "FAILED", undefined, "PAYMENT_RETRY_FAILED");
          if (persistence) Object.assign(order, await persistence.refreshOrder(store, order.id));
          else store.transitionOrder(order.id, "FAILED", undefined, "PAYMENT_RETRY_FAILED");
        }
        throw error;
      }
      const
        attempt = {
          ...payment,
          provider: requestedProvider,
          status: "CREATED",
          amount: order.total,
          currency: "INR",
          refundedAmount: order.payment?.refundedAmount || 0,
          refunds: order.payment?.refunds || [],
        };
      await persistence?.createPaymentAttempt(
        order.id,
        requestedProvider,
        payment.externalId,
        order.total,
        attemptKey,
      );
      order.payment = attempt;
      return ok(
        res,
        {
          order: { number: order.number, status: order.status },
          payment: paymentAttemptDto(attempt),
          paymentAttemptToken: issuePaymentAttemptToken(
            order.id,
            order.number,
            attempt.externalId,
          ),
        },
        "New payment attempt created",
        201,
      );
    },
  );
  app.get("/api/v1/orders/:number/track", (_req, _res, next) =>
    next(new AppError(410, "TRACKING_FORM_UPDATED", "Refresh the tracking page to use the secure tracking form")));
  const trackedOrderByNumber = (number: string) => persistence ? persistence.refreshOrderByNumber(store, number) : Promise.resolve([...store.orders.values()].find(item => item.number === number));
  const trackedOrderDetails = async (order: NonNullable<Awaited<ReturnType<typeof trackedOrderByNumber>>>) => {
    const shipment = order.parcels?.length ? null : persistence ? await persistence.trackingDetails(order.id) : order.shipment || null;
    return {
      number: order.number,
      status: order.status,
      history: customerOrderHistory(order),
      parcels: customerOrderParcels(order, true),
      fulfillment: splitFulfilmentTotals(order),
      shipment: shipment ? { courier: shipment.courier, status: shipment.status, awb: shipment.awb || null, trackingUrl: publicCourierTrackingLink(shipment.trackingUrl),
        events: shipment.events.map(event => ({ status: event.status, occurredAt: event.occurredAt })) } : null,
      estimatedDelivery: estimatedOrderDelivery(order),
      ...(order.shippingSelection?.pickup && { pickup: order.shippingSelection.pickup }),
    };
  };
  app.post(
    "/api/v1/orders/track",
    limiter(30, 60_000),
    validate(trackingSchema),
    async (req, res) => {
      const order = await trackedOrderByNumber(req.body.orderNumber);
      if (!order || !trackingContactMatches(order, req.body.contact))
        throw new AppError(
          404,
          "ORDER_NOT_FOUND",
          "Order not found or contact details do not match",
        );
      return ok(res, await trackedOrderDetails(order));
    },
  );
  app.post("/api/v1/account/orders/track", auth, limiter(30, 60_000, accountRateLimitKey), validate(accountTrackingSchema), async (req, res) => {
    const order = await trackedOrderByNumber(req.body.orderNumber);
    if (!order || req.principal!.role !== "CUSTOMER" || order.userId !== req.principal!.sub || order.invoiceSnapshot?.redacted)
      throw new AppError(404, "ORDER_NOT_FOUND", "Order not found in your account.");
    return ok(res, { ...await trackedOrderDetails(order), invoiceId: order.id, supportOrderId: order.id });
  });
  app.get("/api/v1/account/orders", auth, async (req, res) => {
    const orders = (persistence ? await persistence.readCustomerOrders(req.principal!.sub) : [...store.orders.values()]).filter(order => order.userId === req.principal!.sub);
    const [requests, deliveryDates] = await Promise.all([
      persistence ? persistence.readReturnSelectionsForOrders(orders.map(order => order.id), req.principal!.sub) : [...store.returns.values()],
      persistence && orders.some(order => order.invoiceSnapshot?.returnRequestWindowDays) ? persistence.readFirstDeliveries(orders.filter(order => order.invoiceSnapshot?.returnRequestWindowDays).map(order => order.id), req.principal!.sub) : new Map<string, string>(),
    ]);
    return ok(
      res,
      orders
        .sort((left, right) => right.createdAt.localeCompare(left.createdAt))
        .map((order) => {
          const eligibility = returnEligibility(order, requests);
          const deadline = returnDeadline(order.invoiceSnapshot?.returnRequestWindowDays, persistence ? deliveryDates.get(order.id) : firstDelivery(order.history));
          return {
            id: order.id,
            number: order.number,
            status: order.status,
            returnEligibility: {
              ...eligibility,
              throughDate: deadline.throughDate,
              needsReview: eligibility.eligible && deadline.needsReview,
              eligible: eligibility.eligible && !deadline.needsReview,
              reason: eligibility.reason || deadline.reason,
            },
            customerNote: order.workspace?.details.customerNote || null,
            canCancel: canCustomerCancelOrder(order),
            lines: order.lines,
            subtotal: order.subtotal,
            tax: order.tax,
            shipping: order.shipping,
            discount: order.discount,
            couponDiscount: order.invoiceSnapshot?.discounts?.coupon ?? order.discount,
            onlinePaymentDiscount: order.invoiceSnapshot?.discounts?.onlinePayment ?? 0,
            manualReimbursement: order.invoiceSnapshot?.manualReimbursement || null,
            total: order.total,
            currency: order.payment?.currency || "INR",
            payment: order.payment ? {
              provider: order.payment.provider || "Payment provider",
              status: order.payment.status || "PENDING",
              refundedAmount: order.payment.refundedAmount || 0,
            } : null,
            shippingSelection: order.shippingSelection || null,
            estimatedDelivery: estimatedOrderDelivery(order),
            parcels: customerOrderParcels(order, true),
            fulfillment: splitFulfilmentTotals(order),
            shipment: !order.parcels?.length && order.shipment ? {
              courier: order.shipment.courier || null,
              status: order.shipment.status,
              awb: order.shipment.awb || null,
              trackingUrl: order.shipment.trackingUrl || null,
              events: order.shipment.events,
            } : null,
            history: customerOrderHistory(order),
            createdAt: order.createdAt,
          };
        }),
    );
  });
  app.post("/api/v1/account/orders/:id/cancel", auth, limiter(12, 60_000, accountRateLimitKey), async (req, res) => {
    const { sub: userId, role } = req.principal!;
    if (role !== "CUSTOMER") throw new AppError(403, "CUSTOMER_ACCOUNT_REQUIRED", "An active customer account is required");
    const orderId = String(req.params.id);
    if (persistence) await persistence.transitionOrder(orderId, "CONFIRMED", "CANCELLED", userId, "CUSTOMER_CANCELLATION");
    else {
      const order = store.orders.get(orderId);
      if (!order || order.userId !== userId) throw new AppError(404, "ORDER_NOT_FOUND", "Order not found");
      if (order.status !== "CANCELLED") {
        assertCustomerCancellation(order);
        store.transitionOrder(orderId, "CANCELLED", userId, "CUSTOMER_CANCELLATION");
      }
    }
    return ok(res, { id: orderId, status: "CANCELLED" }, "Order cancelled");
  });
  app.post("/api/v1/cart/reorder", auth, limiter(20, 60_000, accountRateLimitKey), validate(reorderSchema), async (req, res) => {
    const { sub: userId, role, authVersion } = req.principal!;
    if (role !== "CUSTOMER") throw new AppError(403, "CUSTOMER_ACCOUNT_REQUIRED", "An active customer account is required");
    const { orderId } = req.body as { orderId: string };
    if (persistence) return ok(res, await persistence.reorderToCart(userId, orderId, authVersion || 0));
    const order = store.orders.get(orderId);
    if (!order || order.userId !== userId) throw new AppError(404, "ORDER_NOT_FOUND", "Order not found");
    const key = `user:${userId}`;
    const cart = store.carts.get(key) || new Map<string, number>();
    const result = planReorder(order.lines, store.listProducts(), cart);
    for (const item of result.changes) cart.set(item.variantId, item.quantity);
    store.carts.set(key, cart);
    return ok(res, { items: result.items });
  });
  app.get("/api/v1/account/payments", auth, async (req, res) => {
    if (persistence)
      return ok(
        res,
        await persistence.listCustomerPayments(req.principal!.sub),
      );
    const payments = [...store.orders.values()]
      .filter(
        (order) =>
          order.userId === req.principal!.sub && Boolean(order.payment),
      )
      .sort((left, right) => right.createdAt.localeCompare(left.createdAt))
      .map((order) => {
        const payment = order.payment!;
        const refundedAmount =
          payment.refundedAmount ||
          (payment.status === "REFUNDED" ? order.total : 0);
        return {
          id: `payment:${order.id}`,
          orderId: order.id,
          orderNumber: order.number,
          orderStatus: order.status,
          provider: payment.provider || "Payment provider",
          status: payment.status || "CREATED",
          amount: order.total,
          currency: "INR",
          providerReference: payment.externalId,
          transactionId: payment.gatewayTransactionId || null,
          refundedAmount,
          refunds: (payment.refunds || []).map(adminRefundDto),
          events: payment.lastError
            ? [
                {
                  id: `event:${order.id}`,
                  type: payment.status || "FAILED",
                  amount: 0,
                  errorCode: payment.lastError.code,
                  errorDescription: payment.lastError.description,
                  createdAt: order.createdAt,
                },
              ]
            : [],
          createdAt: order.createdAt,
          verifiedAt: null,
        };
      });
    return ok(res, payments);
  });
  const sendOrderInvoice = async (req: express.Request, res: express.Response, order: NonNullable<ReturnType<typeof store.orders.get>>) => {
    if (order.invoiceSnapshot?.redacted) throw new AppError(404, "ORDER_NOT_FOUND", "Order not found.");
    const storefront = await readStorefront(requestHostname(req)),
      pdf = await generateInvoicePdf({
        store: invoiceSeller(storefront),
        readLogo: readInvoiceLogo,
        order: {
          number: order.number,
          createdAt: order.createdAt,
          status: order.status,
          subtotal: order.subtotal,
          tax: order.tax,
          shipping: order.shipping,
          discount: order.discount,
          total: order.total,
          paymentStatus:
            order.payment?.status ||
            (order.payment ? "PENDING" : "CASH_ON_DELIVERY"),
          lines: order.lines,
          snapshot: order.invoiceSnapshot,
        },
      });
    if (persistence?.db && req.principal) await auditDocument(persistence.db, req.principal.sub, "order", order.id, "invoice");
    res.setHeader("content-type", "application/pdf");
    res.setHeader(
      "content-disposition",
      `attachment; filename="${invoiceFilename(order.invoiceSnapshot?.invoiceIdentity?.number ?? order.number)}"`,
    );
    res.setHeader("cache-control", "private, no-store");
    return res.status(200).send(pdf);
  };
  app.get("/api/v1/orders/:id/invoice", auth, limiter(20, 60_000, accountRateLimitKey), async (req, res) => {
    const order = persistence ? await persistence.refreshOrder(store, String(req.params.id)) : store.orders.get(String(req.params.id));
    if (!order || (order.userId !== req.principal!.sub && !req.principal!.permissions.includes("orders:read") && !req.principal!.permissions.includes("*")))
      throw new AppError(404, "ORDER_NOT_FOUND", "Order not found");
    return sendOrderInvoice(req, res, order);
  });
  const creditListPath = "/api/v1/orders/:id/gst-credit-notes";
  const financeCreditPath = "/api/v1/admin/orders/:id/gst-credit-notes";
  const creditDb = () => {
    if (!persistence?.db) throw new AppError(503, "DATABASE_REQUIRED", "GST credit notes require the store database.");
    return persistence.db;
  };
  app.get(creditListPath, auth, validate(gstCreditOrderParams, "params"), async (req, res) => {
    const orderId = String(req.params.id);
    const staff = req.principal!.permissions.some(permission => permission === "*" || permission === "orders:read");
    return ok(res.set("Cache-Control", "private, no-store"), await getGstCredits(creditDb(), orderId, staff ? undefined : req.principal!.sub));
  });
  const financeCreditAccess = authorize("orders:read", "orders:refund");
  app.get(financeCreditPath, auth, financeCreditAccess, validate(gstCreditOrderParams, "params"), async (req, res) =>
    ok(res.set("Cache-Control", "private, no-store"), await getGstCredits(creditDb(), String(req.params.id), undefined, true)));
  app.post(financeCreditPath, auth, financeCreditAccess, limiter(12, 60_000, accountRateLimitKey), validate(gstCreditOrderParams, "params"), validate(gstCreditInput), async (req, res) =>
    ok(res.set("Cache-Control", "private, no-store"), await issueGstCredit(creditDb(), String(req.params.id), req.body, req.principal!.sub), "GST credit note issued"));
  app.get(`${creditListPath}/:refundId/pdf`, auth, limiter(20, 60_000, accountRateLimitKey), validate(gstCreditPdfParams, "params"), async (req, res) => {
    const staff = req.principal!.permissions.some(permission => permission === "*" || permission === "orders:read");
    const { note, snapshot } = await getGstCreditPdf(creditDb(), String(req.params.id), String(req.params.refundId), staff ? undefined : req.principal!.sub);
    const pdf = await generateCreditNotePdf(note, snapshot, readInvoiceLogo);
    await auditDocument(creditDb(), req.principal!.sub, "order", String(req.params.id), "gst_credit_note");
    return res.type("pdf").set("Cache-Control", "private, no-store").attachment(creditFilename(note.number)).send(pdf);
  });
  const orderMessagePath = "/api/v1/admin/orders/:id/email";
  app.post(orderMessagePath, auth, authorize("orders:read", "orders:notify"), limiter(8, 60_000, accountRateLimitKey), validate(orderMessageParams, "params"), validate(orderMessageRequest), async (req, res) => {
    if (!persistence) throw new AppError(503, "DATABASE_REQUIRED", "Order email requires the order database.");
    const seller = req.body.kind === "INVOICE" ? invoiceSeller(await readStorefront(requestHostname(req))) : undefined;
    const result = await queueAdminOrderMessage(persistence.db, String(req.params.id), req.body, req.principal!.sub, config.NODE_ENV !== "production", seller, readInvoiceLogo);
    return ok(res, result, result.status === "LOCAL_PREVIEW" ? "Local email preview saved" : "Email request recorded", result.replayed ? 200 : 201);
  });
  app.get(`${orderMessagePath}/:messageId`, auth, authorize("orders:read", "orders:notify"), limiter(20, 60_000, accountRateLimitKey), validate(orderMessagePreviewParams, "params"), async (req, res) => {
    if (!persistence || config.NODE_ENV === "production") throw new AppError(404, "ORDER_MESSAGE_NOT_FOUND", "Local order message not found.");
    return ok(res, await readLocalOrderMessage(persistence.db, String(req.params.id), String(req.params.messageId)));
  });
  app.get(`${orderMessagePath}/:messageId/attachment`, auth, authorize("orders:read", "orders:notify"), limiter(10, 60_000, accountRateLimitKey), validate(orderMessagePreviewParams, "params"), async (req, res) => {
    if (!persistence || config.NODE_ENV === "production") throw new AppError(404, "ORDER_MESSAGE_NOT_FOUND", "Local invoice attachment not found.");
    const { filename, pdf } = await readLocalOrderInvoice(persistence.db, String(req.params.id), String(req.params.messageId));
    return res.attachment(filename).type("application/pdf").send(pdf);
  });
  const submitReturn = async (actor: ReturnRequestActor, input: ReturnRequestInput) => {
      if (persistence) {
        const { request: created, duplicate } = await persistence.createReturnRequest(actor, input);
        await persistence.refreshOrder(store, input.orderId);
        const request = {
          id: created.id,
          orderId: created.orderId,
          userId: created.userId || undefined,
          reason: created.reason,
          reasonCode: created.reasonCode,
          reasonLabel: created.reasonLabel,
          notes: created.notes || undefined,
          status: created.status,
          createdAt: created.createdAt.toISOString(),
          updatedAt: created.updatedAt.toISOString(),
          exchange: exchangeDto(created.exchange),
          items: created.items.map((item) => ({
            id: item.id,
            orderItemId: item.orderItemId,
            variantId: item.orderItem.variantId,
            name: item.orderItem.name,
            sku: item.orderItem.sku,
            quantity: item.quantity,
            condition: item.condition || undefined,
          })),
        };
        store.returns.set(request.id, request);
        return { request, duplicate };
      }
      if (input.replacementVariantId) throw new AppError(503, "DATABASE_REQUIRED", "Replacement requests require the local database");
      const order = store.orders.get(input.orderId);
      if (!order || (actor.source === "CUSTOMER" && order.userId !== actor.id))
        throw new AppError(404, "ORDER_NOT_FOUND", "Order not found");
      if (actor.source === "ADMIN") assertAdminReturnOrder({ userId: order.userId, snapshot: order.invoiceSnapshot });
      if (actor.operationKey) {
        for (const event of order.history) {
          if (event.actor !== actor.id || event.source !== actor.source || event.to !== "RETURN_REQUESTED") continue;
          const replayId = getReturnReplay(event.metadata, actor);
          if (!replayId) continue;
          const request = store.returns.get(replayId);
          if (!request || request.orderId !== order.id)
            throw new AppError(409, "RETURN_REQUEST_NOT_FOUND", "The previously recorded return needs review");
          return { request, duplicate: true };
        }
      }
      const eligibility = returnEligibility(order, [...store.returns.values()]);
      if (!eligibility.eligible) throw new AppError(409, "RETURN_NOT_AVAILABLE", eligibility.reason!);
      const deadlineOverride = checkReturnDeadline(order.invoiceSnapshot?.returnRequestWindowDays, firstDelivery(order.history), actor.source === "ADMIN" ? actor.deadlineReviewReason : undefined);
      const selections = input.items || eligibility.remainingItems;
      const seen = new Set<string>();
      const items = selections.map(
        (selection: { variantId: string; quantity: number }) => {
          if (seen.has(selection.variantId))
            throw new AppError(
              400,
              "DUPLICATE_RETURN_ITEM",
              "Each product variant can be selected only once",
            );
          seen.add(selection.variantId);
          const line = order.lines.find(
            (candidate) => candidate.variantId === selection.variantId,
          );
          if (!line || selection.quantity > (eligibility.remainingItems.find(item => item.variantId === selection.variantId)?.quantity || 0))
            throw new AppError(
              422,
              "INVALID_RETURN_QUANTITY",
              "Return quantity exceeds the purchased quantity",
            );
          return {
            id: crypto.randomUUID(),
            orderItemId: selection.variantId,
            variantId: selection.variantId,
            name: line.name,
            sku: line.sku,
            quantity: selection.quantity,
          };
        },
      );
      const createdAt = new Date().toISOString();
      const request = {
        id: crypto.randomUUID(),
        orderId: order.id,
        userId: order.userId,
        ...snapshotDefaultReturnReason(input.reasonCode, input.reason),
        status: "REQUESTED",
        createdAt,
        updatedAt: createdAt,
        items,
      };
      store.transitionOrder(order.id, "RETURN_REQUESTED", actor.id, actor.source);
      if (actor.operationKey || request.reasonCode) order.history.at(-1)!.metadata = { returnRequestId: request.id,
        ...(actor.operationKey && { operationKey: actor.operationKey, bodyHash: actor.bodyHash }),
        ...(request.reasonCode && { reasonCode: request.reasonCode }) };
      if (actor.source === "ADMIN") {
        order.history.at(-1)!.metadata = { returnRequestId: request.id, reasonCode: actor.reasonCode, operationKey: actor.operationKey, bodyHash: actor.bodyHash, ...(deadlineOverride ? { deadlineReviewReason: actor.deadlineReviewReason } : {}) };
        store.auditLogs.unshift({
          id: crypto.randomUUID(), actor: actor.id, action: "return.requested", resource: "return_request", resourceId: request.id,
          after: { orderId: order.id, itemCount: items.length, totalQuantity: items.reduce((sum, item) => sum + item.quantity, 0), source: actor.source, reasonCode: actor.reasonCode, ...(deadlineOverride ? { deadlineOverride: true } : {}) }, createdAt,
        });
      }
      store.returns.set(request.id, request);
      return { request, duplicate: false };
  };
  app.post(
    "/api/v1/account/returns",
    auth,
    validate(returnSchema),
    async (req, res) => {
      const actor = customerReturnActor(req.body, req.principal!.sub, req.get("Idempotency-Key"));
      const { request, duplicate } = await submitReturn(actor, req.body);
      return ok(res, customerReturnDto(request), duplicate ? "Return already requested" : "Return requested", duplicate ? 200 : 201);
    },
  );
  app.get("/api/v1/account/orders/:id/exchange-options", auth, limiter(30, 60_000, accountRateLimitKey), async (req, res) => {
    if (req.principal!.role !== "CUSTOMER") throw new AppError(403, "CUSTOMER_ACCOUNT_REQUIRED", "An active customer account is required");
    if (!persistence) return ok(res, []);
    return ok(res, await readExchangeOptions(persistence.db, String(req.params.id), req.principal!.sub));
  });
  app.get("/api/v1/account/returns/reasons", auth, limiter(30, 60_000, accountRateLimitKey), async (req, res) => {
    if (req.principal!.role !== "CUSTOMER") throw new AppError(403, "CUSTOMER_ACCOUNT_REQUIRED", "An active customer account is required");
    return ok(res, await activeReturnReasons(persistence?.db));
  });
  app.post("/api/v1/account/returns/:id/photos", auth, limiter(12, 60_000, accountRateLimitKey), validate(returnLogisticsParams, "params"), productImageUpload, async (req, res) => {
    if (!persistence?.db) throw new AppError(503, "DATABASE_REQUIRED", "Return photos require the store database.");
    if (!req.file) throw new AppError(400, "RETURN_PHOTO_REQUIRED", "Choose a photo first.");
    return ok(res, await attachReturnPhoto(persistence.db, String(req.params.id), req.principal!.sub, req.file.buffer), "Photo saved");
  });
  const sendPrivateReturnPhoto = async (req: express.Request, res: express.Response, userId?: string) => {
    if (!persistence?.db) throw new AppError(404, "RETURN_PHOTO_NOT_FOUND", "Return photo not found.");
    const photo = await readReturnPhoto(persistence.db, String(req.params.id), String(req.params.photoId), userId);
    return res.type(photo.mimeType).attachment("return-photo.webp").type(photo.mimeType).send(Buffer.from(photo.content));
  };
  app.get("/api/v1/account/returns/:id/photos/:photoId", auth, validate(returnPhotoParams, "params"), async (req, res) => sendPrivateReturnPhoto(req, res, req.principal!.sub));
  app.get("/api/v1/admin/returns/:id/photos/:photoId", auth, authorize("returns:read"), validate(returnPhotoParams, "params"), async (req, res) => sendPrivateReturnPhoto(req, res));
  registerLocalReturnCarrier(app, { db: persistence?.db, environment: config.NODE_ENV, databaseUrl: config.DATABASE_URL, auth, limiter });
  app.get("/api/v1/admin/returns/:id/logistics", auth, authorize("returns:read"), validate(returnLogisticsParams, "params"), async (req, res) => {
    const id = String(req.params.id);
    const logistics = persistence?.db ? (await readReturnLogistics(persistence.db, [id])).get(id) : undefined;
    if (!logistics) throw new AppError(404, "RETURN_NOT_FOUND", "Return request not found.");
    return ok(res, logistics);
  });
  app.put("/api/v1/admin/returns/:id/logistics", auth, authorize("returns:read", "returns:update", "shipping:create"), validate(returnLogisticsParams, "params"), validate(returnPickupRequest), async (req, res) => {
    if (!persistence?.db) throw new AppError(503, "DATABASE_REQUIRED", "Pickup management requires the store database.");
    return ok(res, await updateReturnPickup(persistence.db, String(req.params.id), req.principal!.sub, req.body), "Pickup updated");
  });
  app.get("/api/v1/account/returns", auth, async (req, res) => {
    if (persistence) {
      const items = await persistence.listCustomerReturns(req.principal!.sub);
      const ids = [...new Set(items.map(item => item.orderId))];
      const [orders, history, logistics] = await Promise.all([persistence.readCustomerOrders(req.principal!.sub, ids), persistence.readManualReimbursementHistory(ids), persistence.db ? readReturnLogistics(persistence.db, items.map(item => item.id)) : new Map()]);
      return ok(
        res,
        items.map((item) => {
          const order = orders.find(order => order.id === item.orderId);
          const selection = { ...item, items: item.items.map(entry => ({ variantId: entry.orderItem.variantId, quantity: entry.quantity })) };
          const reimbursement = order && (!item.exchange || item.exchange.status === "CANCELLED") ? customerReimbursement(manualReimbursementDetail(order, selection, reimbursementRecords(history.filter(event => event.orderId === order.id)))) : null;
          return { ...customerReturnDto({
          id: item.id,
          orderId: item.orderId,
          reason: item.reason,
          reasonCode: item.reasonCode,
          reasonLabel: item.reasonLabel,
          notes: item.notes || null,
          status: item.status,
          createdAt: item.createdAt,
          updatedAt: item.updatedAt,
          reimbursement,
          exchange: exchangeDto(item.exchange),
          items: item.items.map((entry) => ({
            id: entry.id,
            variantId: entry.orderItem.variantId,
            name: entry.orderItem.name,
            sku: entry.orderItem.sku,
            quantity: entry.quantity,
            condition: entry.condition || null,
          })),
        }), ...logistics.get(item.id), refund: item.refund ? { status: item.refund.status, amount: Number(item.refund.amount), createdAt: item.refund.createdAt } : null }; }),
      );
    }
    return ok(
      res,
      [...store.returns.values()]
        .filter((item) => item.userId === req.principal!.sub)
        .sort((left, right) => right.createdAt.localeCompare(left.createdAt))
        .slice(0, 100)
        .map(item => {
          const order = store.orders.get(item.orderId);
          return customerReturnDto({ ...item, reimbursement: order ? customerReimbursement(manualReimbursementDetail(order, item, reimbursementRecords(order.history))) : null });
        }),
    );
  });
  const customerSupportDto = (ticket: {
    id: string;
    number: string;
    subject: string;
    priority: string;
    status: string;
    createdAt: string | Date;
    updatedAt?: string | Date;
    satisfaction?: number | null;
    category?: string;
    orderId?: string | null;
    escalatedAt?: Date | null;
    messages: Array<{
      id: string;
      body: string;
      internal: boolean;
      createdAt: string | Date;
    }>;
  }) => ({
    id: ticket.id,
    number: ticket.number,
    subject: ticket.subject,
    priority: ticket.priority,
    status: ticket.status,
    createdAt: ticket.createdAt,
    updatedAt: ticket.updatedAt || ticket.createdAt,
    ...(ticket.satisfaction != null && { satisfaction: ticket.satisfaction }),
    ...(ticket.category && { category: ticket.category }),
    ...(ticket.orderId && { orderId: ticket.orderId }),
    ...(ticket.escalatedAt && { escalatedAt: ticket.escalatedAt }),
    messages: ticket.messages
      .filter((message) => !message.internal)
      .slice(-200)
      .sort(
        (left, right) =>
          new Date(left.createdAt).getTime() - new Date(right.createdAt).getTime(),
      )
      .map((message) => ({
        id: message.id,
        body: message.body,
        createdAt: message.createdAt,
      })),
  });
  const guestSupportPath = "/api/v1/storefront/contact";
  const guestSupportDb = () => {
    if (!persistence?.db) throw new AppError(503, "SUPPORT_UNAVAILABLE", "The support form is temporarily unavailable.");
    return persistence.db;
  };
  const contactResponse = (res: express.Response, data: unknown, status = 200) => ok(res.set("Cache-Control", "no-store"), data, "Support conversation", status);
  app.post(guestSupportPath, limiter(5, 60_000), validate(guestSupportCreate), async (req, res) =>
    contactResponse(res, await createGuestSupport(guestSupportDb(), req.body), 201));
  app.get(`${guestSupportPath}/:id`, limiter(40, 60_000), validate(guestSupportId, "params"), async (req, res) =>
    contactResponse(res, await visitGuestSupport(guestSupportDb(), String(req.params.id), req.get("x-support-session"))));
  app.post(`${guestSupportPath}/:id/replies`, limiter(12, 60_000), validate(guestSupportId, "params"), validate(guestSupportReply), async (req, res) =>
    contactResponse(res, await visitGuestSupport(guestSupportDb(), String(req.params.id), req.get("x-support-session"), req.body.message), 201));
  app.post(
    "/api/v1/account/support",
    auth,
    limiter(12, 60_000, accountRateLimitKey),
    validate(supportTicketSchema),
    async (req, res) => {
      if (persistence)
        return ok(
          res,
          customerSupportDto(
            await persistence.createSupportTicket(req.principal!.sub, req.body),
          ),
          "Support ticket created",
          201,
        );
      if (req.body.orderId && store.orders.get(req.body.orderId)?.userId !== req.principal!.sub)
        throw new AppError(404, "ORDER_NOT_FOUND", "That order is not available for this account.");
      if (!req.body.orderId && ["ORDER", "PAYMENT", "RETURN"].includes(req.body.category))
        throw new AppError(422, "SUPPORT_ORDER_REQUIRED", "Choose the order related to your question.");
      const createdAt = new Date().toISOString(),
        ticket = {
          id: crypto.randomUUID(),
          number: `SUP-${Date.now().toString(36).toUpperCase()}-${crypto
            .randomBytes(3)
            .toString("hex")
            .toUpperCase()}`,
          userId: req.principal!.sub,
          subject: req.body.subject,
          priority: req.body.priority,
          category: req.body.category,
          orderId: req.body.orderId,
          status: "OPEN",
          createdAt,
          messages: [
            {
              id: crypto.randomUUID(),
              authorId: req.principal!.sub,
              body: req.body.message,
              internal: false,
              createdAt,
            },
          ],
        };
      store.supportTickets.set(ticket.id, ticket);
      return ok(res, customerSupportDto(ticket), "Support ticket created", 201);
    },
  );
  app.get("/api/v1/account/support", auth, async (req, res) =>
    ok(
      res,
      persistence
        ? (await persistence.listSupportTickets(req.principal!.sub)).map(
            customerSupportDto,
          )
        : [...store.supportTickets.values()]
            .filter((ticket) => ticket.userId === req.principal!.sub)
            .sort((left, right) =>
              String(right.updatedAt || right.createdAt).localeCompare(
                String(left.updatedAt || left.createdAt),
              ),
            )
            .slice(0, 50)
            .map(customerSupportDto),
    ),
  );
  app.post("/api/v1/account/support/:id/feedback", auth, limiter(12, 60_000, accountRateLimitKey), validate(supportFeedbackParams, "params"), validate(supportFeedbackSchema), async (req, res) => {
    if (!persistence) throw new AppError(503, "DATABASE_REQUIRED", "Support feedback requires the order database.");
    return ok(res, await saveSupportFeedback(persistence.db, String(req.params.id), req.principal!.sub, req.body.score), "Support rating saved");
  });
  app.post(
    "/api/v1/account/support/:id/replies",
    auth,
    validate(customerSupportReplySchema),
    async (req, res) => {
      if (persistence)
        return ok(
          res,
          customerSupportDto(
              await persistence.replySupportTicket(
              String(req.params.id),
              req.principal!.sub,
              req.body.message,
              undefined,
              req.principal!.sub,
              ),
          ),
          "Reply added",
          201,
        );
      const ticket = store.supportTickets.get(String(req.params.id));
      if (!ticket || ticket.userId !== req.principal!.sub)
        throw new AppError(404, "TICKET_NOT_FOUND", "Support ticket not found");
      const repliedAt = new Date().toISOString();
      ticket.messages.push({
        id: crypto.randomUUID(),
        authorId: req.principal!.sub,
        body: req.body.message,
        internal: false,
        createdAt: repliedAt,
      });
      ticket.status = "OPEN";
      ticket.updatedAt = repliedAt;
      return ok(res, customerSupportDto(ticket), "Reply added", 201);
    },
  );
  app.get("/api/v1/admin/orders/export", auth, authorize("orders:read", "orders:export"), limiter(10, 60_000, accountRateLimitKey), validate(orderExportSchema, "query"), async (req, res) => {
    const query = req.query as OrderExportQuery;
    const { from, until } = orderExportDates(query);
    const csv = persistence ? await persistence.exportAdminOrders(req.principal!.sub, query) : exportOrdersCsv(
      [...store.orders.values()].filter(order => (!query.status || order.status === query.status) && (!from || new Date(order.createdAt) >= from) && (!until || new Date(order.createdAt) < until)
        && (!query.queue || newOrderStatuses.some(status => order.status === status))
        && (!query.archive || query.archive === "all" || Boolean(order.workspace?.archivedAt) === (query.archive === "archived")))
        .sort((left, right) => right.createdAt.localeCompare(left.createdAt) || right.id.localeCompare(left.id))
        .map(order => ({ ...order, currency: order.payment?.currency || "INR" })),
    );
    return res.attachment("pikaanghana-orders.csv").type("text/csv").send(csv);
  });
  app.get(
    "/api/v1/admin/orders/:id/packing-slip",
    auth,
    authorize("orders:read"),
    limiter(30, 60_000, accountRateLimitKey),
    async (req, res) => {
      const order = await readAdminOrder(String(req.params.id));
      const storefront = await readStorefront(requestHostname(req));
      const pdf = await generatePackingSlipPdf(storefront.storeName, order);
      if (persistence?.db) await auditDocument(persistence.db, req.principal!.sub, "order", order.id, "packing_slip");
      const number = order.number.replace(/[^A-Za-z0-9_-]/g, "");
      return res.set("Cache-Control", "private, no-store")
        .attachment(`packing-slip-${number}.pdf`).send(pdf);
    },
  );
  app.get(
    "/api/v1/admin/orders/:id",
    auth,
    authorize("orders:read"),
    async (req, res) => {
      const order = await readAdminOrder(String(req.params.id));
      const orderView = persistence ? await persistence.readAdminOrderView(order.id) : memoryAdminOrderViews(order);
      await accessed(req, "order", order.id);
      return ok(res, { ...adminOrderDto(order, order.userId ? store.users.get(order.userId) : undefined), orderView });
    },
  );
  const saveWorkspace = async (id: string, actorId: string, input: OrderWorkspaceUpdate | OrderArchiveUpdate) => {
    if (persistence) return persistence.saveOrderWorkspace(id, actorId, input);
    const order = await readAdminOrder(id);
    const current = order.workspace ?? orderWorkspace(null);
    const next = updateOrderWorkspace(current, order.status, input, Boolean(order.userId), order.invoiceSnapshot?.redacted);
    if (next !== current) {
      order.workspace = next;
      store.auditLogs.unshift({ action: "details" in input ? "order.workspace_updated" : input.archived ? "order.archived" : "order.unarchived", resource: "order", resourceId: id, actorId, revision: next.revision, createdAt: new Date().toISOString() });
    }
    return next;
  };
  app.put("/api/v1/admin/orders/:id/workspace", auth, authorize("orders:read", "orders:update"), validate(orderWorkspaceSchema), async (req, res) =>
    ok(res, await saveWorkspace(String(req.params.id), req.principal!.sub, req.body), "Order details saved"),
  );
  app.patch("/api/v1/admin/orders/:id/archive", auth, authorize("orders:read", "orders:update"), validate(orderArchiveSchema), async (req, res) =>
    ok(res, await saveWorkspace(String(req.params.id), req.principal!.sub, req.body), req.body.archived ? "Order archived" : "Order restored"),
  );
  const orderEditingDb = () => {
    if (!persistence?.db) throw new AppError(503, "DATABASE_REQUIRED", "This order action requires the order database.");
    return persistence.db;
  };
  const revisionContext = async (req: express.Request) => ({
    settings: await readStorefront(requestHostname(req)), allowDevelopment: config.NODE_ENV !== "production", secret: config.JWT_SECRET,
    canDiscount: req.principal!.permissions.some(permission => permission === "*" || permission === "orders:discount"),
  });
  const editAccess = authorize("orders:read", "orders:update");
  app.get("/api/v1/admin/order-edit/items", auth, editAccess, limiter(60, 60_000, accountRateLimitKey), validate(orderItemSearch, "query"), async (req, res) =>
    ok(res, await searchOrderVariants(orderEditingDb(), String(req.query.q))),
  );
  app.post("/api/v1/admin/orders/:id/revision/preview", auth, editAccess, limiter(40, 60_000, accountRateLimitKey), validate(orderRevisionParams, "params"), validate(orderRevisionInput), async (req, res) =>
    ok(res, await previewPlacedOrder(orderEditingDb(), String(req.params.id), req.body, await revisionContext(req))),
  );
  app.post("/api/v1/admin/orders/:id/revision", auth, editAccess, limiter(15, 60_000, accountRateLimitKey), validate(orderRevisionParams, "params"), validate(orderRevisionApply), async (req, res) => {
    const result = await applyPlacedOrder(orderEditingDb(), String(req.params.id), req.principal!.sub, req.body, await revisionContext(req));
    const updated = await readAdminOrder(result.orderId);
    return ok(res, { ...result, order: adminOrderDto(updated, updated.userId ? store.users.get(updated.userId) : undefined) }, "Placed order updated");
  });
  app.patch("/api/v1/admin/orders/bulk/actions", auth, editAccess, limiter(8, 60_000, accountRateLimitKey), validate(orderBulkInput), async (req, res) => {
    const db = orderEditingDb();
    const { orders, action } = req.body as ReturnType<typeof orderBulkInput.parse>;
    const actorId = req.principal!.sub;
    const results = [];
    for (const { id, revision } of orders) {
      try {
        if (action === "ARCHIVE" || action === "RESTORE") await saveWorkspace(id, actorId, { revision, archived: action === "ARCHIVE" });
        else await stageBulkOrder(db, id, revision, action, actorId, (orderId, from, to, actor, source, closedPayment, expectedRevision) =>
          persistence!.transitionOrder(orderId, from, to, actor, source, closedPayment, undefined, expectedRevision));
        results.push({ id, success: true as const });
      } catch (error) {
        if (!(error instanceof AppError)) throw error;
        results.push({ id, success: false as const, code: error.code, message: error.message });
      }
    }
    return ok(res, { results }, "Bulk order action recorded");
  });
  app.get(
    "/api/v1/admin/orders",
    auth,
    authorize("orders:read"),
    async (req, res) => {
      const parsePositiveInteger = (
        value: unknown,
        fallback: number,
        maximum: number,
        name: string,
      ) => {
        if (value === undefined) return fallback;
        const raw = String(value);
        if (!/^\d+$/.test(raw))
          throw new AppError(400, "INVALID_PAGINATION", `${name} must be a positive integer`);
        const parsed = Number(raw);
        if (parsed < 1 || parsed > maximum)
          throw new AppError(400, "INVALID_PAGINATION", `${name} must be between 1 and ${maximum}`);
        return parsed;
      };
      const page = parsePositiveInteger(req.query.page, 1, 1_000, "page");
      const pageSize = parsePositiveInteger(req.query.pageSize, 20, 100, "pageSize");
      const search = String(req.query.search || "").trim();
      if (search.length > 120)
        throw new AppError(400, "INVALID_SEARCH", "Order search cannot exceed 120 characters");
      const requestedStatus = String(req.query.status || "").trim().toUpperCase();
      const archive = archiveViewSchema.safeParse(req.query.archive);
      if (!archive.success) throw new AppError(400, "INVALID_ARCHIVE_FILTER", "Choose active, archived or all orders");
      const sort = req.query.sort ?? "latest";
      if (sort !== "latest" && sort !== "oldest") throw new AppError(400, "INVALID_ORDER_SORT", "Choose latest or oldest orders first");
      const tag = String(req.query.tag || "").trim().replace(/\s+/g, " ").toLowerCase();
      if (tag.length > 40 || (tag && !/^[\p{L}\p{M}\p{N} _.-]+$/u.test(tag))) throw new AppError(400, "INVALID_ORDER_TAG", "Enter a valid order tag");
      const range = orderExportSchema.safeParse({ from: req.query.from, to: req.query.to });
      if (!range.success) throw new AppError(400, "INVALID_ORDER_DATES", "Enter valid order dates with the end date on or after the start date");
      const { from, until } = orderExportDates(range.data);
      const allowedStatuses = new Set([
        "PENDING",
        "PAYMENT_PENDING",
        "PAID",
        "CONFIRMED",
        "PROCESSING",
        "PACKED",
        "SHIPPED",
        "OUT_FOR_DELIVERY",
        "DELIVERED",
        "CANCELLED",
        "RETURN_REQUESTED",
        "RETURN_APPROVED",
        "RETURNED",
        "REFUND_PENDING",
        "REFUNDED",
        "FAILED",
      ]);
      if (requestedStatus && !allowedStatuses.has(requestedStatus))
        throw new AppError(400, "INVALID_ORDER_STATUS", "Unknown order status filter");
      const view = adminOrderViewSchema.safeParse({ payment: req.query.payment, fulfilment: req.query.fulfilment, channel: req.query.channel, customer: req.query.customer, queue: req.query.queue });
      if (!view.success) throw new AppError(400, "INVALID_ORDER_VIEW", "Choose an available payment, fulfilment, sales channel or order view and enter up to 120 characters for customer search.");
      const customerSearch = view.data.customer?.toLowerCase();

      const allOrders = persistence ? [] : [...store.orders.values()];
      const matches = (order: (typeof allOrders)[number]) => {
        if (requestedStatus && order.status !== requestedStatus) return false;
        if (view.data.queue && !newOrderStatuses.some(status => order.status === status)) return false;
        if (archive.data !== "all" && Boolean(order.workspace?.archivedAt) !== (archive.data === "archived")) return false;
        if (tag && !order.workspace?.details.tags.includes(tag)) return false;
        if ((from && new Date(order.createdAt) < from) || (until && new Date(order.createdAt) >= until)) return false;
        if (!matchesAdminOrderViews(memoryAdminOrderViews(order), view.data)) return false;
        const customer = order.userId ? store.users.get(order.userId) : undefined;
        const contact = order.invoiceSnapshot?.contact;
        const customerFields = [
          customer?.name,
          customer?.email,
          customer?.mobile,
          contact?.name,
          contact?.email,
          contact?.phone,
        ];
        const includes = (values: Array<string | null | undefined>, query: string) => values.some(value => (value || "").toLowerCase().includes(query));
        if (customerSearch && !includes(customerFields, customerSearch)) return false;
        return !search || includes([order.number, ...customerFields, ...order.lines.flatMap(line => [line.name, line.sku])], search.toLowerCase());
      };
      const memoryFiltered = persistence
        ? []
        : allOrders
            .filter(matches)
            .sort(
              (left, right) =>
                (sort === "oldest" ? -1 : 1) * (right.createdAt.localeCompare(left.createdAt) || right.id.localeCompare(left.id)),
            );
      const persisted = persistence
        ? await persistence.listAdminOrdersPage({
            page,
            pageSize,
            search: search || undefined,
            archive: archive.data,
            sort,
            tag: tag || undefined,
            from,
            until,
            ...view.data,
            status: requestedStatus
              ? (requestedStatus as Parameters<PrismaPersistence["listAdminOrdersPage"]>[0]["status"])
              : undefined,
          })
        : null;
      const selectedOrders = persisted
        ? persisted.orders
        : memoryFiltered.slice((page - 1) * pageSize, page * pageSize);
      for (const order of selectedOrders) store.orders.set(order.id, order);
      const filteredTotal = persisted?.filteredTotal ?? memoryFiltered.length;
      const terminalStatuses = new Set(["CANCELLED", "FAILED", "REFUNDED"]);
      const summary =
        persisted?.summary ||
        {
          totalOrders: allOrders.length,
          activeCount: allOrders.filter((order) => !order.workspace?.archivedAt && !terminalStatuses.has(order.status)).length,
          readyToShip: allOrders.filter((order) => !order.workspace?.archivedAt && order.status === "PACKED").length,
          orderValue: allOrders
            .filter((order) => !["CANCELLED", "FAILED"].includes(order.status))
            .reduce((total, order) => total + order.total, 0),
          currency: "INR",
        };
      return ok(
        res,
        {
          items: selectedOrders.map((order) => ({
            ...adminOrderDto(
              order,
              order.userId ? store.users.get(order.userId) : undefined,
            ),
            orderView: persisted?.views.get(order.id) ?? memoryAdminOrderViews(order),
          })),
          pagination: {
            page,
            pageSize,
            total: filteredTotal,
            totalPages: Math.max(1, Math.ceil(filteredTotal / pageSize)),
          },
          summary,
        },
      );
    },
  );
  app.get(
    "/api/v1/admin/payments",
    auth,
    authorize("payments:read"),
    async (req, res) => {
      const data = persistence
          ? await persistence.listPayments()
          : [...store.orders.values()]
              .filter((order) => order.payment)
              .map((order) => ({
                orderNumber: order.number,
                amount: order.total,
                currency: "INR",
                ...order.payment,
              }));
      await accessed(req, "payment");
      return ok(res, data);
    },
  );
  for (const [kind, permission, querySchema] of [
    ["payments", "payments:read", paymentReportQuery],
    ["shipping", "orders:read", shippingReportQuery],
  ] as const) {
    const path = `/api/v1/admin/${kind}/report`;
    const readReport = (query: CommerceReportQuery, exportedBy?: string) => persistence
      ? readAdminCommerceReport(persistence.db, kind, query, exportedBy)
      : Promise.resolve(memoryCommerceReport(kind, store.orders.values(), query));
    app.get(path, auth, authorize(permission), limiter(30, 60_000, accountRateLimitKey), validate(querySchema, "query"), async (req, res) => {
      const report = await readReport(req.query as CommerceReportQuery);
      return ok(res, { ...report, rows: report.rows.slice(0, commerceReportPreviewLimit) });
    });
    app.get(`${path}/export`, auth, authorize(permission, `${kind}:export`), limiter(10, 60_000, accountRateLimitKey), validate(querySchema, "query"), async (req, res) => {
      const report = await readReport(req.query as CommerceReportQuery, req.principal!.sub);
      return res.attachment(`pikaanghana-${kind}-report.csv`).type("text/csv").send(commerceReportCsv(report));
    });
  }
  const settlementDatabase = () => {
    if (!persistence?.db) throw new AppError(503, "DATABASE_REQUIRED", "Payment settlements require the order database.");
    return persistence.db;
  };
  const localSettlementSync = createLocalSettlementSync(persistence?.db, config);
  const financePath = "/api/v1/admin/payments/finance-ledger";
  app.get(financePath, auth, authorize("payments:read"), limiter(20, 60_000, accountRateLimitKey), validate(financeLedgerQuery, "query"), async (req, res) => {
    const { page, ...query } = req.query as unknown as ReturnType<typeof financeLedgerQuery.parse>;
    return ok(res, await financeLedger(settlementDatabase(), query, page));
  });
  app.get(`${financePath}/export`, auth, authorize("payments:read", "payments:export"), limiter(10, 60_000, accountRateLimitKey), validate(financeLedgerExportQuery, "query"), async (req, res) => {
    const report = await financeLedger(settlementDatabase(), req.query as unknown as ReturnType<typeof financeLedgerExportQuery.parse>, 1, req.principal!.sub);
    return res.attachment("pikaanghana-finance-ledger.csv").type("text/csv").send(financeLedgerCsv(report.rows));
  });
  const riskMonitorPath = "/api/v1/admin/payments/risk-monitor";
  app.get(riskMonitorPath, auth, authorize("payments:read"), limiter(20, 60_000, accountRateLimitKey), validate(paymentRiskQuery, "query"), async (req, res) =>
    ok(res, await scanPaymentRisk(settlementDatabase(), Number(req.query.days))),
  );
  app.post(riskMonitorPath, auth, authorize("payments:read", "payments:review"), limiter(10, 60_000, accountRateLimitKey), validate(paymentRiskQuery), async (req, res) =>
    ok(res, await scanPaymentRisk(settlementDatabase(), req.body.days, req.principal!.sub)),
  );
  const manualReceiptPath = "/api/v1/admin/payments/manual-bank";
  const assertLocalManualBank = () => {
    if (!localPaymentsAllowed(config.NODE_ENV, config.DATABASE_URL)) throw new AppError(404, "MANUAL_BANK_UNAVAILABLE", "Local bank transfers are unavailable.");
  };
  app.get(manualReceiptPath, auth, authorize("payments:read"), limiter(25, 60_000, accountRateLimitKey), validate(manualReceiptQuery, "query"), async (req, res) => {
    assertLocalManualBank();
    return ok(res, await readManualPayment(settlementDatabase(), String(req.query.orderNumber)));
  });
  app.post(`${manualReceiptPath}/:id`, auth, authorize("payments:read", "settlements:update"), limiter(15, 60_000, accountRateLimitKey), validate(codConfirmationParams, "params"), validate(manualReceiptInput), async (req, res) => {
    assertLocalManualBank();
    return ok(res, await recordManualPayment(settlementDatabase(), String(req.params.id), req.body, req.principal!.sub), "Bank transfer recorded");
  });
  const codConfirmationPath = "/api/v1/admin/payments/cod-confirmation";
  app.get(codConfirmationPath, auth, authorize("payments:read"), limiter(25, 60_000, accountRateLimitKey), validate(codConfirmationQuery, "query"), async (req, res) =>
    ok(res, await readCodConfirmation(settlementDatabase(), String(req.query.orderNumber))),
  );
  app.post(`${codConfirmationPath}/:id`, auth, authorize("payments:read", "payments:review"), limiter(15, 60_000, accountRateLimitKey), validate(codConfirmationParams, "params"), validate(codConfirmationRequest), async (req, res) =>
    ok(res, await confirmCodOrder(settlementDatabase(), String(req.params.id), req.body, req.principal!.sub), "Cash on delivery verified"),
  );
  const receivablesReportPath = "/api/v1/admin/payments/receivables-report";
  app.get(receivablesReportPath, auth, authorize("payments:read"), limiter(30, 60_000, accountRateLimitKey), validate(receivablesReportQuery, "query"), async (req, res) =>
    ok(res, await readAdminReceivablesReport(settlementDatabase(), req.query as unknown as ReceivablesReportQuery)),
  );
  app.get(`${receivablesReportPath}/export`, auth, authorize("payments:read", "payments:export"), limiter(10, 60_000, accountRateLimitKey), validate(receivablesReportExportQuery, "query"), async (req, res) => {
    const report = await exportAdminReceivablesReport(settlementDatabase(), req.query as unknown as ReceivablesReportExportQuery, req.principal!.sub);
    return res.attachment("pikaanghana-receivables-report.csv").type("text/csv").send(receivablesReportCsv(report));
  });
  const paymentReviewPath = "/api/v1/admin/payments/review-cases";
  app.get(paymentReviewPath, auth, authorize("payments:read"), limiter(30, 60_000, accountRateLimitKey), validate(paymentReviewQuery, "query"), async (req, res) =>
    ok(res, await listPaymentReviews(settlementDatabase(), req.query as unknown as Parameters<typeof listPaymentReviews>[1])),
  );
  app.get(`${paymentReviewPath}/order`, auth, authorize("payments:read", "payments:review"), limiter(20, 60_000, accountRateLimitKey), validate(paymentReviewLookup, "query"), async (req, res) =>
    ok(res, await lookupPaymentReviewOrder(settlementDatabase(), String(req.query.orderNumber))),
  );
  app.post(paymentReviewPath, auth, authorize("payments:read", "payments:review"), limiter(15, 60_000, accountRateLimitKey), validate(paymentReviewCreate), async (req, res) => {
    const result = await createPaymentReview(settlementDatabase(), req.body, req.principal!.sub);
    return ok(res, result.record, "Review case saved", result.created ? 201 : 200);
  });
  app.patch(`${paymentReviewPath}/:id`, auth, authorize("payments:read", "payments:review"), limiter(20, 60_000, accountRateLimitKey), validate(paymentReviewParams, "params"), validate(paymentReviewUpdate), async (req, res) =>
    ok(res, await updatePaymentReview(settlementDatabase(), String(req.params.id), req.body, req.principal!.sub), "Review case updated"),
  );
  app.get(`${paymentReviewPath}/:id/evidence`, auth, authorize("payments:read", "payments:review"), limiter(25, 60_000, accountRateLimitKey), validate(paymentReviewParams, "params"), async (req, res) =>
    ok(res, await readDisputeEvidence(settlementDatabase(), String(req.params.id))),
  );
  app.post(`${paymentReviewPath}/:id/evidence`, auth, authorize("payments:read", "payments:review"), limiter(12, 60_000, accountRateLimitKey), validate(paymentReviewParams, "params"), validate(disputeEvidenceInput), async (req, res) =>
    ok(res, await recordDisputeEvidence(settlementDatabase(), String(req.params.id), req.body, req.principal!.sub), "Evidence recorded"),
  );
  const settlementReportPath = "/api/v1/admin/payments/settlement-report";
  app.get(settlementReportPath, auth, authorize("payments:read"), limiter(30, 60_000, accountRateLimitKey), validate(settlementReportQuery, "query"), async (req, res) =>
    ok(res, await readAdminSettlementReport(settlementDatabase(), req.query as unknown as SettlementReportQuery)),
  );
  app.get(`${settlementReportPath}/export`, auth, authorize("payments:read", "payments:export"), limiter(10, 60_000, accountRateLimitKey), validate(settlementReportExportQuery, "query"), async (req, res) => {
    const report = await exportAdminSettlementReport(settlementDatabase(), req.query as unknown as SettlementReportExportQuery, req.principal!.sub);
    return res.attachment("pikaanghana-settlement-report.csv").type("text/csv").send(settlementReportCsv(report));
  });
  const expensePath = "/api/v1/admin/payments/merchant-expenses";
  const financeSummaryPath = "/api/v1/admin/payments/finance-summary";
  app.get(financeSummaryPath, auth, authorize("payments:read"), limiter(15, 60_000, accountRateLimitKey), validate(financeRange, "query"), async (req, res) =>
    ok(res, await readLocalFinanceSummary(giftDb(), financeRange.parse(req.query))));
  app.get(`${financeSummaryPath}/export`, auth, authorize("payments:read", "payments:export"), limiter(7, 60_000, accountRateLimitKey), validate(financeRange, "query"), async (req, res) => {
    const db = giftDb(), range = financeRange.parse(req.query), report = await readLocalFinanceSummary(db, range);
    await db.auditLog.create({ data: { userId: req.principal!.sub, action: "finance.summary_exported", resource: "finance_summary", after: range } });
    return res.attachment("pikaanghana-finance-summary.csv").type("text/csv").send(localFinanceCsv(report));
  });
  app.post(`${financeSummaryPath}/expenses`, auth, authorize("payments:read", "settlements:update"), limiter(14, 60_000, accountRateLimitKey), validate(expenseInput), async (req, res) =>
    ok(res, await recordOperatingExpense(giftDb(), req.principal!.sub, req.body), "Expense recorded.", 201));
  app.post(`${financeSummaryPath}/expenses/:id/reverse`, auth, authorize("payments:read", "settlements:update"), limiter(14, 60_000, accountRateLimitKey), validate(expenseId, "params"), validate(expenseVoid), async (req, res) =>
    ok(res, await voidOperatingExpense(giftDb(), req.principal!.sub, String(req.params.id), req.body)));
  app.get(expensePath, auth, authorize("payments:read"), limiter(25, 60_000, accountRateLimitKey), validate(merchantExpenseQuery, "query"), async (req, res) => {
    const { page, ...query } = req.query as unknown as z.infer<typeof merchantExpenseQuery>;
    return ok(res, await readMerchantExpenseReport(settlementDatabase(), query, page));
  });
  app.get(`${expensePath}/export`, auth, authorize("payments:read", "payments:export"), limiter(8, 60_000, accountRateLimitKey), validate(merchantExpenseExport, "query"), async (req, res) => {
    const report = await readMerchantExpenseReport(settlementDatabase(), req.query as unknown as z.infer<typeof merchantExpenseExport>, 1, req.principal!.sub);
    return res.attachment("pikaanghana-merchant-expenses.csv").type("text/csv").send(merchantExpenseCsv(report));
  });
  app.get(`${expensePath}/shipment`, auth, authorize("payments:read", "orders:read", "settlements:update"), limiter(20, 60_000, accountRateLimitKey), validate(shipmentExpenseLookup, "query"), async (req, res) =>
    ok(res, await lookupShipmentExpense(settlementDatabase(), String(req.query.awb))));
  app.put(`${expensePath}/shipment/:id`, auth, authorize("payments:read", "orders:read", "settlements:update"), limiter(15, 60_000, accountRateLimitKey), validate(z.object({ id: z.uuid() }), "params"), validate(carrierExpenseInput), async (req, res) =>
    ok(res, await saveShipmentExpense(settlementDatabase(), req.principal!.sub, String(req.params.id), req.body)));
  app.get("/api/v1/admin/payments/local-feeds", auth, authorize("payments:read"), limiter(30, 60_000, accountRateLimitKey), async (_req, res) =>
    ok(res, await localSettlementSync.status()),
  );
  app.post("/api/v1/admin/payments/local-feeds/sync", auth, authorize("payments:read", "settlements:update"), limiter(10, 60_000, accountRateLimitKey), async (_req, res) =>
    ok(res, await localSettlementSync.sync(), "Local feed run completed"),
  );
  app.get("/api/v1/admin/payments/bank-payouts", auth, authorize("payments:read"), limiter(40, 60_000, accountRateLimitKey), validate(bankPayoutPageSchema, "query"), async (req, res) =>
    ok(res, await listBankPayouts(settlementDatabase(), req.query as unknown as Parameters<typeof listBankPayouts>[1])),
  );
  app.post("/api/v1/admin/payments/bank-payouts/:id/match", auth, authorize("payments:read", "settlements:update"), limiter(15, 60_000, accountRateLimitKey), validate(codConfirmationParams, "params"), validate(manualBankMatchInput), async (req, res) => {
    assertLocalManualBank();
    return ok(res, await manuallyMatchLocalPayout(settlementDatabase(), String(req.params.id), req.body, req.principal!.sub), "Bank reference linked for reconciliation");
  });
  registerGroupedCodRoutes(app, { db: persistence?.db, environment: config.NODE_ENV, databaseUrl: config.DATABASE_URL, auth, limiter });
  registerLocalCheckoutPayments(app, { db: persistence?.db, environment: config.NODE_ENV, databaseUrl: config.DATABASE_URL, auth, limiter });
  const codRemittancePath = "/api/v1/admin/payments/cod-remittances";
  app.get(codRemittancePath, auth, authorize("payments:read"), limiter(40, 60_000, accountRateLimitKey), validate(codRemittanceQuery, "query"), async (req, res) =>
    ok(res, await listCodRemittances(settlementDatabase(), req.query as unknown as Parameters<typeof listCodRemittances>[1])),
  );
  app.get(`${codRemittancePath}/:id`, auth, authorize("payments:read"), limiter(40, 60_000, accountRateLimitKey), validate(codRemittanceId, "params"), async (req, res) =>
    ok(res, await getCodRemittance(settlementDatabase(), String(req.params.id))),
  );
  app.post(`${codRemittancePath}/:id/reconcile`, auth, authorize("payments:read", "settlements:update"), limiter(12, 60_000, accountRateLimitKey), validate(codRemittanceId, "params"), validate(codRemittanceReconcile), async (req, res) =>
    ok(res, await reconcileCodRemittance(settlementDatabase(), String(req.params.id), req.body.revision, req.principal!.sub), "COD remittance reconciled"),
  );
  const settlementPath = "/api/v1/admin/payments/settlements";
  app.get(settlementPath, auth, authorize("payments:read"), limiter(40, 60_000, accountRateLimitKey), validate(paymentSettlementQuery, "query"), async (req, res) =>
    ok(res, await listPaymentSettlements(settlementDatabase(), req.query as unknown as Parameters<typeof listPaymentSettlements>[1])),
  );
  app.get(`${settlementPath}/:id`, auth, authorize("payments:read"), limiter(40, 60_000, accountRateLimitKey), validate(paymentSettlementId, "params"), async (req, res) =>
    ok(res, await getPaymentSettlement(settlementDatabase(), String(req.params.id))),
  );
  app.post(settlementPath, auth, authorize("payments:read", "settlements:update"), limiter(12, 60_000, accountRateLimitKey), validate(paymentSettlementCreate), async (req, res) => {
    const result = await createPaymentSettlement(settlementDatabase(), req.body, req.principal!.sub, req.get("Idempotency-Key") ?? "");
    return ok(res, result.settlement, result.duplicate ? "Existing statement loaded" : "Statement saved", result.duplicate ? 200 : 201);
  });
  app.put(`${settlementPath}/:id`, auth, authorize("payments:read", "settlements:update"), limiter(12, 60_000, accountRateLimitKey), validate(paymentSettlementId, "params"), validate(paymentSettlementEdit), async (req, res) =>
    ok(res, await editPaymentSettlement(settlementDatabase(), String(req.params.id), req.body, req.principal!.sub), "Statement corrected"),
  );
  app.post(`${settlementPath}/:id/reconcile`, auth, authorize("payments:read", "settlements:update"), limiter(10, 60_000, accountRateLimitKey), validate(paymentSettlementId, "params"), validate(paymentSettlementReconcile), async (req, res) =>
    ok(res, await reconcilePaymentSettlement(settlementDatabase(), String(req.params.id), req.body.revision, req.principal!.sub), "Statement reconciled"),
  );
  app.post("/api/v1/admin/refunds/:id/reconcile", auth, authorize("orders:refund"), limiter(10, 60000), async (req, res) => {
    if (!persistence) throw new AppError(503, "DATABASE_REQUIRED", "Refund reconciliation requires the database");
    const refund = await persistence.db.refund.findUnique({ where: { id: String(req.params.id) }, include: { payment: true } });
    if (!refund?.externalId || !refund.payment.externalId) throw new AppError(404, "REFUND_NOT_FOUND", "Submitted refund was not found");
    const provider = resolvePaymentProvider(refund.payment.provider);
    if (!(provider instanceof CashfreePaymentProvider)) throw new AppError(422, "PROVIDER_NOT_SUPPORTED", "Use the provider's refund dashboard");
    const result = await provider.lookupRefund(refund.payment.externalId, refund.externalId);
    if (Math.round(result.amount * 100) !== Math.round(Number(refund.amount) * 100)) throw new AppError(422, "REFUND_VALUE_MISMATCH", "Refund amount does not match");
    if (result.status === "SUCCESS") await persistence.completeRefund(refund.id, refund.externalId, req.principal!.sub);
    else if (["FAILED", "CANCELLED"].includes(result.status) && refund.status === "PENDING") await persistence.failRefund(refund.id);
    await persistence.refreshOrder(store, refund.payment.orderId);
    return ok(res, { status: result.status }, "Refund status checked");
  });
  app.post(
    "/api/v1/admin/payments/reconcile",
    auth,
    authorize("payments:read"),
    validate(paymentReconcileSchema),
    async (req, res) => {
      if (!persistence)
        throw new AppError(
          503,
          "DATABASE_REQUIRED",
          "Payment reconciliation requires persistent payment records",
        );
      const payments = await persistence.listPayments(),
        payment = payments.find((item) => item.id === req.body.paymentId);
      if (!payment?.externalId)
        throw new AppError(404, "PAYMENT_NOT_FOUND", "Payment was not found");
      const gateway = await resolvePaymentProvider(payment.provider),
        status = await gateway.lookup(payment.externalId),
        result = await persistence.reconcilePayment(payment.id, status);
      const order = [...store.orders.values()].find(
        (item) => item.number === result.orderNumber,
      );
      if (
        order &&
        status.status === "CAPTURED" &&
        order.status === "PAYMENT_PENDING"
      )
        store.transitionOrder(
          order.id,
          "PAID",
          req.principal!.sub,
          "RECONCILIATION",
        );
      return ok(res, result, "Payment reconciled");
    },
  );
  app.get(
    "/api/v1/admin/customers",
    auth,
    authorize("customers:read"),
    validate(adminCustomerQuerySchema, "query"),
    async (req, res) =>
      ok(
        res,
        persistence
          ? await persistence.listAdminCustomersPage(req.query as never)
          : listAdminCustomers(
              [...store.users.values()],
              [...store.orders.values()],
              req.query as never,
            ),
      ),
  );
  app.get(
    "/api/v1/admin/customer-segments",
    auth,
    authorize("customers:read"),
    async (_req, res) =>
      ok(
        res,
        persistence
          ? await persistence.listAdminCustomerSegments()
          : listCustomerSegments(
              [...store.users.values()],
              [...store.orders.values()],
            ),
      ),
  );
  const customerWorkspaceDb = () => {
    if (!persistence?.db) throw new AppError(503, "PERSISTENCE_UNAVAILABLE", "Customer record management needs the store database.");
    return persistence.db;
  };
  app.get("/api/v1/admin/customer-groups", auth, authorize("customers:read"), async (_req, res) =>
    ok(res.set("Cache-Control", "private, no-store"), await listCustomerGroups(customerWorkspaceDb())));
  app.post("/api/v1/admin/customer-groups", auth, authorize("customers:update"), validate(customerGroupInput), async (req, res) =>
    ok(res, await saveCustomerGroup(customerWorkspaceDb(), req.principal!.sub, req.body), "Group saved", 201));
  app.delete("/api/v1/admin/customer-groups/:id", auth, authorize("customers:update"), async (req, res) =>
    ok(res, await removeCustomerGroup(customerWorkspaceDb(), req.principal!.sub, String(req.params.id)), "Group removed"));

  app.get("/api/v1/admin/customers/csv", auth, authorize("customers:read"), authorize("customers:update"),
    limiter(10, 60_000, accountRateLimitKey), async (req, res) => {
      const template = req.query.template === "true";
      const csv = await exportCustomerCsv(customerWorkspaceDb(), req.principal!.sub, template);
      return res.set("Cache-Control", "private, no-store")
        .attachment(template ? "pikaanghana-customer-template.csv" : "pikaanghana-customers.csv").type("text/csv").send(csv);
    });
  app.post("/api/v1/admin/customers/csv/import", auth, authorize("customers:update"),
    limiter(20, 60_000, accountRateLimitKey), validate(customerCsvInput), async (req, res) =>
      ok(res.set("Cache-Control", "private, no-store"), await importCustomerCsv(customerWorkspaceDb(), req.principal!.sub, config.JWT_SECRET, req.body)));

  app.post("/api/v1/admin/customers", auth, authorize("customers:update"), validate(createCustomerInput), async (req, res) =>
    ok(res, await createAdminCustomer(customerWorkspaceDb(), req.principal!.sub, req.body), "Customer added", 201));
  app.delete("/api/v1/admin/customers/:id", auth, authorize("customers:update"), validate(removeCustomerInput), async (req, res) => {
    const id = String(req.params.id);
    const result = await resolveUnclaimedCustomer(customerWorkspaceDb(), req.principal!.sub, id, req.body.confirmationEmail);
    store.users.delete(id);
    return ok(res, result, "Unclaimed customer removed");
  });
  app.post("/api/v1/admin/customers/:id/merge", auth, authorize("customers:update"), validate(mergeCustomerInput), async (req, res) => {
    const id = String(req.params.id);
    const result = await resolveUnclaimedCustomer(customerWorkspaceDb(), req.principal!.sub, id, req.body.confirmationEmail, req.body.targetEmail);
    store.users.delete(id);
    return ok(res, result, "Unclaimed duplicate merged");
  });
  app.get(
    "/api/v1/admin/customers/:id",
    auth,
    authorize("customers:read"),
    async (req, res) => {
      const id = String(req.params.id);
      const data = persistence ? await persistence.getAdminCustomerDetail(id) : adminCustomerDetail(store, id);
      await accessed(req, "customer", id);
      return ok(res, data);
    },
  );
  app.patch(
    "/api/v1/admin/customers/:id",
    auth,
    authorize("customers:update"),
    validate(adminCustomerUpdateSchema),
    async (req, res) => {
      const id = String(req.params.id);
      if (persistence) {
        const updated = await persistence.updateAdminCustomer(
          id,
          req.body,
          req.principal!.sub,
        );
        const mirror = store.users.get(id);
        if (mirror?.role === "CUSTOMER") {
          mirror.tags = Array.isArray(updated.tags) ? updated.tags.filter((tag): tag is string => typeof tag === "string") : [];
          mirror.note = updated.note || undefined;
          mirror.name = updated.name;
          mirror.contactMobile = updated.contactMobile;
          mirror.marketingConsent = updated.marketingConsent;
          mirror.marketingConsentUpdatedAt =
            updated.marketingConsentUpdatedAt?.toISOString();
          mirror.disabledAt = updated.disabledAt?.toISOString();
          mirror.authVersion = updated.authVersion;
          mirror.updatedAt = updated.updatedAt.toISOString();
        }
        if (req.body.accountStatus === "DISABLED")
          for (const [sessionId, session] of store.sessions)
            if (session.userId === id) store.sessions.delete(sessionId);
        return ok(
          res,
          await persistence.getAdminCustomerDetail(id),
          "Customer updated",
        );
      }
      const user = store.users.get(id);
      if (!user || user.role !== "CUSTOMER")
        throw new AppError(404, "CUSTOMER_NOT_FOUND", "Customer not found");
      const before = {
        tags: [...(user.tags || [])],
        notePresent: Boolean(user.note),
        marketingConsent: Boolean(user.marketingConsent),
        accountStatus: user.disabledAt ? "DISABLED" : "ACTIVE",
      };
      const now = new Date().toISOString();
      if (req.body.name !== undefined) user.name = req.body.name;
      if (req.body.contactMobile !== undefined && req.body.contactMobile !== user.contactMobile) {
        user.contactMobile = req.body.contactMobile;
        if (user.smsMarketingConsent) {
          user.smsMarketingConsent = false;
          user.smsMarketingConsentUpdatedAt = now;
        }
      }
      if (req.body.customerMetafields !== undefined) user.customerMetafields = req.body.customerMetafields;
      if (req.body.tags !== undefined)
        user.tags = normalizeCustomerTags(req.body.tags);
      if (req.body.note !== undefined)
        user.note = req.body.note || undefined;
      if (req.body.marketingConsent !== undefined) {
        const changed = user.marketingConsent !== req.body.marketingConsent;
        user.marketingConsent = req.body.marketingConsent;
        if (changed)
          user.marketingConsentUpdatedAt =
            now;
      }
      if (req.body.accountStatus !== undefined)
        user.disabledAt = req.body.accountStatus === "DISABLED" ? now : undefined;
      if (
        req.body.accountStatus === "DISABLED" &&
        before.accountStatus === "ACTIVE"
      )
        user.authVersion = (user.authVersion || 0) + 1;
      user.updatedAt = now;
      if (req.body.accountStatus === "DISABLED")
        for (const [sessionId, session] of store.sessions)
          if (session.userId === id) store.sessions.delete(sessionId);
      store.auditLogs.push({
          id: crypto.randomUUID(),
          actor: req.principal!.sub,
          action: "customer.updated",
          resource: "customer",
          resourceId: id,
          before,
          after: {
            tags: user.tags || [],
            notePresent: Boolean(user.note),
            marketingConsent: Boolean(user.marketingConsent),
            accountStatus: user.disabledAt ? "DISABLED" : "ACTIVE",
          },
          createdAt: now,
        });
      return ok(
        res,
        adminCustomerDetail(store, id),
        "Customer updated",
      );
    },
  );
  app.get(
    "/api/v1/admin/inventory",
    auth,
    authorize("inventory:read"),
    async (req, res) => {
      const lowStockValue = String(req.query.lowStock || "").toLowerCase();
      if (lowStockValue && !["true", "false"].includes(lowStockValue))
        throw new AppError(400, "INVALID_QUERY", "lowStock must be true or false");
      return ok(
        res,
        listAdminInventory(await readAdminCatalog(), {
          search: String(req.query.search || "").slice(0, 200),
          productId: String(req.query.productId || "").slice(0, 100),
          lowStock: lowStockValue === "true",
          page: queryInteger(req.query.page, 1, 1, 1000),
          limit: queryInteger(req.query.limit, 25, 1, 100),
        }),
      );
    },
  );
  registerWarehouseRoutes(app, { db: persistence?.db, environment: config.NODE_ENV, databaseUrl: config.DATABASE_URL, auth, limiter });
  registerRetailBackorderRoutes(app, { db: persistence?.db, environment: config.NODE_ENV, databaseUrl: config.DATABASE_URL, auth, limiter });
  registerLocalVendorPortal(app, { db: persistence?.db, environment: config.NODE_ENV, databaseUrl: config.DATABASE_URL, auth, limiter });
  const inventoryDb = () => {
    if (!persistence) throw new AppError(503, "DATABASE_REQUIRED", "Inventory operations require the database.");
    return persistence.db;
  };
  app.get("/api/v1/admin/inventory/report", auth, authorize("inventory:read"), limiter(20, 60_000, accountRateLimitKey), validate(inventoryValuationPageQuery, "query"), async (req, res) =>
    ok(res, await inventoryValuation(inventoryDb(), req.query as unknown as Parameters<typeof inventoryValuation>[1])),
  );
  app.get("/api/v1/admin/inventory/report/export", auth, authorize("inventory:read", "inventory:export"), limiter(10, 60_000, accountRateLimitKey), validate(inventoryValuationQuery, "query"), async (req, res) =>
    res.attachment("pikaanghana-inventory-report.csv").type("text/csv").send(await exportInventoryValuation(inventoryDb(), req.query as unknown as Parameters<typeof exportInventoryValuation>[1], req.principal!.sub)),
  );
  app.get("/api/v1/admin/inventory/discrepancies", auth, authorize("inventory:read"), limiter(20, 60_000, accountRateLimitKey), validate(inventoryDiscrepancyPageQuery, "query"), async (req, res) =>
    ok(res, await inventoryDiscrepancies(inventoryDb(), req.query as unknown as Parameters<typeof inventoryDiscrepancies>[1])),
  );
  app.get("/api/v1/admin/inventory/discrepancies/export", auth, authorize("inventory:read", "inventory:export"), limiter(10, 60_000, accountRateLimitKey), validate(inventoryDiscrepancyQuery, "query"), async (req, res) =>
    res.attachment("pikaanghana-stock-discrepancies.csv").type("text/csv").send(await exportInventoryDiscrepancies(inventoryDb(), req.query as unknown as Parameters<typeof exportInventoryDiscrepancies>[1], req.principal!.sub)),
  );
  app.patch("/api/v1/admin/inventory/:variantId/threshold", auth, authorize("inventory:read", "inventory:update"), limiter(20, 60_000, accountRateLimitKey), validate(inventoryVariantParams, "params"), validate(inventoryThresholdRequest), async (req, res) =>
    ok(res, await updateInventoryThreshold(inventoryDb(), String(req.params.variantId), req.body, req.principal!.sub), "Low-stock threshold saved"),
  );
  app.patch("/api/v1/admin/inventory/:variantId/tracking", auth, authorize("inventory:read", "inventory:update"), limiter(20, 60_000, accountRateLimitKey), validate(inventoryVariantParams, "params"), validate(inventoryTrackingRequest), async (req, res) => {
    const current = await updateInventoryTracking(inventoryDb(), String(req.params.variantId), req.body, req.principal!.sub);
    const cached = [...store.products.values()].flatMap(product => product.variants).find(variant => variant.id === current.variantId);
    if (cached) Object.assign(cached, { inventoryTracked: current.inventoryTracked, inventoryVersion: current.version });
    return ok(res, current, "Inventory tracking saved");
  });
  app.get("/api/v1/admin/inventory/:variantId/counts", auth, authorize("inventory:read"), validate(inventoryVariantParams, "params"), validate(inventoryCountsQuery, "query"), async (req, res) =>
    ok(res, await listInventoryCounts(inventoryDb(), String(req.params.variantId), Number(req.query.page))),
  );
  app.post("/api/v1/admin/inventory/:variantId/counts", auth, authorize("inventory:read", "inventory:update"), limiter(20, 60_000, accountRateLimitKey), validate(inventoryVariantParams, "params"), validate(inventoryCountRequest), commerceApproval("INVENTORY_COUNT"), async (req, res) => {
    const result = await recordInventoryCount(inventoryDb(), String(req.params.variantId), req.body, req.principal!.sub);
    return ok(res, result, "Physical count recorded", result.replayed ? 200 : 201);
  });
  app.get(
    "/api/v1/admin/inventory/:variantId/movements",
    auth,
    authorize("inventory:read"),
    async (req, res) => {
      const variantId = String(req.params.variantId);
      if (persistence) {
        if (!await persistence.db.inventory.findUnique({ where: { variantId }, select: { id: true } })) throw new AppError(404, "INVENTORY_NOT_FOUND", "Inventory record not found.");
      } else store.getVariant(variantId);
      const page = queryInteger(req.query.page, 1, 1, 1000);
      const limit = queryInteger(req.query.limit, 25, 1, 100);
      const movements = persistence
        ? (await persistence.listInventoryMovements(variantId)).map(
            (movement) => ({
              id: movement.id,
              quantity: movement.quantity,
              reason: movement.reason,
              referenceId: movement.referenceId || undefined,
              createdAt: movement.createdAt.toISOString(),
            }),
          )
        : (store.inventoryMovements.get(variantId) || []).map((movement) => ({
            id: movement.id,
            quantity: movement.quantity,
            reason: movement.reason,
            referenceId: movement.referenceId,
            createdAt: movement.createdAt,
          }));
      return ok(res, {
        variantId,
        ...paginatedMovements(movements, page, limit),
      });
    },
  );
  app.patch(
    "/api/v1/admin/inventory/:variantId",
    auth,
    authorize("inventory:update"),
    validate(inventoryAdjustmentSchema),
    commerceApproval("INVENTORY_ADJUST"),
    async (req, res) => {
      const variantId = String(req.params.variantId);
      const key = String(req.headers["idempotency-key"] || "");
      if (key.length < 8 || key.length > 100)
        throw new AppError(
          400,
          "IDEMPOTENCY_KEY_REQUIRED",
          "A valid Idempotency-Key header is required",
        );
      const operationKey = `inventory:${key}`;
      let movement:
        | {
            id: string;
            quantity: number;
            reason: string;
            referenceId?: string | null;
            createdAt: Date | string;
          }
        | undefined;
      let replayed = false;
      let current;
      if (persistence) {
        const result = await persistence.adjustInventory(
            variantId,
            req.body.quantity,
            req.body.reason,
            req.principal!.sub,
            operationKey,
            res.locals.approvedInventoryVersion,
          );
        current = inventoryRecord(result.inventory);
        const mirrored = [...store.products.values()].flatMap(product => product.variants).find(item => item.id === variantId);
        if (mirrored) Object.assign(mirrored, { stock: current.onHand, reserved: current.reserved, lowStockAt: current.lowStockAt, inventoryVersion: current.version });
        movement = result.movement;
        replayed = result.replayed;
      } else {
        const result = store.adjustInventory(
            variantId,
            req.body.quantity,
            req.body.reason,
            operationKey,
            req.principal!.sub,
          );
        movement = result.movement;
        replayed = result.replayed;
        const { variant } = store.getVariant(variantId);
        current = inventoryRecord({ variantId, onHand: variant.stock, reserved: variant.reserved, lowStockAt: variant.lowStockAt ?? 5, version: variant.inventoryVersion ?? 0 });
      }
      return ok(
        res,
        {
          inventory: current,
          movement: {
            id: movement.id,
            quantity: movement.quantity,
            reason: movement.reason,
            referenceId: movement.referenceId || undefined,
            createdAt:
              movement.createdAt instanceof Date
                ? movement.createdAt.toISOString()
                : movement.createdAt,
          },
          replayed,
        },
        replayed ? "Inventory adjustment replayed" : "Inventory adjusted",
      );
    },
  );
  const insightDb = () => {
    if (!persistence) throw new AppError(503, "DATABASE_REQUIRED", "Store insights require the commerce database.");
    return persistence.db;
  };
  app.get("/api/v1/admin/overview/operations", auth, limiter(30, 60_000, accountRateLimitKey), (req, _res, next) => {
    if (req.principal?.role !== "ADMIN") return next(new AppError(403, "FORBIDDEN", "Store operations require administrator access."));
    return next();
  }, async (req, res) => {
    const permissions = req.principal!.permissions;
    return ok(res, await readStoreOperations(insightDb(), permission => permissions.includes("*") || permissions.includes(permission)));
  });
  app.get("/api/v1/admin/overview/layout", auth, authorize("analytics:read"), async (req, res) =>
    ok(res, await readDashboardLayout(insightDb(), req.principal!.sub)),
  );
  app.put("/api/v1/admin/overview/layout", auth, authorize("analytics:read"), limiter(20, 60_000, accountRateLimitKey), validate(dashboardLayoutSchema), async (req, res) =>
    ok(res, await saveDashboardLayout(insightDb(), req.principal!.sub, req.body.widgets)),
  );
  app.get("/api/v1/admin/analytics/store-performance", auth, authorize("analytics:read"), limiter(30, 60_000, accountRateLimitKey), validate(performanceQuery, "query"), async (req, res) =>
    ok(res, await readStorePerformance(insightDb(), req.query as unknown as Parameters<typeof readStorePerformance>[1])),
  );
  const analysisPath = "/api/v1/admin/analytics/commerce-report";
  const canUseAnalysisGroup = (req: express.Request, group: string) => {
    const needed = group === "CUSTOMER" || group === "ACQUISITION" ? ["customers:read"] : group === "INVENTORY" ? ["inventory:read"] : [];
    const allowed = req.principal!.permissions;
    if (needed.some(permission => !allowed.includes(permission) && !allowed.includes("*"))) throw new AppError(403, "FORBIDDEN", "This report group requires additional access.");
  };
  app.get(analysisPath, auth, authorize("analytics:read"), limiter(15, 60_000, accountRateLimitKey), validate(analysisQuery, "query"), async (req, res) => {
    const query = req.query as unknown as z.infer<typeof analysisQuery>;
    canUseAnalysisGroup(req, query.group);
    const report = await readCommerceAnalysis(insightDb(), query);
    return ok(res, { ...report, rowCount: report.rows.length, rows: report.rows.slice(0, 250), schedulingAvailable: localScheduleAllowed(config) });
  });
  app.get(`${analysisPath}/export`, auth, authorize("analytics:read", "analytics:export"), limiter(8, 60_000, accountRateLimitKey), validate(analysisExportQuery, "query"), async (req, res) => {
    const { format, ...query } = req.query as unknown as z.infer<typeof analysisExportQuery>;
    canUseAnalysisGroup(req, query.group);
    const report = await readCommerceAnalysis(insightDb(), query);
    const attachment = await renderCommerceAnalysis(report, format);
    await insightDb().auditLog.create({ data: { userId: req.principal!.sub, action: "analytics.report_exported", resource: "commerce_report", after: { ...query, format, count: report.rows.length } } });
    return res.attachment(`pikaanghana-commerce-report.${format}`).type(attachment.type).send(attachment.bytes);
  });
  const analysisSchedulePath = `${analysisPath}/schedules`;
  const analysisScheduleAccess: express.RequestHandler = (_req, _res, next) =>
    next(localScheduleAllowed(config) ? undefined : new AppError(404, "LOCAL_REPORT_SCHEDULING_UNAVAILABLE", "Local report scheduling is unavailable."));
  const analysisScheduleParams = z.object({ id: z.uuid() });
  app.get(analysisSchedulePath, auth, authorize("analytics:read", "analytics:export"), analysisScheduleAccess, async (req, res) =>
    ok(res, await listLocalAnalysisSchedules(insightDb(), req.principal!.sub)));
  app.post(analysisSchedulePath, auth, authorize("analytics:read", "analytics:export"), analysisScheduleAccess, limiter(8, 60_000, accountRateLimitKey), validate(analysisScheduleInput), async (req, res) => {
    canUseAnalysisGroup(req, req.body.group);
    return ok(res, await createLocalAnalysisSchedule(insightDb(), req.principal!.sub, req.body), "Local report scheduled", 201);
  });
  app.patch(`${analysisSchedulePath}/:id`, auth, authorize("analytics:read", "analytics:export"), analysisScheduleAccess, validate(analysisScheduleParams, "params"), validate(z.object({ active: z.boolean() }).strict()), async (req, res) =>
    ok(res, await updateLocalAnalysisSchedule(insightDb(), req.principal!.sub, String(req.params.id), req.body.active)));
  app.delete(`${analysisSchedulePath}/:id`, auth, authorize("analytics:read", "analytics:export"), analysisScheduleAccess, validate(analysisScheduleParams, "params"), async (req, res) => {
    await deleteLocalAnalysisSchedule(insightDb(), req.principal!.sub, String(req.params.id));
    return ok(res, { removed: true });
  });
  app.get(`${analysisSchedulePath}/:id/download`, auth, authorize("analytics:read", "analytics:export"), analysisScheduleAccess, limiter(12, 60_000, accountRateLimitKey), validate(analysisScheduleParams, "params"), async (req, res) => {
    const id = String(req.params.id);
    const { format, report, group } = await readLocalAnalysisArtifact(insightDb(), req.principal!.sub, id);
    canUseAnalysisGroup(req, group);
    const attachment = await renderCommerceAnalysis(report, format);
    await insightDb().auditLog.create({ data: { userId: req.principal!.sub, action: "analytics.scheduled_report_downloaded", resource: "commerce_report", resourceId: id, after: { format, group } } });
    return res.attachment(`pikaanghana-scheduled-report.${format}`).type(attachment.type).send(attachment.bytes);
  });
  app.get("/api/v1/admin/analytics/traffic", auth, authorize("analytics:read"), limiter(30, 60_000, accountRateLimitKey), validate(trafficQuery, "query"), async (req, res) =>
    ok(res, await readStoreTraffic(insightDb(), req.query as unknown as Parameters<typeof readStoreTraffic>[1])),
  );
  app.post("/api/v1/storefront/traffic", limiter(60, 60_000), validate(trafficEventSchema), async (req, res) => {
    if (req.get("Sec-GPC") === "1" || req.get("Sec-Fetch-Site") === "cross-site" || config.NODE_ENV === "production" || !persistence) return res.status(204).end();
    const storefront = await readStorefront(requestHostname(req));
    if (storefront.analyticsPromptEnabled) await recordStoreTraffic(persistence.db, config.JWT_SECRET, req.body);
    return res.status(204).end();
  });
  app.get("/api/v1/admin/audit-logs/report", auth, authorize("audit:read"), limiter(30, 60_000, accountRateLimitKey), validate(staffAuditQuery, "query"), async (req, res) =>
    ok(res, await readStaffAudit(insightDb(), req.query as unknown as Parameters<typeof readStaffAudit>[1])),
  );
  app.get("/api/v1/admin/audit-logs/report/export", auth, authorize("audit:read", "audit:export"), limiter(10, 60_000, accountRateLimitKey), validate(staffAuditQuery, "query"), async (req, res) => {
    const report = await readStaffAudit(insightDb(), req.query as unknown as Parameters<typeof readStaffAudit>[1], req.principal!.sub);
    return res.attachment("pikaanghana-audit-report.csv").type("text/csv").send(staffAuditCsv(report.items));
  });
  app.get("/api/v1/admin/audit-logs/report/evidence", auth, authorize("audit:read", "audit:export"), limiter(5, 60_000, accountRateLimitKey), validate(auditEvidenceQuery, "query"), async (req, res) => {
    const query = req.query as unknown as z.infer<typeof auditEvidenceQuery>;
    const bundle = await exportStaffAuditEvidence(insightDb(), query, req.principal!.sub, config.JWT_SECRET);
    return res.attachment(`pikaanghana-audit-evidence-${query.from}-${query.to}.json`).set("Cache-Control", "private, no-store").json(bundle);
  });
  app.get("/api/v1/admin/analytics/merchandise-performance", auth, authorize("analytics:read"), limiter(30, 60_000, accountRateLimitKey), validate(merchandisePerformanceQuery, "query"), async (req, res) => {
    if (!persistence) throw new AppError(503, "DATABASE_REQUIRED", "Merchandise performance requires the order database.");
    return ok(res, await readMerchandisePerformance(persistence.db, req.query as unknown as MerchandisePerformanceQuery));
  });
  app.get(
    "/api/v1/admin/analytics/marketing",
    auth,
    authorize("analytics:read"),
    async (req, res) => {
      const storefront = await readStorefront(requestHostname(req));
      const origin = new URL(process.env.APP_URL || (storefront.primaryDomain ? `https://${storefront.primaryDomain}` : "http://localhost:5190")).origin;
      const [catalog, policy] = await Promise.all([readCatalog(), readCatalogTaxPolicy(req)]);
      const { report } = buildMerchantFeed(catalog, origin, storefront.storeName, policy);
      const { report: metaFeed } = buildMerchantFeed(catalog, origin, storefront.storeName, policy, "meta");
      const businessMissing = [
        !storefront.legalName && "legal business name",
        !storefront.businessAddress && "business postal address",
        !storefront.supportPhone && "customer support phone",
        !storefront.supportEmail && "customer support email",
      ].filter((value): value is string => Boolean(value));
      res.setHeader("Cache-Control", "private, no-store");
      return ok(res, {
        analytics: publicAnalyticsConfig(store.integrations.values(), config.NODE_ENV),
        feed: report,
        metaFeed,
        businessMissing,
      });
    },
  );
  app.get(
    "/api/v1/admin/analytics",
    auth,
    authorize("analytics:read"),
    (_req, res) => {
      const orders = [...store.orders.values()],
        completed = orders.filter(
          (order) => !["CANCELLED", "FAILED"].includes(order.status),
        );
      const revenue = completed.reduce((sum, order) => sum + order.total, 0);
      return ok(res, {
        revenue,
        orders: orders.length,
        averageOrderValue: completed.length
          ? Math.round((revenue / completed.length) * 100) / 100
          : 0,
        customers: [...store.users.values()].filter(
          (user) => user.role === "CUSTOMER",
        ).length,
        failedOrders: orders.filter((order) => order.status === "FAILED")
          .length,
        refunds: orders.filter((order) => order.status === "REFUNDED").length,
      });
    },
  );
  app.get(
    "/api/v1/admin/returns",
    auth,
    authorize("returns:read"),
    validate(adminReturnQuerySchema, "query"),
    async (req, res) =>
      ok(
        res,
        persistence
          ? await persistence.listAdminReturnsPage(req.query as never)
          : listAdminReturns(store, req.query as never),
      ),
  );
  app.get(
    "/api/v1/admin/returns/order-lookup",
    auth,
    authorize("returns:read", "returns:update"),
    limiter(30, 60_000, accountRateLimitKey),
    validate(adminReturnLookupSchema, "query"),
    async (req, res) => {
      const number = req.query.number as string;
      const order = persistence ? await persistence.refreshOrderByNumber(store, number)
        : [...store.orders.values()].find(candidate => candidate.number.toUpperCase() === number);
      if (!order) throw new AppError(404, "ORDER_NOT_FOUND", "Order not found");
      assertAdminReturnOrder({ userId: order.userId, snapshot: order.invoiceSnapshot });
      const requests = persistence ? await persistence.readReturnSelectionsForOrders([order.id]) : [...store.returns.values()];
      const eligibility = returnEligibility(order, requests);
      const deliveredAt = persistence && order.invoiceSnapshot?.returnRequestWindowDays ? (await persistence.readFirstDeliveries([order.id])).get(order.id) : firstDelivery(order.history);
      const { throughDate, needsReview, reason } = returnDeadline(order.invoiceSnapshot?.returnRequestWindowDays, deliveredAt);
      res.setHeader("Cache-Control", "private, no-store");
      return ok(res, {
        order: { id: order.id, number: order.number, status: order.status, guest: !order.userId },
        eligibility: { ...eligibility, deadline: { throughDate, needsReview, reason }, remainingItems: eligibility.remainingItems.map(item => {
          const line = order.lines.find(line => line.variantId === item.variantId);
          return { ...item, name: line?.name, sku: line?.sku };
        }) },
        reasons: await activeReturnReasons(persistence?.db),
      });
    },
  );
  app.get("/api/v1/admin/orders/:id/exchange-options", auth, authorize("returns:read", "returns:update"), limiter(30, 60_000, accountRateLimitKey), async (req, res) =>
    ok(res, persistence ? await readExchangeOptions(persistence.db, String(req.params.id)) : []),
  );
  app.get("/api/v1/admin/returns/reason-catalog", auth, authorize("returns:read"), async (_req, res) =>
    ok(res, await readReturnReasonCatalog(persistence?.db)),
  );
  app.put("/api/v1/admin/returns/reason-catalog", auth, authorize("returns:read", "settings:update"), limiter(12, 60_000, accountRateLimitKey), validate(returnReasonCatalogSchema), async (req, res) => {
    if (!persistence) throw new AppError(503, "DATABASE_REQUIRED", "Changing return reasons requires persistent storage.");
    return ok(res, await saveReturnReasonCatalog(persistence.db, req.body, req.principal!.sub), "Return reasons saved");
  });
  app.post("/api/v1/admin/returns/:id/exchange/dispatch", auth, authorize("returns:read", "returns:update", "shipping:create"), limiter(15, 60_000, accountRateLimitKey), validate(exchangeDispatchSchema), async (req, res) => {
    if (!persistence) throw new AppError(503, "DATABASE_REQUIRED", "Exchange dispatch requires the local database");
    await dispatchExchange(persistence.db, String(req.params.id), req.body, req.principal!.sub);
    return ok(res, await readAdminReturnDetail(String(req.params.id)), "Replacement dispatched");
  });
  app.post("/api/v1/admin/returns/:id/exchange/delivered", auth, authorize("returns:read", "returns:update", "shipping:create"), limiter(15, 60_000, accountRateLimitKey), async (req, res) => {
    if (!persistence) throw new AppError(503, "DATABASE_REQUIRED", "Exchange delivery requires the local database");
    await markExchangeDelivered(persistence.db, String(req.params.id), req.principal!.sub);
    return ok(res, await readAdminReturnDetail(String(req.params.id)), "Replacement delivered");
  });
  app.post("/api/v1/admin/returns/:id/exchange/release", auth, authorize("returns:read", "returns:update"), limiter(15, 60_000, accountRateLimitKey), validate(exchangeReleaseSchema), async (req, res) => {
    if (!persistence) throw new AppError(503, "DATABASE_REQUIRED", "Releasing a replacement requires the local database");
    await releaseExchange(persistence.db, String(req.params.id), req.principal!.sub, req.body.reason);
    return ok(res, await readAdminReturnDetail(String(req.params.id)), "Replacement released. The return remains open for review.");
  });
  app.post(
    "/api/v1/admin/returns",
    auth,
    authorize("returns:read", "returns:update"),
    limiter(20, 60_000, accountRateLimitKey),
    validate(adminReturnCreateSchema),
    async (req, res) => {
      const { actor, request: input } = adminReturnRequest(req.body, req.principal!.sub, String(req.headers["idempotency-key"] || ""));
      const { request, duplicate } = await submitReturn(actor, input);
      return ok(res, await readAdminReturnDetail(request.id), duplicate ? "Return already requested" : "Return requested", duplicate ? 200 : 201);
    },
  );
  app.get("/api/v1/admin/returns/report", auth, authorize("returns:read"), limiter(30, 60_000, accountRateLimitKey), validate(returnReportQuery, "query"), async (req, res) => {
    const query = req.query as unknown as ReturnReportQuery;
    const report = persistence ? await readAdminReturnReport(persistence.db, query) : memoryReturnReport(store.returns.values(), query);
    return ok(res, report);
  });
  app.get("/api/v1/admin/returns/report/export", auth, authorize("returns:read", "returns:export"), limiter(10, 60_000, accountRateLimitKey), validate(returnReportQuery, "query"), async (req, res) => {
    const query = req.query as unknown as ReturnReportQuery;
    const actorId = req.principal!.sub;
    const report = persistence ? await readAdminReturnReport(persistence.db, query, actorId) : memoryReturnReport(store.returns.values(), query);
    if (!persistence) store.auditLogs.unshift({
      id: crypto.randomUUID(), actor: actorId, action: "returns.report_exported", resource: "commerce_report",
      after: { ...query, count: report.total }, createdAt: new Date().toISOString(),
    });
    return res.attachment("pikaanghana-returns-report.csv").type("text/csv").send(returnReportCsv(report));
  });
  app.get(
    "/api/v1/admin/returns/:id",
    auth,
    authorize("returns:read"),
    async (req, res) => {
      const id = String(req.params.id), data = await readAdminReturnDetail(id);
      await accessed(req, "return_request", id);
      return ok(res, data);
    },
  );
  app.patch(
    "/api/v1/admin/returns/:id",
    auth,
    authorize("returns:update"),
    validate(returnDecisionSchema),
    async (req, res) => {
      const id = String(req.params.id);
      if (persistence) {
        const decided = await persistence.decideReturn(
          id,
          req.body.status,
          req.body.notes,
          req.principal!.sub,
          req.body.replacementShippingCostMinor,
        );
        if (decided) {
          await persistence.refreshOrder(store, decided.orderId);
          const mirror = store.returns.get(id);
          if (mirror) {
            mirror.status = decided.status;
            mirror.notes = decided.notes || undefined;
            mirror.updatedAt = decided.updatedAt.toISOString();
          }
        }
        return ok(
          res,
          await readAdminReturnDetail(id),
          `Return ${req.body.status.toLowerCase()}`,
        );
      }
      const item = store.returns.get(id);
      if (!item)
        throw new AppError(404, "RETURN_NOT_FOUND", "Return request not found");
      const receiving = req.body.status === "RECEIVED";
      const expectedReturnStatus = receiving ? "APPROVED" : "REQUESTED";
      if (item.status !== expectedReturnStatus)
        throw new AppError(
          409,
          receiving ? "RETURN_NOT_APPROVED" : "RETURN_ALREADY_DECIDED",
          receiving
            ? "Only an approved return can be marked received"
            : "Return request is no longer pending",
        );
      const before = item.status;
      const order = store.orders.get(item.orderId);
      if (!order)
        throw new AppError(404, "ORDER_NOT_FOUND", "Order not found");
      store.transitionOrder(
        order.id,
        receiving
          ? "RETURNED"
          : req.body.status === "APPROVED"
            ? "RETURN_APPROVED"
            : "DELIVERED",
        req.principal!.sub,
        "ADMIN",
      );
      item.status = req.body.status;
      item.notes = req.body.notes;
      item.updatedAt = new Date().toISOString();
      store.auditLogs.push({
          id: crypto.randomUUID(),
          actor: req.principal!.sub,
          action: "return.decided",
          resource: "return_request",
          resourceId: id,
          before: { status: before },
          after: { status: item.status, notesPresent: Boolean(item.notes) },
          createdAt: item.updatedAt,
        });
      return ok(
        res,
        await readAdminReturnDetail(id),
        `Return ${req.body.status.toLowerCase()}`,
      );
    },
  );
  app.get(
    "/api/v1/admin/support",
    auth,
    authorize("support:read"),
    validate(adminSupportQuerySchema, "query"),
    async (req, res) =>
      ok(
        res,
        persistence
          ? await persistence.listAdminSupportPage(req.query as never)
          : listAdminSupportTickets(store, req.query as never),
      ),
  );
  app.get(
    "/api/v1/admin/support/:id",
    auth,
    authorize("support:read"),
    async (req, res) => {
      const id = String(req.params.id);
      const data = persistence ? await persistence.getAdminSupportDetail(id, localCheckoutRequest(config.NODE_ENV, config.DATABASE_URL, req)) : adminSupportDetail(store, id);
      await accessed(req, "support_ticket", id);
      return ok(res, data);
    },
  );
  app.post(
    "/api/v1/admin/support/:id/replies",
    auth,
    authorize("support:update"),
    validate(supportReplySchema),
    async (req, res) => {
      const id = String(req.params.id);
      if (req.body.testDelivery && (!persistence || !localCheckoutRequest(config.NODE_ENV, config.DATABASE_URL, req)))
        throw new AppError(404, "SUPPORT_PREVIEW_UNAVAILABLE", "Local support delivery previews are unavailable.");
      if (persistence) {
        await persistence.replySupportTicket(
          id,
          req.principal!.sub,
          req.body.message,
          req.body.status,
          undefined,
          false,
          req.body.testDelivery,
        );
        return ok(
          res,
          await persistence.getAdminSupportDetail(id, localCheckoutRequest(config.NODE_ENV, config.DATABASE_URL, req)),
          req.body.testDelivery ? "Reply and local delivery preview saved" : "Reply added",
          201,
        );
      }
      const ticket = store.supportTickets.get(id);
      if (!ticket)
        throw new AppError(404, "TICKET_NOT_FOUND", "Support ticket not found");
      const now = new Date().toISOString();
      ticket.messages.push({
        id: crypto.randomUUID(),
        authorId: req.principal!.sub,
        body: req.body.message,
        internal: false,
        createdAt: now,
      });
      ticket.status = req.body.status || "WAITING_CUSTOMER";
      ticket.updatedAt = now;
      store.auditLogs.push({
        id: crypto.randomUUID(),
        actor: req.principal!.sub,
        action: "support.replied",
        resource: "support_ticket",
        resourceId: id,
        after: { status: ticket.status, internal: false },
        createdAt: now,
      });
      return ok(res, adminSupportDetail(store, id), "Reply added", 201);
    },
  );
  app.post(
    "/api/v1/admin/support/:id/internal-notes",
    auth,
    authorize("support:update"),
    validate(supportInternalNoteSchema),
    async (req, res) => {
      const id = String(req.params.id);
      if (persistence) {
        await persistence.replySupportTicket(
          id,
          req.principal!.sub,
          req.body.message,
          undefined,
          undefined,
          true,
        );
        return ok(
          res,
          await persistence.getAdminSupportDetail(id),
          "Internal note added",
          201,
        );
      }
      const ticket = store.supportTickets.get(id);
      if (!ticket)
        throw new AppError(404, "TICKET_NOT_FOUND", "Support ticket not found");
      const now = new Date().toISOString();
      ticket.messages.push({
        id: crypto.randomUUID(),
        authorId: req.principal!.sub,
        body: req.body.message,
        internal: true,
        createdAt: now,
      });
      ticket.updatedAt = now;
      store.auditLogs.push({
        id: crypto.randomUUID(),
        actor: req.principal!.sub,
        action: "support.internal_note_added",
        resource: "support_ticket",
        resourceId: id,
        after: { status: ticket.status, internal: true },
        createdAt: now,
      });
      return ok(res, adminSupportDetail(store, id), "Internal note added", 201);
    },
  );
  app.patch(
    "/api/v1/admin/support/:id",
    auth,
    authorize("support:update"),
    validate(supportUpdateSchema),
    async (req, res) => {
      const id = String(req.params.id);
      if (persistence) {
        await persistence.updateSupportTicket(id, req.body, req.principal!.sub);
        return ok(
          res,
          await persistence.getAdminSupportDetail(id),
          "Support ticket updated",
        );
      }
      const ticket = store.supportTickets.get(id);
      if (!ticket)
        throw new AppError(404, "TICKET_NOT_FOUND", "Support ticket not found");
      const before = { status: ticket.status, priority: ticket.priority };
      if (req.body.status) ticket.status = req.body.status;
      if (req.body.priority) ticket.priority = req.body.priority;
      ticket.updatedAt = new Date().toISOString();
      store.auditLogs.push({
        id: crypto.randomUUID(),
        actor: req.principal!.sub,
        action: "support.updated",
        resource: "support_ticket",
        resourceId: id,
        before,
        after: { status: ticket.status, priority: ticket.priority },
        createdAt: ticket.updatedAt,
      });
      return ok(res, adminSupportDetail(store, id), "Support ticket updated");
    },
  );
  const approvalsDb = () => {
    if (!persistence?.db) throw new AppError(503, "DATABASE_REQUIRED", "Order approval and inventory records require the store database.");
    return persistence.db;
  };
  const hasOrderPermission = (req: express.Request, key: string) => req.principal!.permissions.includes("*") || req.principal!.permissions.includes(key);
  const customerNoticeAccess: express.RequestHandler = (req, _res, next) =>
    req.principal!.role === "CUSTOMER" ? next() : next(new AppError(403, "CUSTOMER_ACCOUNT_REQUIRED", "A customer account is required."));
  app.get("/api/v1/account/notifications", auth, customerNoticeAccess, async (req, res) =>
    ok(res, { items: await readStoreNotices(approvalsDb(), req.principal!.sub), preferences: await readNoticePreferences(approvalsDb(), req.principal!.sub) }));
  app.put("/api/v1/account/notifications/preferences", auth, customerNoticeAccess, limiter(12, 60_000, accountRateLimitKey), validate(noticePreferencesRequest),
    async (req, res) => ok(res, await saveNoticePreferences(approvalsDb(), req.principal!.sub, req.body), "Notification preferences saved"));
  app.patch("/api/v1/account/notifications/:id/read", auth, customerNoticeAccess, limiter(60, 60_000, accountRateLimitKey), validate(noticeParams, "params"), async (req, res) => {
    await markStoreNoticeRead(approvalsDb(), req.principal!.sub, String(req.params.id));
    return ok(res, { read: true });
  });
  app.get("/api/v1/admin/order-approval-policy", auth, authorize("settings:read"), async (_req, res) => ok(res, await loadApprovalPolicy(approvalsDb())));
  app.post("/api/v1/admin/support/:id/escalate", auth, authorize("support:read", "support:update"), limiter(12, 60_000, accountRateLimitKey), validate(orderApprovalPath, "params"),
    validate(supportInternalNoteSchema), async (req, res) => {
      const db = approvalsDb(), id = String(req.params.id), userId = req.principal!.sub;
      await db.$transaction(async tx => {
        const now = new Date();
        const changed = await tx.supportTicket.updateMany({ where: { id, status: { in: ["OPEN", "WAITING_CUSTOMER"] }, escalatedAt: null }, data: { priority: "HIGH", escalatedAt: now } });
        if (!changed.count) throw new AppError(409, "SUPPORT_ESCALATION_UNAVAILABLE", "Only an open, unescalated ticket can be escalated.");
        await tx.supportMessage.create({ data: { ticketId: id, authorId: userId, body: req.body.message, internal: true } });
        await tx.auditLog.create({ data: { userId, action: "support.escalated", resource: "support_ticket", resourceId: id, after: { priority: "HIGH" } } });
      });
      return ok(res, await persistence!.getAdminSupportDetail(id), "Support ticket escalated");
    });
  app.put("/api/v1/admin/order-approval-policy", auth, authorize("settings:update"), validate(orderApprovalPolicy), async (req, res) =>
    ok(res, await saveApprovalPolicy(approvalsDb(), req.principal!.sub, req.body), "Approval rules saved"));
  app.get("/api/v1/admin/order-approval-queue", auth, authorize("orders:read"), limiter(30, 60_000, accountRateLimitKey),
    async (req, res) => {
      const finance = hasOrderPermission(req, "orders:refund") || hasOrderPermission(req, "payments:read");
      if (req.query.view === "finance" && !finance) throw new AppError(403, "FORBIDDEN", "Finance permission is required.");
      return ok(res, await listOrderApprovalQueue(approvalsDb(), finance, req.query.view === "finance"));
    });
  app.get("/api/v1/admin/orders/:id/approvals", auth, authorize("orders:read"), validate(orderApprovalPath, "params"), async (req, res) =>
    ok(res, await listOrderApprovals(approvalsDb(), String(req.params.id), hasOrderPermission(req, "orders:refund") || hasOrderPermission(req, "payments:read"))));
  app.post("/api/v1/admin/orders/:id/approvals", auth, authorize("orders:read"), limiter(20, 60_000, accountRateLimitKey),
    validate(orderApprovalPath, "params"), validate(orderApprovalCreate), async (req, res) => {
      if (req.body.type === "CANCEL" ? !hasOrderPermission(req, "orders:update") : !hasOrderPermission(req, "payments:read") && !hasOrderPermission(req, "orders:refund"))
        throw new AppError(403, "FORBIDDEN", "You do not have permission to request this action.");
      return ok(res, await requestOrderApproval(approvalsDb(), String(req.params.id), req.principal!.sub, req.get("Idempotency-Key") || "", req.body), "Approval requested", 201);
    });
  app.patch("/api/v1/admin/orders/:id/approvals/:approvalId", auth, authorize("orders:read"), limiter(30, 60_000, accountRateLimitKey),
    validate(orderApprovalReviewPath, "params"), validate(orderApprovalDecision), async (req, res) => {
      const db = approvalsDb(), orderId = String(req.params.id), approvalId = String(req.params.approvalId);
      const entry = await db.orderApproval.findFirst({ where: { id: approvalId, orderId }, select: { approvalType: true } });
      if (!entry || (entry.approvalType === "REFUND" && !hasOrderPermission(req, "payments:read") && !hasOrderPermission(req, "orders:refund")))
        throw new AppError(404, "APPROVAL_NOT_FOUND", "Approval request not found.");
      return ok(res, await reviewOrderApproval(db, orderId, approvalId, req.principal!.sub, req.body,
        hasOrderPermission(req, entry.approvalType === "REFUND" ? "orders:refund" : "orders:update")), "Approval updated");
    });
  app.get("/api/v1/admin/returns/:id/inventory", auth, authorize("returns:read", "inventory:read"), validate(returnLogisticsParams, "params"),
    async (req, res) => ok(res, await readReturnStock(approvalsDb(), String(req.params.id))));
  app.post("/api/v1/admin/returns/:id/inventory", auth, authorize("returns:read", "inventory:update"), limiter(20, 60_000, accountRateLimitKey),
    validate(returnLogisticsParams, "params"), validate(returnStockRequest), async (req, res) =>
      ok(res, await inspectReturnStock(approvalsDb(), String(req.params.id), req.principal!.sub, req.get("Idempotency-Key") || "", req.body), "Inspection saved"));
  app.get("/api/v1/admin/orders/:id/packing", auth, authorize("orders:read"), validate(orderApprovalPath, "params"),
    async (req, res) => ok(res, await readPacking(approvalsDb(), String(req.params.id))));
  app.post("/api/v1/admin/orders/:id/packing/check", auth, authorize("orders:read", "shipping:create"), limiter(90, 60_000, accountRateLimitKey), validate(orderApprovalPath, "params"), validate(scanRequest),
    async (req, res) => ok(res, await updatePacking(approvalsDb(), String(req.params.id), req.principal!.sub, req.body), "Packing count saved"));
  app.post("/api/v1/admin/orders/:id/packing/complete", auth, authorize("orders:read", "shipping:create", "orders:update"), limiter(20, 60_000, accountRateLimitKey), validate(orderApprovalPath, "params"), validate(packRequest),
    async (req, res) => ok(res, await completePacking(approvalsDb(), String(req.params.id), req.principal!.sub, req.body), "Packing confirmed"));
  app.get("/api/v1/admin/orders/:id/picking-list", auth, authorize("orders:read"), limiter(20, 60_000, accountRateLimitKey), validate(orderApprovalPath, "params"),
    async (req, res) => {
      const db = approvalsDb(), id = String(req.params.id), packing = await readPacking(db, id), storefront = await readStorefront(requestHostname(req));
      const pdf = await commerceDocument(`Picking list · ${packing.number}`, storefront.storeName, packing.items.map(item => [`${item.sku} · ${item.name}`, `Pick ${item.quantity}${item.barcode ? ` · Barcode ${item.barcode}` : ""}`]));
      await auditDocument(db, req.principal!.sub, "order", id, "picking_list");
      return res.attachment("picking-list.pdf").type("application/pdf").send(pdf);
    });
  const returnDocument = async (req: express.Request, res: express.Response, type: "label" | "receipt", customer: boolean) => {
    const db = approvalsDb(), id = String(req.params.id), userId = customer ? req.principal!.sub : undefined;
    const document = type === "label" ? await readReturnLabel(db, id, userId) : await readReturnReceipt(db, id, userId);
    const storefront = await readStorefront(requestHostname(req));
    const lines = [...document.lines];
    if (type === "label") {
      if (storefront.businessAddress) lines.push(["Return destination", storefront.businessAddress]);
      lines.push(["Return instructions", "Attach this reference to the parcel. Use the courier instructions in your return workspace before sending items."]);
    }
    const pdf = await commerceDocument(type === "label" ? "Return parcel reference" : "Refund confirmation", storefront.storeName, lines);
    await auditDocument(db, req.principal!.sub, "return_request", id, type);
    return res.attachment(type === "label" ? "return-label.pdf" : "refund-confirmation.pdf").type("application/pdf").send(pdf);
  };
  app.get("/api/v1/account/returns/:id/label", auth, limiter(20, 60_000, accountRateLimitKey), validate(returnLogisticsParams, "params"), (req, res) => returnDocument(req, res, "label", true));
  app.get("/api/v1/account/returns/:id/refund-confirmation", auth, limiter(20, 60_000, accountRateLimitKey), validate(returnLogisticsParams, "params"), (req, res) => returnDocument(req, res, "receipt", true));
  app.get("/api/v1/admin/returns/:id/label", auth, authorize("returns:read"), limiter(20, 60_000, accountRateLimitKey), validate(returnLogisticsParams, "params"), (req, res) => returnDocument(req, res, "label", false));
  app.get("/api/v1/admin/returns/:id/refund-confirmation", auth, authorize("returns:read", "payments:read"), limiter(20, 60_000, accountRateLimitKey), validate(returnLogisticsParams, "params"), (req, res) => returnDocument(req, res, "receipt", false));
  app.post(
    "/api/v1/admin/returns/:id/complete-without-reimbursement",
    auth,
    authorize("orders:refund"),
    validate(noReimbursementCompletionSchema),
    async (req, res) => {
      const key = String(req.headers["idempotency-key"] || "");
      if (key.length < 8 || key.length > 100) throw new AppError(400, "IDEMPOTENCY_KEY_REQUIRED", "A valid Idempotency-Key header is required");
      const id = String(req.params.id);
      const result = persistence ? await persistence.completeReturnWithoutReimbursement(id, req.body, key, req.principal!.sub) : store.completeReturnWithoutReimbursement(id, req.body, key, req.principal!.sub);
      if (persistence) await persistence.refreshOrder(store, result.orderId);
      return ok(res, await readAdminReturnDetail(id), "Return completed; no reimbursement was due", result.duplicate ? 200 : 201);
    },
  );
  app.post(
    "/api/v1/admin/returns/:id/reimbursements",
    auth,
    authorize("orders:refund"),
    validate(manualReimbursementSchema),
    async (req, res) => {
      const key = String(req.headers["idempotency-key"] || "");
      if (key.length < 8 || key.length > 100) throw new AppError(400, "IDEMPOTENCY_KEY_REQUIRED", "A valid Idempotency-Key header is required");
      const id = String(req.params.id);
      const result = persistence ? await persistence.recordManualReimbursement(id, req.body, key, req.principal!.sub) : store.recordManualReimbursement(id, req.body, key, req.principal!.sub);
      if (persistence) await persistence.refreshOrder(store, result.orderId);
      return ok(res, await readAdminReturnDetail(id), result.duplicate ? "Existing reimbursement record returned" : "External reimbursement recorded", result.duplicate ? 200 : 201);
    },
  );
  app.post(
    "/api/v1/admin/orders/:id/refunds",
    auth,
    authorize("orders:refund"),
    validate(refundSchema),
    async (req, res) => {
      const orderId = String(req.params.id);
      const order = await readAdminOrder(orderId);
      if (persistence?.db) await assertStandardOrder(persistence.db, order.id);
      if (order.payment?.provider === "gift_card") giftDb();
      if (order.payment?.provider === "manual_bank")
        throw new AppError(422, "MANUAL_BANK_REFUND_EXTERNAL", "Record refunds for offline test transfers outside the gateway refund workflow.");
      const key = String(req.headers["idempotency-key"] || "");
      if (key.length < 8 || key.length > 100)
        throw new AppError(
          400,
          "IDEMPOTENCY_KEY_REQUIRED",
          "A valid Idempotency-Key header is required",
        );
      const approvalId: string | undefined = req.body.approvalId;
      if (!approvalId && key.startsWith("approved-"))
        throw new AppError(409, "REFUND_APPROVAL_REQUIRED", "Select the approval linked to this refund request.");
      const operationKey = approvalId ? approvalRefundKey(order.id, approvalId) : `refund:${order.id}:${key}`;
      const reservation = persistence
          ? await persistence.beginRefund(
            order.id,
            req.body.amount,
            operationKey,
            req.body.reason,
            req.principal!.sub,
            req.body.returnRequestId,
            approvalId,
          )
        : store.beginRefund(
            order.id,
            req.body.amount,
            operationKey,
            req.body.reason,
            req.principal!.sub,
            req.body.returnRequestId,
          );
      const operationResponse = async () => {
        await persistence?.refreshOrder(store, orderId);
        const current = store.orders.get(orderId);
        if (!current)
          throw new AppError(404, "ORDER_NOT_FOUND", "Order not found");
        const dto = adminOrderDto(
          current,
          current.userId ? store.users.get(current.userId) : undefined,
        );
        const refund = dto.payment.refunds.find(
          (item) => item.id === reservation.refund.id,
        );
        if (!refund)
          throw new AppError(404, "REFUND_NOT_FOUND", "Refund was not found");
        return {
          refund,
          payment: {
            status: dto.payment.status,
            refundedAmount: dto.payment.refundedAmount,
            refundableAmount: dto.payment.refundableAmount,
          },
        };
      };
      if (!reservation.process)
        return ok(res, await operationResponse(), "Existing refund returned");
      if (reservation.provider === "gift_card" && persistence) {
        await persistence.completeRefund(reservation.refund.id, `store-credit:${reservation.refund.id}`, req.principal!.sub);
        return ok(res, await operationResponse(), "Refund credited to the original gift card", reservation.duplicate ? 200 : 201);
      }
      let result: { refundId: string; status?: "PENDING" | "SUCCEEDED" | "FAILED" };
      try {
        result = await resolvePaymentProvider(
          reservation.provider!,
        ).refund({
          paymentId: reservation.externalId!,
          externalOrderId: order.payment?.externalId,
          amount: {
            amount: req.body.amount,
            currency: order.payment?.currency || "INR",
          },
          idempotencyKey: operationKey,
        });
      } catch (error) {
        const details =
          error instanceof AppError && error.details
            ? (error.details as Record<string, unknown>)
            : {};
        const definitiveRejection =
          error instanceof AppError &&
          (error.code === "PAYMENT_NOT_CONFIGURED" ||
            (error.code === "PAYMENT_PROVIDER_ERROR" &&
              details.retryable === false));
        if (definitiveRejection) {
          try {
            if (persistence) await persistence.failRefund(reservation.refund.id);
            else store.failRefund(order.id, reservation.refund.id);
          } catch {
            // Leaving the refund PENDING is safer than releasing its reserved
            // capacity when failure-state persistence is unavailable.
          }
        }
        // Timeouts, 5xx responses and malformed success responses are
        // ambiguous: the provider may already have accepted the refund. Keep
        // the reservation PENDING and retry only with this same operation key.
        throw error;
      }
      if (result.status === "PENDING" || result.status === "FAILED") {
        if (persistence) await persistence.recordRefundSubmission(reservation.refund.id, result.refundId, result.status);
        else {
          reservation.refund.externalId = result.refundId;
          if (result.status === "FAILED") store.failRefund(order.id, reservation.refund.id);
        }
        const response = await operationResponse();
        if (response.refund.status === "SUCCEEDED") return ok(res, response, "Refund processed");
        return ok(res, response, response.refund.status === "PENDING" ? "Refund submitted; awaiting provider confirmation" : "The payment provider rejected the refund", 202);
      }
      if (persistence)
        await persistence.completeRefund(
          reservation.refund.id,
          result.refundId,
          req.principal!.sub,
        );
      else
        store.completeRefund(
          order.id,
          reservation.refund.id,
          result.refundId,
          req.principal!.sub,
        );
      return ok(
        res,
        await operationResponse(),
        reservation.duplicate ? "Refund retry processed" : "Refund processed",
        reservation.duplicate ? 200 : 201,
      );
    },
  );
  app.patch(
    "/api/v1/admin/orders/:id/status",
    auth,
    authorize("orders:update"),
    validate(orderStatusSchema),
    async (req, res) => {
      const id = String(req.params.id),
        order = await readAdminOrder(id);
      if (persistence?.db) await assertStandardOrder(persistence.db, order.id);
      if (["PAYMENT_PENDING", "PAID", "FAILED", "REFUND_PENDING", "REFUNDED"].includes(req.body.status))
        throw new AppError(
          409,
          "PAYMENT_STATE_MANAGED_EXTERNALLY",
          "Payment and refund states can only be changed by verified payment workflows",
        );
      if (order.status === req.body.status)
        return ok(res, adminOrderDto(order, order.userId ? store.users.get(order.userId) : undefined), "Order status unchanged");
      if (["RETURN_REQUESTED", "RETURN_APPROVED", "RETURNED"].includes(req.body.status) || ["RETURN_REQUESTED", "RETURN_APPROVED"].includes(order.status))
        throw new AppError(409, "RETURN_WORKFLOW_REQUIRED", "Open the return request to approve, reject or receive a return.");
      if (req.body.status === "SHIPPED" && order.status === "PACKED")
        throw new AppError(409, "SHIPMENT_REQUIRED", "Dispatch the order from the shipment section first");
      assertOrderTransition(order.status, req.body.status);
      let closedPaymentReference: string | undefined;
      if (req.body.status === "CANCELLED") {
        if (persistence?.db && (req.body.approvalId || (await loadApprovalPolicy(persistence.db)).cancellation)) {
          const approved = req.body.approvalId && await persistence.db.orderApproval.findFirst({ where: { id: req.body.approvalId, orderId: id, approvalType: "CANCEL", status: "APPROVED" }, select: { id: true } });
          if (!approved) throw new AppError(409, "CANCELLATION_APPROVAL_REQUIRED", "Approve and select a cancellation request before cancelling this order.");
        }
        if (order.shipment) throw new AppError(409, "SHIPMENT_ALREADY_CREATED", "A courier shipment already exists. Resolve the shipment before cancelling.");
        const payment = order.payment;
        if (payment?.provider === "cashfree" && payment.externalId && !payment.externalId.startsWith("unavailable:") && !["CAPTURED", "PARTIALLY_REFUNDED", "REFUNDED"].includes(payment.status || "")) {
          const provider = resolvePaymentProvider("cashfree");
          if (provider instanceof CashfreePaymentProvider) {
            await provider.closeOrder(payment.externalId);
            closedPaymentReference = payment.externalId;
          }
        }
        assertCancellationPayment(order.payment, closedPaymentReference);
      }
      if (["CONFIRMED", "PROCESSING", "PACKED"].includes(req.body.status)) {
        if (req.body.status !== "CONFIRMED") assertConfirmedCod(order.invoiceSnapshot);
        assertFulfillablePayment(order.payment?.status);
      }
      await persistence?.transitionOrder(
        id,
        order.status,
        req.body.status,
        req.principal!.sub,
        undefined,
        closedPaymentReference,
        req.body.approvalId,
      );
      const updated = persistence ? await readAdminOrder(id) : store.transitionOrder(id, req.body.status, req.principal!.sub);
      return ok(
        res,
        adminOrderDto(
          updated,
          updated.userId ? store.users.get(updated.userId) : undefined,
        ),
        "Order status updated",
      );
    },
  );
  const shipmentInFlight = new Set<string>();
  app.get("/api/v1/admin/shipping/exceptions", auth, authorize("orders:read", "shipping:create"), async (_req, res) => {
    if (!persistence?.db) return ok(res, []);
    return ok(res, await listDeliveryCases(persistence.db));
  });
  app.get("/api/v1/admin/orders/:id/shipping/:shipmentId/label", auth, authorize("orders:read", "shipping:create"),
    limiter(30, 60_000, accountRateLimitKey), validate(deliveryActionParams, "params"), async (req, res) => {
      const id = String(req.params.id), shipmentId = String(req.params.shipmentId);
      const order = await readAdminOrder(id);
      const shipment = order.parcels?.find(entry => entry.id === shipmentId) ?? (order.shipment?.id === shipmentId ? order.shipment : null);
      if (!shipment) throw new AppError(404, "SHIPMENT_NOT_FOUND", "Shipment not found.");
      const { storeName } = await readStorefront(requestHostname(req));
      const label = await generateShippingLabel(storeName, order, shipment);
      if (persistence?.db) await auditDocument(persistence.db, req.principal!.sub, "shipment", shipment.id, "shipping_label");
      return res.set("Cache-Control", "private, no-store").attachment(`shipping-${shipmentId}.pdf`).type("application/pdf").send(label);
    });
  app.post("/api/v1/admin/orders/:id/shipping/:shipmentId/exception", auth, authorize("orders:read", "shipping:create"),
    limiter(30, 60_000, accountRateLimitKey), validate(deliveryActionParams, "params"), validate(deliveryCaseAction), async (req, res) => {
      if (!persistence?.db) throw new AppError(503, "DATABASE_REQUIRED", "Delivery exceptions require the database.");
      return ok(res, await updateDeliveryCase(persistence.db, String(req.params.id), String(req.params.shipmentId), req.principal!.sub, req.body), "Shipment updated");
    });
  app.patch("/api/v1/admin/orders/:id/shipping/estimate", auth, authorize("orders:read", "shipping:create"),
    limiter(30, 60_000, accountRateLimitKey), validate(deliveryEstimateUpdate), async (req, res) => {
      if (!persistence?.db) throw new AppError(503, "DATABASE_REQUIRED", "Delivery date changes require the database.");
      return ok(res, await updateDeliveryEstimate(persistence.db, String(req.params.id), req.principal!.sub, req.body), "Delivery estimate updated");
    });
  app.post("/api/v1/admin/orders/:id/pickup", auth, authorize("orders:read", "shipping:create"),
    limiter(30, 60_000, accountRateLimitKey), validate(pickupAction), async (req, res) => {
      if (!persistence?.db) throw new AppError(503, "DATABASE_REQUIRED", "Store pickup requires the database.");
      const id = String(req.params.id);
      await assertStandardOrder(persistence.db, id);
      await recordStorePickup(persistence.db, id, req.principal!.sub, req.body.action);
      return ok(res, adminOrderDto(await readAdminOrder(id)), "Store pickup updated");
    });
  app.post("/api/v1/admin/orders/:id/parcels", auth, authorize("orders:read", "shipping:create"),
    limiter(30, 60_000, accountRateLimitKey), validate(splitDispatchSchema), async (req, res) => {
      if (!persistence) throw new AppError(503, "DATABASE_REQUIRED", "Split fulfilment requires the database");
      const id = String(req.params.id);
      await assertStandardOrder(persistence.db, id);
      const result = await persistence.recordParcelDispatch(id, req.principal!.sub, String(req.headers["idempotency-key"] || ""), req.body);
      const order = await readAdminOrder(id);
      return ok(res, { shipmentId: result.shipmentId, order: adminOrderDto(order) }, result.duplicate ? "Parcel already recorded" : "Parcel dispatched", result.duplicate ? 200 : 201);
    },
  );
  app.patch("/api/v1/admin/orders/:id/parcels/:shipmentId/status", auth, authorize("orders:read", "shipping:create"),
    limiter(30, 60_000, accountRateLimitKey), validate(splitDeliverySchema), async (req, res) => {
      if (!persistence) throw new AppError(503, "DATABASE_REQUIRED", "Split fulfilment requires the database");
      const id = String(req.params.id);
      await persistence.recordParcelDelivery(id, String(req.params.shipmentId), req.principal!.sub, req.body.status);
      return ok(res, adminOrderDto(await readAdminOrder(id)), "Parcel status updated");
    },
  );
  app.post(
    "/api/v1/admin/orders/:id/shipment",
    auth,
    authorize("shipping:create"),
    async (req, res) => {
      const id = String(req.params.id);
      if (shipmentInFlight.has(id))
        throw new AppError(409, "SHIPMENT_IN_PROGRESS", "Dispatch is already in progress for this order. Check the order before retrying.");
      shipmentInFlight.add(id);
      try {
        const order = await readAdminOrder(id);
        if (persistence?.db) await assertStandardOrder(persistence.db, order.id);
        if (order.shippingSelection?.fulfillment === "PICKUP")
          throw new AppError(409, "PICKUP_REQUIRES_HANDOFF", "Use the store pickup handoff to fulfill this order.");
        if (order.parcels?.length) throw new AppError(409, "PARCEL_FULFILLMENT_REQUIRED", "Record dispatch or delivery from the order’s Parcels section.");
        const send = (updated: typeof order, duplicate: boolean) => {
          const dto = adminOrderDto(updated, updated.userId ? store.users.get(updated.userId) : undefined);
          return ok(res, { shipment: dto.shipping.shipment, order: dto }, duplicate ? "Shipment already recorded" : "Shipment created", duplicate ? 200 : 201);
        };
        if (order.shipment && order.status !== "PACKED") return send(order, true);
        if (order.status !== "PACKED")
          throw new AppError(
            409,
            "ORDER_NOT_PACKED",
            "Only packed orders can be shipped",
          );
        assertFulfillablePayment(order.payment?.status);
        let providerName: string;
        let result: { shipmentId: string; awb?: string; trackingUrl?: string; courier?: string };
        if (order.shippingSelection?.provider === "manual") {
          const parsed = manualShipmentSchema.safeParse({ ...req.body, courier: req.body?.courier || order.shippingSelection.courier });
          if (!parsed.success) throw new AppError(422, "MANUAL_SHIPMENT_DETAILS_REQUIRED", "Enter the courier name and valid optional tracking details", parsed.error.flatten());
          providerName = "manual";
          result = { shipmentId: `manual:${order.id}`, courier: parsed.data.courier, awb: parsed.data.awb, trackingUrl: parsed.data.trackingUrl };
        } else {
          const selectedShipping = resolveShippingProvider(order.shippingSelection?.provider);
          providerName = selectedShipping.name;
          const shipmentContext = persistence ? await persistence.shipmentContext(order.id) : {};
          const shipmentInput = {
            orderId: order.id,
            service: order.shippingSelection?.service || String(req.body?.service || "STANDARD"),
            idempotencyKey: `ship:${order.id}`,
            ...shipmentContext,
          };
          if (selectedShipping.provider instanceof ShiprocketShippingProvider) {
            if (!persistence) throw new AppError(503, "DATABASE_REQUIRED", "Courier dispatch requires the database");
            result = await selectedShipping.provider.createShipment({
              ...shipmentInput, existingShipmentId: order.shipment?.externalId,
              reserveShipment: () => persistence.saveShipmentCheckpoint(order.id),
              onShipmentCreated: async shipmentId => { await persistence.saveShipmentCheckpoint(order.id, shipmentId); },
            });
          } else result = await selectedShipping.provider.createShipment(shipmentInput);
          result.courier = order.shippingSelection?.label;
        }
        if (persistence) {
          const { duplicate } = await persistence.saveShipment(order.id, providerName, result, req.principal!.sub);
          return send(await readAdminOrder(order.id), duplicate);
        }
        order.shipment = {
          id: result.shipmentId,
          provider: providerName,
          externalId: result.shipmentId,
          awb: result.awb,
          courier: result.courier,
          trackingUrl:
            "trackingUrl" in result &&
            typeof result.trackingUrl === "string"
              ? result.trackingUrl
              : undefined,
          status: "SHIPPED",
          createdAt: new Date().toISOString(),
          events: [],
        };
        const updated = store.transitionOrder(order.id, "SHIPPED", req.principal!.sub, "SHIPPING");
        if (!order.shipment.events.length) order.shipment.events.push({ status: "SHIPPED", occurredAt: order.shipment.createdAt });
        return send(updated, false);
      } finally {
        shipmentInFlight.delete(id);
      }
    },
  );
  app.get(
    "/api/v1/admin/audit-logs",
    auth,
    authorize("audit:read"),
    limiter(30, 60_000, accountRateLimitKey),
    validate(staffAuditQuery, "query"),
    async (req, res) => {
      const query = staffAuditQuery.parse(req.query);
      if (persistence?.db) return ok(res, (await readStaffAudit(persistence.db, query)).items);
      const rows = store.auditLogs.filter(row => typeof row.action === "string" && typeof row.resource === "string" &&
        (!query.resource || row.resource === query.resource) && (!query.kind || query.kind === auditEventKind(row.action)))
        .slice((query.page - 1) * 25, query.page * 25);
      return ok(res, rows.map(row => ({ id: row.id, action: row.action, resource: row.resource, date: row.createdAt })));
    },
  );
  const integrationMatches = (
    kind: string,
    provider: string,
    environment: "TEST" | "LIVE",
  ) => {
    const normalized = normalizeProvider(provider);
    return [...store.integrations.values()]
      .filter(
        (entry) =>
          entry.kind === kind &&
          entry.environment === environment &&
          normalizeProvider(entry.provider) === normalized,
      )
      .sort(
        (left, right) =>
          Number(right.provider === normalized) -
            Number(left.provider === normalized) ||
          right.updatedAt.localeCompare(left.updatedAt) ||
          left.id.localeCompare(right.id),
      );
  };
  const decryptIntegration = (record?: StoredIntegration) => {
    if (!record) return { credentials: {} as Record<string, string> };
    try {
      const value = vault.decrypt<unknown>(record.encryptedCredentials);
      if (!value || typeof value !== "object" || Array.isArray(value))
        throw new Error("Credentials are not an object");
      return {
        credentials: Object.fromEntries(
          Object.entries(value as Record<string, unknown>)
            .filter(([, secret]) => typeof secret === "string")
            .map(([key, secret]) => [key, secret as string]),
        ),
      };
    } catch {
      return {
        credentials: {} as Record<string, string>,
        unreadable: true,
      };
    }
  };
  const integrationAuditSnapshot = (
    record: StoredIntegration,
    credentialKeys: string[],
  ) => {
    const definition = integrationDefinition(record.kind, record.provider);
    return {
      kind: record.kind,
      provider: record.provider,
      enabled: record.enabled,
      priority: record.priority,
      environment: record.environment,
      publicConfig: definition
        ? providerPublicConfig(definition, record.publicConfig)
        : {},
      configuredCredentialKeys: credentialKeys.sort(),
    };
  };
  const pushIntegrationAudit = (
    action: string,
    record: StoredIntegration,
    actorId: string,
    before: Record<string, unknown> | undefined,
    after: Record<string, unknown>,
  ) =>
    store.auditLogs.unshift({
      id: crypto.randomUUID(),
      action,
      resource: "integration",
      resourceId: record.id,
      actorId,
      before,
      after,
      createdAt: new Date().toISOString(),
    });
  const delhiveryPreviewAllowed = (req: express.Request) =>
    req.get("Sec-Fetch-Site") !== "cross-site" && localAppsAllowed(config.NODE_ENV, config.DATABASE_URL, req);
  app.get(
    "/api/v1/admin/integrations",
    auth,
    authorize("settings:read"),
    (req, res) => {
      const requestedEnvironment = String(
        req.query.environment || runtimeEnvironment(config.NODE_ENV),
      ).toUpperCase();
      if (!(["TEST", "LIVE"] as const).includes(requestedEnvironment as never))
        throw new AppError(
          400,
          "INTEGRATION_ENVIRONMENT_INVALID",
          "Integration environment must be TEST or LIVE",
        );
      const environment = requestedEnvironment as "TEST" | "LIVE";
      const requestedKind = req.query.kind
        ? String(req.query.kind).toUpperCase()
        : undefined;
      if (
        requestedKind &&
        !integrationDefinitions.some(
          (definition) => definition.kind === requestedKind,
        )
      )
        throw new AppError(
          400,
          "INTEGRATION_KIND_INVALID",
          "Unknown integration kind",
        );
      const items = integrationDefinitions
        .filter(
          (definition) => (!requestedKind || definition.kind === requestedKind) &&
            (!definition.testOnly || environment === "TEST" && config.NODE_ENV !== "production") &&
            (definition.provider !== "delhivery" || delhiveryPreviewAllowed(req)),
        )
        .map((definition) => {
          const record = integrationMatches(
            definition.kind,
            definition.provider,
            environment,
          )[0];
          const credentials = definition.provider === "delhivery" ? {} : decryptIntegration(record).credentials;
          return integrationDto({
            definition,
            environment,
            record,
            credentials,
            mask: (value) => vault.mask(value),
          });
        });
      return ok(res, { items, environment });
    },
  );
  app.put(
    "/api/v1/admin/integrations",
    auth,
    authorize("settings:update"),
    validate(integrationSchema),
    async (req, res) => {
      const provider = normalizeProvider(req.body.provider);
      const definition = integrationDefinition(req.body.kind, provider);
      if (!definition)
        throw new AppError(
          422,
          "INTEGRATION_PROVIDER_UNSUPPORTED",
          "This provider is not supported for the selected integration kind",
        );
      const environment = req.body.environment as "TEST" | "LIVE";
      if (definition.testOnly && (environment !== "TEST" || config.NODE_ENV === "production" ||
        (provider === "delhivery" && !delhiveryPreviewAllowed(req))))
        throw new AppError(404, "INTEGRATION_PROVIDER_UNSUPPORTED", "This test integration is unavailable in the current environment.");
      const matches = integrationMatches(
        definition.kind,
        provider,
        environment,
      );
      const existing = matches[0];
      const existingState = decryptIntegration(existing);
      const suppliedCredentials = (req.body.credentials || {}) as Record<
        string,
        string
      >;
      const allowedCredentialKeys = new Set(
        definition.credentialFields.map((field) => field.key),
      );
      const unknownCredentialKeys = Object.keys(suppliedCredentials).filter(
        (key) => !allowedCredentialKeys.has(key),
      );
      if (unknownCredentialKeys.length)
        throw new AppError(
          400,
          "INTEGRATION_CREDENTIAL_FIELD_INVALID",
          "Unknown credential fields were supplied",
          { fields: unknownCredentialKeys.sort() },
        );
      const usableSuppliedCredentials = Object.fromEntries(
        Object.entries(suppliedCredentials).filter(([, value]) =>
          Boolean(value.trim()),
        ),
      );
      const suppliedRequiredCredentials = definition.credentialFields
        .filter((field) => field.required)
        .every((field) => Boolean(usableSuppliedCredentials[field.key]));
      if (
        provider !== "delhivery" &&
        existingState.unreadable &&
        !suppliedRequiredCredentials
      )
        throw new AppError(
          409,
          "INTEGRATION_CREDENTIALS_UNREADABLE",
          "Stored credentials cannot be preserved; disconnect or replace all required credentials",
        );
      const credentials = provider === "delhivery" ? {} : {
        ...(existingState.unreadable ? {} : existingState.credentials),
        ...usableSuppliedCredentials,
      };
      const suppliedPublicConfig = (req.body.publicConfig || {}) as Record<
        string,
        unknown
      >;
      const publicFields = new Map(
        definition.publicFields.map((field) => [field.key, field]),
      );
      const unknownPublicFields = Object.keys(suppliedPublicConfig).filter(
        (key) => !publicFields.has(key),
      );
      if (unknownPublicFields.length)
        throw new AppError(
          400,
          "INTEGRATION_PUBLIC_FIELD_INVALID",
          "Unknown public configuration fields were supplied",
          { fields: unknownPublicFields.sort() },
        );
      const publicConfigCandidate: Record<string, unknown> = {
        ...(definition.defaults || {}),
        ...providerPublicConfig(definition, existing?.publicConfig || {}),
      };
      for (const [key, value] of Object.entries(suppliedPublicConfig)) {
        if (typeof value === "string" && !value.trim())
          delete publicConfigCandidate[key];
        else publicConfigCandidate[key] = value;
      }
      let publicConfig: Record<string, unknown>;
      try {
        publicConfig = parsePublicConfig(definition, publicConfigCandidate);
      } catch (error) {
        throw new AppError(
          400,
          "INTEGRATION_CONFIG_INVALID",
          "Provider configuration is invalid",
          typeof (error as { flatten?: unknown }).flatten === "function"
            ? (error as { flatten: () => unknown }).flatten()
            : undefined,
        );
      }
      if (req.body.enabled && !definition.liveOperations && !definition.testOnly)
        throw new AppError(
          422,
          "INTEGRATION_PROVIDER_UNAVAILABLE",
          "This provider does not have a live server adapter yet",
        );
      if (
        req.body.enabled &&
        !integrationConfigured(definition, credentials, publicConfig)
      )
        throw new AppError(
          422,
          "INTEGRATION_CONFIGURATION_INCOMPLETE",
          "All required credentials and public settings are needed before enabling",
        );
      const credentialsChanged = Object.entries(
        usableSuppliedCredentials,
      ).some(([key, value]) => existingState.credentials[key] !== value);
      const publicConfigChanged =
        JSON.stringify(
          providerPublicConfig(definition, existing?.publicConfig || {}),
        ) !==
        JSON.stringify(publicConfig);
      const connection =
        existing && !credentialsChanged && !publicConfigChanged
          ? existing.publicConfig._connection
          : {
              outcome: "UNTESTED" satisfies IntegrationOutcome,
              message: "Connection has not been tested with this configuration.",
            };
      const record: StoredIntegration = {
        id: `${definition.kind}:${provider}:${environment}`,
        kind: definition.kind,
        provider,
        enabled: req.body.enabled,
        priority: req.body.priority,
        environment,
        encryptedCredentials: vault.encrypt(credentials),
        publicConfig: {
          ...publicConfig,
          ...(connection ? { _connection: connection } : {}),
        },
        updatedAt: new Date().toISOString(),
      };
      const before = existing
        ? integrationAuditSnapshot(
            existing,
            Object.keys(existingState.credentials),
          )
        : undefined;
      const after = integrationAuditSnapshot(record, Object.keys(credentials));
      await persistence?.saveIntegration(record, {
        actorId: req.principal!.sub,
        action: "integration.saved",
        before,
        after,
        removeIds: matches.map((entry) => entry.id),
      });
      for (const item of matches) store.integrations.delete(item.id);
      store.integrations.set(record.id, record);
      pushIntegrationAudit(
        "integration.saved",
        record,
        req.principal!.sub,
        before,
        after,
      );
      return ok(
        res,
        integrationDto({
          definition,
          environment,
          record,
          credentials,
          mask: (value) => vault.mask(value),
        }),
        "Integration saved",
      );
    },
  );
  app.post(
    "/api/v1/admin/integrations/delhivery/rate-preview",
    auth,
    authorize("settings:update"),
    (req, _res, next) => {
      if (!delhiveryPreviewAllowed(req)) throw new AppError(404, "NOT_FOUND", "Resource not found");
      next();
    },
    limiter(10, 60_000),
    validate(delhiveryPreviewSchema),
    async (req, res) => {
      const integration = integrationMatches("SHIPPING", "delhivery", "TEST")[0];
      const pickupPin = delhiveryPinSchema.safeParse(integration?.publicConfig.pickupPostcode);
      if (!integration?.enabled || !pickupPin.success)
        throw new AppError(409, "DELHIVERY_PREVIEW_UNCONFIGURED", "Save an enabled Delhivery test configuration with a pickup PIN.");
      const result = await previewDelhiverySurfaceRate({ originPin: pickupPin.data, ...req.body }, overrides?.delhiveryPreviewRequest);
      res.setHeader("Cache-Control", "private, no-store");
      return ok(res, result);
    },
  );
  app.post(
    "/api/v1/admin/integrations/:id/test",
    auth,
    authorize("settings:update"),
    limiter(10, 60_000),
    async (req, res) => {
      const existing = store.integrations.get(String(req.params.id));
      if (!existing)
        throw new AppError(
          404,
          "INTEGRATION_NOT_FOUND",
          "Integration configuration was not found",
        );
      const definition = integrationDefinition(
        existing.kind,
        existing.provider,
      );
      if (!definition)
        throw new AppError(
          422,
          "INTEGRATION_PROVIDER_UNSUPPORTED",
          "This provider is not supported for a connection test",
        );
      if (definition.provider === "delhivery" && (existing.environment !== "TEST" || !delhiveryPreviewAllowed(req)))
        throw new AppError(404, "INTEGRATION_NOT_FOUND", "Integration configuration was not found");
      const credentials = definition.provider === "delhivery" ? {} : decryptIntegration(existing).credentials;
      const result = await testIntegrationConnection({
        definition,
        credentials,
        publicConfig: providerPublicConfig(
          definition,
          existing.publicConfig,
        ),
        request: providerRequest,
      });
      const record: StoredIntegration = {
        ...existing,
        publicConfig: {
          ...providerPublicConfig(definition, existing.publicConfig),
          _connection: result,
        },
        updatedAt: new Date().toISOString(),
      };
      const before = integrationAuditSnapshot(
        existing,
        Object.keys(credentials),
      );
      const after = {
        ...integrationAuditSnapshot(record, Object.keys(credentials)),
        testOutcome: result.outcome,
      };
      await persistence?.saveIntegration(record, {
        actorId: req.principal!.sub,
        action: "integration.connection_tested",
        before,
        after,
      });
      store.integrations.set(record.id, record);
      pushIntegrationAudit(
        "integration.connection_tested",
        record,
        req.principal!.sub,
        before,
        after,
      );
      return ok(
        res,
        {
          ...integrationDto({
            definition,
            environment: record.environment as "TEST" | "LIVE",
            record,
            credentials,
            mask: (value) => vault.mask(value),
          }),
          test: result,
        },
        "Connection test completed",
      );
    },
  );
  app.post(
    "/api/v1/admin/integrations/:id/disconnect",
    auth,
    authorize("settings:update"),
    validate(integrationDisconnectSchema),
    async (req, res) => {
      const existing = store.integrations.get(String(req.params.id));
      if (!existing)
        throw new AppError(
          404,
          "INTEGRATION_NOT_FOUND",
          "Integration configuration was not found",
        );
      const definition = integrationDefinition(
        existing.kind,
        existing.provider,
      );
      if (!definition)
        throw new AppError(
          422,
          "INTEGRATION_PROVIDER_UNSUPPORTED",
          "This provider is not supported",
        );
      if (definition.provider === "delhivery" && (existing.environment !== "TEST" || !delhiveryPreviewAllowed(req)))
        throw new AppError(404, "INTEGRATION_NOT_FOUND", "Integration configuration was not found");
      const testedAt = new Date().toISOString();
      const record: StoredIntegration = {
        ...existing,
        enabled: false,
        encryptedCredentials: vault.encrypt({}),
        publicConfig: {
          ...providerPublicConfig(definition, existing.publicConfig),
          _connection: {
            outcome: "DISCONNECTED" satisfies IntegrationOutcome,
            testedAt,
            message: "Credentials were deliberately removed.",
          },
        },
        updatedAt: testedAt,
      };
      const previousState = decryptIntegration(existing);
      const before = integrationAuditSnapshot(
        existing,
        Object.keys(previousState.credentials),
      );
      const after = integrationAuditSnapshot(record, []);
      await persistence?.saveIntegration(record, {
        actorId: req.principal!.sub,
        action: "integration.disconnected",
        before,
        after,
      });
      store.integrations.set(record.id, record);
      pushIntegrationAudit(
        "integration.disconnected",
        record,
        req.principal!.sub,
        before,
        after,
      );
      return ok(
        res,
        integrationDto({
          definition,
          environment: record.environment as "TEST" | "LIVE",
          record,
          credentials: {},
          mask: (value) => vault.mask(value),
        }),
        "Integration disconnected",
      );
    },
  );
  app.use(notFound);
  app.use(errorHandler);
  return { app, store, config, persistence, readStorefront: readPublicStorefront, readContentPage, readCollections, readStoreTheme, readHeroSlides, readStyleImages, localSettlementSync, processCatalogJobs, checkLocalHealth: operationsMonitor.check, runLocalRetention };
}

// Default export for Vercel's Express entrypoint detection. The named factory
// above remains available to the standalone server and isolated tests.
const vercelApp = express();
let initialization: ReturnType<typeof createApp> | undefined;
vercelApp.use(async (req, res, next) => {
  try {
    initialization ||= createApp().catch(error => { initialization = undefined; throw error; });
    (await initialization).app(req, res, next);
  } catch {
    console.error("Commerce API initialization failed; check production configuration and database connectivity.");
    res.status(503).set("Cache-Control", "no-store").json({
      success: false, error: { code: "SERVICE_UNAVAILABLE", message: "The store is temporarily unavailable. Please try again shortly." },
    });
  }
});
export default vercelApp;

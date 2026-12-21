import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { Prisma, type PrismaClient } from "@prisma/client";
import { z } from "zod";
import { AppError } from "./errors.js";
import { capturedPaymentReference, indiaCalendarDate, moneyMinor } from "./store-performance.js";
import { campaignAudiences, campaignKinds, fixtureCampaignChannels, type CampaignAttribution, type CampaignPreviewDto, type CampaignRow, type CampaignSpec } from "./local-campaigns-contract.js";
import { isStorefrontProduct, storefrontProductWhere } from "./catalog-publication.js";
import { loadGst, publicCatalogGst } from "./gst.js";
import type { GstPolicy } from "./gst-contract.js";
import { socialCampaignChannels, type SocialCampaignChannel } from "./social-sharing-contract.js";

const day = 86_400_000;
const localHosts = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);
const routes = /^\/(?:shop|cart|checkout|product\/[a-z0-9]+(?:-[a-z0-9]+)*|collections(?:\/[a-z0-9]+(?:-[a-z0-9]+)*)?)?$/;
const productRoute = /^\/product\/[a-z0-9]+(?:-[a-z0-9]+)*$/;
const slug = z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9_-]{0,39}$/);
const cleanText = (min: number, max: number) => z.string().trim().min(min).max(max)
  .refine(value => !/[\x00-\x08\x0b-\x1f\x7f]/.test(value), "Remove control characters.");
const shortText = (min: number, max: number) => cleanText(min, max).refine(value => !/[\r\n]/.test(value), "Use a single line.");
const uuid = z.uuid();
const tokenSchema = z.string().max(400).regex(/^[A-Za-z0-9._-]+$/);
export const campaignParams = z.object({ id: uuid }).strict();
export const campaignLinkBody = z.object({ token: tokenSchema }).strict();
export const campaignVisitBody = z.object({ campaignId: uuid, visitorId: uuid, source: slug, medium: slug, tag: slug, share: tokenSchema.optional() }).strict();
export const campaignSocialRequest = z.object({ channel: z.enum(socialCampaignChannels) }).strict();
export const campaignSpecSchema = z.object({
  name: shortText(2, 100), kind: z.enum(campaignKinds), audience: z.enum(campaignAudiences),
  subject: shortText(2, 160), body: cleanText(2, 3000), callToAction: shortText(2, 60),
  destination: z.string().trim().max(140).regex(routes), source: slug, medium: slug, tag: slug,
  partner: shortText(0, 100), startsAt: z.iso.datetime(), endsAt: z.iso.datetime(),
  channels: z.array(z.enum(fixtureCampaignChannels)).min(1).max(fixtureCampaignChannels.length).optional(),
}).strict().superRefine((input, ctx) => {
  if (input.channels && new Set(input.channels).size !== input.channels.length) ctx.addIssue({ code: "custom", path: ["channels"], message: "Choose each channel once." });
  if (input.channels?.includes("SMS") && input.body.length > 160) ctx.addIssue({ code: "custom", path: ["body"], message: "Use up to 160 characters for the SMS fixture." });
  if (input.channels?.includes("PUSH") && (input.subject.length > 55 || input.body.length > 170)) ctx.addIssue({ code: "custom", path: ["body"], message: "Push previews support a 55-character subject and a 170-character body." });
  const span = Date.parse(input.endsAt) - Date.parse(input.startsAt);
  if (span <= 0 || span > 90 * day) ctx.addIssue({ code: "custom", path: ["endsAt"], message: "Schedule a window of up to 90 days." });
  if (input.kind === "PRODUCT_LAUNCH" && !productRoute.test(input.destination)) ctx.addIssue({ code: "custom", path: ["destination"], message: "Choose a product page for a launch." });
  if (["REFERRAL", "AFFILIATE", "INFLUENCER"].includes(input.kind) && !input.partner) ctx.addIssue({ code: "custom", path: ["partner"], message: "Enter a partner label or code." });
});
export const campaignUpdate = z.object({ revision: z.number().int().min(0), spec: campaignSpecSchema }).strict();
export const campaignAction = z.object({ revision: z.number().int().min(0), action: z.enum(["SCHEDULE", "PAUSE", "RESUME"]) }).strict();

export function localCampaignsAllowed(environment: string, databaseUrl: string, requestHost?: string) {
  if (environment === "production" || requestHost != null && !localHosts.has(requestHost)) return false;
  try { const db = new URL(databaseUrl); return db.protocol === "mysql:" && localHosts.has(db.hostname); }
  catch { return false; }
}

function sign(secret: string, purpose: string, value: string) {
  return createHmac("sha256", secret).update(`local-campaign-v1:${purpose}:${value}`).digest("base64url");
}
function verify(secret: string, purpose: string, token: string) {
  const separator = token.lastIndexOf(".");
  if (separator < 1) return null;
  const value = token.slice(0, separator), provided = Buffer.from(token.slice(separator + 1)), expected = Buffer.from(sign(secret, purpose, value));
  return provided.length === expected.length && timingSafeEqual(provided, expected) ? value : null;
}
function trackedLink(campaignId: string, spec: CampaignSpec, destination = spec.destination) {
  return `${destination}?${new URLSearchParams({ utm_id: campaignId, utm_source: spec.source, utm_medium: spec.medium, utm_campaign: spec.tag })}`;
}
const recoveryKinds = ["BAG_RECOVERY", "CHECKOUT_RECOVERY"];
const parseSpec = (value: unknown) => campaignSpecSchema.parse(value);
const recoverableStatuses = ["CANCELLED", "FAILED"];
const customerConsent = { role: "CUSTOMER", disabledAt: null, verifiedAt: { not: null }, marketingConsent: true, email: { not: null } } as const;

function previewConsent(now: Date): Prisma.UserWhereInput {
  // Existing previews are visible only while consent is current. A withdrawal
  // followed by a new opt-in does not revive earlier campaign messages.
  return { ...customerConsent, OR: [{ marketingConsentUpdatedAt: null }, { marketingConsentUpdatedAt: { lte: now } }] };
}
const missing = () => new AppError(404, "CAMPAIGN_NOT_FOUND", "The campaign or preview is no longer available.");

async function currentLiveCampaign(db: PrismaClient, id: string, now: Date) {
  const row = await db.campaignPlan.findFirst({ where: { id, state: "ACTIVE" } });
  if (!row) return null;
  const spec = parseSpec(row.spec);
  return Date.parse(spec.startsAt) <= now.getTime() && now.getTime() < Date.parse(spec.endsAt) ? { row, spec } : null;
}

export async function previewSocialCampaign(db: PrismaClient, signer: string, id: string, channel: SocialCampaignChannel, now = new Date()) {
  const live = await currentLiveCampaign(db, id, now);
  if (!live || /^\/(?:checkout|cart)$/.test(live.spec.destination))
    throw new AppError(409, "CAMPAIGN_NOT_SHAREABLE", "Share an active campaign with a public store destination.");
  const { row, spec } = live;
  const expires = Math.min(Date.parse(spec.endsAt), now.getTime() + 7 * day);
  const claim = `${row.id}.${row.revision}.${channel}.${expires}`;
  const share = `${claim}.${sign(signer, "social-link", claim)}`;
  const query = new URLSearchParams({ utm_id: id, utm_source: channel, utm_medium: "social", utm_campaign: spec.tag, social: share });
  return { destination: spec.destination, title: spec.subject, message: spec.callToAction, link: `${spec.destination}?${query}`, expiresAt: new Date(expires).toISOString() };
}

function socialVisit(key: string, token: string, campaign: { row: { id: string; revision: number }; spec: CampaignSpec }, now: Date) {
  const value = verify(key, "social-link", token);
  if (!value) return undefined;
  const [id, revision, channel, expires] = value.split(".");
  if (id !== campaign.row.id || revision !== String(campaign.row.revision) || !socialCampaignChannels.includes(channel as SocialCampaignChannel) ||
      !/^\d+$/.test(expires || "") || Number(expires) <= now.getTime() || Number(expires) > Date.parse(campaign.spec.endsAt)) return undefined;
  return channel as SocialCampaignChannel;
}

export async function registerCampaignVisit(db: PrismaClient, key: string, input: z.infer<typeof campaignVisitBody>, now = new Date()) {
  const live = await currentLiveCampaign(db, input.campaignId, now);
  if (!live || input.tag !== live.spec.tag) return { token: null };
  const channel = input.share && socialVisit(key, input.share, live, now);
  if (input.share ? !channel || input.source !== channel || input.medium !== "social" : input.source !== live.spec.source || input.medium !== live.spec.medium) return { token: null };
  const visitorDayKey = createHmac("sha256", key).update(`campaign-visitor:${input.campaignId}:${indiaCalendarDate(now)}:${input.visitorId}`).digest("hex");
  await db.campaignVisit.createMany({ data: { campaignId: input.campaignId, visitorDayKey, createdAt: now }, skipDuplicates: true });
  const value = `${input.campaignId}.${live.row.revision}.${now.getTime()}${channel ? `.${channel}` : ""}`;
  return { token: `${value}.${sign(key, "checkout", value)}` };
}

export async function resolveCampaignAttribution(db: PrismaClient, key: string, token: string, now = new Date()): Promise<CampaignAttribution | undefined> {
  const value = verify(key, "checkout", token);
  if (!value) return undefined;
  const [id, revision, issued, channel] = value.split(".");
  const signedAt = Number(issued);
  if (!id || !uuid.safeParse(id).success || !Number.isSafeInteger(signedAt) || signedAt > now.getTime() || now.getTime() - signedAt >= 7 * day) return undefined;
  const campaign = await currentLiveCampaign(db, id, now);
  if (!campaign || campaign.row.revision !== Number(revision)) return undefined;
  const { source, medium, tag, partner } = campaign.spec;
  return { id, source: channel || source, medium: channel ? "social" : medium, tag, ...(partner ? { partner } : {}) };
}

async function audit(tx: Prisma.TransactionClient, userId: string, id: string, event: string, info: Prisma.InputJsonObject) {
  return tx.auditLog.create({ data: { userId, action: `marketing.campaign.${event}`, resource: "campaign", resourceId: id, after: info } });
}
export async function saveCampaign(db: PrismaClient, actor: string, spec: CampaignSpec, current?: { id: string; revision: number }) {
  return db.$transaction(async tx => {
    if (!current) {
      const row = await tx.campaignPlan.create({ data: { state: "DRAFT", spec } });
      await audit(tx, actor, row.id, "created", { kind: spec.kind });
      return row;
    }
    const adjusted = await tx.campaignPlan.updateMany({ where: { ...current, state: "DRAFT" }, data: { spec, revision: { increment: 1 } } });
    if (!adjusted.count) throw new AppError(409, "CAMPAIGN_CHANGED", "Refresh the campaign. Only a draft can be edited.");
    await audit(tx, actor, current.id, "updated", { kind: spec.kind });
    return tx.campaignPlan.findUniqueOrThrow({ where: { id: current.id } });
  });
}

export async function changeCampaign(db: PrismaClient, actor: string, id: string, input: z.infer<typeof campaignAction>, now = new Date()) {
  return db.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM CampaignPlan WHERE id = ${id} FOR UPDATE`;
    const row = await tx.campaignPlan.findUnique({ where: { id } });
    if (!row) throw missing();
    if (row.revision !== input.revision) throw new AppError(409, "CAMPAIGN_CHANGED", "Refresh before editing the campaign schedule.");
    const spec = parseSpec(row.spec);
    let state: string, runAt: Date | null = null;
    if (input.action === "PAUSE" && ["ACTIVE", "SCHEDULED"].includes(row.state)) state = "PAUSED";
    else if (input.action === "SCHEDULE" && row.state === "DRAFT" || input.action === "RESUME" && row.state === "PAUSED") {
      if (Date.parse(spec.endsAt) <= now.getTime()) throw new AppError(409, "CAMPAIGN_EXPIRED", "Choose a future ending time.");
      if (spec.kind === "PRODUCT_LAUNCH" && !await tx.product.findFirst({ where: { slug: spec.destination.slice(9), deletedAt: null, status: "ACTIVE", storefrontEnabled: true,
        OR: [{ publishAt: null }, { publishAt: { lte: new Date(spec.startsAt) } }],
      }, select: { id: true } })) throw new AppError(422, "CAMPAIGN_PRODUCT_UNAVAILABLE", "Publish or schedule the launch product before starting the campaign.");
      state = "SCHEDULED";
      runAt = new Date(Math.max(now.getTime(), Date.parse(spec.startsAt)));
    } else throw new AppError(409, "CAMPAIGN_STATE", "The campaign has already changed state.");
    const updated = await tx.campaignPlan.update({ where: { id }, data: { state, runAt, revision: { increment: 1 } } });
    await audit(tx, actor, id, input.action.toLowerCase(), { state });
    return updated;
  });
}

const fulfilled = ["DELIVERED", "RETURN_REQUESTED", "RETURN_APPROVED", "RETURNED", "REFUND_PENDING", "REFUNDED"] as const;
const captured = ["CAPTURED", "PARTIALLY_REFUNDED", "REFUNDED"] as const;
const verifiedPaymentWhere = { status: { in: [...captured] }, currency: "INR", verifiedAt: { not: null }, OR: [
  { gatewayTransactionId: { not: null } }, { provider: "gift_card", externalId: { startsWith: "gift:" } },
] } satisfies Prisma.PaymentWhereInput;
const fundedOrderWhere = {
  status: { notIn: ["CANCELLED", "FAILED"] },
  currency: "INR",
  OR: [
    { payments: { some: verifiedPaymentWhere } },
    { payments: { none: {} }, status: { in: [...fulfilled] }, addressSnapshot: { path: "$.paymentMethod", equals: "cod" },
      OR: [{ shipments: { some: { idempotencyKey: { not: { startsWith: "parcel:" } }, status: { in: ["DELIVERED", "RETURNED", "COLLECTED"] }, events: { some: { status: "DELIVERED" } } } } },
        { history: { some: { toStatus: "DELIVERED", fromStatus: { in: ["SHIPPED", "OUT_FOR_DELIVERY"] } } } }] },
  ],
} satisfies Prisma.OrderWhereInput;

function audienceWhere(audience: CampaignSpec["audience"], now: Date): Prisma.UserWhereInput {
  const past = (days: number) => new Date(now.getTime() - days * day);
  if (audience === "NEW") return { createdAt: { gte: past(30) } };
  if (audience === "REPEAT") return { orders: { some: fundedOrderWhere } };
  if (audience === "HIGH_VALUE") return { orders: { some: { ...fundedOrderWhere, total: { gte: 5000 } } } };
  if (audience === "INACTIVE") return { createdAt: { lt: past(90) }, orders: { none: { createdAt: { gte: past(90) } } } };
  return {};
}

type Event = { userId: string; key: string; fixtureContact: boolean; cartId?: string; cartUpdatedAt?: string };
const cartCheckoutStarted = (cart: { checkoutStartedAt: Date | null; updatedAt: Date }) => !!cart.checkoutStartedAt && cart.checkoutStartedAt >= cart.updatedAt;
async function eligibleEvents(tx: Prisma.TransactionClient, id: string, spec: CampaignSpec, now: Date, customerIds?: readonly string[]): Promise<Event[]> {
  const past = (days: number) => new Date(now.getTime() - days * day);
  const audienceFilters: Prisma.UserWhereInput[] = [
      customerConsent, audienceWhere(spec.audience, now),
      // One local preview per customer and campaign. A recurring scheduler may discover more eligible customers.
      { campaignPreviews: { none: { campaignId: id } } },
      ...(["WELCOME"].includes(spec.kind) ? [{ createdAt: { gte: past(7) } }] : []),
      ...(spec.kind === "ORDER_FOLLOWUP" ? [{ orders: { some: { ...fundedOrderWhere, createdAt: { gte: past(30), lt: past(1) } } } }] : []),
      ...(spec.kind === "REACTIVATION" ? [{ createdAt: { lte: past(60) }, orders: { none: { createdAt: { gte: past(60) } } } }] : []),
      ...(spec.kind === "WIN_BACK" ? [{ orders: { some: { ...fundedOrderWhere, createdAt: { lt: past(90) } }, none: { createdAt: { gte: past(90) } } } }] : []),
      ...(recoveryKinds.includes(spec.kind) ? [{
        carts: { some: { items: { some: {} }, updatedAt: { gte: past(14), lt: past(1) }, ...(spec.kind === "CHECKOUT_RECOVERY" && { checkoutStartedAt: { not: null } }) } },
      }] : []),
  ];
  const newsletter = spec.audience === "NEWSLETTER"
    ? new Set((await tx.newsletterSubscription.findMany({ select: { email: true }, take: 5001, orderBy: { id: "asc" } })).map(row => row.email)) : null;
  if (newsletter && newsletter.size > 5000) throw new AppError(422, "CAMPAIGN_AUDIENCE_LIMIT", "The local newsletter audience exceeds 5,000 contacts.");
  const users = await tx.user.findMany({ where: { ...(customerIds && { id: { in: [...customerIds] } }), AND: [...audienceFilters,
    ...(newsletter ? [{ email: { in: [...newsletter] } }] : []),
    ...(spec.channels && !spec.channels.includes("EMAIL") ? [{ email: { endsWith: "@example.test" } }] : []),
  ] }, take: 501, orderBy: { id: "asc" }, select: { id: true, email: true } });
  if (users.length > 500) throw new AppError(422, "CAMPAIGN_AUDIENCE_LIMIT", "Narrow the local preview audience to 500 customers or fewer.");
  const result: Event[] = [];
  for (const user of users) {
    const fixtureContact = Boolean(user.email?.toLowerCase().endsWith("@example.test"));
    if (!recoveryKinds.includes(spec.kind)) {
      if (spec.audience === "REPEAT" && await tx.order.count({ where: { userId: user.id, ...fundedOrderWhere } }) < 2) continue;
      result.push({ userId: user.id, key: spec.kind, fixtureContact });
      continue;
    }
    const cart = await tx.cart.findFirst({ where: { userId: user.id, items: { some: {} } }, orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
      select: { id: true, updatedAt: true, checkoutStartedAt: true } });
    if (!cart || cart.updatedAt < past(14) || cart.updatedAt >= past(1)
      || (spec.kind === "CHECKOUT_RECOVERY") !== cartCheckoutStarted(cart)) continue;
    if (await tx.order.findFirst({ where: { userId: user.id, createdAt: { gte: cart.updatedAt }, status: { notIn: recoverableStatuses as ("CANCELLED" | "FAILED")[] } }, select: { id: true } })) continue;
    result.push({ userId: user.id, key: `${spec.kind}:${cart.id}`, fixtureContact, cartId: cart.id, cartUpdatedAt: cart.updatedAt.toISOString() });
  }
  return result;
}

export async function markCampaignCheckoutStarted(db: PrismaClient, userId: string, now = new Date()) {
  await db.$transaction(async tx => {
    const user = await tx.user.findFirst({ where: { id: userId, ...customerConsent }, select: { id: true } });
    if (!user) return;
    const cart = await tx.cart.findFirst({ where: { userId, items: { some: {} } }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], select: { id: true, checkoutStartedAt: true, updatedAt: true } });
    if (!cart || cartCheckoutStarted(cart)) return;
    await tx.cart.updateMany({ where: { id: cart.id, updatedAt: cart.updatedAt }, data: { checkoutStartedAt: now, updatedAt: now } });
  });
}

function recoveryUrl(id: string, expiry: number, key: string) {
  const value = `${id}.${expiry}`;
  return `/cart#campaign-recovery=${value}.${sign(key, "recovery", value)}`;
}
type PreviewPayload = Pick<CampaignSpec, "subject" | "body" | "callToAction"> & { href: string; cartId?: string; cartUpdatedAt?: string; expiresAt: number; channel?: CampaignPreviewDto["channel"] };
type PreviewRow = { id: string; payload: Prisma.JsonValue; createdAt: Date; viewedAt: Date | null };
function previewDto(row: PreviewRow): CampaignPreviewDto {
  const { subject, body, callToAction, href, channel = "EMAIL" } = row.payload as PreviewPayload;
  return { id: row.id, subject, body, callToAction, href, channel, date: row.createdAt.toISOString(), viewed: Boolean(row.viewedAt) };
}
export async function listCustomerCampaignPreviews(db: PrismaClient, owner: string, now = new Date()) {
  const user = await db.user.findFirst({ where: { id: owner, ...previewConsent(now) }, select: { marketingConsentUpdatedAt: true } });
  if (!user) return [];
  const cutoff = new Date(Math.max(now.getTime() - 30 * day, user.marketingConsentUpdatedAt?.getTime() ?? 0));
  return (await db.campaignPreview.findMany({ where: { userId: owner, user: customerConsent, createdAt: { gte: cutoff } },
    take: 50, orderBy: [{ createdAt: "desc" }, { id: "desc" }] })).map(previewDto);
}
export async function listCampaignPreviewSamples(db: PrismaClient, campaignId: string) {
  const rows = await db.campaignPreview.findMany({ where: { campaignId, user: customerConsent }, take: 40, orderBy: [{ createdAt: "desc" }, { id: "desc" }] });
  const previews = rows.map(previewDto);
  const mostRecentByChannel = fixtureCampaignChannels.flatMap(channel => {
    const preview = previews.find(row => row.channel === channel);
    return preview ? [preview] : [];
  });
  return mostRecentByChannel.map(row => ({ ...row, href: "" }));
}
export async function viewCustomerPreview(db: PrismaClient, owner: string, id: string, now = new Date()) {
  const row = await db.campaignPreview.findFirst({ where: { userId: owner, id, user: previewConsent(now) }, include: { user: { select: { marketingConsentUpdatedAt: true } } } });
  if (!row || row.createdAt.getTime() < Math.max(now.getTime() - 30 * day, row.user.marketingConsentUpdatedAt?.getTime() ?? 0)) throw missing();
  await db.campaignPreview.updateMany({ where: { id, userId: owner, viewedAt: null }, data: { viewedAt: now } });
  return { ...previewDto(row), viewed: true };
}
export async function recoverCampaignCart(db: PrismaClient, key: string, owner: string, token: string, now = new Date()) {
  const value = verify(key, "recovery", token);
  const [id, expires] = value?.split(".") ?? [];
  if (!id || !uuid.safeParse(id).success || !Number.isSafeInteger(Number(expires)) || Number(expires) <= now.getTime()) throw missing();
  return db.$transaction(async tx => {
    const row = await tx.campaignPreview.findFirst({ where: { id, userId: owner, user: previewConsent(now) }, select: { payload: true, createdAt: true,
      user: { select: { marketingConsentUpdatedAt: true } }, campaign: { select: { id: true, state: true, spec: true } },
    } });
    const payload = row?.payload as PreviewPayload | undefined;
    if (!payload?.cartId || !payload.cartUpdatedAt || payload.expiresAt !== Number(expires) || (row?.user.marketingConsentUpdatedAt && row.createdAt < row.user.marketingConsentUpdatedAt)) throw missing();
    const since = new Date(payload.cartUpdatedAt);
    const cart = await tx.cart.findFirst({ where: { id: payload.cartId, userId: owner, updatedAt: since, items: { some: {} } }, select: { checkoutStartedAt: true, updatedAt: true } });
    if (!cart || await tx.order.findFirst({ where: { userId: owner, createdAt: { gte: since }, status: { notIn: ["CANCELLED", "FAILED"] } }, select: { id: true } }))
      throw new AppError(410, "RECOVERY_CART_CHANGED", "This saved cart changed or has already been checked out.");
    await tx.campaignPreview.updateMany({ where: { id, userId: owner, viewedAt: null }, data: { viewedAt: now } });
    const destination = cartCheckoutStarted(cart) ? "/checkout" : "/cart";
    const trackingPath = row?.campaign.state === "ACTIVE" ? trackedLink(row.campaign.id, parseSpec(row.campaign.spec), destination) : undefined;
    return { destination, ...(trackingPath && { trackingPath }) };
  });
}

export async function runCampaignTick(db: PrismaClient, key: string, now = new Date(), scope?: { campaignIds: readonly string[]; customerIds: readonly string[] }) {
  const due = await db.campaignPlan.findMany({ where: { ...(scope && { id: { in: [...scope.campaignIds] } }), state: { in: ["SCHEDULED", "ACTIVE"] }, runAt: { lte: now } }, orderBy: [{ runAt: "asc" }, { id: "asc" }], take: 20, select: { id: true } });
  let planned = 0, previews = 0, failed = 0;
  for (const { id } of due) {
    try {
      const count = await db.$transaction(async tx => {
        await tx.$queryRaw`SELECT id FROM CampaignPlan WHERE id = ${id} FOR UPDATE`;
        const row = await tx.campaignPlan.findUnique({ where: { id } });
        if (!row || !["SCHEDULED", "ACTIVE"].includes(row.state) || !row.runAt || row.runAt > now) return null;
        const spec = parseSpec(row.spec);
        const end = new Date(spec.endsAt);
        if (end <= now) {
          await tx.campaignPlan.update({ where: { id }, data: { state: "COMPLETED", runAt: null, revision: { increment: 1 } } });
          return 0;
        }
        const expiry = Math.min(now.getTime() + 7 * day, end.getTime());
        const product = spec.kind === "PRODUCT_LAUNCH" ? await tx.product.findFirst({ where: { slug: spec.destination.slice(9), ...storefrontProductWhere(now) }, select: { id: true } }) : true;
        const events = product ? await eligibleEvents(tx, id, spec, now, scope?.customerIds) : [];
        const rows = events.flatMap(event => (spec.channels ?? ["EMAIL"] as const).map(channel => {
          if (channel !== "EMAIL" && !event.fixtureContact) return null;
          const previewId = randomUUID();
          const payload: PreviewPayload = {
            subject: spec.subject, body: spec.body, callToAction: spec.callToAction, expiresAt: expiry, channel,
            href: event.cartId ? recoveryUrl(previewId, expiry, key) : trackedLink(id, spec),
            ...(event.cartId && { cartId: event.cartId, cartUpdatedAt: event.cartUpdatedAt }),
          };
          return { id: previewId, campaignId: id, userId: event.userId, eventKey: channel === "EMAIL" ? event.key : `${event.key}:${channel}`, payload, createdAt: now };
        })).filter(row => row !== null);
        const created = rows.length ? await tx.campaignPreview.createMany({ data: rows, skipDuplicates: true }) : { count: 0 };
        await tx.campaignPlan.update({ where: { id }, data: { state: "ACTIVE", runAt: new Date(Math.min(end.getTime(), now.getTime() + 3_600_000)) } });
        return created.count;
      }, { timeout: 30_000 });
      if (count !== null) { planned++; previews += count; }
    } catch (error) {
      if (!(error instanceof AppError) || error.code !== "CAMPAIGN_AUDIENCE_LIMIT") throw error;
      failed++;
      await db.campaignPlan.updateMany({ where: { id, state: { in: ["SCHEDULED", "ACTIVE"] }, runAt: { lte: now } },
        data: { state: "FAILED", runAt: null, revision: { increment: 1 } } });
    }
  }
  return { planned, previews, failed };
}

export async function readCampaignActivity(db: PrismaClient, from: Date, to: Date): Promise<CampaignRow[]> {
  const rows = await db.campaignPlan.findMany({ take: 100, orderBy: [{ updatedAt: "desc" }, { id: "asc" }], select: { id: true, spec: true, state: true, revision: true } });
  const result: CampaignRow[] = [];
  for (const row of rows) {
    const spec = parseSpec(row.spec);
    const period = { gte: from, lt: to };
    const [previews, viewed, visits, candidates] = await Promise.all([
      db.campaignPreview.count({ where: { campaignId: row.id, createdAt: period } }),
      db.campaignPreview.count({ where: { campaignId: row.id, viewedAt: period } }),
      db.campaignVisit.count({ where: { campaignId: row.id, createdAt: period } }),
      db.order.findMany({ where: { ...fundedOrderWhere, createdAt: period, AND: [{ addressSnapshot: { path: "$.campaign.id", equals: row.id } }] },
        take: 5_001, select: { id: true, total: true, payments: { where: verifiedPaymentWhere, select: {
          provider: true, externalId: true, gatewayTransactionId: true, verifiedAt: true, amount: true,
        } } } }),
    ]);
    if (candidates.length > 5_000) throw new AppError(422, "CAMPAIGN_ORDER_LIMIT", "Choose a shorter range. Campaign activity supports up to 5,000 orders per campaign.");
    let orders = 0, salesMinor = 0n;
    for (const order of candidates) {
      const total = moneyMinor(order.total);
      if (order.payments.length) {
        const references = order.payments.map(payment => capturedPaymentReference(order.id, payment));
        const captured = order.payments.reduce((sum, payment) => sum + moneyMinor(payment.amount), 0n);
        if (references.some(reference => !reference) || new Set(references).size !== references.length || captured !== total) continue;
      }
      orders++;
      salesMinor += total;
    }
    result.push({ ...spec, id: row.id, state: row.state, revision: row.revision, previews, viewed, visits, orders, sales: Number(salesMinor) / 100, link: trackedLink(row.id, spec) });
  }
  return result;
}

export const alertParams = z.object({ id: uuid }).strict();
export const productAlertInput = z.object({ variantId: uuid, kind: z.enum(["BACK_IN_STOCK", "PRICE_DROP"]), thresholdMinor: z.number().int().min(1).max(2147483647).optional() }).strict()
  .superRefine((input, ctx) => {
    if ((input.kind === "PRICE_DROP") !== Boolean(input.thresholdMinor)) ctx.addIssue({ code: "custom", path: ["thresholdMinor"], message: "Enter a target price for a price alert." });
  });
const variantInfo = { id: true, price: true, title: true, product: { select: { slug: true, name: true, taxRate: true, hsnCode: true, status: true, storefrontEnabled: true, publishAt: true, deletedAt: true } }, inventory: { select: { onHand: true, reserved: true, tracked: true } } } as const;
function variantPrice(variant: { price: Prisma.Decimal; product: { taxRate: Prisma.Decimal; hsnCode: string | null } }, policy: GstPolicy) {
  const { rate, priceIncludesTax } = publicCatalogGst(policy, { taxRate: Number(variant.product.taxRate), hsnCode: variant.product.hsnCode });
  return Number(variant.price.mul(priceIncludesTax ? 100 : 100 + rate).toDecimalPlaces(0).toString());
}
export async function createProductAlert(db: PrismaClient, userId: string, input: z.infer<typeof productAlertInput>, hostname = "localhost") {
  return db.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM User WHERE id = ${userId} FOR UPDATE`;
    const variant = await tx.productVariant.findFirst({ where: { id: input.variantId, active: true, product: storefrontProductWhere() }, select: variantInfo });
    if (!variant) throw new AppError(404, "PRODUCT_NOT_FOUND", "This product option is unavailable.");
    const available = (variant.inventory?.onHand || 0) - (variant.inventory?.reserved || 0);
    if (input.kind === "BACK_IN_STOCK" && (variant.inventory?.tracked === false || available > 0)) throw new AppError(422, "PRODUCT_ALREADY_IN_STOCK", "This option is already available.");
    const { variantId, kind, thresholdMinor } = input;
    const policy = (await loadGst(tx, hostname)).policy;
    if (thresholdMinor && thresholdMinor >= variantPrice(variant, policy)) throw new AppError(422, "ALERT_PRICE", "Choose a target below the current price including tax.");
    const where = { userId_variantId_kind: { userId, variantId, kind } };
    const existing = await tx.productAlert.findUnique({ where, select: { triggeredAt: true } });
    if ((!existing || existing.triggeredAt) && await tx.productAlert.count({ where: { userId, triggeredAt: null } }) >= 40)
      throw new AppError(422, "PRODUCT_ALERT_LIMIT", "Remove an existing alert before adding another.");
    return tx.productAlert.upsert({ where, update: { thresholdMinor: thresholdMinor ?? null, triggeredAt: null, createdAt: new Date() }, create: { userId, variantId, kind, thresholdMinor } });
  });
}
export async function listProductAlerts(db: PrismaClient, userId: string) {
  return (await db.productAlert.findMany({ where: { userId }, take: 100, orderBy: { createdAt: "desc" }, include: { variant: { select: variantInfo } } })).map(row => ({
    id: row.id, kind: row.kind, title: `${row.variant.product.name} · ${row.variant.title}`, thresholdMinor: row.thresholdMinor,
    href: isStorefrontProduct(row.variant.product) ? `/product/${row.variant.product.slug}` : null, triggeredAt: row.triggeredAt?.toISOString() ?? null,
  }));
}
export async function updateProductAlerts(db: PrismaClient, now = new Date(), hostname = "localhost", variantId?: string) {
  const policy = (await loadGst(db, hostname)).policy;
  let price = Prisma.sql`ROUND(variant.price * (100 + product.taxRate))`;
  if (policy.enabled && policy.pricing === "INCLUSIVE") price = Prisma.sql`ROUND(variant.price * 100)`;
  else if (policy.enabled && policy.categoryRules.length) {
    const rules = [...policy.categoryRules].sort((a, b) => b.hsn.length - a.hsn.length)
      .map(rule => Prisma.sql`WHEN TRIM(product.hsnCode) LIKE ${`${rule.hsn}%`} THEN ${rule.rate}`);
    price = Prisma.sql`ROUND(variant.price * (100 + (CASE ${Prisma.join(rules, " ")} ELSE product.taxRate END)))`;
  }
  // Find only actionable rows so a permanently unavailable item cannot starve later alerts.
  const actionable = await db.$queryRaw<Array<{ id: string }>>`
    SELECT alert.id FROM ProductAlert alert
      JOIN User customer ON customer.id = alert.userId
      JOIN ProductVariant variant ON variant.id = alert.variantId
      JOIN Product product ON product.id = variant.productId
      JOIN Inventory inventory ON inventory.variantId = variant.id
    WHERE alert.triggeredAt IS NULL AND customer.disabledAt IS NULL AND customer.role = 'CUSTOMER'
      AND variant.active = 1 AND product.status = 'ACTIVE' AND product.deletedAt IS NULL
      ${variantId ? Prisma.sql`AND variant.id = ${variantId}` : Prisma.empty}
      AND product.storefrontEnabled = 1 AND (product.publishAt IS NULL OR product.publishAt <= ${now})
      AND (inventory.tracked = FALSE OR inventory.onHand > inventory.reserved) AND (alert.kind = 'BACK_IN_STOCK'
        OR (alert.kind = 'PRICE_DROP' AND ${price} <= alert.thresholdMinor))
    ORDER BY alert.createdAt, alert.id LIMIT 100`;
  let triggered = 0;
  for (const { id } of actionable) {
    triggered += await db.$transaction(async tx => {
      const current = await tx.productAlert.findFirst({ where: { id, triggeredAt: null, user: { disabledAt: null }, variant: { active: true, product: storefrontProductWhere(now) } },
        include: { variant: { select: variantInfo } } });
      if (!current || !current.variant.inventory || current.variant.inventory.tracked && current.variant.inventory.onHand <= current.variant.inventory.reserved) return 0;
      if (current.kind === "PRICE_DROP" && (!current.thresholdMinor || variantPrice(current.variant, policy) > current.thresholdMinor)) return 0;
      const result = await tx.productAlert.updateMany({ where: { id, triggeredAt: null, thresholdMinor: current.thresholdMinor }, data: { triggeredAt: now } });
      if (result.count) await tx.storeNotice.create({ data: { id: randomUUID(), userId: current.userId, template: current.kind === "PRICE_DROP" ? "product.price_drop" : "product.back_in_stock", reference: current.variant.product.slug } });
      return result.count;
    });
  }
  return triggered;
}

import type { Prisma, PrismaClient } from "@prisma/client";
import { z } from "zod";
import { AppError } from "./errors.js";
import { storefrontProductWhere } from "./catalog-publication.js";
import { maxReviewAttachments, reviewMediaFields } from "./review-media.js";

export const reviewId = z.object({ id: z.string().uuid() });
export const reviewOrder = z.object({ sort: z.enum(["RECENT", "HELPFUL", "TOP"]).default("RECENT"), page: z.coerce.number().int().min(1).max(500).default(1) });
export const reviewWrite = z.object({ rating: z.number().int().min(1).max(5), title: z.string().trim().min(1).max(120), body: z.string().trim().min(12).max(3000) }).strict();
export const reviewFeedback = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("HELPFUL"), active: z.boolean() }).strict(),
  z.object({ kind: z.literal("REPORT"), reason: z.string().trim().min(5).max(500) }).strict(),
]);
export const reviewDecision = z.object({ status: z.enum(["APPROVED", "REJECTED", "PENDING"]), reply: z.string().trim().max(1500).default(""), mediaIds: z.array(z.uuid()).max(maxReviewAttachments).default([]) }).strict();
const publicFields = { id: true, rating: true, title: true, body: true, verified: true, createdAt: true, merchantReply: true, helpfulCount: true, media: reviewMediaFields } as const;
const missingReview = () => new AppError(404, "REVIEW_NOT_FOUND", "This review is unavailable.");
const productWhere = (id: string) => ({ id, ...storefrontProductWhere() });
export async function publicProductReviews(db: PrismaClient, productId: string, query: z.infer<typeof reviewOrder>, viewer?: string) {
  const where = { productId, status: "APPROVED", product: productWhere(productId) };
  const orderBy: Prisma.ReviewOrderByWithRelationInput[] = [
    ...(query.sort === "HELPFUL" ? [{ helpfulCount: "desc" as const }] : query.sort === "TOP" ? [{ rating: "desc" as const }] : []),
    { createdAt: "desc" }, { id: "desc" },
  ];
  const take = 12;
  const [rows, summary] = await Promise.all([
    db.review.findMany({ where, select: publicFields, orderBy, take, skip: (query.page - 1) * take }),
    db.review.aggregate({ where, _avg: { rating: true }, _count: { id: true } }),
  ]);
  const votes = viewer && rows.length ? await db.reviewFeedback.findMany({ where: { userId: viewer, kind: "HELPFUL", reviewId: { in: rows.map(row => row.id) } }, select: { reviewId: true } }) : [];
  const helpful = new Set(votes.map(vote => vote.reviewId));
  return { rows: rows.map(row => ({ ...row, votedHelpful: helpful.has(row.id) })), page: query.page, pages: Math.ceil(summary._count.id / take), average: summary._avg.rating, count: summary._count.id };
}
async function purchaseReviewEligibility(db: Prisma.TransactionClient, productId: string, userId: string) {
  return Boolean(await db.orderItem.findFirst({ where: {
    quantity: { gt: 0 }, variant: { productId }, order: { userId, OR: [
      { status: "DELIVERED" }, { history: { some: { toStatus: "DELIVERED" } } },
    ] },
  }, select: { id: true } }));
}
export async function ownProductReview(db: PrismaClient, productId: string, userId: string) {
  const [review, eligible] = await Promise.all([
    db.review.findUnique({ where: { productId_userId: { productId, userId } }, select: { ...publicFields, status: true } }),
    purchaseReviewEligibility(db, productId, userId),
  ]);
  return { review, eligible };
}
export async function writeProductReview(db: PrismaClient, productId: string, userId: string, input: z.infer<typeof reviewWrite>) {
  return db.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM \`Product\` WHERE id = ${productId} FOR UPDATE`;
    if (!await tx.product.findFirst({ where: productWhere(productId), select: { id: true } })) throw missingReview();
    if (!await purchaseReviewEligibility(tx, productId, userId)) throw new AppError(403, "REVIEW_PURCHASE_REQUIRED", "Review this product after your order is delivered.");
    return tx.review.upsert({
      where: { productId_userId: { productId, userId } },
      create: { ...input, productId, userId, status: "PENDING", verified: true },
      update: { ...input, status: "PENDING", verified: true, merchantReply: null },
      select: { ...publicFields, status: true },
    });
  }, { isolationLevel: "ReadCommitted" });
}
export async function deleteProductReview(db: PrismaClient, productId: string, userId: string) {
  await db.review.deleteMany({ where: { productId, userId } });
}
export async function recordReviewFeedback(db: PrismaClient, id: string, userId: string, input: z.infer<typeof reviewFeedback>) {
  return db.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM \`Review\` WHERE id = ${id} FOR UPDATE`;
    const review = await tx.review.findFirst({ where: { id, status: "APPROVED", product: storefrontProductWhere() }, select: { userId: true } });
    if (!review) throw missingReview();
    if (review.userId === userId) throw new AppError(422, "REVIEW_OWN_FEEDBACK", "Feedback is available on other customers’ reviews.");
    const key = { reviewId: id, userId, kind: input.kind };
    if (input.kind === "HELPFUL" && !input.active) await tx.reviewFeedback.deleteMany({ where: key });
    else await tx.reviewFeedback.upsert({ where: { reviewId_userId_kind: key }, create: { ...key, reason: input.kind === "REPORT" ? input.reason : null }, update: {} });
    const helpfulCount = await tx.reviewFeedback.count({ where: { reviewId: id, kind: "HELPFUL" } });
    await tx.review.update({ where: { id }, data: { helpfulCount } });
    return { helpfulCount };
  }, { isolationLevel: "ReadCommitted" });
}
export async function moderationReviews(db: PrismaClient) {
  return db.review.findMany({
    where: { OR: [{ status: "PENDING" }, { feedback: { some: { kind: "REPORT" } } }, { status: "APPROVED" }] },
    orderBy: [{ status: "desc" }, { createdAt: "desc" }], take: 100,
    select: { ...publicFields, status: true, product: { select: { name: true } },
      feedback: { where: { kind: "REPORT" }, take: 10, select: { reason: true } },
    },
  });
}
export async function moderateReview(db: PrismaClient, id: string, actor: string, input: z.infer<typeof reviewDecision>) {
  await db.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM \`Review\` WHERE id = ${id} FOR UPDATE`;
    if (input.status === "APPROVED") {
      const items = await tx.reviewMedia.findMany({ where: { reviewId: id }, select: { id: true } });
      const reviewed = new Set(input.mediaIds);
      if (items.length !== reviewed.size || items.some(item => !reviewed.has(item.id)))
        throw new AppError(409, "REVIEW_MEDIA_CHANGED", "Reload this review and check its current attachments before publishing.");
    }
    const changed = await tx.review.updateMany({ where: { id }, data: { status: input.status, merchantReply: input.reply || null } });
    if (!changed.count) throw missingReview();
    await tx.reviewFeedback.deleteMany({ where: { reviewId: id, kind: "REPORT" } });
    await tx.auditLog.create({ data: { userId: actor, resource: "review", resourceId: id, action: "review.moderated", after: { status: input.status, replied: Boolean(input.reply) } } });
  });
}

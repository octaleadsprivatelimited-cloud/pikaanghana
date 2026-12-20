import crypto from "node:crypto";
import type { PrismaClient } from "@prisma/client";
import { z } from "zod";
import { AppError } from "./errors.js";
import { storefrontProductWhere } from "./catalog-publication.js";
import { loadSearchRules, normalizeStoreSearch } from "./catalog-search-rules.js";
import { indiaCalendarDate } from "./store-performance.js";

export const recordedSearch = z.object({ query: z.string().trim().min(2).max(80), visitor: z.string().uuid() }).strict();
const oneDay = 86400000;
function dayValue(now: Date, daysAgo = 0) {
  return new Date(indiaCalendarDate(new Date(now.getTime() - daysAgo * oneDay)) + "T00:00:00Z");
}
async function safeTerm(db: PrismaClient, input: string) {
  const query = normalizeStoreSearch(input);
  if (!/^[\p{L}\p{M}0-9 &'-]{2,80}$/u.test(query) || /\d{6,}/.test(query)) return undefined;
  const { rules } = await loadSearchRules(db);
  const configured = [...rules.popular, ...rules.synonyms.flat(), ...rules.featured.map(rule => rule.term), ...rules.redirects.map(rule => rule.term)];
  if (configured.includes(query)) return query;
  const category = await db.category.findFirst({ where: { name: query, products: { some: storefrontProductWhere() } }, select: { name: true } });
  if (category) return normalizeStoreSearch(category.name);
  const product = await db.product.findFirst({ where: { ...storefrontProductWhere(), name: query }, select: { name: true } });
  return product && normalizeStoreSearch(product.name);
}
export async function recordCatalogSearch(db: PrismaClient, secret: string, input: z.infer<typeof recordedSearch>, now = new Date()) {
  const term = await safeTerm(db, input.query);
  if (!term) return false;
  const day = dayValue(now);
  const visitorHash = crypto.createHmac("sha256", secret).update("search:" + day.toISOString() + ":" + input.visitor).digest("hex").slice(0, 32);
  await db.catalogSearchDay.createMany({ data: { day, term, visitorHash }, skipDuplicates: true });
  if (now.getUTCMinutes() % 10 === 0) await db.catalogSearchDay.deleteMany({ where: { day: { lt: dayValue(now, 30) } } });
  return true;
}
export async function rankedCatalogSearches(db: PrismaClient, now = new Date()) {
  const { rules } = await loadSearchRules(db);
  const rows = await db.catalogSearchDay.groupBy({ by: ["term"], where: { day: { gte: dayValue(now, 29), lte: dayValue(now) } },
    _count: { term: true }, having: { term: { _count: { gte: 3 } } }, orderBy: [{ _count: { term: "desc" } }, { term: "asc" }], take: 24 });
  const published = await Promise.all(rows.map(row => safeTerm(db, row.term)));
  return [...new Set([...published.filter((value): value is string => typeof value === "string"), ...rules.popular])].slice(0, 12);
}

export const questionPath = z.object({ id: z.string().uuid() });
export const questionPage = z.object({ page: z.coerce.number().int().min(1).max(1000).default(1) });
export const questionInput = z.object({ question: z.string().trim().min(10).max(500) }).strict();
export const questionModeration = z.object({
  answer: z.string().trim().max(1500), status: z.enum(["PUBLISHED", "REJECTED"]), revision: z.number().int().min(0),
}).strict().refine(input => input.status !== "PUBLISHED" || input.answer.length >= 3, "Published questions need an answer.");
const missing = () => new AppError(404, "PRODUCT_QUESTION_UNAVAILABLE", "That product question is unavailable.");
const publishedQuestion = { id: true, question: true, answer: true, createdAt: true } as const;
export async function productQuestions(db: PrismaClient, id: string, page: number) {
  const where = { productId: id, status: "PUBLISHED", product: storefrontProductWhere() };
  const take = 12;
  const [rows, count] = await Promise.all([db.productQuestion.findMany({ where, select: publishedQuestion, take, skip: (page - 1) * take, orderBy: [{ createdAt: "desc" }, { id: "desc" }] }), db.productQuestion.count({ where })]);
  return { rows, page, pages: Math.ceil(count / take) };
}
export async function askProductQuestion(db: PrismaClient, productId: string, userId: string, input: z.infer<typeof questionInput>) {
  return db.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM \`User\` WHERE id = ${userId} FOR UPDATE`;
    if (!await tx.product.findFirst({ where: { id: productId, ...storefrontProductWhere() }, select: { id: true } })) throw missing();
    const same = await tx.productQuestion.findFirst({ where: { userId, productId, question: input.question, status: "PENDING" }, select: publishedQuestion });
    if (same) return same;
    if (await tx.productQuestion.count({ where: { userId, status: "PENDING" } }) >= 12) throw new AppError(429, "QUESTION_LIMIT", "Wait for moderation of your existing questions.");
    return tx.productQuestion.create({ data: { ...input, productId, userId }, select: publishedQuestion });
  }, { isolationLevel: "ReadCommitted" });
}
export async function adminProductQuestions(db: PrismaClient, page: number) {
  const take = 25;
  const [rows, total] = await Promise.all([
    db.productQuestion.findMany({ take, skip: (page - 1) * take, orderBy: [{ status: "asc" }, { createdAt: "desc" }, { id: "desc" }],
      select: { ...publishedQuestion, status: true, revision: true, product: { select: { name: true } } } }),
    db.productQuestion.count(),
  ]);
  return { rows, page, pages: Math.ceil(total / take) };
}
export async function decideProductQuestion(db: PrismaClient, id: string, userId: string, input: z.infer<typeof questionModeration>) {
  return db.$transaction(async tx => {
    const existing = await tx.productQuestion.findUnique({ where: { id }, select: { status: true } });
    if (!existing) throw missing();
    const saved = await tx.productQuestion.updateMany({ where: { id, revision: input.revision },
      data: { status: input.status, answer: input.status === "PUBLISHED" ? input.answer : null, revision: { increment: 1 } } });
    if (saved.count !== 1) throw new AppError(409, "QUESTION_CHANGED", "Reload the latest moderation decision.");
    await tx.auditLog.create({ data: { userId, action: "product_question.moderated", resource: "product_question", resourceId: id, before: { status: existing.status }, after: { status: input.status } } });
    return { saved: true };
  });
}

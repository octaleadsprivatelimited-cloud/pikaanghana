import { createHmac } from "node:crypto";
import { Prisma, type PrismaClient } from "@prisma/client";
import { z } from "zod";
import { indiaCalendarDate } from "./store-performance.js";
import { insightEvents, type StoreTraffic } from "./store-insights-contract.js";

const dayMs = 86_400_000;
const retainDays = 35;
export const trafficEventSchema = z.object({ session: z.uuid(), visitor: z.uuid(), event: z.enum(insightEvents) }).strict();
export const trafficQuery = z.object({ from: z.iso.date(), to: z.iso.date() }).strict()
  .refine(query => {
    const from = Date.parse(query.from), to = Date.parse(query.to), today = Date.parse(indiaCalendarDate(new Date()));
    return from >= today - (retainDays - 1) * dayMs && to <= today && to >= from;
  }, "Choose dates within the last 35 India-time calendar days.");

export async function recordStoreTraffic(db: PrismaClient, key: string, input: z.infer<typeof trafficEventSchema>, now = new Date()) {
  const day = new Date(indiaCalendarDate(now));
  const hash = (kind: string, value: string) => createHmac("sha256", key).update(`store-traffic-v1:${kind}:${value}`).digest("hex");
  await db.storeTrafficEvent.createMany({ skipDuplicates: true, data: [{ day, sessionKey: hash("session", input.session), visitorKey: hash("visitor", input.visitor), kind: input.event }] });
  await pruneStoreTraffic(db, day);
}

const lastPruned = new WeakMap<PrismaClient, { day: string; task: Promise<unknown> }>();
async function pruneStoreTraffic(db: PrismaClient, day: Date) {
  const key = day.toISOString();
  const prior = lastPruned.get(db);
  if (prior?.day === key) return prior.task;
  const task = db.storeTrafficEvent.deleteMany({ where: { day: { lt: new Date(day.getTime() - (retainDays - 1) * dayMs) } } })
    .catch(error => { lastPruned.delete(db); throw error; });
  lastPruned.set(db, { day: key, task });
  return task;
}

export async function readStoreTraffic(db: PrismaClient, query: z.infer<typeof trafficQuery>, now = new Date()): Promise<StoreTraffic> {
  const cutoff = new Date(Date.parse(indiaCalendarDate(now)) - dayMs);
  const rows = await db.$queryRaw<Array<{ visitors: bigint | null; sessions: bigint | null; purchases: bigint | null; carts: bigint | null;
    checkouts: bigint | null; abandonedCarts: bigint | null; abandonedCheckouts: bigint | null; searches: bigint | null; noResults: bigint | null }>>`
    WITH events AS (
      SELECT sessionKey, visitorKey, kind, day FROM StoreTrafficEvent
      WHERE day BETWEEN ${new Date(query.from)} AND ${new Date(query.to)}
    ), sessions AS (
      SELECT sessionKey,
        MAX(kind = 'PURCHASE') AS purchase, MAX(kind = 'CART') AS cart,
        MAX(kind = 'CHECKOUT') AS checkout, MAX(day) AS seen,
        MAX(kind = 'SEARCH' OR kind = 'NO_RESULTS') AS searched, MAX(kind = 'NO_RESULTS') AS noResults
      FROM events GROUP BY sessionKey
    ), continued AS (
      SELECT sessionKey, MAX(kind = 'PURCHASE') AS purchase, MAX(kind = 'CHECKOUT') AS checkout
      FROM StoreTrafficEvent WHERE day >= ${new Date(query.from)} AND kind IN ('CHECKOUT', 'PURCHASE') GROUP BY sessionKey
    )
    SELECT (SELECT COUNT(DISTINCT visitorKey) FROM events) AS visitors,
      COUNT(*) AS sessions, SUM(sessions.purchase) AS purchases, SUM(cart) AS carts, SUM(sessions.checkout) AS checkouts,
      SUM(cart AND NOT sessions.checkout AND NOT sessions.purchase AND seen < ${cutoff} AND COALESCE(continued.purchase,0) = 0 AND COALESCE(continued.checkout,0) = 0) AS abandonedCarts,
      SUM(sessions.checkout AND NOT sessions.purchase AND seen < ${cutoff} AND COALESCE(continued.purchase,0) = 0) AS abandonedCheckouts,
      SUM(searched) AS searches, SUM(noResults) AS noResults
    FROM sessions LEFT JOIN continued ON continued.sessionKey = sessions.sessionKey`;
  const row = rows[0];
  const sessions = Number(row?.sessions ?? 0);
  const purchases = Number(row?.purchases ?? 0);
  return { ...query, visitors: Number(row?.visitors ?? 0), sessions, purchases, carts: Number(row?.carts ?? 0), checkouts: Number(row?.checkouts ?? 0),
    abandonedCarts: Number(row?.abandonedCarts ?? 0), abandonedCheckouts: Number(row?.abandonedCheckouts ?? 0),
    conversionBasisPoints: sessions ? Math.round(purchases * 10_000 / sessions) : null, searches: Number(row?.searches ?? 0), noResults: Number(row?.noResults ?? 0),
  };
}

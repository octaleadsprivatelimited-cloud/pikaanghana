import { Prisma, type PrismaClient } from "@prisma/client";
import { deliveryHistorySources } from "./return-deadline.js";
import type { PublicProductSignal } from "./public-product-signals-contract.js";
import { storefrontProductWhere } from "./catalog-publication.js";

export async function readProductSignals(db: PrismaClient, now = new Date()): Promise<PublicProductSignal[]> {
  const firstDay = new Date(now.getTime() - 90 * 86_400_000);
  const recent = new Date(now.getTime() - 14 * 86_400_000);
  const [sales, ratings] = await Promise.all([
    db.$queryRaw<Array<{ productId: string; units: string; recent: string }>>`
      SELECT p.id AS productId, SUM(i.quantity) AS units,
        SUM(CASE WHEN o.createdAt >= ${recent} THEN i.quantity ELSE 0 END) AS recent
      FROM \`OrderItem\` i JOIN \`Order\` o ON o.id = i.orderId
      JOIN \`ProductVariant\` v ON v.id = i.variantId JOIN \`Product\` p ON p.id = v.productId
      WHERE p.status = 'ACTIVE' AND p.deletedAt IS NULL AND p.storefrontEnabled = true AND (p.publishAt IS NULL OR p.publishAt <= ${now})
        AND o.currency = 'INR' AND o.createdAt BETWEEN ${firstDay} AND ${now}
        AND o.status NOT IN ('CANCELLED','FAILED','REFUNDED','RETURNED','REFUND_PENDING')
        AND (
          EXISTS (SELECT 1 FROM \`Payment\` pay WHERE pay.orderId = o.id AND pay.currency = o.currency
            AND pay.verifiedAt IS NOT NULL AND NULLIF(TRIM(pay.gatewayTransactionId),'') IS NOT NULL
            AND pay.status = 'CAPTURED' AND pay.amount = o.total)
          OR (JSON_UNQUOTE(JSON_EXTRACT(o.addressSnapshot,'$.paymentMethod')) = 'cod' AND o.status = 'DELIVERED'
            AND NOT EXISTS (SELECT 1 FROM \`Payment\` pay WHERE pay.orderId = o.id)
            AND (EXISTS (SELECT 1 FROM \`OrderHistory\` h WHERE h.orderId = o.id AND h.toStatus = 'DELIVERED' AND h.fromStatus IN (${Prisma.join(deliveryHistorySources)}))
              OR EXISTS (SELECT 1 FROM \`Shipment\` s JOIN \`TrackingEvent\` t ON t.shipmentId = s.id
                WHERE s.orderId = o.id AND s.idempotencyKey NOT LIKE 'parcel:%' AND s.status = 'DELIVERED' AND t.status = 'DELIVERED')))
        ) GROUP BY p.id ORDER BY units DESC, p.id ASC LIMIT 1000`,
    db.review.groupBy({ by: ["productId"], where: { status: "APPROVED", rating: { gte: 1, lte: 5 }, product: storefrontProductWhere(now) },
      _avg: { rating: true }, _count: { rating: true }, orderBy: { productId: "asc" }, take: 1000,
    }),
  ]);
  const byProduct = new Map<string, PublicProductSignal>();
  for (const row of sales) byProduct.set(row.productId, { productId: row.productId, bestSelling: Number(row.units), recentSales: Number(row.recent), rating: null, ratings: 0 });
  for (const row of ratings) {
    const existing = byProduct.get(row.productId) ?? { productId: row.productId, bestSelling: 0, recentSales: 0, rating: null, ratings: 0 };
    byProduct.set(row.productId, { ...existing, rating: row._avg.rating, ratings: row._count.rating });
  }
  return [...byProduct.values()];
}

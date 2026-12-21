import type { Prisma, PrismaClient } from "@prisma/client";
import { z } from "zod";

export const businessFeedPage = z.object({ after: z.uuid().optional(), first: z.coerce.number().int().min(1).max(30).default(15) }).strict();
type Page = z.infer<typeof businessFeedPage>;
const paging = ({ after, first }: Page) => ({ take: first + 1, orderBy: { id: "asc" as const }, ...(after && { where: { id: { gt: after } } }) });
function slice<T extends { id: string }>(items: T[], first: number) {
  return { items: items.slice(0, first), next: items.length > first ? items[first - 1]?.id ?? null : null };
}

export async function readLocalAppCrm(db: Pick<PrismaClient, "user">, query: Page) {
  const { take, orderBy } = paging(query);
  const values = await db.user.findMany({ where: { role: "CUSTOMER", disabledAt: null, verifiedAt: { not: null },
      marketingConsent: true, email: { endsWith: "@example.test" }, ...(query.after && { id: { gt: query.after } }) },
    select: { id: true, email: true, name: true, marketingConsentUpdatedAt: true },
    orderBy, take,
  });
  return slice(values.map(row => ({ ...row, consented: true, fixture: true })), query.first);
}

export async function readLocalAppErp(db: Pick<PrismaClient, "productVariant">, query: Page) {
  const variants = await db.productVariant.findMany({ ...paging(query),
    where: { active: true, product: { deletedAt: null, status: "ACTIVE" }, ...(query.after && { id: { gt: query.after } }) },
    select: { id: true, sku: true, weightGrams: true, inventory: { select: { onHand: true, reserved: true, tracked: true } },
      warehouseStock: { select: { onHand: true, site: { select: { code: true } } }, take: 50, orderBy: { siteId: "asc" } } },
  });
  return slice(variants.map(row => ({ id: row.id, sku: row.sku, weightGrams: row.weightGrams,
    retailOnHand: row.inventory?.onHand ?? 0, retailReserved: row.inventory?.reserved ?? 0, inventoryTracked: row.inventory?.tracked !== false,
    warehouseStock: row.warehouseStock.map(stock => ({ code: stock.site.code, onHand: stock.onHand })),
  })), query.first);
}

export function auditLocalBusinessFeed(tx: Pick<Prisma.TransactionClient, "auditLog">, appId: string, name: "crm" | "erp", count: number) {
  return tx.auditLog.create({ data: { resource: "local_app", resourceId: appId, action: "local_app." + name + "_exported", after: { count } } });
}

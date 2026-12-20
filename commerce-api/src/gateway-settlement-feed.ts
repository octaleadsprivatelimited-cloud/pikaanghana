import type { PrismaClient } from "@prisma/client";
import { z } from "zod";
import { runLocalFeedFiles } from "./local-feed-files.js";
import { gatewayPaymentSettlementSchema, importGatewayPaymentSettlement, type GatewayPaymentSettlement } from "./payment-settlements.js";

const gatewayFeedSchema = z.object({
  version: z.literal(1),
  statements: z.array(gatewayPaymentSettlementSchema).min(1).max(20),
}).strict().refine(feed => {
  const payoutIds = feed.statements.map(statement => `${statement.provider}:${statement.reference.toLowerCase()}`);
  return new Set(payoutIds).size === payoutIds.length;
});

export function loadGatewaySettlementFeed(contents: string): GatewayPaymentSettlement[] | null {
  try {
    const value: unknown = JSON.parse(contents);
    const parsed = gatewayFeedSchema.safeParse(value);
    return parsed.success ? parsed.data.statements : null;
  } catch {
    return null;
  }
}

export function runGatewaySettlementFeed(db: PrismaClient, inboxDir: string) {
  return runLocalFeedFiles(inboxDir, async contents => {
    const counts = { imported: 0, replayed: 0, conflicts: 0, failed: 0 };
    const statements = loadGatewaySettlementFeed(contents);
    if (!statements) return { ...counts, rejected: 1 };
    for (const statement of statements) {
      try {
        const result = await importGatewayPaymentSettlement(db, statement);
        if (result === "conflict") counts.conflicts++;
        else counts[result]++;
      } catch {
        counts.failed++;
      }
    }
    return counts;
  });
}

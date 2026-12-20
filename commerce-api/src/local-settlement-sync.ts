import path from "node:path";
import type { PrismaClient } from "@prisma/client";
import { AppError } from "./errors.js";
import type { AppConfig } from "./config.js";
import { emptyBankMatches, runBankPayoutFeed } from "./bank-payout-feed.js";
import { runGatewaySettlementFeed } from "./gateway-settlement-feed.js";
import { runCodRemittanceFeed } from "./cod-remittance.js";
import { emptyLocalFeedResult, type LocalFeedResult } from "./local-feed-files.js";

export const localSettlementStatusKey = "local:settlement-feeds:last-result";
export const localSettlementActivityKey = "local:settlement-feeds:last-activity";

export function localSettlementFeedOptions(config: Pick<AppConfig, "NODE_ENV" | "DATABASE_URL" | "LOCAL_SETTLEMENT_INBOX" | "LOCAL_SETTLEMENT_POLL_SECONDS">) {
  if (config.NODE_ENV === "production" || !config.LOCAL_SETTLEMENT_INBOX) return null;
  try {
    const url = new URL(config.DATABASE_URL);
    if (url.protocol !== "mysql:" || !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) return null;
  } catch { return null; }
  return { inbox: path.resolve(config.LOCAL_SETTLEMENT_INBOX), intervalMs: (config.LOCAL_SETTLEMENT_POLL_SECONDS ?? 30) * 1000 };
}

export type LocalSettlementRun = { startedAt: string; completedAt: string; gateway: LocalFeedResult; bank: LocalFeedResult & { matched: number; matchedGateway: number; matchedCod: number }; cod: LocalFeedResult };

export function createLocalSettlementSync(db: PrismaClient | undefined, config: AppConfig) {
  const options = localSettlementFeedOptions(config);
  const enabled = Boolean(options && db);
  const intervalMs = options?.intervalMs ?? 0;
  let inFlight: Promise<LocalSettlementRun> | null = null;
  const safely = async <T extends LocalFeedResult>(call: () => Promise<T>, fallback: T) => {
    try { return await call(); }
    catch { return { ...fallback, failed: 1 }; }
  };

  const sync = () => {
    if (!options || !db) throw new AppError(503, "LOCAL_SETTLEMENT_FEEDS_DISABLED", "Local test feeds are disabled for this server");
    if (inFlight) return inFlight;
    inFlight = (async () => {
      const startedAt = new Date().toISOString();
      const gateway = await safely(() => runGatewaySettlementFeed(db, path.join(options.inbox, "gateway")), emptyLocalFeedResult());
      const cod = await safely(() => runCodRemittanceFeed(db, path.join(options.inbox, "cod")), emptyLocalFeedResult());
      const statementsCurrent = ![gateway, cod].some(source => source.hasMore || source.failed > 0);
      const bank = await safely(() => runBankPayoutFeed(db, path.join(options.inbox, "bank"), statementsCurrent), { ...emptyLocalFeedResult(), ...emptyBankMatches() });
      const completedAt = new Date().toISOString();
      const result: LocalSettlementRun = { startedAt, completedAt, gateway, bank, cod };
      const save = (key: string) => db.setting.upsert({ where: { key }, create: { key, value: result }, update: { value: result } });
      if (bank.matched || [gateway, bank, cod].some(source => source.files || source.failed || source.hasMore)) {
        await db.$transaction([save(localSettlementStatusKey), save(localSettlementActivityKey)]);
      } else {
        await save(localSettlementStatusKey);
      }
      return result;
    })().finally(() => { inFlight = null; });
    return inFlight;
  };

  return {
    enabled,
    intervalMs,
    sync,
    async status() {
      const statuses = db && options ? await db.setting.findMany({ where: { key: { in: [localSettlementStatusKey, localSettlementActivityKey] } }, select: { key: true, value: true } }) : [];
      return { enabled, running: Boolean(inFlight), intervalSeconds: intervalMs / 1000,
        lastRun: statuses.find(status => status.key === localSettlementStatusKey)?.value ?? null,
        lastActivity: statuses.find(status => status.key === localSettlementActivityKey)?.value ?? null,
      };
    },
    start() {
      if (!options || !db || config.NODE_ENV !== "development") return async () => {};
      const tick = () => { void sync().catch(() => {}); };
      const timer = setInterval(tick, options.intervalMs);
      timer.unref();
      tick();
      return async () => { clearInterval(timer); await inFlight?.catch(() => {}); };
    },
  };
}

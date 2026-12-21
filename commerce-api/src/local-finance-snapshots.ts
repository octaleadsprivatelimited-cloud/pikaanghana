import type express from "express";
import type { PrismaClient } from "@prisma/client";
import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import { settlementSnapshotData, settlementReportCsv } from "./admin-settlement-report.js";
import { receivablesSnapshotData, receivablesReportCsv } from "./admin-receivables-report.js";
import { financeRange } from "./local-finance-summary.js";
import { localAppsAllowed } from "./local-apps.js";
import { AppError } from "./errors.js";
import { authorize } from "./security.js";
import { validate } from "./validate.js";

const prefix = "finance:local-snapshot:";
const input = financeRange.extend({ report: z.enum(["SETTLEMENTS", "OUTSTANDING"]) });
const params = z.object({ id: z.uuid() });
const paging = z.object({ page: z.coerce.number().int().min(1).max(200).default(1) });
const metadata = z.object({ id: z.uuid(), report: z.enum(["SETTLEMENTS", "OUTSTANDING"]), from: z.iso.date(), to: z.iso.date(),
  createdAt: z.iso.datetime(), rows: z.number().int().nonnegative(), sha256: z.string().regex(/^[a-f0-9]{64}$/) });
const artifact = metadata.extend({ csv: z.string() });
const digest = (csv: string) => createHash("sha256").update(csv).digest("hex");
const unavailable = () => new AppError(404, "FINANCE_SNAPSHOT_UNAVAILABLE", "This local finance snapshot is unavailable.");

export async function saveFinanceSnapshot(db: PrismaClient, query: z.infer<typeof input>, actor: string) {
  const { report, ...range } = query;
  return db.$transaction(async tx => {
    const key = prefix + randomUUID();
    const result = report === "SETTLEMENTS"
      ? await settlementSnapshotData(tx, range).then(data => ({ rows: data.total, csv: settlementReportCsv(data) }))
      : await receivablesSnapshotData(tx, range).then(data => ({ rows: data.total, csv: receivablesReportCsv(data) }));
    if (Buffer.byteLength(result.csv) > 3_000_000) throw new AppError(422, "FINANCE_SNAPSHOT_LIMIT", "Choose a shorter date range.");
    const info = { ...range, report, id: key.slice(prefix.length), createdAt: new Date().toISOString(),
      rows: result.rows, sha256: digest(result.csv) };
    await tx.setting.createMany({ data: [{ key, value: info }, { key: key + ":csv", value: result.csv }] });
    await tx.auditLog.create({ data: { userId: actor, action: "finance.snapshot_sealed", resource: "finance_snapshot", resourceId: info.id,
      after: { report, ...range, rows: info.rows, sha256: info.sha256 } } });
    return info;
  }, { isolationLevel: "RepeatableRead" });
}

export function registerLocalFinanceSnapshots(app: express.Express, options: { db?: PrismaClient; environment: string; databaseUrl: string; auth: express.RequestHandler;
  limiter: (limit: number, window: number) => express.RequestHandler }) {
  const { auth, limiter } = options;
  const path = "/api/v1/admin/payments/local-snapshots", read = authorize("payments:read"), exportAccess = authorize("payments:read", "payments:export");
  const dbFor = (req: express.Request) => {
    if (!options.db || !localAppsAllowed(options.environment, options.databaseUrl, req)) throw unavailable();
    return options.db;
  };
  app.get(path, auth, read, limiter(30, 60_000), validate(paging, "query"), async (req, res) => {
    const page = paging.parse(req.query).page;
    const rows = await dbFor(req).setting.findMany({ where: { key: { startsWith: prefix }, NOT: { key: { endsWith: ":csv" } } },
      select: { value: true }, take: 21, skip: (page - 1) * 20, orderBy: [{ updatedAt: "desc" }, { key: "asc" }] });
    return res.json({ success: true, data: { items: rows.slice(0, 20).map(row => metadata.parse(row.value)), next: rows.length > 20 } });
  });
  app.post(path, auth, exportAccess, limiter(6, 60_000), validate(input), async (req, res) =>
    res.status(201).json({ success: true, data: await saveFinanceSnapshot(dbFor(req), req.body, req.principal!.sub) }));
  app.get(`${path}/:id/download`, auth, exportAccess, limiter(14, 60_000), validate(params, "params"), async (req, res) => {
    const db = dbFor(req), id = String(req.params.id), key = prefix + id;
    const [record, file] = await Promise.all([db.setting.findUnique({ where: { key } }), db.setting.findUnique({ where: { key: key + ":csv" } })]);
    const parsed = artifact.safeParse(record ? { ...(record.value as Record<string, unknown>), csv: file?.value } : null);
    if (!parsed.success || digest(parsed.data.csv) !== parsed.data.sha256) throw unavailable();
    await db.auditLog.create({ data: { userId: req.principal!.sub, action: "finance.snapshot_downloaded", resource: "finance_snapshot", resourceId: id } });
    return res.attachment(`pikaanghana-${parsed.data.report.toLowerCase()}-${parsed.data.to}.csv`).type("text/csv").send(parsed.data.csv);
  });
}

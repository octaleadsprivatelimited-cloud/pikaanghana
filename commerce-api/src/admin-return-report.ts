import type { PrismaClient } from "@prisma/client";
import { z } from "zod";
import { orderExportDates } from "./orders-export.js";
import { returnReportStates, type ReturnReport, type ReturnReportState } from "./return-report-contract.js";

const stateNames = Object.keys(returnReportStates) as ReturnReportState[];
export const returnReportQuery = z.object({ from: z.iso.date(), to: z.iso.date(), status: z.enum(stateNames).optional() }).strict()
  .refine(query => query.from <= query.to, "The start date must be on or before the end date")
  .refine(query => Date.parse(query.to) - Date.parse(query.from) < 93 * 86_400_000, "Choose a date range of up to 93 days");

export type ReturnReportQuery = z.infer<typeof returnReportQuery>;

function formatReturnReport(query: ReturnReportQuery, counts: ReadonlyMap<string, number>): ReturnReport {
  const states: ReturnReport["states"] = (query.status ? [query.status] : stateNames).map(state => ({ state, label: returnReportStates[state], count: counts.get(state) || 0 }));
  const unknown = [...counts].reduce((sum, [status, count]) => sum + (Object.hasOwn(returnReportStates, status) ? 0 : count), 0);
  if (!query.status && unknown) states.push({ state: "OTHER", label: "Other recorded status", count: unknown });
  return { from: query.from, to: query.to, total: states.reduce((sum, state) => sum + state.count, 0), states };
}

export function memoryReturnReport(requests: Iterable<{ status: string; createdAt: string }>, query: ReturnReportQuery) {
  const { from, until } = orderExportDates({ from: query.from, to: query.to });
  const counts = new Map<string, number>();
  for (const request of requests) {
    const created = new Date(request.createdAt).getTime();
    if (!(created >= from!.getTime() && created < until!.getTime()) || (query.status && request.status !== query.status)) continue;
    counts.set(request.status, (counts.get(request.status) || 0) + 1);
  }
  return formatReturnReport(query, counts);
}

export async function readAdminReturnReport(db: PrismaClient, query: ReturnReportQuery, exportedBy?: string) {
  const { from, until } = orderExportDates({ from: query.from, to: query.to });
  return db.$transaction(async tx => {
    const where = { createdAt: { gte: from, lt: until }, ...(query.status ? { status: query.status } : {}) };
    const groups = await tx.returnRequest.groupBy({
      by: ["status"], where: { ...where, status: query.status ?? { in: stateNames } }, _count: true,
    });
    const counts = new Map<string, number>(groups.map(group => [group.status, group._count]));
    if (!query.status) {
      const other = await tx.returnRequest.count({ where: { ...where, status: { notIn: stateNames } } });
      if (other) counts.set("OTHER", other);
    }
    const report = formatReturnReport(query, counts);
    if (exportedBy) await tx.auditLog.create({ data: {
      userId: exportedBy, action: "returns.report_exported", resource: "commerce_report",
      after: { ...query, count: report.total },
    } });
    return report;
  }, { isolationLevel: "RepeatableRead" });
}

export function returnReportCsv(report: ReturnReport) {
  return ["Requested from (IST),Requested through (IST),Current status,Return requests", ...report.states.map(state =>
    `${report.from},${report.to},${state.label},${state.count}`), ""].join("\r\n");
}

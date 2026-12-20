import { randomUUID } from "node:crypto";
import type { Prisma, PrismaClient } from "@prisma/client";
import { z } from "zod";
import type { AppConfig } from "./config.js";
import { readCommerceAnalysis, analysisScheduleInput } from "./commerce-analysis.js";
import type { AnalysisResult, LocalReportSchedule } from "./commerce-analysis-contract.js";
import { AppError } from "./errors.js";
import { indiaCalendarDate } from "./store-performance.js";

const day = 86_400_000;
const namespace = "local-analysis:schedule:";
const artifact = (id: string) => `local-analysis:artifact:${id}`;
const absent = () => new AppError(404, "ANALYSIS_SCHEDULE_NOT_FOUND", "Local report schedule not found.");
const scheduleData = analysisScheduleInput.extend({
  id: z.uuid(), owner: z.uuid(), nextRunAt: z.iso.datetime(), lastRunAt: z.iso.datetime().nullable(), artifactDate: z.iso.date().nullable(),
  failed: z.boolean(), lease: z.iso.datetime().nullable(),
});
type Internal = z.infer<typeof scheduleData>;
const view = ({ id, label, group, format, cadence, active, nextRunAt, lastRunAt, artifactDate, failed }: Internal): LocalReportSchedule =>
  ({ id, label, group, format, cadence, active, nextRunAt, lastRunAt, artifactDate, failed });

export function localScheduleAllowed(config: AppConfig) {
  if (config.NODE_ENV === "production") return false;
  try { return ["localhost", "127.0.0.1", "[::1]"].includes(new URL(config.DATABASE_URL).hostname); }
  catch { return false; }
}

async function currentSchedules(db: Prisma.TransactionClient) {
  const rows = await db.setting.findMany({ where: { key: { startsWith: namespace } }, take: 151 });
  return rows.flatMap(row => {
    const value = scheduleData.safeParse(row.value);
    return value.success ? [value.data] : [];
  });
}

async function schedule(db: Prisma.TransactionClient, id: string, lock = false) {
  const key = namespace + id;
  if (lock) await db.$queryRaw`SELECT \`key\` FROM \`Setting\` WHERE \`key\` = ${key} FOR UPDATE`;
  const row = await db.setting.findUnique({ where: { key }, select: { value: true } });
  const value = scheduleData.safeParse(row?.value);
  if (!value.success) throw absent();
  return value.data;
}

const nextIndiaMorning = (now: Date, cadence: Internal["cadence"], initial = false) => {
  // A new schedule first runs the next morning. Subsequent runs follow the
  // configured interval without generating an unbounded backlog.
  const start = new Date(`${indiaCalendarDate(now)}T06:00:00+05:30`).getTime();
  return new Date(start + (initial || cadence === "DAILY" ? 1 : 7) * day).toISOString();
};

export async function listLocalAnalysisSchedules(db: PrismaClient, owner: string) {
  return (await currentSchedules(db)).filter(item => item.owner === owner).map(view);
}

export async function createLocalAnalysisSchedule(db: PrismaClient, owner: string, input: z.infer<typeof analysisScheduleInput>, now = new Date()) {
  return db.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM \`User\` WHERE id = ${owner} FOR UPDATE`;
    const schedules = await currentSchedules(tx);
    if (schedules.length >= 150 || schedules.filter(item => item.owner === owner).length >= 10) throw new AppError(422, "ANALYSIS_SCHEDULE_LIMIT", "Remove a local schedule before creating another.");
    const id = randomUUID(), data: Internal = { ...input, id, owner, nextRunAt: nextIndiaMorning(now, input.cadence, true), lastRunAt: null, artifactDate: null, failed: false, lease: null };
    await tx.setting.create({ data: { key: namespace + id, value: data } });
    await tx.auditLog.create({ data: { userId: owner, action: "analytics.schedule_created", resource: "commerce_report", resourceId: id, after: { group: input.group, cadence: input.cadence, format: input.format } } });
    return view(data);
  });
}

export async function updateLocalAnalysisSchedule(db: PrismaClient, owner: string, id: string, active: boolean, now = new Date()) {
  return db.$transaction(async tx => {
    const data = await schedule(tx, id, true);
    if (data.owner !== owner) throw absent();
    if (data.lease && Date.parse(data.lease) > now.getTime()) throw new AppError(409, "ANALYSIS_SCHEDULE_RUNNING", "Refresh after the current report run completes.");
    const next = { ...data, active, lease: null, nextRunAt: nextIndiaMorning(now, data.cadence, true) };
    await tx.setting.update({ where: { key: namespace + id }, data: { value: next } });
    return view(next);
  });
}

export async function deleteLocalAnalysisSchedule(db: PrismaClient, owner: string, id: string) {
  return db.$transaction(async tx => {
    const data = await schedule(tx, id, true);
    if (data.owner !== owner) throw absent();
    await tx.setting.deleteMany({ where: { key: { in: [namespace + id, artifact(id)] } } });
  });
}

export async function readLocalAnalysisArtifact(db: PrismaClient, owner: string, id: string) {
  const data = await schedule(db, id);
  if (data.owner !== owner || !data.artifactDate) throw absent();
  const row = await db.setting.findUnique({ where: { key: artifact(id) }, select: { value: true } });
  if (!row) throw absent();
  return { format: data.format, report: row.value as unknown as AnalysisResult, group: data.group };
}

export async function runLocalAnalysisSchedules(db: PrismaClient, now = new Date()) {
  const results = { processed: 0, failed: 0 };
  const due = (await currentSchedules(db)).filter(item => item.active && Date.parse(item.nextRunAt) <= now.getTime())
    .sort((a, b) => a.nextRunAt.localeCompare(b.nextRunAt)).slice(0, 10);
  for (const candidate of due) {
    const claimed = await db.$transaction(async tx => {
      const data = await schedule(tx, candidate.id, true).catch(error => { if (error instanceof AppError && error.code === "ANALYSIS_SCHEDULE_NOT_FOUND") return null; throw error; });
      if (!data?.active || Date.parse(data.nextRunAt) > now.getTime() || data.lease && Date.parse(data.lease) > now.getTime()) return null;
      const lease = new Date(now.getTime() + 5 * 60_000).toISOString();
      await tx.setting.update({ where: { key: namespace + data.id }, data: { value: { ...data, lease } } });
      return { ...data, lease };
    });
    if (!claimed) continue;
    results.processed++;
    const end = Date.parse(indiaCalendarDate(now)) - day;
    const range = { from: new Date(end - (claimed.cadence === "DAILY" ? 0 : 6) * day).toISOString().slice(0, 10), to: new Date(end).toISOString().slice(0, 10) };
    const built = await readCommerceAnalysis(db, { ...range, group: claimed.group }).catch(() => null);
    if (!built) results.failed++;
    await db.$transaction(async tx => {
      const current = await schedule(tx, claimed.id, true).catch(error => { if (error instanceof AppError && error.code === "ANALYSIS_SCHEDULE_NOT_FOUND") return null; throw error; });
      if (!current || current.lease !== claimed.lease) return;
      if (built) {
        const key = artifact(claimed.id), value = built as unknown as Prisma.InputJsonObject;
        await tx.setting.upsert({ where: { key }, create: { key, value }, update: { value } });
      }
      await tx.setting.update({ where: { key: namespace + claimed.id }, data: { value: {
        ...claimed, lease: null, nextRunAt: nextIndiaMorning(now, claimed.cadence), lastRunAt: now.toISOString(), failed: !built, artifactDate: built ? range.to : claimed.artifactDate,
      } } });
    });
  }
  return results;
}

export function startLocalAnalysisWorker(db: PrismaClient, config: AppConfig) {
  if (!localScheduleAllowed(config)) return async () => {};
  let stopped = false, timer: ReturnType<typeof setTimeout> | undefined, running: Promise<unknown> = Promise.resolve();
  const tick = () => {
    running = runLocalAnalysisSchedules(db).catch(() => console.error("Local report scheduling failed. Due schedules will be checked again."))
      .finally(() => { if (!stopped) { timer = setTimeout(tick, 60_000); timer.unref(); } });
  };
  tick();
  return async () => { stopped = true; if (timer) clearTimeout(timer); await running; };
}

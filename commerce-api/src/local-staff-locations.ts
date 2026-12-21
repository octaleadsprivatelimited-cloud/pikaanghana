import type { PrismaClient } from "@prisma/client";
import { z } from "zod";
import { AppError } from "./errors.js";
import type { StaffLocation, StaffLocationAccess } from "./local-staff-contract.js";

export const staffLocationInput = z.object({ siteId: z.uuid(), enabled: z.boolean() }).strict();
const siteSummary = { id: true, code: true, label: true, kind: true } as const;

export async function listOwnStaffLocations(db: PrismaClient, userId: string): Promise<StaffLocation[]> {
  return db.warehouseSite.findMany({ where: { assignments: { some: { userId } } }, select: siteSummary,
    orderBy: [{ label: "asc" }, { id: "asc" }], take: 150 });
}
export async function readStaffLocations(db: PrismaClient, memberId: string): Promise<StaffLocationAccess> {
  const member = await db.localStaffMember.findUnique({ where: { id: memberId }, select: { userId: true, status: true } });
  if (!member) throw new AppError(404, "STAFF_NOT_FOUND", "This staff record was not found.");
  const activeAccount = Boolean(member.userId && member.status === "ACTIVE");
  if (!activeAccount) return { activeAccount, assigned: [], available: [] };
  const [assigned, available] = await Promise.all([
    listOwnStaffLocations(db, member.userId!),
    db.warehouseSite.findMany({ select: siteSummary, orderBy: [{ label: "asc" }, { id: "asc" }], take: 150 }),
  ]);
  return { activeAccount, assigned, available };
}

export async function updateStaffLocation(db: PrismaClient, actor: string, memberId: string, input: z.infer<typeof staffLocationInput>) {
  await db.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM LocalStaffMember WHERE id = ${memberId} FOR UPDATE`;
    const membership = await tx.localStaffMember.findFirst({ where: { id: memberId, status: "ACTIVE",
      user: { role: "STAFF", disabledAt: null }, OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] }, select: { userId: true } });
    if (!membership?.userId) throw new AppError(409, "STAFF_ACTIVE_ACCOUNT_REQUIRED", "Location access requires an active staff account.");
    const site = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM WarehouseSite WHERE id = ${input.siteId} FOR UPDATE`;
    if (!site.length) throw new AppError(404, "STAFF_LOCATION_NOT_FOUND", "This store location is unavailable.");
    const where = { userId: membership.userId, siteId: input.siteId };
    const changed = input.enabled
      ? await tx.warehouseAssignment.createMany({ data: where, skipDuplicates: true })
      : await tx.warehouseAssignment.deleteMany({ where });
    if (changed.count) await tx.auditLog.create({ data: { userId: actor, action: input.enabled ? "staff.location_granted" : "staff.location_revoked",
      resource: "local_staff", resourceId: memberId, after: { siteId: input.siteId } } });
  }, { isolationLevel: "ReadCommitted" });
  return readStaffLocations(db, memberId);
}

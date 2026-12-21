import type { PrismaClient } from "@prisma/client";
import { z } from "zod";
import { AppError } from "./errors.js";
import { canReadAssignedOrders } from "./local-staff-contract.js";

const dayFormatter = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Kolkata", dateStyle: "short" });
export const calendarDay = (day = new Date()) => dayFormatter.format(day);
export const staffTaskInput = z.object({
  title: z.string().trim().min(2).max(120).refine(text => !/[\x00-\x1f\x7f]/.test(text)),
  orderNumber: z.string().trim().max(40).optional(),
  dueOn: z.iso.date(),
}).strict();

export async function staffTasks(db: PrismaClient, memberId: string, canReadOrders: boolean) {
  const select = {
    id: true, title: true, dueOn: true, completedAt: true,
    ...(canReadOrders && { order: { select: { id: true, number: true } } }),
  } as const;
  const [pending, completed] = await db.$transaction([
    db.localStaffTask.findMany({ where: { memberId, completedAt: null }, select, orderBy: [{ dueOn: "asc" }, { createdAt: "asc" }], take: 100 }),
    db.localStaffTask.findMany({ where: { memberId, completedAt: { not: null } }, select, orderBy: [{ completedAt: "desc" }, { createdAt: "desc" }], take: 50 }),
  ]);
  const date = (row: (typeof pending)[number]) => ({ ...row, dueOn: row.dueOn.toISOString().slice(0, 10) });
  return { pending: pending.map(date), completed: completed.map(date), today: calendarDay() };
}
export async function findOwnStaffMember(db: PrismaClient, userId: string) {
  const member = await db.localStaffMember.findFirst({ where: { userId, status: "ACTIVE", OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] }, select: { id: true } });
  if (!member) throw new AppError(403, "STAFF_REQUIRED", "An active staff account is required.");
  return member.id;
}
export async function assignStaffTask(db: PrismaClient, memberId: string, actor: string, values: z.infer<typeof staffTaskInput>) {
  return db.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM LocalStaffMember WHERE id = ${memberId} FOR UPDATE`;
    const member = await tx.localStaffMember.findFirst({
      where: { id: memberId, status: { in: ["ACTIVE", "INVITED"] } },
      select: { role: { select: { permissions: { select: { permission: { select: { key: true } } } } } } },
    });
    if (!member) throw new AppError(404, "STAFF_NOT_FOUND", "Choose an active or invited staff member.");
    if (await tx.localStaffTask.count({ where: { memberId, completedAt: null } }) >= 100)
      throw new AppError(409, "STAFF_TASK_LIMIT", "Complete a pending task before assigning another one.");
    let orderId: string | undefined;
    if (values.orderNumber) {
      if (!canReadAssignedOrders(member.role.permissions.map(item => item.permission.key)))
        throw new AppError(422, "STAFF_ORDER_PERMISSION_REQUIRED", "This staff role needs order read permission for linked tasks.");
      orderId = (await tx.order.findUnique({ where: { number: values.orderNumber }, select: { id: true } }))?.id;
      if (!orderId) throw new AppError(404, "ORDER_NOT_FOUND", "No order matches that reference.");
    }
    const item = await tx.localStaffTask.create({ data: { memberId, title: values.title, orderId, dueOn: new Date(`${values.dueOn}T00:00:00.000Z`) } });
    await tx.auditLog.create({ data: { userId: actor, action: "staff.task_assigned", resource: "local_staff_task", resourceId: item.id, after: { memberId, linkedOrder: Boolean(orderId) } } });
    return { id: item.id };
  }, { isolationLevel: "ReadCommitted" });
}
export async function completeStaffTask(db: PrismaClient, id: string, actor: string) {
  return db.$transaction(async tx => {
    const changed = await tx.localStaffTask.updateMany({ where: { id, completedAt: null, member: { userId: actor, status: "ACTIVE" } }, data: { completedAt: new Date() } });
    if (changed.count) await tx.auditLog.create({ data: { userId: actor, action: "staff.task_completed", resource: "local_staff_task", resourceId: id } });
    else {
      const task = await tx.localStaffTask.findFirst({ where: { id, member: { userId: actor, status: "ACTIVE" } }, select: { id: true } });
      if (!task) throw new AppError(404, "STAFF_TASK_NOT_FOUND", "This staff task is unavailable.");
    }
    return { completed: true };
  }, { isolationLevel: "ReadCommitted" });
}

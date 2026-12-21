import type { PrismaClient } from "@prisma/client";
import { z } from "zod";
import { AppError } from "./errors.js";
import type { StaffAssignedReturn, StaffAssignedReturnPage } from "./local-staff-contract.js";
import { findOwnStaffMember } from "./local-staff-tasks.js";
import { PrismaPersistence } from "./persistence.js";
import { dispatchExchange, exchangeDispatchSchema, exchangeDto, markExchangeDelivered } from "./return-exchanges.js";
import { returnDecisionSchema } from "./schemas.js";
import type { Principal } from "./security.js";

export const assignedReturnsPath = "/api/v1/staff/assigned-returns";
export const assignedReturnQuery = z.object({ page: z.coerce.number().int().min(1).max(200).default(1) }).strict();
export const assignedReturnAction = z.discriminatedUnion("action", [
  z.object({ action: z.literal("DECIDE"), decision: returnDecisionSchema }).strict(),
  z.object({ action: z.literal("DISPATCH"), dispatch: exchangeDispatchSchema }).strict(),
  z.object({ action: z.literal("DELIVER") }).strict(),
]);

export async function listAssignedReturns(db: PrismaClient, actor: Principal, page: number): Promise<StaffAssignedReturnPage> {
  const memberId = await findOwnStaffMember(db, actor.sub);
  const where = { order: { localStaffTasks: { some: { memberId } } } };
  const [requests, count] = await db.$transaction([
    db.returnRequest.findMany({ where, select: { id: true, status: true, reason: true, createdAt: true,
      order: { select: { number: true } }, exchange: true, items: { select: { id: true, quantity: true, orderItem: { select: { name: true, sku: true } } } } },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 20, skip: (page - 1) * 20 }),
    db.returnRequest.count({ where }),
  ]);
  const entries: StaffAssignedReturn[] = requests.map(row => {
    const exchange = exchangeDto(row.exchange);
    return { ...row, createdAt: row.createdAt.toISOString(), exchange: exchange ? { status: exchange.status, sku: exchange.sku,
      name: exchange.name, quantity: exchange.quantity, differenceMinor: exchange.differenceMinor, trackingNumber: exchange.trackingNumber } : null };
  });
  return { entries, count, page, pages: Math.max(1, Math.min(200, Math.ceil(count / 20))) };
}

export async function actOnAssignedReturn(db: PrismaClient, actor: Principal, id: string, input: z.infer<typeof assignedReturnAction>) {
  const assignment = { staffId: actor.sub };
  if (input.action === "DECIDE") {
    const p = new PrismaPersistence(db);
    const { status, notes, replacementShippingCostMinor } = input.decision;
    const row = await p.decideReturn(id, status, notes, actor.sub, replacementShippingCostMinor, assignment);
    if (!row) throw new AppError(404, "STAFF_RETURN_NOT_FOUND", "This request is unavailable to your staff account.");
    return { id, status: row.status };
  }
  const exchange = input.action === "DISPATCH"
    ? await dispatchExchange(db, id, input.dispatch, actor.sub, assignment)
    : await markExchangeDelivered(db, id, actor.sub, assignment);
  return { id, status: exchange?.status };
}

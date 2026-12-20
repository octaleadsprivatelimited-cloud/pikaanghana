import { z } from "zod";
import type { PrismaClient } from "@prisma/client";
import { AppError } from "./errors.js";

export const supportFeedbackSchema = z.object({ score: z.number().int().min(1).max(5) }).strict();
export const supportFeedbackParams = z.object({ id: z.uuid() });
const closed = ["RESOLVED", "CLOSED"];

export async function saveSupportFeedback(db: PrismaClient, id: string, owner: string, score: number) {
  return db.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM \`SupportTicket\` WHERE id = ${id} AND userId = ${owner} FOR UPDATE`;
    const ticket = await tx.supportTicket.findFirst({ where: { id, userId: owner }, select: { status: true, satisfaction: true, satisfactionAt: true } });
    if (!ticket) throw new AppError(404, "TICKET_NOT_FOUND", "Support ticket not found.");
    if (!closed.includes(ticket.status)) throw new AppError(409, "SUPPORT_FEEDBACK_NOT_AVAILABLE", "Rate the support conversation after it is resolved.");
    if (ticket.satisfaction !== null && ticket.satisfaction !== score) throw new AppError(409, "SUPPORT_FEEDBACK_RECORDED", "This conversation already has a rating.");
    if (ticket.satisfaction === score) return { score, ratedAt: ticket.satisfactionAt?.toISOString() ?? null };
    const ratedAt = new Date();
    await tx.supportTicket.update({ where: { id }, data: { satisfaction: score, satisfactionAt: ratedAt } });
    await tx.auditLog.create({ data: { userId: owner, resource: "support_ticket", resourceId: id, action: "support.satisfaction_recorded", after: { score } } });
    return { score, ratedAt: ratedAt.toISOString() };
  }, { isolationLevel: "ReadCommitted" });
}

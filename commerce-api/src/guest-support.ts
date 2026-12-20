import crypto from "node:crypto";
import type { PrismaClient } from "@prisma/client";
import { z } from "zod";
import { AppError } from "./errors.js";

export const guestSupportCreate = z.object({
  email: z.string().trim().email().max(254).toLowerCase(),
  subject: z.string().trim().min(3).max(120),
  message: z.string().trim().min(10).max(3000),
}).strict();
export const guestSupportReply = z.object({ message: z.string().trim().min(1).max(3000) }).strict();
export const guestSupportId = z.object({ id: z.string().uuid() });
const hash = (value: string) => crypto.createHash("sha256").update(value).digest("hex");
const missing = () => new AppError(404, "CONTACT_TICKET_NOT_FOUND", "This conversation is unavailable.");
const select = {
  id: true, number: true, subject: true, status: true,
  messages: { where: { internal: false }, orderBy: [{ createdAt: "desc" as const }, { id: "desc" as const }], take: 100,
    select: { id: true, body: true, createdAt: true, authorId: true } },
};
function dto(ticket: { id: string; number: string; subject: string; status: string; messages: ReadonlyArray<{ id: string; body: string; authorId: string | null; createdAt: Date }> }) {
  return { ...ticket, messages: [...ticket.messages].reverse()
    .map(({ id, body, createdAt, authorId }) => ({ id, body, createdAt, fromStaff: !!authorId })) };
}

export async function createGuestSupport(db: PrismaClient, input: z.infer<typeof guestSupportCreate>) {
  const token = crypto.randomBytes(32).toString("base64url");
  const ticket = await db.supportTicket.create({ select, data: {
    number: `SUP-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(5).toString("hex").toUpperCase()}`,
    subject: input.subject, guestEmail: input.email, guestTokenHash: hash(token), guestTokenExpiresAt: new Date(Date.now() + 7 * 86_400_000),
    messages: { create: { body: input.message } },
  } });
  return { ...dto(ticket), token };
}
export async function visitGuestSupport(db: PrismaClient, id: string, token: string | undefined, message?: string) {
  if (!token || !/^[A-Za-z0-9_-]{43}$/.test(token)) throw missing();
  const where = { id, userId: null, guestTokenHash: hash(token), guestTokenExpiresAt: { gt: new Date() } };
  if (message === undefined) {
    const ticket = await db.supportTicket.findFirst({ where, select });
    if (!ticket) throw missing();
    return dto(ticket);
  }
  return db.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM \`SupportTicket\` WHERE id = ${id} FOR UPDATE`;
    const ticket = await tx.supportTicket.findFirst({ where, select: { status: true } });
    if (!ticket) throw missing();
    if (ticket.status === "CLOSED") throw new AppError(409, "CONTACT_TICKET_CLOSED", "This conversation is closed. Start a new request if you need help.");
    await tx.supportMessage.create({ data: { ticketId: id, body: message } });
    return dto(await tx.supportTicket.update({ where: { id }, data: { status: "OPEN" }, select }));
  }, { isolationLevel: "ReadCommitted" });
}

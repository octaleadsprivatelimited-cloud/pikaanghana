import type { PrismaClient } from "@prisma/client";
import { z } from "zod";
import { AppError } from "./errors.js";

export const devicePath = z.object({ id: z.string().uuid() });
export function clientDevice(agent?: string) {
  const userAgent = (agent ?? "").slice(0, 400);
  const browser = /(?:Edg|EdgiOS)\//.test(userAgent) ? "Edge" : /(?:Chrome|CriOS)\//.test(userAgent) ? "Chrome"
    : /(?:Firefox|FxiOS)\//.test(userAgent) ? "Firefox" : /Safari\//.test(userAgent) ? "Safari" : "Browser";
  const device = /iPhone|iPad/.test(userAgent) ? "iOS" : /Android/.test(userAgent) ? "Android"
    : /Macintosh/.test(userAgent) ? "Mac" : /Windows/.test(userAgent) ? "Windows" : /Linux/.test(userAgent) ? "Linux" : "";
  return device ? `${browser} · ${device}` : browser;
}

export async function listAccountDevices(db: PrismaClient, userId: string, current?: string) {
  const rows = await db.session.findMany({ where: { userId, expiresAt: { gt: new Date() }, revokedAt: null },
    take: 100, orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: { id: true, familyId: true, userAgent: true, createdAt: true, expiresAt: true },
  });
  return rows.map(row => ({ id: row.id, label: row.userAgent || "Browser", current: Boolean(current && row.familyId === current), lastActive: row.createdAt, expiresAt: row.expiresAt }));
}

export async function endAccountDevice(db: PrismaClient, userId: string, sessionId: string) {
  return db.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM \`User\` WHERE id = ${userId} FOR UPDATE`;
    const session = await tx.session.findFirst({ where: { userId, id: sessionId }, select: { familyId: true } });
    if (!session) throw new AppError(404, "SESSION_NOT_FOUND", "Session not found.");
    const changed = await tx.session.updateMany({ where: { userId, ...(session.familyId ? { familyId: session.familyId } : { id: sessionId }), revokedAt: null },
      data: { revokedAt: new Date() },
    });
    if (changed.count) await tx.auditLog.create({ data: { userId, action: "auth.device_revoked", resource: "session", resourceId: sessionId } });
    return session.familyId;
  });
}
